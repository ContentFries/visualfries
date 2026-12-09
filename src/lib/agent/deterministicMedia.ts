import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SceneShape, type Scene } from '../schemas/scene/index.js';
import { mediaFrameIndexAtSceneTime, shownSceneTimes } from './sceneTime.js';

export type LocalDeterministicMediaStrategy = 'predecoded-image-sequence';
export type LocalDeterministicFrameExtension = 'jpg' | 'png';

export type LocalDeterministicMediaComponent = {
	component: Scene['layers'][number]['components'][number];
	id: string;
	type: 'VIDEO' | 'GIF';
	sourceUrl: string;
	sourceStartAt: number;
	sourceEndAt?: number;
	timelineStartAt: number;
	timelineEndAt: number;
};

export type LocalDeterministicActiveWindow = {
	activeStartFrame: number;
	activeEndFrame: number;
	activeStartSec: number;
	activeEndSec: number;
	sourceStartSec: number;
};

export type LocalPredecodedExtractionPlan = {
	sourceStartSec: number;
	extractFrameCount: number;
	outputFrameCount: number;
	sourceEndLimited: boolean;
};

export type LocalDeterministicFrameManifest = Record<string, Record<string, string>>;

export type PrepareLocalDeterministicMediaInput = {
	scene: unknown;
	workDir: string;
	/** The frame window of the render. Only read when `renderTimes` is not given. */
	fromFrame: number;
	toFrame: number;
	/**
	 * Scene times the page seeks to and draws a frame at. Default: every frame of the window,
	 * at the frame rate of the scene.
	 */
	renderTimes?: number[];
	publicBasePath?: string;
	frameExtension?: LocalDeterministicFrameExtension;
	jpegQualityScale?: number;
	strict?: boolean;
	diagnostics?: boolean;
	/** Scene times the page seeks to without drawing a frame (frames to explain). */
	seekTimes?: number[];
	/** Limit for one ffmpeg extraction in ms; 0 switches it off. Default 600000. */
	extractionTimeoutMs?: number;
};

export const DEFAULT_EXTRACTION_TIMEOUT_MS = 600_000;

export type PrepareLocalDeterministicMediaResult = {
	preparedScene: Scene;
	payload: {
		strategy: 'visualfries-provider-predecoded';
		frameManifest: LocalDeterministicFrameManifest;
		diagnosticsEnabled: boolean;
		mediaDeterministicStrict: boolean;
	};
	media: Array<{
		componentId: string;
		type: 'VIDEO' | 'GIF';
		sourceUrl: string;
		framesPrepared: number;
	}>;
	assetsRoot: string;
	strategyUsed: LocalDeterministicMediaStrategy;
};

const cloneScene = (scene: Scene): Scene => JSON.parse(JSON.stringify(scene)) as Scene;

const normalizeUrl = (value: string): string => {
	try {
		const parsed = new URL(value);
		parsed.search = '';
		parsed.hash = '';
		return parsed.toString();
	} catch {
		return value;
	}
};

const safeFilePart = (value: string): string => value.replace(/[^a-zA-Z0-9._-]/g, '_');

export const normalizeDeterministicPublicBasePath = (value: string): string => {
	const normalized = value.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
	const segments = normalized.split('/').filter(Boolean);
	if (segments.length === 0 || segments.some((segment) => segment === '.' || segment === '..')) {
		throw new Error('publicBasePath must be a relative URL path without "." or ".." segments.');
	}
	return `/${segments.join('/')}`;
};

const resolveSafeAssetRoot = (workDir: string, publicBasePath: string): string => {
	const root = path.resolve(workDir);
	const target = path.resolve(root, publicBasePath.slice(1));
	const relative = path.relative(root, target);
	if (relative.startsWith('..') || path.isAbsolute(relative)) {
		throw new Error('publicBasePath must resolve inside workDir.');
	}
	return target;
};

const toInputPath = (sourceUrl: string): string => {
	if (sourceUrl.startsWith('file://')) return fileURLToPath(sourceUrl);
	return sourceUrl;
};

const sourceForComponent = (
	scene: Scene,
	component: Scene['layers'][number]['components'][number]
): string | undefined => {
	if (!('source' in component)) return undefined;
	const directUrl = component.source?.url ?? component.source?.streamUrl;
	if (directUrl) return directUrl;
	const assetId = component.source?.assetId;
	return assetId ? scene.assets.find((asset) => asset.id === assetId)?.url : undefined;
};

export function collectLocalDeterministicMediaComponents(
	input: unknown
): LocalDeterministicMediaComponent[] {
	const scene = SceneShape.parse(input);
	const media: LocalDeterministicMediaComponent[] = [];

	for (const layer of scene.layers ?? []) {
		if (!layer || layer.muted) continue;
		for (const component of layer.components ?? []) {
			if (!component || component.visible === false) continue;
			if (component.type !== 'VIDEO' && component.type !== 'GIF') continue;

			const sourceUrl = sourceForComponent(scene, component);
			if (!sourceUrl) continue;

			media.push({
				component,
				id: component.id || crypto.randomUUID(),
				type: component.type,
				sourceUrl,
				sourceStartAt: 'source' in component ? (component.source?.startAt ?? 0) : 0,
				sourceEndAt:
					'source' in component && typeof component.source?.endAt === 'number'
						? component.source.endAt
						: undefined,
				timelineStartAt: component.timeline?.startAt ?? 0,
				timelineEndAt: component.timeline?.endAt ?? scene.settings.duration
			});
		}
	}

	return media;
}

export function resolveLocalDeterministicActiveWindow(
	component: LocalDeterministicMediaComponent,
	fromFrame: number,
	toFrame: number,
	fps: number
): LocalDeterministicActiveWindow | null {
	const frameBoundaryEpsilon = 1e-6;
	const chunkStartSec = fromFrame / fps;
	const chunkEndSec = toFrame / fps;
	const activeStartSec = Math.max(chunkStartSec, component.timelineStartAt);
	const activeEndSec = Math.min(chunkEndSec, component.timelineEndAt);
	if (activeEndSec <= activeStartSec) return null;

	const activeStartFrame = Math.max(
		fromFrame,
		Math.ceil(activeStartSec * fps - frameBoundaryEpsilon)
	);
	const activeEndFrame = Math.min(toFrame, Math.ceil(activeEndSec * fps - frameBoundaryEpsilon));
	if (activeEndFrame <= activeStartFrame) return null;

	return {
		activeStartSec,
		activeEndSec,
		activeStartFrame,
		activeEndFrame,
		sourceStartSec: component.sourceStartAt + (activeStartFrame / fps - component.timelineStartAt)
	};
}

export function toLocalDeterministicFrameIndex(
	component: LocalDeterministicMediaComponent,
	sceneFrameIndex: number,
	fps: number
): number {
	const timelineStartInFrames = component.timelineStartAt * fps;
	const sourceStartInFrames = component.sourceStartAt * fps;
	return Math.max(0, Math.round(sourceStartInFrames + sceneFrameIndex - timelineStartInFrames));
}

export function resolveLocalPredecodedExtractionPlan(
	sourceStartSec: number,
	sourceEndSec: number | undefined,
	expectedFrameCount: number,
	fps: number
): LocalPredecodedExtractionPlan {
	const outputFrameCount = Math.max(0, Math.floor(expectedFrameCount));
	if (outputFrameCount <= 0) {
		return { sourceStartSec, extractFrameCount: 0, outputFrameCount: 0, sourceEndLimited: false };
	}

	if (
		typeof sourceEndSec !== 'number' ||
		!Number.isFinite(sourceEndSec) ||
		sourceEndSec <= sourceStartSec
	) {
		if (typeof sourceEndSec === 'number' && sourceEndSec <= sourceStartSec) {
			return {
				// The last frame before the source end, on the frame grid like every run.
				sourceStartSec: Math.max(0, Math.ceil(sourceEndSec * fps - 1e-6) - 1) / fps,
				extractFrameCount: 1,
				outputFrameCount,
				sourceEndLimited: true
			};
		}
		return {
			sourceStartSec,
			extractFrameCount: outputFrameCount,
			outputFrameCount,
			sourceEndLimited: false
		};
	}

	const availableFrames = Math.max(1, Math.ceil((sourceEndSec - sourceStartSec) * fps - 1e-6));
	return {
		sourceStartSec,
		extractFrameCount: Math.min(outputFrameCount, availableFrames),
		outputFrameCount,
		sourceEndLimited: availableFrames < outputFrameCount
	};
}

// ffmpeg reads the source before the page loads, so nothing else bounds it: a source that
// never answers would hang the render. ffmpeg prints nothing while it seeks, so the limit is
// on the whole call, not on silence. It resolves with the first match of each of `find` among
// the lines of ffmpeg's log, wherever they come in it.
const runFfmpeg = async (
	args: string[],
	input: { label: string; timeoutMs: number; find?: RegExp[] }
): Promise<(RegExpExecArray | undefined)[]> => {
	const ffmpegPath = process.env.FFMPEG_PATH || 'ffmpeg';
	const tag = `[visualfries deterministic media][${input.label}]`;
	const find = input.find ?? [];
	const found: (RegExpExecArray | undefined)[] = find.map(() => undefined);
	let partLine = '';
	const scan = (text: string) => {
		const lines = (partLine + text).split(/[\r\n]/);
		partLine = (lines.pop() ?? '').slice(-4000);
		for (const line of lines) {
			// eslint-disable-next-line no-control-regex
			const plain = line.replace(/\u001b\[[\d;]*m/g, '');
			find.forEach((pattern, index) => {
				found[index] ??= pattern.exec(plain) ?? undefined;
			});
		}
	};
	return new Promise<(RegExpExecArray | undefined)[]>((resolve, reject) => {
		const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
		let stderr = '';
		let timedOut = false;
		const timer =
			input.timeoutMs > 0
				? setTimeout(() => {
						timedOut = true;
						child.kill('SIGKILL');
					}, input.timeoutMs)
				: undefined;
		child.stderr?.on('data', (chunk) => {
			const text = String(chunk);
			if (find.length > 0) scan(text);
			stderr = (stderr + text).slice(-4000);
		});
		child.on('error', (error) => {
			clearTimeout(timer);
			reject(error);
		});
		child.on('close', (code) => {
			clearTimeout(timer);
			if (code === 0) {
				scan('\n');
				return resolve(found);
			}
			reject(
				new Error(
					timedOut
						? `${tag} ffmpeg timed out: no result for ${input.timeoutMs} ms.`
						: `${tag} ffmpeg exited ${code}. ${stderr}`
				)
			);
		});
	});
};

const listFrameFiles = async (
	dir: string,
	extension: LocalDeterministicFrameExtension
): Promise<string[]> => {
	const files = (await fs.readdir(dir))
		.filter((file) => file.toLowerCase().endsWith(`.${extension}`))
		.sort(
			(a, b) =>
				Number(path.basename(a, `.${extension}`)) - Number(path.basename(b, `.${extension}`))
		)
		.map((file) => path.join(dir, file));
	return files;
};

// How far before a run's first frame its seek aims, tried in order. A fast seek with
// `-noaccurate_seek` lands on a key picture at or before the seek time in most files, and the
// run passes on every picture from there, however long before its first frame the picture it
// holds there began. Some land later than asked (on the key picture after a stretch with no
// pictures, or with B-frames); such a run is tried again from further back, and at last from
// the start of the source.
const SEEK_MARGINS_SEC = [2, 10, 60];

// The containers whose timestamps a seek can trust. Any other source (MPEG-TS, MPEG-PS, HLS,
// FLV, GIF...) may jump in time, which ffmpeg evens out only when it reads the source from its
// start, as a render of the whole clip does, so a run reads it from there too.
const SEEKABLE_FORMATS = /^(mov,mp4,m4a,3gp,3g2,mj2|matroska,webm)$/;

// Seeks are whole seconds: a run read from second S counts source time t as t - S, so with the
// whole number of frames per second a scene has, every picture falls on the frame it falls on
// in a run from the start.
const seekSecondsToTry = (firstFrame: number, fps: number): number[] => {
	const seconds = SEEK_MARGINS_SEC.map((margin) =>
		Math.max(0, Math.floor(firstFrame / fps - margin))
	);
	return [...new Set([...seconds, 0])];
};

const frameQualityArgs = (extension: LocalDeterministicFrameExtension, jpegQualityScale: number) =>
	extension === 'jpg'
		? ['-q:v', String(jpegQualityScale), '-pix_fmt', 'yuvj420p']
		: ['-compression_level', '3'];

type FrameSequenceOptions = {
	inputPath: string;
	outputDir: string;
	/** On the frame grid: the time of the run's first frame index. */
	sourceStartSec: number;
	expectedFrameCount: number;
	fps: number;
	extension: LocalDeterministicFrameExtension;
	jpegQualityScale: number;
	label: string;
	timeoutMs: number;
};

/** The first picture a run decoded: its timestamp in the time base the filters got it in. */
type FirstPicture = { pts: bigint; timeBaseNum: bigint; timeBaseDen: bigint };

const SHOWINFO = String.raw`^\[Parsed_showinfo_\d+ @ 0x[\da-f]+\] `;
const SHOWINFO_TIME_BASE = new RegExp(`${SHOWINFO}config in time_base: (\\d+)/(\\d+)`);
const SHOWINFO_FIRST_PICTURE = new RegExp(`${SHOWINFO}n:\\s*0 pts:\\s*(-?\\d+) `);

// One ffmpeg run from second `seekSec`. The fps filter puts every picture on the frame it rounds
// to, as in a run from the start of the source: `start_time=0` keeps its grid on the seek
// second, and it fills the frames before the first picture it gets with that one.
// `eof_action=pass` gives the last picture of a source the frame it rounds to.
// - `sequence`: file n is the picture of the run's n-th frame; the trim drops the frames before
//   the run's first.
// - `held`: file 1 is the last frame the source has, the one a render of the whole clip holds
//   past the end of the source.
// `-reinit_filter 0` keeps the filters, and so the frame count of the fps filter, through a
// change of picture size or pixel format in the source; the scale gives every picture the size
// of the first, with square pixels. A second branch logs the first picture, to tell where the
// seek landed.
const readRun = async (
	options: FrameSequenceOptions,
	seekSec: number,
	mode: 'sequence' | 'held'
): Promise<{ frames: string[]; firstPicture?: FirstPicture }> => {
	await fs.rm(options.outputDir, { recursive: true, force: true });
	await fs.mkdir(options.outputDir, { recursive: true });
	const firstFrame = Math.round(options.sourceStartSec * options.fps) - seekSec * options.fps;
	const grid = `fps=${options.fps}:round=near:start_time=0:eof_action=pass`;
	const output =
		mode === 'sequence'
			? [
					'-frames:v',
					String(options.expectedFrameCount),
					'-start_number',
					'1',
					...frameQualityArgs(options.extension, options.jpegQualityScale),
					path.join(options.outputDir, `%d.${options.extension}`)
				]
			: [
					'-update',
					'1',
					...frameQualityArgs(options.extension, options.jpegQualityScale),
					path.join(options.outputDir, `1.${options.extension}`)
				];
	const [timeBase, firstPicture] = await runFfmpeg(
		[
			'-y',
			'-nostats',
			'-loglevel',
			'info',
			...(seekSec > 0 ? ['-noaccurate_seek', '-ss', String(seekSec)] : []),
			'-reinit_filter',
			'0',
			'-i',
			options.inputPath,
			'-vf',
			`scale=iw:ih,setsar=1,split[run][probe];[probe]trim=end_frame=1,showinfo,nullsink;[run]${
				mode === 'sequence' ? `${grid},trim=start_frame=${firstFrame}` : grid
			}`,
			'-fps_mode',
			'passthrough',
			...output
		],
		{
			label: mode === 'sequence' ? options.label : `${options.label}:held-picture`,
			timeoutMs: options.timeoutMs,
			find: [SHOWINFO_TIME_BASE, SHOWINFO_FIRST_PICTURE]
		}
	);
	return {
		frames: await listFrameFiles(options.outputDir, options.extension),
		firstPicture:
			timeBase && firstPicture
				? {
						pts: BigInt(firstPicture[1]),
						timeBaseNum: BigInt(timeBase[1]),
						timeBaseDen: BigInt(timeBase[2])
					}
				: undefined
	};
};

// The demuxer ffmpeg opens the source with, as its log names it, without decoding a picture.
const sourceFormat = async (options: FrameSequenceOptions): Promise<string | undefined> => {
	const [input] = await runFfmpeg(
		['-nostats', '-loglevel', 'info', '-i', options.inputPath, '-frames:v', '0', '-f', 'null', '-'],
		{
			label: `${options.label}:format`,
			timeoutMs: options.timeoutMs,
			find: [/^Input #0, (.+?), from /]
		}
	);
	return input?.[1];
};

// Whether a run from second `seekSec` got the picture its first frame holds: its first picture
// rounds to that frame or one before it (a tie rounds to the later frame). The arithmetic is on
// the integer timestamp. A seek second that is no whole number of time base ticks moves every
// timestamp off the one a run from the start gets, so such a run does not count.
const landedInTime = (
	picture: FirstPicture | undefined,
	seekSec: number,
	firstFrame: number,
	fps: number
): boolean => {
	if (!picture || picture.timeBaseNum <= 0n || picture.timeBaseDen <= 0n) return false;
	if ((BigInt(seekSec) * picture.timeBaseDen) % picture.timeBaseNum !== 0n) return false;
	const runFirstFrame = BigInt(firstFrame - seekSec * fps);
	return (
		2n * picture.pts * picture.timeBaseNum * BigInt(fps) <
		(2n * runFirstFrame + 1n) * picture.timeBaseDen
	);
};

// The run's frames, read from the latest seek that lands no later than the picture its first
// frame holds. A run that starts after the last picture of the source gets no frame from the fps
// filter, while a render of the whole clip holds that picture there. When a seek past the end
// gets no picture at all, the next try reads from the start.
const readFrames = async (options: FrameSequenceOptions): Promise<string[]> => {
	const firstFrame = Math.round(options.sourceStartSec * options.fps);
	let seeks = seekSecondsToTry(firstFrame, options.fps);
	if (seeks[0] > 0) {
		const format = await sourceFormat(options);
		if (!format || !SEEKABLE_FORMATS.test(format)) seeks = [0];
	}
	for (let i = 0; i < seeks.length; i += 1) {
		const seekSec = seeks[i];
		const run = await readRun(options, seekSec, 'sequence');
		if (seekSec > 0 && !landedInTime(run.firstPicture, seekSec, firstFrame, options.fps)) continue;
		if (run.frames.length > 0) return run.frames;
		const held = await readRun(options, seekSec, 'held');
		if (held.frames.length > 0 || seekSec === 0) return held.frames;
		i = seeks.length - 2;
	}
	return [];
};

const padTrailingFrames = async (
	outputDir: string,
	extension: LocalDeterministicFrameExtension,
	frames: string[],
	expectedFrameCount: number
): Promise<string[]> => {
	if (
		frames.length === expectedFrameCount ||
		frames.length === 0 ||
		frames.length > expectedFrameCount
	) {
		return frames;
	}
	const lastFrame = frames[frames.length - 1];
	for (let index = frames.length + 1; index <= expectedFrameCount; index += 1) {
		await fs.copyFile(lastFrame, path.join(outputDir, `${index}.${extension}`));
	}
	return listFrameFiles(outputDir, extension);
};

const assignBoundaryFrames = (
	manifest: LocalDeterministicFrameManifest,
	componentId: string,
	frameIndex: number,
	frameUrl: string,
	radius = 2
): void => {
	manifest[componentId] = manifest[componentId] ?? {};
	for (let index = Math.max(0, frameIndex - radius); index <= frameIndex + radius; index += 1) {
		manifest[componentId][String(index)] ??= frameUrl;
	}
};

type FrameExtractionContext = {
	fps: number;
	frameExtension: LocalDeterministicFrameExtension;
	jpegQualityScale: number;
	predecodedRoot: string;
	publicBasePath: string;
	timeoutMs: number;
};

type MediaFramesTarget = {
	media: LocalDeterministicMediaComponent;
	/** The component's own folder below `predecoded`. */
	folder: string;
};

// Ids differ in characters a file name cannot hold (`clip/a`, `clip_a`), or only in case on a
// file system that ignores it. The position in the scene makes every folder its own, so a
// long id can be cut to fit the 255 bytes of a file name.
const componentFolder = (media: LocalDeterministicMediaComponent, position: number): string =>
	`${position}-${safeFilePart(media.id).slice(0, 80)}`;

const resolveSourceInput = (media: LocalDeterministicMediaComponent): string => {
	const sourceInput = toInputPath(media.sourceUrl);
	if (!/^https?:\/\//.test(sourceInput) && !existsSync(sourceInput)) {
		throw new Error(`VisualFries deterministic media source does not exist: ${media.sourceUrl}`);
	}
	return sourceInput;
};

const extractComponentFrames = async (
	target: MediaFramesTarget,
	context: FrameExtractionContext,
	plan: LocalPredecodedExtractionPlan
): Promise<{ outputDir: string; frames: string[] }> => {
	const outputDir = path.join(context.predecodedRoot, target.folder);
	await fs.rm(outputDir, { recursive: true, force: true });
	await fs.mkdir(outputDir, { recursive: true });
	const options: FrameSequenceOptions = {
		inputPath: resolveSourceInput(target.media),
		outputDir,
		sourceStartSec: plan.sourceStartSec,
		expectedFrameCount: plan.extractFrameCount,
		fps: context.fps,
		extension: context.frameExtension,
		jpegQualityScale: context.jpegQualityScale,
		label: target.media.id,
		timeoutMs: context.timeoutMs
	};
	return { outputDir, frames: await readFrames(options) };
};

// The frame indices the page asks a component for at the given scene times, by the arithmetic
// of the runtime itself.
const frameIndicesAt = (
	media: LocalDeterministicMediaComponent,
	sceneTimes: number[],
	settings: Scene['settings']
): number[] =>
	sceneTimes.flatMap((time) => mediaFrameIndexAtSceneTime(media, time, settings) ?? []);

/** One ffmpeg run: file 1 is the picture of frame index `firstIndex`, and so on. */
type FrameRun = { folder: string; firstIndex: number; frameCount: number; sourceStartSec: number };

const runHolds = (run: FrameRun, frameIndex: number): boolean =>
	frameIndex >= run.firstIndex && frameIndex < run.firstIndex + run.frameCount;

/** The file of a frame index in a run; the run's first file for an index it does not hold. */
const frameUrlIn = (context: FrameExtractionContext, run: FrameRun, frameIndex: number): string => {
	const fileNumber = runHolds(run, frameIndex) ? frameIndex - run.firstIndex + 1 : 1;
	return `${context.publicBasePath}/predecoded/${run.folder}/${fileNumber}.${context.frameExtension}`;
};

// Where a run starts in the source: on the frame of its first index. The page asks for frame
// index i at source time i / fps (mediaFrameIndexAtSceneTime), so every run seeks on that grid.
// A seek between two frames drops the source frame just before it, and the fps filter fills
// the run's first file with the next one: a chunk would then start on another picture than a
// render of the whole scene has there, and repeat it on its second frame.
const sourceTimeOfFrameIndex = (frameIndex: number, fps: number): number =>
	Math.max(0, frameIndex / fps);

const extractRun = async (
	media: LocalDeterministicMediaComponent,
	context: FrameExtractionContext,
	run: FrameRun
): Promise<FrameRun> => {
	const extracted = await extractComponentFrames(
		{ media, folder: run.folder },
		context,
		resolveLocalPredecodedExtractionPlan(
			run.sourceStartSec,
			media.sourceEndAt,
			run.frameCount,
			context.fps
		)
	);
	const frames = await padTrailingFrames(
		extracted.outputDir,
		context.frameExtension,
		extracted.frames,
		run.frameCount
	);
	if (frames.length < run.frameCount) {
		throw new Error(
			`VisualFries deterministic media missing frames for ${media.id}: expected ${run.frameCount}, got ${frames.length}`
		);
	}
	return run;
};

// The component's frames in the frame window, keyed as they have always been: the frames of
// the window under toLocalDeterministicFrameIndex, and the first and the last file also under
// the two indices around them. The page's own index can lie one frame off these keys (it puts
// the two starts on their frames one by one); a frame it draws there gets its own run.
const windowRun = (
	media: LocalDeterministicMediaComponent,
	window: LocalDeterministicActiveWindow,
	folder: string,
	fps: number
): FrameRun => {
	const firstIndex = toLocalDeterministicFrameIndex(media, window.activeStartFrame, fps);
	return {
		folder,
		firstIndex,
		frameCount: window.activeEndFrame - window.activeStartFrame,
		sourceStartSec: sourceTimeOfFrameIndex(firstIndex, fps)
	};
};

const assignWindowFrames = (
	manifest: LocalDeterministicFrameManifest,
	media: LocalDeterministicMediaComponent,
	context: FrameExtractionContext,
	run: FrameRun
): void => {
	const lastIndex = run.firstIndex + run.frameCount - 1;
	assignBoundaryFrames(
		manifest,
		media.id,
		Math.round(media.sourceStartAt * context.fps),
		frameUrlIn(context, run, run.firstIndex)
	);
	for (let index = run.firstIndex; index <= lastIndex; index += 1) {
		manifest[media.id][String(index)] = frameUrlIn(context, run, index);
	}
	assignBoundaryFrames(manifest, media.id, lastIndex, frameUrlIn(context, run, lastIndex));
};

// Runs for the drawn frames no run holds. Frames up to a second apart share a run, which
// extracts the frames between them too; farther ones get runs of their own.
const runsForMissingFrames = (missing: number[], folder: string, fps: number): FrameRun[] => {
	const sorted = [...new Set(missing)].sort((a, b) => a - b);
	const groups: number[][] = [];
	for (const frameIndex of sorted) {
		const group = groups[groups.length - 1];
		if (group && frameIndex - group[group.length - 1] <= fps) group.push(frameIndex);
		else groups.push([frameIndex]);
	}
	return groups.map((group, position) => ({
		folder: position === 0 ? folder : `${folder}-${position + 1}`,
		firstIndex: group[0],
		frameCount: group[group.length - 1] - group[0] + 1,
		sourceStartSec: sourceTimeOfFrameIndex(group[0], fps)
	}));
};

// Prepares the frames of one component and returns how many it extracted for drawn frames.
//
// 1. The component's frames in the frame window, as always (windowRun).
// 2. The frames the page asks for, by the arithmetic of the runtime, that no run holds.
//    A drawn frame gets its picture from a second run, also where the slack around the window
//    keyed it already. A frame the page only looks at keeps a file it has, and otherwise takes
//    one from a run that holds it, or the first file.
//
// A component the page never shows gets no extraction, and its source is not even looked at.
const prepareMediaFrames = async (
	target: MediaFramesTarget,
	context: FrameExtractionContext,
	manifest: LocalDeterministicFrameManifest,
	asked: { rendered: number[]; other: number[]; window: LocalDeterministicActiveWindow | null }
): Promise<number> => {
	const { media, folder } = target;
	const askedFrames = [...asked.rendered, ...asked.other];
	if (askedFrames.length === 0) return 0;
	const frames = (manifest[media.id] ??= {});
	const runs: FrameRun[] = [];

	if (asked.window && asked.rendered.length) {
		runs.push(
			await extractRun(media, context, windowRun(media, asked.window, folder, context.fps))
		);
		assignWindowFrames(manifest, media, context, runs[0]);
	}
	const heldBy = (frameIndex: number) => runs.find((run) => runHolds(run, frameIndex));
	const missing = runsForMissingFrames(
		asked.rendered.filter((frameIndex) => !heldBy(frameIndex)),
		runs.length ? `${folder}-outside` : folder,
		context.fps
	);
	for (const run of missing) runs.push(await extractRun(media, context, run));
	const framesPrepared = runs.reduce((sum, run) => sum + run.frameCount, 0);
	if (runs.length === 0) {
		// Only looked at, never drawn: the first picture of the clip stands for all of it.
		const firstIndex = Math.round(media.sourceStartAt * context.fps);
		const sourceStartSec = sourceTimeOfFrameIndex(firstIndex, context.fps);
		runs.push(
			await extractRun(media, context, { folder, firstIndex, frameCount: 1, sourceStartSec })
		);
	}

	// A drawn frame shows its own picture, also where the slack around the window gave its key
	// a neighbour's file.
	for (const frameIndex of asked.rendered) {
		frames[String(frameIndex)] = frameUrlIn(context, heldBy(frameIndex) ?? runs[0], frameIndex);
	}
	for (const frameIndex of asked.other) {
		frames[String(frameIndex)] ??= frameUrlIn(context, heldBy(frameIndex) ?? runs[0], frameIndex);
	}
	return framesPrepared;
};

// Every frame of the window, at the frame rate of the scene. Seeks past the end of the scene
// all land on its last frame, so one of them stands for the rest.
const windowRenderTimes = (
	window: { fromFrame: number; toFrame: number },
	settings: Scene['settings']
): number[] => {
	const sceneEndFrame = Math.ceil(settings.duration * settings.fps);
	const toFrame = Math.min(window.toFrame, Math.max(window.fromFrame, sceneEndFrame) + 1);
	return Array.from(
		{ length: Math.max(0, toFrame - window.fromFrame) },
		(_, index) => (window.fromFrame + index) / settings.fps
	);
};

export async function prepareLocalDeterministicMedia(
	input: PrepareLocalDeterministicMediaInput
): Promise<PrepareLocalDeterministicMediaResult> {
	const scene = cloneScene(SceneShape.parse(input.scene));
	const fps = scene.settings.fps || 30;
	const publicBasePath = normalizeDeterministicPublicBasePath(
		input.publicBasePath ?? '/deterministic-media'
	);
	const assetsRoot = resolveSafeAssetRoot(input.workDir, publicBasePath);
	const context: FrameExtractionContext = {
		fps,
		frameExtension: input.frameExtension ?? 'jpg',
		jpegQualityScale: Math.max(1, Math.min(31, Math.floor(input.jpegQualityScale ?? 2))),
		predecodedRoot: path.join(assetsRoot, 'predecoded'),
		publicBasePath,
		timeoutMs: input.extractionTimeoutMs ?? DEFAULT_EXTRACTION_TIMEOUT_MS
	};
	await fs.mkdir(context.predecodedRoot, { recursive: true });

	const shown = shownSceneTimes({
		settings: scene.settings,
		renderTimes: input.renderTimes ?? windowRenderTimes(input, scene.settings),
		seekTimes: input.seekTimes
	});
	const frameManifest: LocalDeterministicFrameManifest = {};
	const preparedMedia: PrepareLocalDeterministicMediaResult['media'] = [];

	for (const [position, media] of collectLocalDeterministicMediaComponents(scene).entries()) {
		const framesPrepared = await prepareMediaFrames(
			{ media, folder: componentFolder(media, position) },
			context,
			frameManifest,
			{
				rendered: frameIndicesAt(media, shown.rendered, scene.settings),
				other: frameIndicesAt(media, shown.other, scene.settings),
				window: resolveLocalDeterministicActiveWindow(media, input.fromFrame, input.toFrame, fps)
			}
		);
		if (framesPrepared === 0) continue;
		preparedMedia.push({
			componentId: media.id,
			type: media.type,
			sourceUrl: normalizeUrl(media.sourceUrl),
			framesPrepared
		});
	}

	return {
		preparedScene: scene,
		payload: {
			strategy: 'visualfries-provider-predecoded',
			frameManifest,
			diagnosticsEnabled: input.diagnostics ?? false,
			mediaDeterministicStrict: input.strict ?? true
		},
		media: preparedMedia,
		assetsRoot,
		strategyUsed: 'predecoded-image-sequence'
	};
}
