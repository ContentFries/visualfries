import fs from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
	H264_FINAL,
	JPEG_QUALITY,
	type CaptureFormat,
	bundleMotionProject,
	chromiumExecutable,
	ffmpegFramePipe,
	launch,
	motionProgram,
	pipeFrames,
	type BrowserLike,
	type BundleResult,
	type DrawnSpans,
	type LoadedMotionProject
} from './node.js';
import type { ProgramSegment, ResolvedProgram } from './program.js';
import { chunkRange, type ProgramChunk } from './chunks.js';
import { isMissingFrame } from './footage.js';
import { removeOrphans, trackPartial } from './partials.js';
import { STEMS, writeWav, type MixReport, type StemName } from './audio.js';
import {
	isSoundFile,
	isSoundPartial,
	programSound,
	soundLines,
	type ProgramSound
} from './program-sound.js';
import { assertProgramRenders, openSegment } from './program-node.js';
import { assertMatteCovers } from './matte-project.js';
import { timings } from './render-timings.js';
import { frameCounter, type FrameCounter, type OnFrames } from './render-progress.js';

/**
 * `render --export video`: the whole program as one video. Each chunk of the grid (see
 * `programChunks`) is drawn part by part on pages of its segments and encoded once, with the
 * settings of every other render, to `.visualfries/segments/`, where it stays as a cache: a
 * later render draws and encodes only chunks whose hash changed. The video is the chunks
 * joined as they are (stream copy) with the program audio: no frame is encoded twice.
 *
 * `render --chunks` (`renderProgramChunks`) only draws some chunks into that cache, so several
 * machines can draw one program at once; a render with every chunk in its cache only mixes
 * the sound and joins. `render --sound` (`renderProgramSound`) mixes the sound into the same
 * cache meanwhile, and that render only joins.
 */

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * Program chunks trade a little of the clips' quality for speed: crf 17 at preset faster is
 * visually lossless for screen graphics over footage, at about half the encode time and two
 * thirds the size of crf 14 at the default preset. Clips and inserts keep crf 14: they render
 * byte for byte as before.
 */
const CHUNK_QUALITY: Record<string, string> = { '-crf': '17', '-preset': 'faster' };

/**
 * A chunk's encode: the final video settings at the chunk quality, each chunk a file of its own
 * that starts on a keyframe, so chunks join by stream copy. No `+faststart` here: the joined
 * video gets it.
 */
const CHUNK_ENCODE = H264_FINAL.filter(
	(a, i, all) => a !== '-movflags' && all[i - 1] !== '-movflags'
).map((a, i, all) => CHUNK_QUALITY[all[i - 1]] ?? a);

const CAPTURES: CaptureFormat[] = ['png', 'jpeg', 'raw', 'yuv'];

/**
 * Whether the chunks of a capture format are its own. PNG and raw frames are the same pixels, so
 * they share chunks, with the hash every chunk had before captures had a format.
 */
const cachedApart = (capture: CaptureFormat) => capture === 'jpeg' || capture === 'yuv';

/** The pixels of posted frames as ffmpeg names them: those of `yuv` say their matrix and range. */
const PIXELS: Partial<Record<CaptureFormat, string[]>> = {
	raw: ['-pixel_format', 'rgba'],
	yuv: ['-pixel_format', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709']
};

/** ffmpeg's input options for the frames pages hand over (`size`: of the program's format). */
export function frameInput(capture: CaptureFormat, [w, h]: [number, number], fps: number) {
	const rate = ['-framerate', String(fps)];
	const pixels = PIXELS[capture];
	return pixels
		? ['-f', 'rawvideo', ...pixels, '-video_size', `${w}x${h}`, ...rate]
		: ['-f', 'image2pipe', ...rate, '-c:v', capture === 'jpeg' ? 'mjpeg' : 'png'];
}

/**
 * The chunk encode for frames captured as `capture`. ffmpeg decodes a JPEG as full-range YUV
 * tagged BT.601, so its frames take a second matrix conversion on the way to BT.709: accurate
 * rounding keeps them as close to the source as PNG frames. YUV frames are converted already.
 */
export function chunkEncode(capture: CaptureFormat): string[] {
	const filter = FILTERS[capture];
	return filter
		? CHUNK_ENCODE.map((a, i, all) => (all[i - 1] === '-vf' ? filter(a) : a))
		: CHUNK_ENCODE;
}

/** What a capture format changes in the encode's filters, which convert RGB to BT.709. */
const FILTERS: Partial<Record<CaptureFormat, (filters: string) => string>> = {
	jpeg: (f) => f.replace(/^scale=/, 'scale=flags=accurate_rnd+full_chroma_int:'),
	yuv: (f) => f.replace(/^scale=[^,]*,/, '')
};

/** A chunk of the grid as the render drew or found it. */
export type RenderedChunk = {
	id: string;
	startFrame: number;
	frames: number;
	hash: string;
	/** The parts of segments it is drawn from, in order: each on a page of its segment. */
	parts: ProgramChunk['parts'];
	/** The encoded chunk in the cache. */
	file: string;
	/** True when the chunk came from an earlier render. */
	cached: boolean;
	/** Seconds spent drawing and encoding it (0 when cached). */
	seconds: number;
};

export type RenderedProgram = {
	file: string;
	/** The resolved program saved beside the video (`<name>.program.json`). */
	program: string;
	format: string;
	fps: number;
	frames: number;
	/** `mixed`: speech, effects and music, normalised; `silent`: the program has no sound. */
	audio: 'mixed' | 'silent';
	/** Levels and loudness of the mix; null when silent. */
	mix: MixReport | null;
	/** With `stems`: the WAV file of each stem beside the video. */
	stems: Record<StemName, string> | null;
	mode: string;
	/** Every chunk of the program, in order. */
	chunks: RenderedChunk[];
	/** Seconds for the whole render, and for the final join alone. */
	seconds: number;
	encodeSeconds: number;
};

export type ProgramRenderOptions = {
	/**
	 * A `.mp4` file, or a directory that gets `<project name>[.<format>].mp4`
	 * (`<project name>.<excerpt>[.<format>].mp4` for an excerpt).
	 */
	output: string;
	/** `WIDTHxHEIGHT`; the project size (an excerpt's own format) when omitted. */
	format?: string;
	/** An excerpt's id: that range of the program, sliced from the whole (see `excerpt.ts`). */
	excerpt?: string;
	jobs?: number;
	/** Seconds of a chunk; the project's `chunkSeconds` (15 by default) when omitted. */
	chunkSeconds?: number;
	invalidate?: string;
	/**
	 * How pages hand frames to the encoder: `png` (lossless, the default), `raw` (the same pixels
	 * uncompressed: the same video, faster), `yuv` (converted to the video's YUV by the page:
	 * the fastest, the same to the eye) or `jpeg` (the frames are then compressed twice). The
	 * chunks of `yuv` and `jpeg` have hashes of their own; see `CaptureFormat`.
	 */
	capture?: CaptureFormat;
	/** Draw every segment again, replacing what the cache holds. */
	fresh?: boolean;
	/**
	 * Also write the stems beside the video (`<name>.speech.wav`, `.sfx.wav`, `.music.wav`):
	 * 48 kHz 32-bit float, with the master gain and limiter applied, so they add up to the mix
	 * before encoding (within about 1e-5). Without it, stems of that name are removed.
	 */
	stems?: boolean;
	/**
	 * How pages share the work: `auto` (whole parts of chunks per page when there are at least
	 * as many parts to draw as jobs, none much longer than its share), or always `segments`
	 * (whole parts) or always `frames`. For measurements.
	 */
	schedule?: 'auto' | 'segments' | 'frames';
	onProgress?: (msg: string) => void;
	/** Called when drawing starts and after every frame, of any page, that is drawn. */
	onFrames?: OnFrames;
};

/** What `render --chunks` takes: the options of a render that decide a chunk and how it is drawn. */
export type ProgramChunksOptions = Omit<ProgramRenderOptions, 'output' | 'stems'> & {
	/** The chunks to draw, 0-based: `4-7` or `5`; every chunk when omitted. */
	chunks?: string;
	/** Name the chunks and their files; draw nothing, and write no cache folder or program file. */
	dryRun?: boolean;
};

/** What `render --sound` takes: the options of a render that decide the sound. */
export type ProgramSoundRenderOptions = Pick<
	ProgramRenderOptions,
	'format' | 'excerpt' | 'fresh' | 'onProgress'
>;

export type RenderedProgramSound = {
	/** The encoded sound in the cache (`.visualfries/segments/`); null for a silent program. */
	file: string | null;
	audio: 'mixed' | 'silent';
	/** Levels and loudness of the mix; null when silent. */
	mix: MixReport | null;
	/** True when the sound came from an earlier run. */
	cached: boolean;
	seconds: number;
};

export type RenderedProgramChunks = {
	format: string;
	fps: number;
	frames: number;
	/** Chunks of the whole program: `--chunks` takes indices 0 to `chunkCount - 1`. */
	chunkCount: number;
	/** The cache directory the chunk files are in (`.visualfries/segments/`). */
	segments: string;
	mode: string;
	/**
	 * The chunks asked for, in order. `index` is what `--chunks` takes (0-based); `id` is the
	 * chunk's name in the progress lines and in `<name>.program.json` (`chunk1` is index 0).
	 * `cached` is false for the ones this run drew.
	 */
	chunks: (Omit<RenderedChunk, 'parts'> & { index: number })[];
	seconds: number;
};

const segmentsDir = (loaded: LoadedMotionProject) =>
	path.join(loaded.dir, '.visualfries', 'segments');

/** The program and its chunks as the cache holds them now. */
async function programChunkCache(loaded: LoadedMotionProject, opts: ProgramChunksOptions) {
	if (opts.jobs !== undefined && !(Number.isInteger(opts.jobs) && opts.jobs > 0))
		throw new Error(`--jobs must be a positive integer, got ${opts.jobs}.`);
	if (opts.capture !== undefined && !CAPTURES.includes(opts.capture))
		throw new Error(`--capture must be png, jpeg, raw or yuv, got ${opts.capture}.`);
	if (opts.chunkSeconds !== undefined && !(opts.chunkSeconds > 0))
		throw new Error(`--chunk-seconds must be a positive number, got ${opts.chunkSeconds}.`);
	const { program } = await timings.time('program', () =>
		motionProgram(loaded, {
			format: opts.format,
			excerpt: opts.excerpt,
			chunkSeconds: opts.chunkSeconds,
			// A dry run only names the chunks: it leaves the project folder as it is.
			write: !opts.dryRun
		})
	);
	assertProgramRenders(program);
	await timings.time('matte check', () =>
		assertMatteCovers(loaded, program, { format: opts.format })
	);
	const [w, h] = program.format.size;
	if (w % 2 || h % 2)
		throw new Error(
			`Format ${program.format.name} must have even dimensions for H.264; use an even width and height.`
		);
	const cacheDir = segmentsDir(loaded);
	if (!opts.dryRun) {
		await fs.mkdir(cacheDir, { recursive: true });
		// Left by a render that was killed before it could clean up.
		await removeOrphans(cacheDir, /\.(?:partial|concat)-(\d+)-[^/]*\.(?:mkv|mp4|txt)$/);
	}
	const capture = opts.capture ?? 'png';
	const engine = await timings.time('engine hash', () => engineHash(opts.invalidate, capture));
	const chunks: RenderedChunk[] = program.chunks.map((c) => {
		const cached = path.join(cacheDir, `${c.hash}-${engine}.mp4`);
		return {
			id: c.id,
			startFrame: c.startFrame,
			frames: c.frames,
			hash: c.hash,
			parts: c.parts,
			file: cached,
			cached: !opts.fresh && existsSync(cached),
			seconds: 0
		};
	});
	return { program, cacheDir, capture, chunks };
}

/**
 * Draws and encodes what the cache lacks of `asked`; returns how the pages shared the work.
 * Footage behind a URL is extracted only where these chunks read it, files too when only some
 * chunks are asked for. A block may still read what the whole program extracts for another
 * moment (an `offset` beyond the margin, an earlier frame it holds, a subject smoothed over many
 * seconds), which is an error of the page (`isMissingFrame`): the chunks left are then drawn
 * from the whole program's ranges, so a chunk is always the one a render of the whole draws.
 */
async function drawChunks(
	loaded: LoadedMotionProject,
	program: ResolvedProgram,
	asked: RenderedChunk[],
	capture: CaptureFormat,
	opts: ProgramChunksOptions,
	log: (msg: string) => void
): Promise<string> {
	const todo = asked.filter((c) => !c.cached);
	const counter = frameCounter(framesOf(asked), opts.onFrames);
	if (!todo.length) {
		counter.start(0);
		return 'cached';
	}
	const draw = (chunks: RenderedChunk[], only?: DrawnSpans) =>
		drawFromFootage(loaded, program, chunks, only, capture, opts, counter, log);
	try {
		return await draw(todo, { spans: todo, files: opts.chunks !== undefined });
	} catch (error) {
		const { message } = error as Error;
		if (!isMissingFrame(message)) throw error;
		log(`warning: ${message} Extracting all the footage the program shows instead.`);
		return draw(todo.filter((c) => !c.seconds));
	}
}

/** Draws `todo` from the footage `only` says, by default all the program shows. */
async function drawFromFootage(
	loaded: LoadedMotionProject,
	program: ResolvedProgram,
	todo: RenderedChunk[],
	only: DrawnSpans | undefined,
	capture: CaptureFormat,
	opts: ProgramChunksOptions,
	counter: FrameCounter,
	log: (msg: string) => void
): Promise<string> {
	// The program as it is drawn: another format or an excerpt frames, and so reads, differently.
	const bundle = await bundleMotionProject(loaded, program.clips, program, only);
	for (const message of bundle.footage.warnings ?? []) log(`warning: ${message}`);
	const browser = await launch();
	try {
		return await renderChunks(browser, bundle, program, todo, {
			jobs: opts.jobs ?? Math.min(6, os.cpus().length),
			invalidate: opts.invalidate,
			capture,
			schedule: opts.schedule ?? 'auto',
			counter,
			log
		});
	} finally {
		await browser.close();
		await fs.rm(bundle.dir, { recursive: true, force: true });
	}
}

/**
 * `render --chunks`: draws and encodes only some chunks of the program into the cache. No
 * sound, no join, no pruning: the machine that has every chunk file renders the video.
 */
export async function renderProgramChunks(
	loaded: LoadedMotionProject,
	opts: ProgramChunksOptions
): Promise<RenderedProgramChunks> {
	const t0 = Date.now();
	const { program, cacheDir, capture, chunks } = await programChunkCache(loaded, opts);
	const { from, to } =
		opts.chunks === undefined
			? { from: 0, to: chunks.length - 1 }
			: chunkRange(opts.chunks, chunks.length);
	const asked = chunks.slice(from, to + 1);
	const log = opts.onProgress ?? (() => {});
	for (const s of asked.filter((x) => x.cached))
		log(`${s.id}: frames ${span(s)} cached (${s.hash.slice(0, 12)})`);
	const mode = opts.dryRun
		? 'dry-run'
		: await drawChunks(loaded, program, asked, capture, opts, log);
	return {
		format: program.format.name,
		fps: program.fps,
		frames: program.frames,
		chunkCount: chunks.length,
		segments: cacheDir,
		mode,
		chunks: asked.map(({ parts: _parts, ...c }, i) => ({ index: from + i, ...c })),
		seconds: (Date.now() - t0) / 1000
	};
}

/**
 * `render --sound`: mixes and encodes only the program's sound into the cache, where the render
 * that joins the video finds it. It draws nothing, so it can run while `render --chunks` does.
 */
export async function renderProgramSound(
	loaded: LoadedMotionProject,
	opts: ProgramSoundRenderOptions = {}
): Promise<RenderedProgramSound> {
	const t0 = Date.now();
	const { program } = await motionProgram(loaded, { format: opts.format, excerpt: opts.excerpt });
	assertProgramRenders(program);
	const sound = await mixIntoCache(loaded, program, opts);
	return {
		file: sound?.file ?? null,
		audio: sound ? 'mixed' : 'silent',
		mix: sound?.mix ?? null,
		cached: !!sound?.cached,
		seconds: (Date.now() - t0) / 1000
	};
}

/** The program's sound in the cache, mixed when it is not there yet. */
async function mixIntoCache(
	loaded: LoadedMotionProject,
	program: ResolvedProgram,
	opts: Pick<ProgramRenderOptions, 'fresh' | 'stems' | 'onProgress'>
): Promise<ProgramSound | null> {
	const sound = await programSound(program, {
		dir: loaded.dir,
		cacheDir: segmentsDir(loaded),
		// Neither the capture format nor `--invalidate` changes what is heard.
		engine: await engineHash(),
		fresh: opts.fresh,
		stems: opts.stems
	});
	if (sound) for (const line of soundLines(sound)) opts.onProgress?.(line);
	return sound;
}

/** Renders the program of a project with `cuts` or `shots` into one video. */
export async function renderProgramVideo(
	loaded: LoadedMotionProject,
	opts: ProgramRenderOptions
): Promise<RenderedProgram> {
	const t0 = Date.now();
	const { program, cacheDir, capture, chunks } = await programChunkCache(loaded, opts);
	// Saved as resolved: bundling attaches extracted footage to the clips.
	const resolved = JSON.stringify(program, null, 2) + '\n';
	const file = outputFile(loaded, opts);
	const sidecar = file.replace(/\.mp4$/i, '.program.json');
	await fs.mkdir(path.dirname(file), { recursive: true });
	// Left by a render that was killed before it could clean up.
	await removeOrphans(
		path.dirname(file),
		/^\..+\.partial-(\d+)\.(?:mp4|m4a|wav|(?:speech|sfx|music)\.wav)$/
	);
	const log = opts.onProgress ?? (() => {});

	// Sound first: a missing or unreadable sound file fails the render before any picture is
	// drawn. The stems and a copy of the sound wait in partial files beside the target: another
	// render in the folder may prune the cached sound while this one still draws.
	const partial = path.join(
		path.dirname(file),
		`.${path.basename(file, '.mp4')}.partial-${process.pid}`
	);
	const stemFile = (stem: StemName) => `${partial}.${stem}.wav`;
	const soundCopy = `${partial}.m4a`;
	const temporary = [soundCopy, ...STEMS.map(stemFile)];
	const untrack = temporary.map(trackPartial);
	try {
		const sound = await soundAt(soundCopy, () => mixIntoCache(loaded, program, opts));
		if (sound?.stems) for (const stem of STEMS) await writeWav(stemFile(stem), sound.stems[stem]);
		return await renderPictures(sound);
	} finally {
		for (const f of temporary) await fs.rm(f, { force: true });
		for (const done of untrack) done();
	}

	async function renderPictures(sound: ProgramSound | null): Promise<RenderedProgram> {
		const mix = sound?.mix ?? null;
		for (const s of chunks.filter((x) => x.cached))
			log(`${s.id}: frames ${span(s)} cached (${s.hash.slice(0, 12)})`);

		const mode = await drawChunks(loaded, program, chunks, capture, opts, log);

		const t1 = Date.now();
		await join(program, chunks, file, sound && soundCopy);
		const encodeSeconds = (Date.now() - t1) / 1000;
		// Stems beside the video replace earlier ones; without --stems earlier ones are removed, as
		// they no longer match the video.
		let stems: RenderedProgram['stems'] = null;
		if (mix && opts.stems) stems = {} as Record<StemName, string>;
		for (const stem of STEMS) {
			const target = file.replace(/\.mp4$/i, `.${stem}.wav`);
			if (stems) {
				await fs.rename(stemFile(stem), target);
				stems[stem] = target;
			} else await fs.rm(target, { force: true });
		}
		await fs.writeFile(sidecar, resolved);
		// A record per capture format, so a render in one format keeps the other's chunks.
		await pruneChunks(
			cacheDir,
			recordName(loaded, opts.excerpt),
			cachedApart(capture) ? `${program.format.name}.${capture}` : program.format.name,
			[...chunks.map((c) => c.file), ...soundFiles(sound)],
			t0
		);
		log(
			`joined ${chunks.length} chunks (${program.frames} frames) in ${encodeSeconds.toFixed(1)} s${mix ? '' : ' (silent)'}`
		);
		return {
			file,
			program: sidecar,
			format: program.format.name,
			fps: program.fps,
			frames: program.frames,
			audio: mix ? 'mixed' : 'silent',
			mix,
			stems,
			mode,
			chunks,
			seconds: (Date.now() - t0) / 1000,
			encodeSeconds
		};
	}
}

/**
 * The program's sound, copied to `copy`. Another render may prune the cached one between the
 * look and the copy: it is then mixed again, and too new for that render to remove.
 */
async function soundAt(
	copy: string,
	mix: () => Promise<ProgramSound | null>
): Promise<ProgramSound | null> {
	for (let last = false; ; last = true) {
		const sound = await mix();
		if (!sound) return null;
		try {
			await fs.copyFile(sound.file, copy);
			return sound;
		} catch (error) {
			if (last || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
		}
	}
}

/** A sound is two files: what is heard and its levels. */
const soundFiles = (sound: ProgramSound | null) =>
	sound ? [sound.file, sound.file.replace(/\.m4a$/, '.json')] : [];

const framesOf = (chunks: { frames: number }[]) => chunks.reduce((sum, c) => sum + c.frames, 0);

const span = (s: { startFrame: number; frames: number }) =>
	`${s.startFrame}–${s.startFrame + s.frames - 1}`;

function outputFile(loaded: LoadedMotionProject, opts: ProgramRenderOptions): string {
	if (/\.mp4$/i.test(opts.output)) return path.resolve(opts.output);
	if (path.extname(opts.output))
		throw new Error(
			`--output ${opts.output}: a program renders an .mp4; name one, or a directory.`
		);
	return path.resolve(
		opts.output,
		`${recordName(loaded, opts.excerpt)}${opts.format ? `.${opts.format}` : ''}.mp4`
	);
}

/** The project's name, and the excerpt's id after it: `<project>[.<excerpt>]`. */
const recordName = (loaded: LoadedMotionProject, excerpt?: string) =>
	`${path.basename(loaded.file).replace(/(\.vf)?\.json$/i, '')}${excerpt ? `.${excerpt}` : ''}`;

/**
 * What a chunk depends on besides its own hash: the VisualFries runtime that draws it (stage,
 * shots, transitions, built-in blocks), the Svelte and GSAP it is bundled with, the bundler, the
 * browser binary, the stage invalidation, the encoder settings and the ffmpeg that encodes.
 */
async function engineHash(invalidate?: string, capture: CaptureFormat = 'png'): Promise<string> {
	const hash = createHash('sha1');
	const files = (await fs.readdir(HERE, { recursive: true }))
		.filter((f) => /\.(js|ts|svelte|css)$/.test(f) && !f.endsWith('.d.ts'))
		.sort();
	for (const f of files) hash.update(f).update(await fs.readFile(path.join(HERE, f)));
	for (const pkg of ['svelte', 'gsap', 'playwright', 'esbuild']) {
		try {
			hash.update(`${pkg}@${require(`${pkg}/package.json`).version}`);
		} catch {
			hash.update(`${pkg}@-`);
		}
	}
	// The binary pages really run in (a system Chromium or Playwright's own build).
	const chromium = await chromiumExecutable();
	if (chromium) {
		const st = statSync(chromium);
		hash.update(`${chromium}:${st.size}:${st.mtimeMs}`);
	} else hash.update('chromium:-');
	hash.update(
		JSON.stringify({
			invalidate: invalidate ?? null,
			encode: chunkEncode(capture),
			...(cachedApart(capture) ? { capture } : {}),
			...(capture === 'jpeg' ? { quality: JPEG_QUALITY } : {}),
			ffmpeg: await ffmpegVersion()
		})
	);
	return hash.digest('hex').slice(0, 12);
}

/**
 * Draws and encodes chunks, part by part (a part: the frames of one segment in one chunk). With
 * at least as many parts as jobs and none much longer than its share, each page takes whole
 * parts (no reorder buffer across pages, every page encodes its own file); otherwise the parts
 * go one after another with their frames spread over `jobs` pages. Each part is encoded on its
 * own, starting on a keyframe, and a chunk's parts are joined into it by stream copy. The first
 * failure, a crashed page included, stops every other page at its next frame.
 */
async function renderChunks(
	browser: BrowserLike,
	bundle: BundleResult,
	program: ResolvedProgram,
	todo: RenderedChunk[],
	opts: {
		jobs: number;
		invalidate?: string;
		capture: CaptureFormat;
		schedule: 'auto' | 'segments' | 'frames';
		counter: FrameCounter;
		log: (msg: string) => void;
	}
): Promise<string> {
	opts.counter.start(framesOf(todo));
	const abort = new AbortController();
	let mode = '';
	// Pages of a segment draw its next part too (opening one sets up every clip of the segment);
	// the last part of a segment closes them. At most `jobs` pages are open, closing ones
	// included: at the limit an idle page of another segment closes first, or the page waits
	// for one to close.
	type Page = Awaited<ReturnType<typeof openSegment>>;
	const idle = new Map<string, Page[]>();
	let live = 0;
	let waiting: (() => void)[] = [];
	const wake = () => {
		const w = waiting;
		waiting = [];
		w.forEach((f) => f());
	};
	const left = new Map<string, number>();
	for (const c of todo)
		for (const p of c.parts) left.set(p.segment, (left.get(p.segment) ?? 0) + 1);
	const close = async (page: Page) => {
		try {
			await page.close();
		} finally {
			live--;
			wake();
		}
	};
	const closeIdle = async (segment: string) => {
		const pages = idle.get(segment) ?? [];
		idle.delete(segment);
		await Promise.all(pages.map(close));
	};
	const take = async (segment: ProgramSegment): Promise<Page> => {
		for (;;) {
			const own = idle.get(segment.id)?.pop();
			if (own) return own;
			if (live < opts.jobs) break;
			const other = [...idle.values()].find((pages) => pages.length);
			if (other) await close(other.pop()!);
			else await new Promise<void>((r) => waiting.push(r));
		}
		// Counted before any wait, so pages opening at the same time see each other.
		live++;
		try {
			return await openSegment(browser, bundle, program, segment, {
				invalidate: opts.invalidate
			});
		} catch (error) {
			live--;
			wake();
			throw error;
		}
	};
	/**
	 * A part of a chunk is drawn and encoded on its own, into a file that starts on a keyframe;
	 * when the last part of a chunk is done, the parts are joined by stream copy into the chunk.
	 */
	type Unit = { chunk: RenderedChunk; part: ProgramChunk['parts'][number]; file: string };
	const units: Unit[] = todo.flatMap((c) =>
		c.parts.map((part, k) => ({
			chunk: c,
			part,
			file:
				c.parts.length === 1
					? c.file.replace(/\.mp4$/, `.partial-${process.pid}-${c.id}.mp4`)
					: c.file.replace(/\.mp4$/, `.partial-${process.pid}-${c.id}-${k + 1}.mp4`)
		}))
	);
	const pending = new Map(todo.map((c) => [c.id, c.parts.length]));
	const started = new Map<string, number>();
	const untrack = units.map((u) => trackPartial(u.file));
	const finish = async (c: RenderedChunk) => {
		const own = units.filter((u) => u.chunk === c);
		const files = own.map((u) => u.file);
		if (files.length === 1) await fs.rename(files[0], c.file);
		else {
			const joined = c.file.replace(/\.mp4$/, `.partial-${process.pid}-${c.id}.mp4`);
			const done = trackPartial(joined);
			try {
				await concatCopy(
					own.map((u) => ({ file: u.file, frames: u.part.frames })),
					program.fps,
					joined,
					['-map', '0:v']
				);
				await fs.rename(joined, c.file);
			} finally {
				await fs.rm(joined, { force: true });
				done();
			}
			for (const f of files) await fs.rm(f, { force: true });
		}
		c.seconds = (Date.now() - started.get(c.id)!) / 1000;
		opts.log(
			`${c.id}: frames ${span(c)} rendered in ${c.seconds.toFixed(1)} s (${(c.frames / c.seconds).toFixed(1)} fps)`
		);
	};
	const one = async (u: Unit, pages: number) => {
		const { chunk: c, part } = u;
		if (!started.has(c.id)) started.set(c.id, Date.now());
		const segment = program.segments.find((x) => x.id === part.segment) as ProgramSegment;
		const sink = ffmpegFramePipe([
			'-y',
			...frameInput(opts.capture, program.format.size, program.fps),
			'-i',
			'pipe:0',
			...chunkEncode(opts.capture),
			u.file
		]);
		const open = async () => {
			const page = await timings.time(`page open ${segment.id}`, () => take(segment));
			mode = page.mode;
			return {
				// Pipe frames count from 0; the page takes program frames.
				capture: (i: number) => page.capture(part.startFrame + i, opts.capture),
				close: async () => {
					if (abort.signal.aborted) return close(page);
					idle.set(segment.id, [...(idle.get(segment.id) ?? []), page]);
					wake();
				}
			};
		};
		await timings.time(
			`frames ${c.id}`,
			() =>
				pipeFrames(part.frames, Math.min(pages, part.frames), open, sink, {
					signal: abort.signal,
					onFrame: opts.counter.frame
				}),
			`${part.frames} frames, ${Math.min(pages, part.frames)} pages, encode included`
		);
		timings.frames();
		const rest = left.get(part.segment)! - 1;
		left.set(part.segment, rest);
		if (!rest) await closeIdle(part.segment);
		const parts = pending.get(c.id)! - 1;
		pending.set(c.id, parts);
		if (!parts) await finish(c);
	};
	let failed: unknown = null;
	const guard = (work: Promise<void>) =>
		work.catch((error) => {
			failed ??= error;
			abort.abort(error);
		});
	// Whole parts per page only pay off when they balance: one long part on one page while the
	// others idle is slower than sharing its frames (measured: 22.6 s against 15.9 s).
	const total = units.reduce((sum, u) => sum + u.part.frames, 0);
	const balanced = Math.max(...units.map((u) => u.part.frames)) <= (1.5 * total) / opts.jobs;
	const whole =
		opts.schedule === 'segments' ||
		(opts.schedule === 'auto' && units.length >= opts.jobs && balanced);
	try {
		if (whole) {
			const queue = [...units];
			const worker = async () => {
				for (let u = queue.shift(); u && !failed; u = queue.shift()) await one(u, 1);
			};
			const workers = Math.min(opts.jobs, units.length);
			await Promise.all(Array.from({ length: workers }, () => guard(worker())));
		} else {
			for (const u of units) {
				await guard(one(u, opts.jobs));
				if (failed) break;
			}
		}
	} finally {
		await Promise.all([...idle.keys()].map(closeIdle));
		for (const u of units) await fs.rm(u.file, { force: true });
		for (const done of untrack) done();
	}
	if (failed) throw failed;
	return mode;
}

/**
 * Joins the encoded chunks in order by stream copy (the concat demuxer: no decode, no encode)
 * and muxes the encoded program audio (copied as it is). Writes beside the target and replaces
 * it only on success.
 */
async function join(
	program: ResolvedProgram,
	chunks: RenderedChunk[],
	file: string,
	audio: string | null
): Promise<void> {
	const partial = path.join(
		path.dirname(file),
		`.${path.basename(file, '.mp4')}.partial-${process.pid}.mp4`
	);
	const untrack = trackPartial(partial);
	try {
		await concatCopy(
			chunks.map((c) => ({ file: c.file, frames: c.frames })),
			program.fps,
			partial,
			[
				// The audio as encoded and measured before: copied, never encoded twice.
				...(audio ? ['-i', audio, '-map', '0:v', '-map', '1:a'] : ['-map', '0:v']),
				// A hard end: the sound must never run past the picture.
				'-t',
				(program.frames / program.fps).toFixed(6),
				'-movflags',
				'+faststart'
			]
		);
		await fs.rename(partial, file);
	} finally {
		await fs.rm(partial, { force: true });
		untrack();
	}
}

/**
 * Joins encoded files in order into `output` by stream copy (the concat demuxer: no decode, no
 * encode); `args` go between the input and the output (more inputs, mapping, muxer options).
 * Each file's length is given as its frames at `fps`: the length an MP4 states is rounded to
 * the millisecond, and over many short files the rounding would move later frames off their
 * time.
 */
async function concatCopy(
	files: { file: string; frames: number }[],
	fps: number,
	output: string,
	args: string[]
) {
	const list = path.join(
		path.dirname(files[0].file),
		`.concat-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`
	);
	const untrack = trackPartial(list);
	try {
		await fs.writeFile(
			list,
			files
				.map(
					(f) => `file '${f.file.replace(/'/g, "'\\''")}'\nduration ${(f.frames / fps).toFixed(9)}`
				)
				.join('\n') + '\n'
		);
		await run(['-y', '-f', 'concat', '-safe', '0', '-i', list, ...args, '-c', 'copy', output]);
	} finally {
		await fs.rm(list, { force: true });
		untrack();
	}
}

// ---------------------------------------------------------------- cache housekeeping

const CHUNK_FILE = /^[0-9a-f]{40}-[0-9a-f]{12}\.(?:mkv|mp4)$/;

/** Every other .json in the cache names what the latest render of a project used. */
const isRecord = (name: string) =>
	name.endsWith('.json') && !isSoundFile(name) && !isSoundPartial(name);

/** Milliseconds a file time may lag the clock it is compared with (see `pruneSegments`). */
const MTIME_SLACK = 100;

/**
 * Keeps the intermediates some render of a project in this folder still uses. Each project (and
 * each of its excerpts), format and capture records the files of its latest render
 * (`<project>[.<excerpt>].<format>[.jpeg|.yuv].json`); an intermediate no
 * record names (an edited segment, an older engine) is removed, unless it is newer than this
 * render's start (another render in the folder may still be writing its record). File times
 * come from a coarse kernel clock, up to a few milliseconds behind `Date.now()`: a file written
 * right after the start can look older than it, so "newer" allows `MTIME_SLACK` of that.
 */
async function pruneChunks(
	cacheDir: string,
	name: string,
	format: string,
	files: string[],
	since: number
) {
	await fs.writeFile(
		path.join(cacheDir, `${name}.${format}.json`),
		JSON.stringify({ files: files.map((f) => path.basename(f)) }, null, 2) + '\n'
	);
	const names = await fs.readdir(cacheDir);
	const used = new Set<string>();
	for (const record of names.filter(isRecord)) {
		try {
			const { files } = JSON.parse(await fs.readFile(path.join(cacheDir, record), 'utf8'));
			for (const f of files ?? []) used.add(f);
		} catch {
			// A record being written by another render: keep everything this round.
			return;
		}
	}
	await Promise.all(
		names
			// Chunks of earlier versions were lossless .mkv files; they go once no record names them.
			.filter((n) => (CHUNK_FILE.test(n) || isSoundFile(n)) && !used.has(n))
			.map(async (n) => {
				const st = await fs.stat(path.join(cacheDir, n)).catch(() => null);
				if (st && st.mtimeMs < since - MTIME_SLACK)
					await fs.rm(path.join(cacheDir, n), { force: true });
			})
	);
}

const ffmpegIds = new Map<string, Promise<string>>();
/**
 * The ffmpeg that encodes, by path and the first line of `ffmpeg -version`: another build may
 * encode the same frames differently.
 */
function ffmpegVersion(): Promise<string> {
	const bin = process.env.FFMPEG_PATH || 'ffmpeg';
	const known = ffmpegIds.get(bin);
	if (known) return known;
	const id = new Promise<string>((resolve) => {
		const p = spawn(bin, ['-version'], {
			stdio: ['ignore', 'pipe', 'ignore']
		});
		let out = '';
		p.stdout.on('data', (d) => (out += d));
		p.on('error', () => resolve(`${bin}:-`));
		p.on('close', () => resolve(`${bin}:${out.split('\n')[0] || '-'}`));
	});
	ffmpegIds.set(bin, id);
	return id;
}

function run(args: string[]): Promise<void> {
	return new Promise((resolve, reject) => {
		const p = spawn(process.env.FFMPEG_PATH || 'ffmpeg', args, {
			stdio: ['ignore', 'ignore', 'pipe']
		});
		let err = '';
		p.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
		p.on('error', reject);
		p.on('close', (code) =>
			code === 0 ? resolve() : reject(new Error(`ffmpeg failed (${code}): ${err.slice(-800)}`))
		);
	});
}
