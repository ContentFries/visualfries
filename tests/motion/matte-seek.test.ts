import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { matteBoxes, matteWindow } from '../../src/lib/motion/node.js';

describe('matteWindow', () => {
	it('seeks two seconds before the range and trims the rest', () => {
		expect(matteWindow({ first: 300, last: 309 }, 25, true)).toEqual({
			seek: ['-ss', '10.000000'],
			trim: 'trim=start_frame=50:end_frame=60'
		});
	});

	it('reads from the start near the beginning or when the matte cannot be seeked', () => {
		expect(matteWindow({ first: 30, last: 39 }, 25, true)).toEqual({
			seek: [],
			trim: 'trim=start_frame=30:end_frame=40'
		});
		expect(matteWindow({ first: 300, last: 309 }, 25, false)).toEqual({
			seek: [],
			trim: 'trim=start_frame=300:end_frame=310'
		});
	});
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
			const seeked = await matteBoxes(matte, info, 25, range, count, true);
			const decoded = await matteBoxes(matte, info, 25, range, count, false);
			expect(seeked).toEqual(decoded);
			expect(seeked.every((b) => b !== null)).toBe(true);
			// Frame range.first has its bar at x = range.first px of 320.
			expect(seeked[0]!.x).toBeCloseTo(range.first / 320, 1);
		}
		await fs.rm(dir, { recursive: true, force: true });
	});
});
