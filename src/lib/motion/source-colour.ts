import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * How the colours of a footage video become the colours a page draws. A page is standard dynamic
 * range: its JPEG plates are read with the BT.601 matrix and its H.264 proxies with the one they
 * are tagged with, so every conversion here names its matrix. HDR footage (what iPhones record)
 * is tone mapped to BT.709 with a lookup table, which every ffmpeg build can apply.
 */

/** The colour tags of a video stream as ffprobe names them; left out when it has none. */
export type SourceColour = { transfer?: string; matrix?: string };

/** What of a probed video decides its colours. Probes made by older versions have no `colour`. */
export type ColouredVideo = { width: number; height: number; colour?: SourceColour };

export type HdrTransfer = 'arib-std-b67' | 'smpte2084';

/** The HDR curve of a video (HLG or PQ); null for standard dynamic range. */
export function hdrTransfer(video: ColouredVideo): HdrTransfer | null {
	const transfer = video.colour?.transfer;
	return transfer === 'arib-std-b67' || transfer === 'smpte2084' ? transfer : null;
}

/** The colour tags of an ffprobe stream. */
export function sourceColour(stream: {
	color_transfer?: string;
	color_space?: string;
}): SourceColour {
	const named = (tag?: string) => (tag && tag !== 'unknown' ? tag : undefined);
	const transfer = named(stream.color_transfer);
	const matrix = named(stream.color_space);
	return { ...(transfer ? { transfer } : {}), ...(matrix ? { matrix } : {}) };
}

/** ffprobe's matrix names as the scale filter has them; the filter works out any other. */
const SCALE_MATRIX: Record<string, string> = {
	bt709: 'bt709',
	smpte170m: 'bt601',
	bt470bg: 'bt601',
	bt2020nc: 'bt2020'
};

/** Players read an untagged video as BT.709 from HD on, and as BT.601 below. */
const isHd = ({ width, height }: ColouredVideo) =>
	Math.max(width, height) >= 1280 || Math.min(width, height) > 576;

function sourceMatrix(video: ColouredVideo): string {
	const matrix = video.colour?.matrix;
	if (matrix) return SCALE_MATRIX[matrix] ?? 'auto';
	if (hdrTransfer(video)) return 'bt2020';
	return isHd(video) ? 'bt709' : 'bt601';
}

// ---------------------------------------------------------------- HDR

type Rgb = [number, number, number];

const clamp = (x: number) => Math.min(1, Math.max(0, x));

/** Luminance of linear BT.2020 light. */
const luminance = ([r, g, b]: Rgb) => 0.2627 * r + 0.678 * g + 0.0593 * b;

/** Linear BT.2020 light in BT.709 primaries. */
const toBt709 = ([r, g, b]: Rgb): Rgb => [
	1.6605 * r - 0.5876 * g - 0.0728 * b,
	-0.1246 * r + 1.1329 * g - 0.0083 * b,
	-0.0182 * r - 0.1006 * g + 1.1187 * b
];

const scaled = (light: Rgb, by: number) => light.map((x) => x * by) as Rgb;

/** Scene light of an HLG signal (ARIB STD-B67), 0–1. */
const hlgLight = (e: number) =>
	e <= 0.5 ? (e * e) / 3 : (Math.exp((e - 0.55991073) / 0.17883277) + 0.28466892) / 12;

/** Display light of a PQ signal (SMPTE ST 2084), in nits. */
function pqLight(e: number): number {
	const p = e ** (1 / 78.84375);
	return 10000 * (Math.max(p - 0.8359375, 0) / (18.8515625 - 18.6875 * p)) ** (1 / 0.1593017578125);
}

/**
 * The BT.709 picture of an HDR colour, all values 0–1. The curves are the known shapes (the HLG
 * system gamma, an extended Reinhard shoulder for PQ) with their numbers fitted to a colour chart
 * converted by macOS, so a phone's video looks here as it does when the phone or a Mac shares it
 * in standard range: within about 1 % on average.
 */
export function hdrToSdr(transfer: HdrTransfer, signal: Rgb): Rgb {
	if (transfer === 'arib-std-b67') {
		const scene = signal.map(hlgLight) as Rgb;
		const y = luminance(scene);
		const display = scaled(scene, y > 0 ? 1.011 * y ** (0.8875 - 1) : 0);
		return toBt709(display).map((x) => clamp(Math.max(x, 0) ** (1 / 2.1423))) as Rgb;
	}
	const light = signal.map((e) => pqLight(e) / 148.05) as Rgb;
	const y = Math.max(luminance(light), 1e-9);
	const white = 1.817;
	const toned = Math.min(1, (y * (1 + y / white ** 2)) / (1 + y)) ** 1.1;
	return toBt709(scaled(light, toned / y)).map((x) => clamp(Math.max(x, 0) ** (1 / 2.366))) as Rgb;
}

/** Points a side of the table: PQ bends harder and needs more for the same error. */
const CUBE_SIZE: Record<HdrTransfer, number> = { 'arib-std-b67': 33, smpte2084: 65 };

/** `hdrToSdr` as a .cube table (red changes fastest). */
export function hdrCube(transfer: HdrTransfer, size = CUBE_SIZE[transfer]): string {
	const lines = [`LUT_3D_SIZE ${size}`];
	const at = (i: number) => i / (size - 1);
	for (let b = 0; b < size; b++)
		for (let g = 0; g < size; g++)
			for (let r = 0; r < size; r++)
				lines.push(
					hdrToSdr(transfer, [at(r), at(g), at(b)])
						.map((x) => x.toFixed(5))
						.join(' ')
				);
	return lines.join('\n') + '\n';
}

/** Raise it when `hdrToSdr` changes, so a kept table is made again. */
const CUBE_VERSION = 1;

/**
 * The lookup table a video needs, written into `dir` once and kept there; null for a video in
 * standard range.
 */
export async function hdrTable(dir: string, video: ColouredVideo): Promise<string | null> {
	const transfer = hdrTransfer(video);
	if (!transfer) return null;
	const file = path.join(dir, `${transfer}-to-sdr-${CUBE_VERSION}.cube`);
	if (existsSync(file)) return file;
	await fs.mkdir(dir, { recursive: true });
	const tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
	await fs.writeFile(tmp, hdrCube(transfer));
	await fs.rename(tmp, file);
	return file;
}

// ---------------------------------------------------------------- filters

/** A file name as a filter option: escaped for the option, then for the filter graph. */
const filterPath = (file: string) => file.replace(/[\\':]/g, '\\$&').replace(/[\\'[\],;]/g, '\\$&');

const toneMap = (video: ColouredVideo, table: string, scale: string) =>
	`scale=${scale}in_color_matrix=${sourceMatrix(video)},format=gbrp12le,` +
	`lut3d=file=${filterPath(table)}:interp=tetrahedral`;

/**
 * Filters that turn decoded frames into what a JPEG plate holds: full range BT.601, the only
 * reading a JPEG has. Without them ffmpeg keeps the video's own BT.709 values and every plate
 * shows shifted colours (greens and skin tones most). `table`: see `hdrTable`.
 */
export function plateColours(video: ColouredVideo, table: string | null): string {
	const jpeg = 'out_color_matrix=bt601:out_range=pc,format=yuvj420p';
	return table
		? `${toneMap(video, table, '')},scale=${jpeg}`
		: `scale=in_color_matrix=${sourceMatrix(video)}:${jpeg}`;
}

const TAG_BT709 = 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709';

/**
 * Filters that scale frames to a proxy's `width`×`height` (limited range YUV) with the colours a
 * page shows. The video's own matrix is kept with its tags; HDR becomes BT.709; an untagged HD
 * video is tagged, as a page would read its small proxy as BT.601.
 */
export function proxyColours(
	video: ColouredVideo,
	table: string | null,
	[width, height]: [number, number]
): string {
	const size = `${width}:${height}:flags=bicubic`;
	if (table)
		return (
			`${toneMap(video, table, `${size}:`)},` +
			`scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,${TAG_BT709}:range=tv`
		);
	const untagged = !video.colour?.matrix && isHd(video);
	return `scale=${size},format=yuv420p${untagged ? `,${TAG_BT709}` : ''}`;
}
