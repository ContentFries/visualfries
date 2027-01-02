import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { frameBytes, rgbaToI420 } from '../../src/lib/motion/yuv.js';
import { chunkEncode, frameInput } from '../../src/lib/motion/program-render.js';

type Pixel = [number, number, number, number?];

/** `w`×`h` pixels as I420: `{ y, u, v }`. */
function convert(pixels: Pixel[], w: number, h: number) {
	const rgba = Uint8Array.from(pixels.flatMap(([r, g, b, a = 255]) => [r, g, b, a]));
	const out = new Uint8Array(frameBytes('i420', [w, h]));
	rgbaToI420(rgba, w, h, out);
	const chroma = (w * h) / 4;
	return {
		y: [...out.subarray(0, w * h)],
		u: [...out.subarray(w * h, w * h + chroma)],
		v: [...out.subarray(w * h + chroma)]
	};
}
const flat = (p: Pixel): Pixel[] => [p, p, p, p];

describe('frames as I420', () => {
	it('refuses an odd side, which RGBA may have', () => {
		for (const size of [
			[3, 2],
			[2, 3],
			[3, 3]
		] as [number, number][]) {
			expect(() => frameBytes('i420', size)).toThrow(/needs even dimensions, got \dx\d/);
			expect(frameBytes('rgba', size)).toBe(size[0] * size[1] * 4);
		}
	});

	// The codes of BT.709 colour bars in limited range (ITU-R BT.709-6).
	it.each<[string, Pixel, [number, number, number]]>([
		['black', [0, 0, 0], [16, 128, 128]],
		['white', [255, 255, 255], [235, 128, 128]],
		['red', [255, 0, 0], [63, 102, 240]],
		['green', [0, 255, 0], [173, 42, 26]],
		['blue', [0, 0, 255], [32, 240, 118]],
		['yellow', [255, 255, 0], [219, 16, 138]]
	])('writes %s as its BT.709 code', (_, pixel, [y, u, v]) => {
		expect(convert(flat(pixel), 2, 2)).toEqual({ y: [y, y, y, y], u: [u], v: [v] });
	});

	it('gives no grey a colour', () => {
		for (let n = 0; n < 256; n++) {
			const { u, v } = convert(flat([n, n, n]), 2, 2);
			expect([u[0], v[0]], `grey ${n}`).toEqual([128, 128]);
		}
	});

	it('keeps the luma of every pixel, averages the colour of four and ignores alpha', () => {
		const W: Pixel = [255, 255, 255, 0];
		const K: Pixel = [0, 0, 0];
		const R: Pixel = [255, 0, 0];
		// Two blocks side by side, over two blocks.
		const got = convert([W, K, R, R, K, W, R, R, K, K, K, K, K, K, R, R], 4, 4);
		expect(got.y).toEqual([235, 16, 63, 63, 16, 235, 63, 63, 16, 16, 16, 16, 16, 16, 63, 63]);
		expect(got.u).toEqual([128, 102, 128, 115]);
		expect(got.v).toEqual([128, 240, 128, 184]);
	});

	const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
	it.skipIf(!hasFfmpeg)('matches ffmpeg at its most accurate, within one step', () => {
		// Every 2×2 block one colour: ffmpeg spreads the colour of blocks that differ.
		const [w, h] = [64, 64];
		const rgba = new Uint8Array(w * h * 4);
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				const block = (y >> 4) * 4 + (x >> 4);
				rgba.set(
					[(block * 97) % 256, (block * 57 + 80) % 256, (block * 31) % 256, 255],
					(y * w + x) * 4
				);
			}
		const out = new Uint8Array(frameBytes('i420', [w, h]));
		rgbaToI420(rgba, w, h, out);
		const { stdout } = spawnSync(
			'ffmpeg',
			[
				...['-v', 'error', '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${w}x${h}`],
				...['-i', 'pipe:0', '-vf'],
				'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int+area,format=yuv420p',
				...['-f', 'rawvideo', 'pipe:1']
			],
			{ input: rgba }
		);
		expect(stdout.length).toBe(out.length);
		expect(Math.max(...out.map((n, i) => Math.abs(n - stdout[i])))).toBeLessThanOrEqual(1);
	});

	it('goes into the encoder unconverted, named as what it is', () => {
		const input = frameInput('yuv', [1920, 1080], 30).join(' ');
		expect(input).toContain('-pixel_format yuv420p -color_range tv -colorspace bt709');
		const filters = (capture: 'yuv' | 'raw') => {
			const args = chunkEncode(capture);
			return args[args.indexOf('-vf') + 1];
		};
		expect(filters('yuv')).toMatch(/^setparams=/);
		expect(filters('raw')).toMatch(/^scale=.*,setparams=/);
		const rest = (capture: 'yuv' | 'raw') =>
			chunkEncode(capture).filter((a) => a !== filters(capture));
		expect(rest('yuv')).toEqual(rest('raw'));
	});
});
