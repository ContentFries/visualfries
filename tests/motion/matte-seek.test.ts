import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { frameWindow, matteBoxes, probeVideo } from '../../src/lib/motion/node.js';

let dir: string;
beforeAll(async () => {
	dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-seek-'));
});
afterAll(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});

function ffmpeg(name: string, args: string[]) {
	const file = path.join(dir, name);
	const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args, file]);
	if (r.status !== 0) throw new Error(String(r.stderr));
	return file;
}

/** A white bar 8 px wide on 320 px that moves 4 px right every frame: x = 4 × frame (mod 300). */
const bar = (name: string, rate: string, seconds: number, extra: string[] = []) =>
	ffmpeg(name, [
		'-f',
		'lavfi',
		'-i',
		`color=black:s=320x40:r=${rate}:d=${seconds}`,
		'-vf',
		"geq=lum='if(between(X,mod(4*N,300),mod(4*N,300)+7),255,0)':cb=128:cr=128",
		'-pix_fmt',
		'yuv420p',
		...extra
	]);

const info = { width: 320, height: 40 };

/** Same boxes with the seek as decoding from frame 0, and the first box on the frame asked for. */
async function expectSeekExact(
	matte: string,
	fps: number,
	ranges: { first: number; last: number }[]
) {
	expect((await probeVideo(matte)).seekable).toBe(true);
	for (const range of ranges) {
		const count = range.last - range.first + 1;
		const seeked = await matteBoxes(matte, info, fps, range, count, true);
		const decoded = await matteBoxes(matte, info, fps, range, count, false);
		expect(seeked).toEqual(decoded);
		// A frame off is 4 px, more than the edge blur.
		expect(Math.abs(seeked[0]!.x * 320 - ((4 * range.first) % 300))).toBeLessThan(2);
	}
}

describe('frameWindow', () => {
	it('seeks two seconds before the range, keeps the timestamps and picks the range by time', () => {
		expect(frameWindow({ first: 300, last: 309 }, 25, true)).toEqual({
			input: ['-copyts', '-ss', '10.000000'],
			pick: "select='between(t,11.980000,12.380000)'"
		});
	});

	it('reads from the start near the beginning or when the video cannot be seeked', () => {
		expect(frameWindow({ first: 30, last: 39 }, 25, true)).toEqual({
			input: [],
			pick: 'trim=start_frame=30:end_frame=40'
		});
		expect(frameWindow({ first: 300, last: 309 }, 25, false)).toEqual({
			input: [],
			pick: 'trim=start_frame=300:end_frame=310'
		});
	});
});

describe('probeVideo seekable', () => {
	it('seeks an MP4 from zero, not MPEG-TS, a delayed video, a late start, two video tracks, a slide show or a variable rate', async () => {
		const video = ['-f', 'lavfi', '-i', 'testsrc=s=64x36:r=25:d=2'];
		const mp4 = ffmpeg('a.mp4', video);
		const ts = ffmpeg('a.ts', video);
		// Sound from 0, picture from 80 ms: `-ss` would count from the sound.
		const delayed = ffmpeg('d.mp4', [
			...['-f', 'lavfi', '-i', 'anullsrc=d=2', '-itsoffset', '0.08', '-i', mp4],
			...['-map', '0:a', '-map', '1:v', '-c:v', 'copy', '-c:a', 'aac', '-shortest']
		]);
		// Half a millisecond late: kept timestamps round to another frame in the fps filter.
		const late = ffmpeg('l.mp4', [
			...['-i', mp4, '-c', 'copy', '-movie_timescale', '1000000'],
			...['-video_track_timescale', '1000000', '-output_ts_offset', '0.0005']
		]);
		// ffmpeg may decode the second track rather than the first one probed.
		const tracks = ffmpeg('t.mp4', [
			...['-i', mp4, '-i', mp4, '-map', '0:v', '-map', '1:v', '-c', 'copy']
		]);
		// A frame every 5 s: the one showing at a range's start can lie before the seek's lead.
		const slides = ffmpeg('s.mp4', ['-f', 'lavfi', '-i', 'testsrc=s=64x36:r=1/5:d=20']);
		// A tick per frame with a frame left out every 31: not constant, though off by one tick.
		const gaps = ffmpeg('g.mp4', [
			...['-f', 'lavfi', '-i', 'testsrc=s=64x36:r=30:d=4', '-vf', 'setpts=N+floor(N/31)'],
			...['-fps_mode', 'passthrough', '-video_track_timescale', '30']
		]);
		expect((await probeVideo(mp4)).seekable).toBe(true);
		expect((await probeVideo(ts)).seekable).toBe(false);
		expect((await probeVideo(delayed)).seekable).toBe(false);
		expect((await probeVideo(late)).seekable).toBe(false);
		expect((await probeVideo(tracks)).seekable).toBe(false);
		expect((await probeVideo(slides)).seekable).toBe(false);
		const vfr = await probeVideo(gaps);
		expect([vfr.constant, vfr.seekable]).toEqual([false, false]);
	}, 60_000);
});

describe('matteBoxes with a seek', () => {
	it('measures the same frames as decoding from the start, also at the very end', async () => {
		await expectSeekExact(bar('m25.mp4', '25', 10, ['-g', '50']), 25, [
			{ first: 120, last: 139 },
			{ first: 235, last: 249 }
		]);
	}, 60_000);

	it('keeps the frame at an NTSC rate the project fps only approximates', async () => {
		// 30000/1001 in a 29.97 project: a seek at the project rate drifted past the frame after ~26 s.
		await expectSeekExact(bar('ntsc.mp4', '30000/1001', 40, ['-g', '60']), 29.97, [
			{ first: 905, last: 914 },
			{ first: 1150, last: 1159 }
		]);
	}, 60_000);

	it('keeps the frames an open GOP loses before the keyframe a seek lands on', async () => {
		const video = bar('og.mp4', '25', 12, [
			'-x264-params',
			'open-gop=1:keyint=60:min-keyint=60:scenecut=0:bframes=3:b-adapt=0'
		]);
		const matte = ffmpeg('og-av.mp4', [
			...['-i', video, '-f', 'lavfi', '-i', 'sine=d=12'],
			...['-c:v', 'copy', '-c:a', 'aac', '-shortest']
		]);
		await expectSeekExact(matte, 25, [
			{ first: 118, last: 129 },
			{ first: 168, last: 179 }
		]);
	}, 60_000);

	it('converts another rate in the same phase as decoding from the start', async () => {
		// 25 fps in a 30 fps project: the fps filter repeats every fifth frame in the same places.
		const matte = bar('r25.mp4', '25', 12, ['-g', '50']);
		for (const range of [
			{ first: 200, last: 229 },
			{ first: 301, last: 330 }
		]) {
			const count = range.last - range.first + 1;
			expect(await matteBoxes(matte, info, 30, range, count, true)).toEqual(
				await matteBoxes(matte, info, 30, range, count, false)
			);
		}
	}, 60_000);
});
