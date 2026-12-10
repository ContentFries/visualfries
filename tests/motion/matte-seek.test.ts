import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
	matteBoxes,
	matteWindow,
	probeVideo,
	seeksAtRate,
	seekToFrame
} from '../../src/lib/motion/node.js';

describe('matteWindow', () => {
	it('seeks two seconds before the range and trims the rest', () => {
		expect(matteWindow({ first: 300, last: 309 }, 25, 25)).toEqual({
			seek: ['-ss', '9.990000'],
			trim: 'trim=start_frame=50:end_frame=60'
		});
	});

	it('reads from the start near the beginning or when the matte cannot be seeked', () => {
		expect(matteWindow({ first: 30, last: 39 }, 25, 25)).toEqual({
			seek: [],
			trim: 'trim=start_frame=30:end_frame=40'
		});
		expect(matteWindow({ first: 300, last: 309 }, 25, null)).toEqual({
			seek: [],
			trim: 'trim=start_frame=300:end_frame=310'
		});
	});
});

describe('seekToFrame', () => {
	it('lands a quarter frame before the frame, and not at all for frame 0', () => {
		expect(seekToFrame(0, 25)).toEqual([]);
		expect(seekToFrame(250, 25)).toEqual(['-ss', '9.990000']);
		// Counted at the source's rate, frame 260060 of an NTSC recording (2 h 24 min) is not missed.
		const at = Number(seekToFrame(260060, 30000 / 1001)[1]);
		expect(at).toBeGreaterThan((260059 * 1001) / 30000);
		expect(at).toBeLessThan((260060 * 1001) / 30000);
	});
});

describe('probeVideo seekable', () => {
	const make = (dir: string, name: string, args: string[]) => {
		const file = path.join(dir, name);
		const r = spawnSync('ffmpeg', ['-y', ...args, file]);
		if (r.status !== 0) throw new Error(String(r.stderr));
		return file;
	};

	it('seeks an MP4 at the project rate, not MPEG-TS, a delayed video or a nearby rate', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-seekable-'));
		const video = ['-f', 'lavfi', '-i', 'testsrc=s=64x36:r=25:d=2'];
		const mp4 = make(dir, 'a.mp4', video);
		const ts = make(dir, 'a.ts', video);
		// Sound from 0, picture from 80 ms: `-ss` would count from the sound.
		const delayed = make(dir, 'd.mp4', [
			'-f',
			'lavfi',
			'-i',
			'anullsrc=d=2',
			'-itsoffset',
			'0.08',
			'-i',
			mp4,
			'-map',
			'0:a',
			'-map',
			'1:v',
			'-c:v',
			'copy',
			'-c:a',
			'aac',
			'-shortest'
		]);
		const near = make(dir, 'n.mp4', ['-f', 'lavfi', '-i', 'testsrc=s=64x36:r=30.005:d=2']);
		expect(seeksAtRate(await probeVideo(mp4), 25)).toBe(true);
		expect(seeksAtRate(await probeVideo(ts), 25)).toBe(false);
		expect(seeksAtRate(await probeVideo(delayed), 25)).toBe(false);
		expect(seeksAtRate(await probeVideo(near), 30)).toBe(false);
		// A tick per frame with a frame left out every 31: not constant, though off by one tick.
		const gaps = make(dir, 'g.mp4', [
			'-f',
			'lavfi',
			'-i',
			'testsrc=s=64x36:r=30:d=4',
			'-vf',
			'setpts=N+floor(N/31)',
			'-fps_mode',
			'passthrough',
			'-video_track_timescale',
			'30'
		]);
		expect((await probeVideo(gaps)).constant).toBe(false);
		await fs.rm(dir, { recursive: true, force: true });
	}, 60_000);
});

describe('matteBoxes with a seek', () => {
	it('measures the same frames as decoding from the start, also at the very end', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-matte-seek-'));
		const matte = path.join(dir, 'm.mp4');
		// A white bar 8 px wide that moves one pixel right every frame: x = frame number.
		const r = spawnSync('ffmpeg', [
			'-y',
			'-f',
			'lavfi',
			'-i',
			'color=black:s=320x40:r=25:d=10',
			'-vf',
			"geq=lum='if(between(X,N,N+7),255,0)':cb=128:cr=128",
			'-g',
			'50',
			'-pix_fmt',
			'yuv420p',
			matte
		]);
		if (r.status !== 0) throw new Error(String(r.stderr));
		const info = { width: 320, height: 40 };
		for (const range of [
			{ first: 120, last: 139 },
			{ first: 235, last: 249 }
		]) {
			const count = range.last - range.first + 1;
			const seeked = await matteBoxes(matte, info, 25, range, count, 25);
			const decoded = await matteBoxes(matte, info, 25, range, count, null);
			expect(seeked).toEqual(decoded);
			expect(seeked.every((b) => b !== null)).toBe(true);
			// Frame range.first has its bar at x = range.first px of 320.
			expect(seeked[0]!.x).toBeCloseTo(range.first / 320, 1);
		}
		await fs.rm(dir, { recursive: true, force: true });
	});

	it('keeps the frame at an NTSC rate the project fps only approximates', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-matte-seek-ntsc-'));
		const matte = path.join(dir, 'm.mp4');
		// 30000/1001 in a 29.97 project: the exact seek time drifts past the frame after ~26 s.
		const r = spawnSync('ffmpeg', [
			'-y',
			'-f',
			'lavfi',
			'-i',
			'color=black:s=320x40:r=30000/1001:d=40',
			'-vf',
			"geq=lum='if(between(X,mod(4*N,300),mod(4*N,300)+7),255,0)':cb=128:cr=128",
			'-g',
			'60',
			'-pix_fmt',
			'yuv420p',
			matte
		]);
		if (r.status !== 0) throw new Error(String(r.stderr));
		const info = { width: 320, height: 40 };
		for (const range of [
			{ first: 905, last: 914 },
			{ first: 1150, last: 1159 }
		]) {
			const count = range.last - range.first + 1;
			const seeked = await matteBoxes(matte, info, 29.97, range, count, 30000 / 1001);
			const decoded = await matteBoxes(matte, info, 29.97, range, count, null);
			expect(seeked).toEqual(decoded);
			// The bar moves 4 px a frame, so a frame late is off by 4 px, more than the edge blur.
			expect(Math.abs(seeked[0]!.x * 320 - ((4 * range.first) % 300))).toBeLessThan(2);
		}
		await fs.rm(dir, { recursive: true, force: true });
	}, 60_000);
});
