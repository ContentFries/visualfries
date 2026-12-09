import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, H264_FINAL } from '../../src/lib/motion/node.js';

// A green with a large BT.601/BT.709 difference: luma 127 with BT.601, 143 with BT.709.
const GREEN = '0x20C040';
const BT709_Y = 143;

let dir: string;
let file: string;

/** Whether the ffmpeg on PATH is 7.1 or newer (a git build without a version counts as new). */
function ffmpegAtLeast71(): boolean {
	const out = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' }).stdout ?? '';
	const m = /ffmpeg version n?(\d+)\.(\d+)/.exec(out);
	if (!m) return true;
	const [major, minor] = [Number(m[1]), Number(m[2])];
	return major > 7 || (major === 7 && minor >= 1);
}

beforeAll(async () => {
	dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-h264-colour-'));
	const png = path.join(dir, 'green.png');
	file = path.join(dir, 'green.mp4');
	await ffmpeg(['-y', '-f', 'lavfi', '-i', `color=c=${GREEN}:s=64x64`, '-frames:v', '1', png]);
	// The way frames reach the encoder in a render: PNG over image2pipe.
	await ffmpeg(['-y', '-f', 'image2pipe', '-c:v', 'png', '-i', png, ...H264_FINAL, file]);
});

afterAll(() => fs.rm(dir, { recursive: true, force: true }));

describe('H264_FINAL colours', () => {
	it('tags the video BT.709, limited range', () => {
		const out = spawnSync(
			'ffprobe',
			[
				'-v',
				'error',
				'-select_streams',
				'v:0',
				'-show_entries',
				'stream=color_space,color_primaries,color_transfer,color_range',
				'-of',
				'json',
				file
			],
			{ encoding: 'utf8' }
		).stdout;
		expect(JSON.parse(out).streams[0]).toEqual({
			color_space: 'bt709',
			color_primaries: 'bt709',
			color_transfer: 'bt709',
			color_range: 'tv'
		});
	});

	// Older ffmpeg tags the output but still converts with BT.601.
	it.skipIf(!ffmpegAtLeast71())(
		'converts the RGB frames with the BT.709 matrix it is tagged with',
		() => {
			const y = spawnSync(
				'ffmpeg',
				[
					'-v',
					'error',
					'-i',
					file,
					'-vf',
					'crop=8:8:28:28',
					'-f',
					'rawvideo',
					'-pix_fmt',
					'yuv420p',
					'-'
				],
				{ maxBuffer: 1 << 20 }
			).stdout;
			expect(Math.abs(y[0] - BT709_Y)).toBeLessThanOrEqual(1);
		}
	);
});
