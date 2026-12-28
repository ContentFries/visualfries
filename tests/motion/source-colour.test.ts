import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, probeVideo } from '../../src/lib/motion/node.js';
import { proxyArgs } from '../../src/lib/motion/live-proxy.js';
import {
	hdrCube,
	hdrTable,
	hdrToSdr,
	hdrTransfer,
	plateColours,
	sourceColour,
	type HdrTransfer
} from '../../src/lib/motion/source-colour.js';

type Rgb = [number, number, number];

/** Green with a large BT.601/BT.709 difference: read with the wrong matrix it is 2D D9 42. */
const GREEN: Rgb = [0x20, 0xc0, 0x40];

let dir: string;
beforeAll(async () => {
	// The characters a filter graph would read as its own.
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-colour-'));
	dir = path.join(root, "it's a: [test], 100%;x");
	await fs.mkdir(dir);
});
afterAll(() => fs.rm(path.dirname(dir), { recursive: true, force: true }));

/** The colour a page shows for a picture file or a video's first frame. */
function shown(file: string, matrix: 'bt601' | 'bt709'): Rgb {
	const { stdout, stderr } = spawnSync(
		process.env.FFMPEG_PATH || 'ffmpeg',
		[
			...['-v', 'error', '-i', file, '-frames:v', '1'],
			...['-vf', `scale=in_color_matrix=${matrix},format=rgb24,crop=1:1:32:32`],
			...['-f', 'rawvideo', '-']
		],
		{ maxBuffer: 1 << 20 }
	);
	if (stdout.length !== 3) throw new Error(String(stderr));
	return [...stdout] as Rgb;
}

/** A small video of one flat signal colour (0–1), converted with `matrix` and tagged `tags`. */
async function flat(name: string, rgb: Rgb, matrix: string, tags: string, codec: string[]) {
	const file = path.join(dir, name);
	const raw = path.join(dir, `${name}.rgb`);
	const pixel = Buffer.alloc(6);
	rgb.forEach((x, i) => pixel.writeUInt16LE(Math.round(x * 65535), i * 2));
	await fs.writeFile(raw, Buffer.concat(Array(64 * 64 * 3).fill(pixel)));
	const input = ['-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-s', '64x64', '-r', '25', '-i', raw];
	const range = codec[1] === 'yuvj420p' ? 'pc' : 'tv';
	const yuv = matrix === 'rgb' ? '' : `scale=out_color_matrix=${matrix}:out_range=${range},`;
	const vf = `${yuv}format=${codec[1]}${tags && `,setparams=${tags}`}`;
	await ffmpeg(['-y', ...input, '-vf', vf, '-c:v', codec[0], ...codec.slice(2), file]);
	return file;
}

/** `scale` tags the matrix it writes: this takes the tag off again. */
const UNTAGGED = 'colorspace=unknown';
const H264 = ['libx264', 'yuv420p', '-qp', '0'];
const FULL_RANGE = ['libx264', 'yuvj420p', '-qp', '0'];
const RGB = ['qtrle', 'rgb24'];
const HEVC = ['libx265', 'yuv420p10le', '-x265-params', 'lossless=1:log-level=error'];
const near = (a: Rgb, b: Rgb) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
/** ffmpeg 7 and 8 round a matrix change by up to 6; a wrong matrix is 25 off. */
const ROUNDING = 6;

async function plate(file: string, size?: { width: number; height: number }): Promise<Rgb> {
	const info = { ...(await probeVideo(file)), ...size };
	const out = `${file}.jpg`;
	const vf = plateColours(info, await hdrTable(dir, info));
	await ffmpeg(['-y', '-i', file, '-vf', vf, '-frames:v', '1', '-q:v', '2', out]);
	return shown(out, 'bt601');
}

async function proxy(file: string) {
	const info = await probeVideo(file);
	const out = `${file}.proxy.mp4`;
	const table = await hdrTable(dir, info);
	const frames = { matte: null, sizes: [], fps: 25, total: 2 };
	await ffmpeg(proxyArgs({ src: file, ...frames, size: [64, 64], info, table }, out));
	return { colour: shown(out, 'bt709'), tags: (await probeVideo(out)).colour };
}

describe('standard range footage', () => {
	const signal = GREEN.map((x) => x / 255) as Rgb;

	it.each([
		['bt709', 'colorspace=bt709'],
		['bt601', 'colorspace=smpte170m']
	])('gives a plate the colours of a %s video', async (matrix, tags) => {
		const file = await flat(`${matrix}.mp4`, signal, matrix, tags, H264);
		expect(near(await plate(file), GREEN)).toBeLessThanOrEqual(ROUNDING);
	});

	it('reads an untagged video as Chrome does: BT.709 from 720 lines on, BT.601 below', async () => {
		const hd = await flat('hd.mp4', signal, 'bt709', UNTAGGED, H264);
		expect((await probeVideo(hd)).colour).toEqual({});
		expect(near(await plate(hd, { width: 480, height: 854 }), GREEN)).toBeLessThanOrEqual(ROUNDING);
		const sd = await flat('sd.mp4', signal, 'bt601', UNTAGGED, H264);
		expect(near(await plate(sd, { width: 1080, height: 608 }), GREEN)).toBeLessThanOrEqual(
			ROUNDING
		);
	});

	it.each([
		['bt709', 'colorspace=bt709', H264],
		['bt601', 'colorspace=smpte170m', H264],
		['bt601', UNTAGGED, H264],
		['bt709', 'colorspace=bt709:range=pc', FULL_RANGE],
		['rgb', '', RGB]
	])(
		'gives a proxy the colours of a %s video tagged "%s", in BT.709',
		async (matrix, tags, codec) => {
			const file = await flat('proxied.mov', signal, matrix, tags, codec);
			expect(near(await plate(file), GREEN)).toBeLessThanOrEqual(ROUNDING);
			const made = await proxy(file);
			expect(near(made.colour, GREEN)).toBeLessThanOrEqual(ROUNDING);
			expect(made.tags).toEqual({ transfer: 'bt709', matrix: 'bt709' });
		}
	);
});

describe('HDR footage', () => {
	// What macOS (avconvert) makes of these signals. The formula is a fit: 1 % off on average over
	// the whole chart, up to 4.5 % for these.
	const MACOS: [HdrTransfer, Rgb, Rgb][] = [
		['arib-std-b67', [0.5, 0.5, 0.5], [0.38, 0.373, 0.376]],
		['arib-std-b67', [0.25, 0.25, 0.25], [0.208, 0.208, 0.208]],
		['arib-std-b67', [0.5625, 0.4375, 0.375], [0.467, 0.318, 0.267]],
		['arib-std-b67', [0.625, 0.5, 0.4375], [0.545, 0.345, 0.31]],
		['arib-std-b67', [0.3125, 0.5625, 0.3125], [0.0, 0.443, 0.212]],
		['arib-std-b67', [0.3125, 0.375, 0.625], [0.153, 0.29, 0.498]],
		['arib-std-b67', [0.75, 0.75, 0.6875], [0.604, 0.604, 0.533]],
		['smpte2084', [0.375, 0.375, 0.375], [0.404, 0.412, 0.412]],
		['smpte2084', [0.1875, 0.1875, 0.1875], [0.122, 0.145, 0.137]],
		['smpte2084', [0.4375, 0.3438, 0.2812], [0.62, 0.31, 0.208]],
		['smpte2084', [0.5, 0.375, 0.3438], [0.843, 0.345, 0.325]],
		['smpte2084', [0.25, 0.4375, 0.25], [0.0, 0.576, 0.094]],
		['smpte2084', [0.25, 0.2812, 0.5], [0.0, 0.247, 0.733]],
		['smpte2084', [0.5938, 0.5938, 0.5312], [0.937, 0.922, 0.663]]
	];

	it.each(MACOS)('tone maps %s %j as macOS does', (transfer, signal, expected) => {
		const made = hdrToSdr(transfer, signal);
		made.forEach((x, i) => expect(Math.abs(x - expected[i])).toBeLessThan(0.045));
	});

	it.each<HdrTransfer>(['arib-std-b67', 'smpte2084'])(
		'keeps black black and grey neutral, and brighter light brighter, in %s',
		(transfer) => {
			let last = -1;
			for (let i = 0; i <= 20; i++) {
				const [r, g, b] = hdrToSdr(transfer, [i / 20, i / 20, i / 20]);
				expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(0.002);
				expect(g).toBeGreaterThan(last - 1e-9);
				last = g;
			}
			expect(hdrToSdr(transfer, [0, 0, 0])).toEqual([0, 0, 0]);
			expect(last).toBeCloseTo(1);
		}
	);

	it('writes the table with red changing fastest', () => {
		const lines = hdrCube('arib-std-b67', 3).trim().split('\n');
		expect(lines).toHaveLength(1 + 27);
		expect(lines[0]).toBe('LUT_3D_SIZE 3');
		const red = hdrToSdr('arib-std-b67', [0.5, 0, 0]);
		expect(lines[2].split(' ').map(Number)).toEqual(red.map((x) => Number(x.toFixed(5))));
	});

	it.each<HdrTransfer>(['arib-std-b67', 'smpte2084'])(
		'gives plates and proxies of %s video the same picture, tagged BT.709',
		async (transfer) => {
			const signal: Rgb = [0.55, 0.45, 0.4];
			const tags = `colorspace=bt2020nc:color_primaries=bt2020:color_trc=${transfer}`;
			const file = await flat(`${transfer}.mp4`, signal, 'bt2020', tags, HEVC);
			expect(hdrTransfer(await probeVideo(file))).toBe(transfer);
			const expected = hdrToSdr(transfer, signal).map((x) => x * 255) as Rgb;
			expect(near(await plate(file), expected)).toBeLessThanOrEqual(4);
			const made = await proxy(file);
			expect(near(made.colour, expected)).toBeLessThanOrEqual(4);
			expect(made.tags).toEqual({ transfer: 'bt709', matrix: 'bt709' });
		}
	);

	it('makes the table once', async () => {
		const video = { width: 1, height: 1, colour: { transfer: 'arib-std-b67' } };
		const file = (await hdrTable(dir, video))!;
		const { mtimeMs } = await fs.stat(file);
		expect(await hdrTable(dir, video)).toBe(file);
		expect((await fs.stat(file)).mtimeMs).toBe(mtimeMs);
		expect((await fs.readdir(dir)).filter((name) => name.includes('.tmp-'))).toEqual([]);
	});
});

describe('colour tags', () => {
	it('leaves out what a stream does not say', () => {
		expect(sourceColour({})).toEqual({});
		expect(sourceColour({ color_transfer: 'unknown', color_space: 'bt709' })).toEqual({
			matrix: 'bt709'
		});
		expect(hdrTransfer({ width: 1920, height: 1080 })).toBeNull();
	});

	it('leaves a matrix the scale filter has no name for to the filter', () => {
		const video = { width: 1920, height: 1080, colour: { matrix: 'gbr' } };
		expect(plateColours(video, null)).toContain('in_color_matrix=auto');
	});
});
