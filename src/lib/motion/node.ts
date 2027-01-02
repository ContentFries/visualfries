import fs from 'node:fs/promises';
import { cutEdges, type CoverSample } from './flash-frames.js';
import { existsSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire, isBuiltin } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { missingPackageLine } from './package-hint.js';
import {
	BrandShape,
	type MotionFont,
	type MotionFootage,
	type MotionMusic,
	type MotionProject
} from './project.js';
import { NEUTRAL_BRAND, resolveBrand, type ResolvedBrand } from './brand.js';
import { BUILTIN_STYLES, NEUTRAL_STYLE, resolveStyle, type ResolvedStyle } from './style.js';
import { isProgramProject, parseMotionProject } from './timeline.js';
import { parseTranscriptWords, type MotionWord } from './transcript.js';
import {
	programEnd,
	resolveCutList,
	type CutList,
	type ProgramDiagnostic,
	type ProgramInputs,
	type SoundInfo,
	type SourceInfo
} from './cutlist.js';
import { propFiles, resolveProgram, type ProgramHashes, type ResolvedProgram } from './program.js';
import {
	propFileRefs,
	resolveMotionProject,
	withFileUrls,
	type ResolvedClip,
	type ResolvedProject
} from './resolve.js';
import { resolveMoment } from './moment.js';
import { footageFrameRange, isMissingFrame } from './footage.js';
import { timings } from './render-timings.js';
import type { FrameResult } from './stage.js';
import { ensureSubjectFrame, subjectRequest } from './footage-subject.js';
import { buildCleanRange, cleanFolder, type CleanSpec } from './clean-node.js';
import { readBlockAnimatable, readBlockEvents } from './animatable.js';
import { measureSpeechEdges } from './edit-audio.js';
import {
	BeatsFileShape,
	barRows,
	formatBarGrid,
	type BarRow,
	type BeatsFile,
	type MusicBeats
} from './beat-grid.js';
import { musicEnds, musicTrack, placeMusic, type MusicTrack, type PlacedMusic } from './music.js';
import { fileSha256 } from './beats.js';
import {
	footageMap,
	footageRanges,
	intersectRanges,
	mergeRanges,
	type FootageMap,
	type FrameRange
} from './footage-map.js';
import { headOfRuns, topOfRuns } from './framing.js';
import type { FootageFrames, FootageRange, SubjectBox } from './resolve.js';
import { holdoutFootage } from './inserts.js';
import { END_CARD_BLOCK, type ExcerptFootage } from './excerpt.js';
import { removeOrphans, trackPartial } from './partials.js';
import type { StageSegment } from './segments.js';
import { isUrl, sourceId } from './source.js';
import { hdrTable, plateColours, sourceColour, type SourceColour } from './source-colour.js';
import {
	cachedProbe,
	probeFileOf,
	readShippedProbes,
	sourcePath,
	type ShippedProbes,
	type SourceProbe
} from './probe-cache.js';
import { drawnFootage, readsMatteNear } from './drawn-footage.js';
import { smoothReach, wholeShotMeasures } from './matte-use.js';
import {
	answerFile,
	contentType,
	createAssetServer,
	framePath,
	PAGE_COOKIE,
	type ServedPage
} from './asset-server.js';
import { frameBytes, type PixelFormat } from './yuv.js';

/** `.<clip>.partial-<pid>.mp4|mov`: a clip's encode before it replaces the file. */
export const PARTIAL_CLIP = /^\..+\.partial-(\d+)\.(?:mp4|mov)$/;

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHROMIUM_FLAGS = ['--enable-blink-features=CanvasDrawElement', '--font-render-hinting=none'];
/**
 * Pages load the bundle, fonts, styles and footage frames from this one origin (served by
 * asset-server.ts from disk, which says why `.localhost`): HTML-in-Canvas leaves cross-origin
 * images, such as file:// frames, out of the captured frame.
 */
const ORIGIN = 'http://visualfries.localhost';
/** The URL a page reads the file at `abs` from (`openStagePage` serves it). */
export const originUrl = (abs: string) => `${ORIGIN}/@fs${pathToFileURL(abs).pathname}`;

export type LoadedMotionProject = {
	file: string;
	dir: string;
	project: MotionProject;
	/** Program-time words the clips resolve against (the program transcript in program mode). */
	words: MotionWord[] | null;
	/** Short hash of the transcript's words and times; changes with every re-take. */
	transcriptHash: string | null;
	/** The project's music items with their beats (corrected and placed in the program). */
	music: LoadedMusic[];
	/**
	 * Short hash of every beats file and its corrections (`from`, `until`, `shift`, `downbeat`,
	 * `tempo`); null without music beats. Beat-anchored clips move when it changes.
	 */
	musicHash: string | null;
	brand: LoadedBrand;
	style: LoadedStyle;
	resolved: ResolvedProject;
	/**
	 * What the program resolves from: the project-level transcript, transcripts of single footage
	 * sources (`footage.<name>.transcript`, source time) and, in program mode only, the probed
	 * footage files whose lengths the cut list needs.
	 */
	inputs: ProgramInputs;
	/**
	 * Short hashes: project file, transcripts by source, footage picture files (video and matte,
	 * size and time; the sound is mixed fresh on every render).
	 */
	hashes: {
		project: string;
		transcript: string | null;
		transcripts: Record<string, string>;
		sources: Record<string, string>;
	};
	/** The probes shipped beside the project, for its URL footage (see `probeFileOf`). */
	probes: ShippedProbes;
	cutList: CutList;
};

export type LoadedMusic = {
	music: MotionMusic;
	/** Absolute path of the beats file; null when the item has none. */
	beatsFile: string | null;
	analysis: BeatsFile | null;
	/** SHA-256 of the beats file as read; null when the item has none. */
	beatsHash: string | null;
	/** Its corrected beats in seconds of the music file; null without a beats file. */
	track: MusicTrack | null;
	/** Where the music sits in the program; null when its anchors failed (see the diagnostics). */
	placed: PlacedMusic | null;
	/** Its beats placed in the program; null without a beats file or a place. */
	beats: MusicBeats | null;
	/** Bars in program seconds, for the `check` grid. */
	bars: BarRow[];
};

/**
 * Sound files the program mixes besides footage: sfx, transition sounds, music and the sounds
 * of excerpt end cards.
 */
function soundNames(project: MotionProject): string[] {
	const transitions = [
		...(project.cuts ?? []).map((c) => c.transition),
		...(project.shots ?? []).map((s) => s.transition),
		...project.clips.map((c) => c.transition)
	];
	return [
		...new Set([
			...(project.sfx ?? []).map((s) => s.sound),
			...transitions.flatMap((t) => (t && typeof t === 'object' && t.sound ? [t.sound] : [])),
			...(project.music ?? []).map((m) => m.src),
			...(project.excerpts ?? []).flatMap((e) => (e.end?.sound ? [e.end.sound] : []))
		])
	].sort();
}

type Manifest = { hits: Map<string, unknown> } | { error: string } | null;

/**
 * Looks up each sound file: null when it does not exist, an error when it has no readable
 * sound, else its hit offset. A sound library keeps the offsets in a `sounds.json` (`sounds:
 * [{ file, hitMs }]`, `file` relative to it) in the sound's folder or up to three folders above;
 * without one the hit is the file start. A manifest that cannot be read, or a `hitMs` that is not
 * a time inside the sound, gives a warning and the file start.
 */
async function loadSounds(
	project: MotionProject,
	dir: string
): Promise<Record<string, SoundInfo | null>> {
	const manifests = new Map<string, Manifest>();
	const manifest = async (folder: string): Promise<Manifest> => {
		if (!manifests.has(folder)) {
			const file = path.join(folder, 'sounds.json');
			let found: Manifest = null;
			if (existsSync(file)) {
				try {
					const data = JSON.parse(await fs.readFile(file, 'utf8'));
					if (!Array.isArray(data?.sounds)) throw new Error('it has no "sounds" list');
					const hits = new Map<string, unknown>();
					for (const s of data.sounds)
						if (typeof s?.file === 'string') hits.set(path.resolve(folder, s.file), s.hitMs);
					found = { hits };
				} catch (error) {
					found = { error: `${file} could not be read (${(error as Error).message})` };
				}
			}
			manifests.set(folder, found);
		}
		return manifests.get(folder)!;
	};
	const out: Record<string, SoundInfo | null> = {};
	const names = [...soundNames(project)];
	// Every sound is probed at once: a dozen ffprobe runs one after another took half a second.
	const lengths = await Promise.all(
		names.map((name) => {
			const file = path.resolve(dir, name);
			return existsSync(file) ? probeSound(file).catch(() => null) : undefined;
		})
	);
	for (const [i, name] of names.entries()) {
		const file = path.resolve(dir, name);
		const length = lengths[i];
		if (length === undefined) {
			out[name] = null;
			continue;
		}
		if (length === null) {
			out[name] = { hit: 0, error: `"${name}" has no sound ffmpeg can read.` };
			continue;
		}
		const info: SoundInfo = { hit: 0, duration: length };
		for (let folder = path.dirname(file), up = 0; up <= 3; up++, folder = path.dirname(folder)) {
			const found = await manifest(folder);
			if (found && 'error' in found) {
				info.warning = `${found.error}; the hit of "${name}" is taken as its start.`;
				break;
			}
			if (found?.hits.has(file)) {
				const ms = found.hits.get(file);
				if (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && ms <= length * 1000)
					info.hit = ms / 1000;
				else
					info.warning = `The hitMs of "${name}" in ${path.join(folder, 'sounds.json')} (${JSON.stringify(ms ?? null)}) is not a time inside the sound (0–${Math.round(length * 1000)} ms); its start is used.`;
				break;
			}
			if (path.dirname(folder) === folder) break;
		}
		out[name] = info;
	}
	return out;
}

/**
 * Reads each music item's beats file. A beats file made from another version of the music
 * (its SHA-256 differs) is an error, like a word cue after a re-take; nothing is re-analysed.
 */
async function loadMusic(project: MotionProject, dir: string): Promise<LoadedMusic[]> {
	const loaded: LoadedMusic[] = [];
	for (const music of project.music ?? []) {
		if (!music.beats) {
			loaded.push({
				music,
				beatsFile: null,
				analysis: null,
				beatsHash: null,
				track: null,
				placed: null,
				beats: null,
				bars: []
			});
			continue;
		}
		const beatsFile = path.resolve(dir, music.beats);
		const src = path.resolve(dir, music.src);
		let analysis: BeatsFile;
		let beatsHash: string;
		try {
			const text = await fs.readFile(beatsFile, 'utf8');
			beatsHash = createHash('sha256').update(text).digest('hex');
			analysis = BeatsFileShape.parse(JSON.parse(text));
		} catch (error) {
			throw new Error(
				`Music "${music.id ?? music.src}": cannot read ${music.beats} (${(error as Error).message.split('\n')[0]}). Make it with: visualfries beats ${music.src} --output ${music.beats}`
			);
		}
		if (!existsSync(src)) throw new Error(`Music "${music.id ?? music.src}": ${src} not found.`);
		if ((await fileSha256(src)) !== analysis.source.sha256)
			throw new Error(
				`${music.src} changed since ${music.beats} was made. Run: visualfries beats ${music.src} --output ${music.beats}`
			);
		let track: MusicTrack;
		try {
			track = musicTrack(analysis, music, loaded.length);
		} catch (error) {
			throw new Error(`Music "${music.id ?? music.src}": ${(error as Error).message}`);
		}
		// Placed in the program once its words are known (`placeLoadedMusic`).
		loaded.push({
			music,
			beatsFile,
			analysis,
			beatsHash,
			track,
			placed: null,
			beats: null,
			bars: []
		});
	}
	const ids = loaded.map((m) => m.music.id).filter(Boolean);
	const twice = ids.find((id, i) => ids.indexOf(id) !== i);
	if (twice) throw new Error(`Two music items have the id "${twice}".`);
	return loaded;
}

export type LoadedBrand = {
	resolved: ResolvedBrand;
	/** Short hash of the brand's values and the contents of its font and logo files; null without a brand. */
	hash: string | null;
	/** The brand file, null for an inline brand or none. */
	file: string | null;
	/** Font faces to load, with absolute paths. */
	fonts: MotionFont[];
	/** Absolute paths of every file the brand references (fonts, logos), served to the page. */
	assets: string[];
};

export type LoadedStyle = {
	resolved: ResolvedStyle;
	/** Short hash of the layered style; null without a style. */
	hash: string | null;
};

const shortHash = (data: string | Buffer) =>
	createHash('sha1').update(data).digest('hex').slice(0, 12);

/** JSON with sorted keys, so equal values always hash the same. */
function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
	if (value && typeof value === 'object')
		return `{${Object.keys(value)
			.sort()
			.filter((k) => (value as Record<string, unknown>)[k] !== undefined)
			.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
			.join(',')}}`;
	return JSON.stringify(value);
}

type Issue = { path: PropertyKey[]; message: string; code?: string; issues?: Issue[] };

/** A name in the brand's kebab case: `woodDark` → `wood-dark`. */
const kebab = (name: string) =>
	name
		.replace(/([a-z0-9])([A-Z])/g, '$1-$2')
		.replace(/[^A-Za-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.toLowerCase();

/** One line per problem; a record key that breaks its rule says the rule (and the fix for brand colours). */
const issues = (error: { issues: Issue[] }) =>
	error.issues
		.map((i) => {
			const at = i.path.join('.') || '(root)';
			if (i.code !== 'invalid_key' || !i.issues?.length) return `${at}: ${i.message}`;
			const key = String(i.path[i.path.length - 1]);
			const rule = i.issues[0].message;
			const fixed = i.path[i.path.length - 2] === 'extra' ? kebab(key) : null;
			return fixed && /^[a-z][a-z0-9-]*$/.test(fixed)
				? `${at}: ${rule} ("${fixed}"), as in --brand-extra-${fixed}.`
				: `${at}: ${rule}.`;
		})
		.join('; ');

/** Read and resolve the project's brand: a file next to the project or an inline object. */
export async function loadBrand(project: MotionProject, dir: string): Promise<LoadedBrand> {
	if (project.brand === undefined)
		return { resolved: NEUTRAL_BRAND, hash: null, file: null, fonts: [], assets: [] };
	let file: string | null = null;
	let data: unknown = project.brand;
	if (typeof project.brand === 'string') {
		file = path.resolve(dir, project.brand);
		if (!existsSync(file)) throw new Error(`Brand file not found: ${file}`);
		try {
			data = JSON.parse(await fs.readFile(file, 'utf8'));
		} catch (error) {
			throw new Error(`Brand file ${file}: ${(error as Error).message}`);
		}
	}
	const parsed = BrandShape.safeParse(data);
	if (!parsed.success) throw new Error(`Brand ${file ?? '(inline)'}: ${issues(parsed.error)}`);
	const brand = parsed.data;
	const base = file ? path.dirname(file) : dir;
	const assets: string[] = [];
	const absolute = (ref: string) => {
		const abs = path.resolve(base, ref);
		if (!existsSync(abs)) throw new Error(`Brand ${file ?? '(inline)'}: file not found: ${abs}`);
		if (!assets.includes(abs)) assets.push(abs);
		return abs;
	};
	const fonts = (['heading', 'body', 'mono'] as const).flatMap((role) => {
		const font = brand.fonts[role];
		return font ? [{ ...font, src: absolute(font.src) }] : [];
	});
	const resolved = resolveBrand(brand, (ref) => originUrl(absolute(ref)));
	// The hash covers what decides pixels: the values and the files' contents, wherever they are.
	const contents: Record<string, string> = {};
	for (const abs of assets) contents[path.relative(base, abs)] = shortHash(await fs.readFile(abs));
	const hash = shortHash(canonical({ brand, files: contents }));
	return { resolved, hash, file, fonts, assets };
}

/** Resolve the project's style through its `extends` chain (built-ins, style files, inline). */
export function loadStyle(project: MotionProject, dir: string): LoadedStyle {
	if (project.style === undefined) return { resolved: NEUTRAL_STYLE, hash: null };
	const resolved = resolveStyle(project.style, (ref, from) => {
		const abs = path.resolve(from ? path.dirname(from) : dir, ref);
		if (!existsSync(abs))
			throw new Error(
				`Unknown style "${ref}": not a built-in style (${Object.keys(BUILTIN_STYLES).join(', ')}) and no file at ${abs}.`
			);
		try {
			return { id: abs, data: JSON.parse(readFileSync(abs, 'utf8')) };
		} catch (error) {
			throw new Error(`Style file ${abs}: ${(error as Error).message}`);
		}
	});
	const { layers: _layers, neutral: _neutral, ...values } = resolved;
	return { resolved, hash: shortHash(canonical(values)) };
}

const wordsHash = (words: MotionWord[]) =>
	shortHash(JSON.stringify(words.map((w) => [w.raw, w.start, w.end])));

/** Seconds of the first sound track of a file; null without one. */
async function probeSound(file: string): Promise<number | null> {
	const info = await ffprobeJson(file, [
		'-select_streams',
		'a:0',
		'-show_entries',
		'stream=index,duration:format=duration'
	]);
	if (!info.streams?.length) return null;
	const seconds = Number(info.streams[0].duration ?? info.format?.duration);
	return Number.isFinite(seconds) ? seconds : null;
}

/**
 * Size, frame count and sound of a footage file, with frames counted at the project rate. With
 * `audio` (the footage's separate sound file) the sound and its length come from that file.
 */
async function probeSource(info: SourceProbe, fps: number, audio?: string): Promise<SourceInfo> {
	const sound = audio ? await probeSound(audio).catch(() => null) : info.sound;
	// Counted like prepareFootage counts them, so cut lengths and extracted frames agree.
	const direct = info.constant && Math.abs(info.fps - fps) < 0.01;
	return {
		frames: direct ? info.frames : Math.round(info.duration * fps),
		duration: info.duration,
		width: info.width,
		height: info.height,
		fps: info.fps,
		audio: sound !== null,
		...(sound !== null ? { audioDuration: sound } : {})
	};
}

/** Short hash of everything about the music that changes where beats fall; null without beats. */
function musicTimingHash(music: LoadedMusic[]): string | null {
	const timing = music
		.filter((m) => m.beatsHash)
		.map(({ music: m, beatsHash }) => [
			beatsHash,
			m.id ?? null,
			m.src,
			m.from ?? null,
			m.until ?? null,
			m.shift ?? null,
			m.downbeat ?? null,
			m.tempo ?? null,
			...(m.in !== undefined ? [m.in] : [])
		]);
	return timing.length
		? createHash('sha256').update(JSON.stringify(timing)).digest('hex').slice(0, 12)
		: null;
}

/** What a program project knows of one footage; the footage's own `audio` setting wins. */
async function probeFootage(
	footage: NonNullable<MotionProject['footage']>[string],
	probe: SourceProbe,
	dir: string,
	fps: number
): Promise<SourceInfo> {
	const audio = typeof footage.audio === 'string' ? path.resolve(dir, footage.audio) : null;
	const info = await probeSource(probe, fps, audio ?? undefined);
	if (footage.audio === false) {
		info.audio = false;
		delete info.audioDuration;
	} else if (audio) info.audio = true;
	return info;
}

/** Transcripts, probed sources and the hashes of every footage the project lists. */
async function loadFootageInputs(
	project: MotionProject,
	dir: string,
	abs: string,
	words: MotionWord[] | null
) {
	const transcripts: Record<string, MotionWord[]> = {};
	const sources: Record<string, SourceInfo> = {};
	const probes = await readShippedProbes(abs);
	const hashes: LoadedMotionProject['hashes'] = {
		project: shortHash(await fs.readFile(abs)),
		transcript: words ? wordsHash(words) : null,
		transcripts: {},
		sources: {}
	};
	for (const [name, footage] of Object.entries(project.footage ?? {})) {
		if (footage.transcript) {
			const file = path.resolve(dir, footage.transcript);
			transcripts[name] = parseTranscriptWords(JSON.parse(await fs.readFile(file, 'utf8')));
			hashes.transcripts[name] = wordsHash(transcripts[name]);
		}
		const files = [footage.src, footage.matte]
			.filter((f): f is string => !!f)
			.map((f) => sourcePath(dir, f));
		const probe = (i: number) => footageProbe(dir, probes[name]?.[i ? 'matte' : 'src'], files[i]);
		const stamps = await Promise.all(files.map((f, i) => contentStamp(f, () => probe(i))));
		const listed = stamps.map((stamp, i) => [
			isUrl(files[i]) ? sourceId(files[i]) : path.relative(dir, files[i]),
			stamp?.[0],
			stamp?.[1]
		]);
		// A clean plate draws pixels too: its settings and image join the hash (only when set,
		// so footage without one keeps its hash).
		const clean = footage.clean === undefined ? null : await cleanHashInput(footage.clean, dir);
		hashes.sources[name] = shortHash(JSON.stringify(clean ? [...listed, clean] : listed));
		if (isProgramProject(project) && stamps[0])
			sources[name] = await probeFootage(footage, await probe(0), dir, project.fps);
	}
	return { transcripts, sources, hashes, probes };
}

/** Why an excerpt end card's block cannot be used; null when it can. */
function endBlockProblem(dir: string, block: string): string | null {
	if (existsSync(blockFile(dir, block))) return null;
	if (!block.startsWith(BUILTIN_PREFIX)) return `Block file not found: ${block}`;
	return `Unknown built-in block "${block}". Built-in blocks: ${Object.keys(BUILTIN_BLOCKS)
		.map((b) => BUILTIN_PREFIX + b)
		.join(', ')}.`;
}

/** Adds what the clips' blocks declare (sounds, animatable props, events, end cards) to the inputs. */
async function addBlockInputs(
	project: MotionProject,
	dir: string,
	inputs: ProgramInputs
): Promise<void> {
	const program = isProgramProject(project);
	if (program) {
		inputs.sounds = await timings.time('load sounds', () => loadSounds(project, dir));
		// Keyed props are checked against what each block marks animatable.
		inputs.animatable = {};
		for (const block of new Set(project.clips.map((c) => c.block)))
			inputs.animatable[block] = await readBlockAnimatable(blockFile(dir, block));
	}
	const cards = endCards(project);
	if (program && cards.length) {
		// Excerpt end cards are clips the project does not list: their blocks are checked here.
		inputs.endBlocks = {};
		for (const { block } of cards) inputs.endBlocks[block] = endBlockProblem(dir, block);
	}
	if (program || project.sfx?.length) {
		// Events the blocks declare, for `{ event, clip }` anchors.
		inputs.blockEvents = {};
		for (const block of new Set(project.clips.map((c) => c.block)))
			inputs.blockEvents[block] = await readBlockEvents(blockFile(dir, block));
	}
}

/** Errors and warnings of a placement or cut list, as project diagnostics (infos are dropped). */
const problemDiagnostics = (list: { level: string; field: string; message: string }[]) =>
	list
		.filter((d) => d.level !== 'info')
		.map((d) => ({ level: d.level as 'error' | 'warning', field: d.field, message: d.message }));

/** `transcript` overrides the project's transcript (e.g. a re-recorded voiceover); relative to cwd. */
export async function loadMotionProject(
	file: string,
	opts: {
		transcript?: string;
		/**
		 * Measure the speech at every audio edit point (see `measureSpeechEdges`), so the warnings
		 * about words cut by an edit point trust the sound. `program`, `check` and `render` do.
		 */
		editPoints?: boolean;
	} = {}
): Promise<LoadedMotionProject> {
	const abs = path.resolve(file);
	const dir = path.dirname(abs);
	const project = parseMotionProject(
		JSON.parse(await fs.readFile(abs, 'utf8')),
		path.basename(abs)
	);
	if (opts.transcript && isProgramProject(project))
		throw new Error(
			`--transcript cannot replace the words of ${path.basename(abs)}: it has "cuts" or "shots", so its words come from the footage transcripts ("footage.<name>.transcript", source time) through the cut list. Point those at the new transcript instead.`
		);
	const transcriptPath = opts.transcript
		? path.resolve(opts.transcript)
		: project.transcript
			? path.resolve(dir, project.transcript)
			: null;
	const words = transcriptPath
		? parseTranscriptWords(JSON.parse(await fs.readFile(transcriptPath, 'utf8')))
		: null;
	const music = await loadMusic(project, dir);
	const tracks = music.flatMap((m) => (m.track ? [m.track] : []));
	const musicHash = musicTimingHash(music);
	const brand = await loadBrand(project, dir);
	const style = loadStyle(project, dir);
	const { transcripts, sources, hashes, probes } = await timings.time('load footage', () =>
		loadFootageInputs(project, dir, abs, words)
	);
	const look = { brand: brand.resolved, style: style.resolved };
	const inputs: ProgramInputs = { words, transcripts, sources, tracks, look };
	const checked = propFilesOf(project, dir);
	if (checked) inputs.files = checked;
	await addBlockInputs(project, dir, inputs);
	const common = {
		file: abs,
		dir,
		project,
		music,
		musicHash,
		brand,
		style,
		inputs,
		hashes,
		probes
	};
	let cutList = resolveCutList(project, inputs);
	// The speech at each audio edit point decides whether a word is cut through there.
	const edges = opts.editPoints
		? await timings.time('load edit points', () =>
				measureSpeechEdges(project, inputs, cutList, dir)
			)
		: [];
	if (edges.length) {
		inputs.speechEdges = edges;
		cutList = resolveCutList(project, inputs);
	}
	const placement = placeLoadedMusic(
		music,
		project,
		inputs,
		cutList,
		cutList.mode === 'inserts' ? words : cutList.words
	);
	const musicBeats = placement.beats;
	// A music item that cannot be placed is an error of the project, as in the program.
	const musicDiagnostics = problemDiagnostics(placement.diagnostics);
	if (cutList.mode === 'inserts') {
		const resolved = resolveMotionProject(project, words, musicBeats, { ...look, files: checked });
		resolved.diagnostics.unshift(...musicDiagnostics);
		// A clip behind the subject renders as a holdout of the one footage with a matte.
		for (const clip of project.clips) {
			const holdout = holdoutFootage(project, clip.id);
			if (holdout && 'error' in holdout)
				resolved.diagnostics.push({
					level: 'error',
					clip: clip.id,
					field: 'layer',
					message: holdout.error
				});
		}
		return { ...common, words, transcriptHash: hashes.transcript, resolved, cutList };
	}
	// Program mode: clips resolve against the program transcript, and a broken cut list is an
	// error of the project (program time is undefined without it).
	const resolved = resolveMotionProject(project, cutList.words, musicBeats, {
		...look,
		end: programEnd(project, cutList),
		files: checked,
		cutEdges: cutEdges(cutList.cuts)
	});
	resolved.diagnostics.unshift(...problemDiagnostics(cutList.diagnostics), ...musicDiagnostics);
	return {
		...common,
		words: cutList.words,
		transcriptHash: cutList.words ? wordsHash(cutList.words) : null,
		resolved,
		cutList
	};
}

/**
 * Where a file that clip props name (`{ "file": … }`) is on disk, or why it cannot be served.
 * Only files inside the project folder are: props never open other paths.
 */
function projectFile(dir: string, file: string): { abs: string } | { error: string } {
	if (/^[a-z][a-z0-9+.-]+:/i.test(file))
		return {
			error: `"${file}" is a URL, not a project file; put it in props as a plain string.`
		};
	const abs = path.resolve(dir, file);
	const rel = path.relative(dir, abs);
	if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel))
		return {
			error: `"${file}" is not inside the project folder (${dir}); props can name only files inside it.`
		};
	let st: ReturnType<typeof statSync>;
	try {
		st = statSync(abs, { throwIfNoEntry: false });
	} catch (error) {
		return { error: `Cannot read "${file}": ${(error as Error).message}` };
	}
	if (!st) return { error: `File not found: ${abs} ("${file}", relative to the project folder).` };
	if (!st.isFile()) return { error: `"${file}" is not a file (${abs}).` };
	return { abs };
}

/** The block and props of every excerpt's end card. */
const endCards = (project: MotionProject) =>
	(project.excerpts ?? []).flatMap((e) =>
		e.end ? [{ block: e.end.block ?? END_CARD_BLOCK, props: e.end.props }] : []
	);

/** Every file clip props name, checked (see `ProjectFiles`); undefined when props name none. */
function propFilesOf(
	project: MotionProject,
	dir: string
): Record<string, string | null> | undefined {
	const out: Record<string, string | null> = {};
	for (const clip of [...project.clips, ...endCards(project)])
		for (const { file } of propFileRefs(clip.props)) {
			if (file in out) continue;
			const found = projectFile(dir, file);
			out[file] = 'error' in found ? found.error : null;
		}
	return Object.keys(out).length ? out : undefined;
}

/**
 * Places the loaded music in the program against its words, as the program resolver does, and
 * fills in each item's place, beats and bar grid. Returns the beats for the clips and why an
 * item could not be placed.
 */
function placeLoadedMusic(
	music: LoadedMusic[],
	project: MotionProject,
	inputs: ProgramInputs,
	cutList: CutList,
	words: MotionWord[] | null
): { beats: MusicBeats[]; diagnostics: ProgramDiagnostic[] } {
	const { placed, diagnostics } = placeMusic(project, {
		tracks: inputs.tracks,
		words,
		sounds: inputs.sounds,
		stage: 'program',
		end: programEnd(project, cutList)
	});
	// As `resolveProgram` does: where the cut list (or `duration`) fixes the program length, the
	// beats run to each item's end. Its warnings are the program's to report.
	const frames =
		cutList.mode === 'program'
			? (cutList.frames ??
				(project.duration !== undefined ? Math.round(project.duration * project.fps) : null))
			: null;
	const { beats, byItem } = musicEnds(
		project,
		placed,
		frames === null ? null : frames / project.fps,
		[]
	);
	music.forEach((m, i) => {
		m.placed = placed[i];
		m.beats = byItem[i];
		const corrected = m.music.tempo !== undefined || m.music.downbeat !== undefined;
		if (m.beats && m.analysis) m.bars = barRows(m.beats.grid, m.analysis.bars, corrected);
	});
	return { beats, diagnostics };
}

/**
 * The bar grid of each music item with beats, as text for `check`: one line per bar with its
 * program time, tempo, energy and first beats. A BPM column at twice (or half) the tempo you
 * hear means the analyzer chose the wrong level: set `"tempo": "half"` (or `"double"`).
 */
export function describeMusicGrid(loaded: LoadedMotionProject): string {
	const parts: string[] = [];
	// As written for seconds; an anchor shows where it resolved.
	const seconds = (written: unknown, resolved: number) =>
		written === undefined || typeof written === 'number'
			? `${written ?? 0}s`
			: `${resolved.toFixed(2)}s (${JSON.stringify(written)})`;
	for (const m of loaded.music) {
		if (!m.analysis || !m.beats) continue;
		const { music, analysis } = m;
		const factor = music.tempo === 'double' ? 2 : music.tempo === 'half' ? 0.5 : 1;
		const by = [analysis.analyzer.name, analysis.analyzer.version, analysis.analyzer.model]
			.filter(Boolean)
			.join(' ');
		const corrections = [
			music.tempo && `tempo ${music.tempo}`,
			music.downbeat !== undefined && `downbeat ${music.downbeat}`,
			music.shift !== undefined && `shift ${music.shift}s`
		].filter(Boolean);
		const bars = m.bars.filter((b) => b.bar > 0).length;
		parts.push(
			[
				`music ${music.id ? `"${music.id}" ` : ''}${music.src} · ${music.beats} (${by}) · from ${seconds(music.from, m.placed?.from ?? 0)}${music.in !== undefined ? ` in ${music.in}s` : ''}${music.until !== undefined ? ` until ${seconds(music.until, m.placed?.until ?? 0)}` : ''}`,
				`  ${(analysis.tempo * factor).toFixed(1)} BPM · ${analysis.beatsPerBar ?? '?'} beats per bar · ${m.beats.grid.length} beats · ${bars} bars${corrections.length ? ` · corrections: ${corrections.join(', ')}` : ''}`,
				m.bars.length
					? formatBarGrid(m.bars)
					: '  no downbeats: bar anchors are not available, beat anchors are'
			].join('\n')
		);
	}
	return parts.join('\n\n');
}

/**
 * Short hashes of the files a program's pixels depend on besides footage, by the name the
 * project gives them. A block, custom shot or transition covers every file its bundle reads (the
 * helpers it imports, their imports, images loaded through them), a CSS file the files its
 * `url()`s point to, and a clip prop naming a project file that file; fonts their contents.
 * Each segment hashes only the names on screen in it, so an edit invalidates only its segments.
 */
async function assetHashes(loaded: LoadedMotionProject): Promise<Record<string, string>> {
	const { project, dir } = loaded;
	const custom = (name: string, ext: RegExp) => (ext.test(name) ? [name] : []);
	const code = new Set([
		...project.clips.map((c) => c.block),
		...endCards(project).map((c) => c.block),
		...(project.shots ?? []).flatMap((s) => custom(s.shot, /\.(ts|js)$/)),
		...[...(project.cuts ?? []), ...(project.shots ?? []), ...project.clips].flatMap((item) =>
			item.transition
				? custom(
						typeof item.transition === 'string' ? item.transition : item.transition.type,
						/\.svelte$/
					)
				: []
		)
	]);
	const css = new Set(project.css ?? []);
	const fonts = new Set((project.fonts ?? []).map((f) => f.src));
	const out: Record<string, string> = {};
	/** Content hashes of files read so far, by absolute path (null: missing). */
	const seen = new Map<string, string | null>();
	const contentOf = async (abs: string) => {
		if (!seen.has(abs)) {
			const content = await fs.readFile(abs).catch(() => null);
			seen.set(abs, content ? shortHash(content) : null);
		}
		return seen.get(abs)!;
	};
	/** One hash over files: their paths (relative to the project) and contents. */
	const hashFiles = async (files: string[]) =>
		shortHash(
			JSON.stringify(
				await Promise.all(
					[...new Set(files)].sort().map(async (f) => [path.relative(dir, f), await contentOf(f)])
				)
			)
		);
	const inputs = await bundleInputs(
		loaded,
		[...code].map((name) => blockFile(dir, name))
	);
	for (const name of [...code].sort()) {
		const file = blockFile(dir, name);
		if (!(await contentOf(file))) continue;
		out[name] = await hashFiles(inputs.get(file) ?? [file]);
	}
	for (const name of [...css].sort()) {
		const file = path.resolve(dir, name);
		const text = await fs.readFile(file, 'utf8').catch(() => null);
		if (text === null) continue;
		const targets: string[] = [];
		rebaseCssUrls(text, path.dirname(file), targets);
		out[name] = await hashFiles([file, ...targets]);
	}
	for (const name of [...fonts].sort()) {
		const hash = await contentOf(path.resolve(dir, name));
		if (hash) out[name] = hash;
	}
	for (const name of propFiles([...project.clips, ...endCards(project)].map((c) => c.props))) {
		if (name in out) continue;
		const file = path.resolve(dir, name);
		const st = await fs.stat(file).catch(() => null);
		const hash = st?.isFile() ? await contentOf(file) : null;
		if (hash) out[name] = hash;
	}
	return out;
}

/**
 * The files every entry of a build reads, by entry (absolute paths): what each entry imports,
 * followed through the metafile. Inputs that are not files (`ns:…`) are left out. Pure.
 */
export function entryInputs(
	metafile: {
		inputs: Record<string, { imports: { path: string }[] }>;
		outputs: Record<string, { entryPoint?: string }>;
	},
	dir: string
): Map<string, string[]> {
	const out = new Map<string, string[]>();
	for (const { entryPoint } of Object.values(metafile.outputs)) {
		if (!entryPoint) continue;
		const read = new Set([entryPoint]);
		for (const key of read)
			for (const { path: next } of metafile.inputs[key]?.imports ?? [])
				if (next in metafile.inputs) read.add(next);
		out.set(
			path.resolve(dir, entryPoint),
			[...read].filter((key) => !/^[a-z-]+:/.test(key)).map((key) => path.resolve(dir, key))
		);
	}
	return out;
}

/**
 * Every file each entry's bundle reads (esbuild's metafile), by entry. All entries are built in
 * one run, which compiles what they share once; when one does not build, each is built alone and
 * the broken one is left out: its own file stands for it, and rendering reports the error.
 */
async function bundleInputs(
	loaded: LoadedMotionProject,
	entries: string[]
): Promise<Map<string, string[]>> {
	const found = [...new Set(entries)].filter((entry) => existsSync(entry));
	if (!found.length) return new Map();
	const { esbuild, options } = await bundleOptions();
	const inputsOf = async (entryPoints: string[]) => {
		const result = await esbuild.build({
			...options,
			entryPoints,
			absWorkingDir: loaded.dir,
			format: 'esm',
			write: false,
			metafile: true,
			outdir: path.join(os.tmpdir(), 'vf-inputs')
		});
		return entryInputs(result.metafile!, loaded.dir);
	};
	try {
		return await inputsOf(found);
	} catch {
		const alone = await Promise.all(
			// Not buildable now: hashed by its own contents.
			found.map((entry) => inputsOf([entry]).catch(() => new Map<string, string[]>()))
		);
		return new Map(alone.flatMap((inputs) => [...inputs]));
	}
}

/**
 * The resolved program for one format (see `resolveProgram`), with the hashes of the files
 * behind it; with `excerpt`, that excerpt's program. `write` also saves it as
 * `.visualfries/program/<format>.json` (`<excerpt>.<format>.json`) next to the project.
 */
export async function motionProgram(
	loaded: LoadedMotionProject,
	opts: { format?: string; excerpt?: string; chunkSeconds?: number; write?: boolean } = {}
): Promise<{ program: ResolvedProgram; file: string | null }> {
	const hashes: ProgramHashes = {
		...loaded.hashes,
		assets: await timings.time('asset hashes', () => assetHashes(loaded)),
		music: loaded.musicHash,
		brand: loaded.brand.hash,
		style: loaded.style.hash
	};
	const program = resolveProgram(loaded.project, { ...loaded.inputs, hashes }, opts);
	if (!opts.write) return { program, file: null };
	const name = `${opts.excerpt ? `${opts.excerpt}.` : ''}${program.format.name}.json`;
	const file = path.join(loaded.dir, '.visualfries', 'program', name);
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(file, JSON.stringify(program, null, 2) + '\n');
	return { program, file };
}

/** Throws when a requested clip id does not exist in the project. */
export function assertKnownClips(loaded: LoadedMotionProject, clipIds?: string[]) {
	const known = loaded.project.clips.map((c) => c.id);
	const unknown = (clipIds ?? []).filter((id) => !known.includes(id));
	if (unknown.length) {
		throw new Error(
			`Unknown clip ${unknown.map((id) => `"${id}"`).join(', ')}. Clips: ${known.join(', ')}`
		);
	}
}

/** Throws on errors of the given clips (all clips when omitted), including clips that failed to resolve. */
export function assertNoErrors(loaded: LoadedMotionProject, clipIds?: string[]) {
	const errors = loaded.resolved.diagnostics.filter(
		(d) => d.level === 'error' && (!clipIds || !d.clip || clipIds.includes(d.clip))
	);
	const known = new Set([...loaded.project.clips.map((c) => c.id)]);
	for (const id of clipIds ?? []) {
		if (!known.has(id))
			errors.push({
				level: 'error',
				clip: id,
				field: 'id',
				message: `Unknown clip. Clips: ${[...known].join(', ')}`
			});
	}
	if (errors.length) {
		throw new Error(
			'Project has errors:\n' +
				errors.map((e) => `  ${e.clip ?? '-'} ${e.field}: ${e.message}`).join('\n')
		);
	}
}

// ---------------------------------------------------------------- bundling

/**
 * What the page may read: whole `roots` (the bundle and extracted footage) and single `files`
 * (declared fonts and assets the project CSS points to). Nothing else in the project is served.
 */
export type BundleResult = {
	dir: string;
	html: string;
	roots: string[];
	files: string[];
	/**
	 * Extracted footage and, in program mode, the map from program to source frames; `warnings`
	 * about frames that could not be made (a clean plate without background); for an excerpt,
	 * `heads` and `tops` (see `StageSegment.heads`).
	 */
	footage: {
		frames: Record<string, FootageFrames>;
		map: FootageMap | null;
		warnings?: string[];
		heads?: StageSegment['heads'];
		tops?: StageSegment['tops'];
	};
	/** The project's brand; the program stage sets its tokens on the whole stage. */
	brand: ResolvedBrand;
	/**
	 * Props of the clips that name project files, by clip id, with each `{ file }` replaced by its
	 * served URL. The pages get these; the resolved clips keep the paths.
	 */
	props: Record<string, Record<string, unknown>>;
};

const BUILTIN_PREFIX = '@visualfries/';
/** Blocks that ship with VisualFries; a clip names them as `"block": "@visualfries/captions"`. */
const BUILTIN_BLOCKS: Record<string, string> = {
	arrows: 'Arrows.svelte',
	captions: 'Captions.svelte',
	'end-card': 'EndCard.svelte',
	kinetic: 'Kinetic.svelte',
	screen: 'Screen.svelte',
	'speaker-depth': 'SpeakerDepth.svelte',
	subject: 'SubjectLayer.svelte',
	wall: 'Wall.svelte'
};

export function blockFile(dir: string, block: string): string {
	if (!block.startsWith(BUILTIN_PREFIX)) return path.resolve(dir, block);
	const file = BUILTIN_BLOCKS[block.slice(BUILTIN_PREFIX.length)];
	return file ? path.join(HERE, 'blocks', file) : path.join(HERE, 'blocks', '__missing__');
}

/** The package ships .js; tests bundle straight from the TypeScript source. */
export const ownModule = (name: string) =>
	existsSync(path.join(HERE, `${name}.js`))
		? path.join(HERE, `${name}.js`)
		: path.join(HERE, `${name}.ts`);

/** Marks a resolve VisualFries asks for itself, so its own `onResolve` lets it through. */
const OWN_COPY = { visualfries: 'own copy' };

/**
 * esbuild with the settings blocks are bundled with: Svelte components and `.svelte.js`
 * modules compiled for the browser, `visualfries/motion` resolved to this package, and other
 * packages found from the importing file as Node finds them (node_modules of the project and
 * the folders above it). Svelte and GSAP are always VisualFries's own copies, also when the
 * project has others installed: the page runs one Svelte runtime and one GSAP.
 */
export async function bundleOptions() {
	const esbuild = await import('esbuild');
	const { compile, compileModule } = await import('svelte/compiler');
	const motionIndex = ownModule('index');
	const packageRoot = path.resolve(HERE, '..', '..');
	const nodePaths = [
		path.join(packageRoot, 'node_modules'),
		path.resolve(path.dirname(require.resolve('svelte/package.json')), '..'),
		path.resolve(path.dirname(require.resolve('gsap/package.json')), '..')
	];
	const plugin: import('esbuild').Plugin = {
		name: 'visualfries-motion',
		setup(build) {
			build.onResolve({ filter: /^visualfries\/motion$/ }, () => ({ path: motionIndex }));
			build.onResolve({ filter: /^(svelte|gsap)(\/.*)?$/ }, async (args) => {
				if (args.pluginData === OWN_COPY) return undefined;
				const own = await build.resolve(args.path, {
					kind: args.kind,
					importer: args.importer,
					resolveDir: HERE,
					pluginData: OWN_COPY
				});
				if (own.errors.length) return { errors: own.errors };
				return {
					path: own.path,
					namespace: own.namespace,
					external: own.external,
					sideEffects: own.sideEffects,
					suffix: own.suffix
				};
			});
			build.onLoad({ filter: /\.svelte$/ }, async (args) => {
				const source = await fs.readFile(args.path, 'utf8');
				const out = compile(source, {
					filename: args.path,
					generate: 'client',
					css: 'injected',
					dev: false
				});
				return { contents: out.js.code, loader: 'js', resolveDir: path.dirname(args.path) };
			});
			build.onLoad({ filter: /\.svelte\.(js|ts)$/ }, async (args) => {
				let source = await fs.readFile(args.path, 'utf8');
				if (args.path.endsWith('.ts'))
					source = (await esbuild.transform(source, { loader: 'ts' })).code;
				const out = compileModule(source, {
					filename: args.path,
					generate: 'client',
					dev: false
				});
				return { contents: out.js.code, loader: 'js', resolveDir: path.dirname(args.path) };
			});
		}
	};
	return {
		esbuild,
		options: {
			bundle: true,
			nodePaths,
			conditions: ['svelte', 'browser'],
			mainFields: ['svelte', 'browser', 'module', 'main'],
			logLevel: 'silent' as const,
			loader: { '.png': 'dataurl' as const, '.jpg': 'dataurl' as const, '.svg': 'text' as const },
			plugins: [plugin]
		}
	};
}

/** The package an import names: `three` for `three/addons/…`, `@scope/name` for `@scope/name/x`. */
function packageName(spec: string): string {
	const parts = spec.split('/');
	return parts.slice(0, spec.startsWith('@') ? 2 : 1).join('/');
}

/**
 * A bundle error that says how to install the packages blocks import but the project lacks
 * (one line per package, naming the files that import it), or null when no package is missing.
 * A package that is installed but has no such file or export, a Node built-in and a `#` import
 * keep esbuild's own message and its notes.
 */
export function missingPackages(error: unknown, dir: string, nodePaths: string[]): Error | null {
	const errors = (error as { errors?: import('esbuild').Message[] })?.errors;
	if (!errors?.length) return null;
	const installed = (name: string, from: string) => {
		for (let at = from; ; at = path.dirname(at)) {
			if (existsSync(path.join(at, 'node_modules', name, 'package.json'))) return true;
			if (path.dirname(at) === at) break;
		}
		return nodePaths.some((p) => existsSync(path.join(p, name, 'package.json')));
	};
	/** Per missing package, the files that import it. */
	const missing = new Map<string, Set<string>>();
	const other: string[] = [];
	let builtin = false;
	for (const e of errors) {
		const spec = /^Could not resolve "([^"]+)"$/.exec(e.text)?.[1];
		const file = e.location ? path.resolve(e.location.file) : null;
		const bare = !!spec && !/^[./#]|:/.test(spec);
		if (bare && isBuiltin(spec)) builtin = true;
		const name = bare && !isBuiltin(spec) ? packageName(spec) : null;
		if (file && name && !installed(name, path.dirname(file))) {
			if (!missing.has(name)) missing.set(name, new Set());
			missing.get(name)!.add(file);
		} else {
			const at = e.location ? `${e.location.file}:${e.location.line}:${e.location.column}: ` : '';
			other.push([`${at}${e.text}`, ...e.notes.map((n) => `  ${n.text}`)].join('\n'));
		}
	}
	// A built-in alone: esbuild's message drops the note that says it is one.
	if (!missing.size && !builtin) return null;
	const lines = [...missing].map(([name, files]) => missingPackageLine(name, [...files], dir));
	return new Error([...lines, ...other].join('\n'));
}

/** The program frames pages will draw, and whether footage files are extracted for them alone. */
export type DrawnSpans = { spans: Spans; files: boolean };
type Spans = { startFrame: number; frames: number }[];

/**
 * Compile the project's blocks together with the stage runtime into one page. `program` is the
 * program the pages draw when it is not the project's own (another format, an excerpt): its
 * footage map then decides which footage frames are extracted. `only`: the program frames the
 * pages will draw (see `extractFootage`); a list of them alone narrows only footage behind a URL.
 */
export async function bundleMotionProject(
	loaded: LoadedMotionProject,
	clips: ResolvedClip[],
	program?: ResolvedProgram,
	only?: DrawnSpans | Spans
): Promise<BundleResult> {
	// A project without cuts or shots can draw any footage frame: a partial matte must cover all
	// of them (programs check their own reads before they bundle).
	await (await import('./matte-project.js')).assertClipsMatteCovers(loaded);
	const { esbuild, options } = await bundleOptions();
	const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-motion-'));
	const stageModule = ownModule('stage');

	const used = blockImports(loaded, clips);
	const entry = [
		`import { createMotionStage } from ${JSON.stringify(stageModule)};`,
		...used.imports,
		`window.__vfMotionStage = createMotionStage({ blocks: ${used.blocks}, animatable: ${used.animatable}, fonts: window.__vfFonts, css: window.__vfCss, invalidate: window.__vfInvalidate });`
	].join('\n');

	await timings.time('bundle esbuild', () =>
		esbuild
			.build({
				...options,
				stdin: {
					contents: entry,
					resolveDir: loaded.dir,
					sourcefile: 'motion-entry.js',
					loader: 'js'
				},
				format: 'iife',
				outfile: path.join(outDir, 'bundle.js')
			})
			.catch((error) => {
				throw missingPackages(error, loaded.dir, options.nodePaths) ?? error;
			})
	);

	const roots = [outDir];
	const { fonts, files, props, css } = await pageAssets(loaded, clips);
	const footage = await timings.time('bundle footage', () =>
		extractFootage(
			loaded,
			clips,
			program,
			Array.isArray(only) ? { spans: only, files: false } : only
		)
	);
	roots.push(...footage.roots);
	const cssBundle = path.join(outDir, 'bundle.css');
	const cssLink = existsSync(cssBundle) ? '<link rel="stylesheet" href="bundle.css">' : '';
	const html = path.join(outDir, 'index.html');
	await fs.writeFile(
		html,
		`<!doctype html><meta charset="utf-8">${cssLink}<script>window.__vfFonts=${JSON.stringify(fonts)};window.__vfCss=${JSON.stringify(
			css
		)};window.__vfInvalidate=new URLSearchParams(location.search).get('invalidate')||undefined;</script><body><script src="bundle.js"></script></body>`
	);
	return {
		dir: outDir,
		html,
		roots,
		files,
		footage: {
			frames: footage.frames,
			map: footage.map,
			warnings: footage.warnings,
			...(footage.heads ? { heads: footage.heads } : {}),
			...(footage.tops ? { tops: footage.tops } : {})
		},
		brand: loaded.brand.resolved,
		props
	};
}

/**
 * The blocks `clips` use, each checked to exist: an entry's `import` lines and the `blocks` and
 * `animatable` objects (JavaScript source) that name them.
 */
export function blockImports(loaded: LoadedMotionProject, clips: ResolvedClip[]) {
	const blocks = [...new Set(clips.map((c) => c.block))];
	for (const block of blocks) {
		if (!existsSync(blockFile(loaded.dir, block)))
			throw new Error(
				block.startsWith(BUILTIN_PREFIX)
					? `Unknown built-in block "${block}". Built-in blocks: ${Object.keys(BUILTIN_BLOCKS)
							.map((b) => BUILTIN_PREFIX + b)
							.join(', ')}.`
					: `Block file not found: ${block}`
			);
	}
	return {
		imports: blocks.map(
			(b, i) => `import B${i}, * as M${i} from ${JSON.stringify(blockFile(loaded.dir, b))};`
		),
		blocks: `{ ${blocks.map((b, i) => `${JSON.stringify(b)}: B${i}`).join(', ')} }`,
		animatable: `{ ${blocks.map((b, i) => `${JSON.stringify(b)}: M${i}.animatable`).join(', ')} }`
	};
}

/**
 * What a page loads besides its bundle, with every file as its served URL (`originUrl`): the
 * fonts, the props of clips that name files, the project CSS, and `files`, every file named.
 */
export async function pageAssets(loaded: LoadedMotionProject, clips: ResolvedClip[]) {
	const files: string[] = [];
	// Project fonts, then the brand's (already absolute); the same face twice is loaded once.
	const faces = [
		...(loaded.project.fonts ?? []).map((f) => ({ ...f, src: path.resolve(loaded.dir, f.src) })),
		...loaded.brand.fonts
	].filter(
		(f, i, all) =>
			all.findIndex(
				(g) =>
					g.family === f.family && g.src === f.src && g.weight === f.weight && g.style === f.style
			) === i
	);
	const fonts = faces.map((f) => {
		files.push(f.src);
		return { family: f.family, url: originUrl(f.src), weight: f.weight, style: f.style };
	});
	files.push(...loaded.brand.assets);
	// Files clip props name: each one is served alone, and the page's copy of the props has its URL.
	const props: BundleResult['props'] = {};
	for (const clip of clips) {
		const served = withFileUrls(clip.props, (file) => {
			const found = projectFile(loaded.dir, file);
			if ('error' in found) throw new Error(`Clip "${clip.id}": props: ${found.error}`);
			files.push(found.abs);
			return originUrl(found.abs);
		});
		if (served !== clip.props) props[clip.id] = served;
	}
	let css = '';
	for (const file of loaded.project.css ?? []) {
		const abs = path.resolve(loaded.dir, file);
		css += rebaseCssUrls(await fs.readFile(abs, 'utf8'), path.dirname(abs), files) + '\n';
	}
	return { fonts, files, props, css };
}

/** Project CSS is inlined into a page elsewhere; make its relative url(...) absolute. */
function rebaseCssUrls(css: string, dir: string, files: string[]): string {
	return css.replace(/url\((\s*['"]?)([^'")]+)(['"]?\s*)\)/g, (all, open, ref, close) => {
		if (/^(data:|https?:|#)/.test(ref)) return all;
		// Keep `#fragment` and `?query` (SVG filters and masks point into a file).
		const cut = ref.search(/[?#]/);
		const file = cut === -1 ? ref : ref.slice(0, cut);
		const suffix = cut === -1 ? '' : ref.slice(cut);
		const abs = file.startsWith('file:') ? fileURLToPath(file) : path.resolve(dir, file);
		files.push(abs);
		return `url(${open}${originUrl(abs)}${suffix}${close})`;
	});
}

// ---------------------------------------------------------------- browser

export function findChromium(): string | undefined {
	// Same order as `visualfries doctor`; without a match Playwright uses its own build.
	const candidates = [
		process.env.VISUALFRIES_CHROMIUM_PATH,
		process.env.VISUALFRIES_CHROMIUM, // earlier name, kept for existing setups
		process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
		'/usr/bin/chromium',
		'/usr/bin/chromium-browser',
		'/usr/bin/google-chrome',
		'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
	];
	return candidates.find((c) => c && existsSync(c));
}

type RouteLike = {
	request(): { url(): string };
	fulfill(response: {
		status: number;
		body?: Buffer | string;
		contentType?: string;
	}): Promise<void>;
};
type PageLike = {
	goto(url: string): Promise<unknown>;
	route(url: string, handler: (route: RouteLike) => unknown): Promise<void>;
	context?(): {
		addCookies(cookies: { name: string; value: string; url: string }[]): Promise<void>;
	};
	evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
	locator(sel: string): {
		screenshot(opts: {
			omitBackground?: boolean;
			type?: 'png' | 'jpeg';
			quality?: number;
		}): Promise<Buffer>;
	};
	on(event: 'pageerror' | 'console' | 'crash' | 'close', fn: (e: any) => void): void;
	close(): Promise<void>;
};
export type BrowserLike = { newPage(opts: object): Promise<PageLike>; close(): Promise<void> };

/**
 * The Chromium binary `launch` starts: the one `findChromium` finds, else Playwright's own
 * build; null without either.
 */
export async function chromiumExecutable(): Promise<string | null> {
	const found = findChromium();
	if (found) return found;
	try {
		const { chromium } = await import('playwright');
		const own = chromium.executablePath();
		return own && existsSync(own) ? own : null;
	} catch {
		return null;
	}
}

export async function launch(): Promise<BrowserLike> {
	let chromium: { launch(opts: object): Promise<unknown> };
	try {
		({ chromium } = await import('playwright'));
	} catch {
		throw new Error(
			'playwright is required for rendering. Install it with `npm install playwright` (it is an optional peer dependency).'
		);
	}
	const executablePath = findChromium();
	const route = process.env.VISUALFRIES_ASSET_ROUTE === '1';
	// The page origin stays ${ORIGIN}; Chromium sends its requests to the asset server.
	const args = route
		? CHROMIUM_FLAGS
		: [
				...CHROMIUM_FLAGS,
				`--host-resolver-rules=MAP ${new URL(ORIGIN).hostname} 127.0.0.1:${await assets.port()}`
			];
	const browser = await timings.time(
		'browser launch',
		() => chromium.launch({ executablePath, args }) as unknown as Promise<BrowserLike>
	);
	if (!route) servedBrowsers.add(browser);
	return browser;
}

/** Serves the files of every render page `launch` opens (see asset-server.ts). */
const assets = createAssetServer({ missing: uncomposedCutOut, prepare: composeCutOut });
/** Browsers whose pages reach `assets`. */
const servedBrowsers = new WeakSet<object>();

/**
 * Lets `page` load the files of `bundle`: from `assets` when its browser reaches it, else through
 * request interception. What `assets` holds of the page goes when the page does, also when its
 * browser closes first; `release` lets go of it earlier.
 */
async function serveBundle(
	browser: BrowserLike,
	page: PageLike,
	bundle: Pick<BundleResult, 'roots' | 'files'>,
	errors: string[]
): Promise<Pick<ServedPage, 'release'> & Partial<Pick<ServedPage, 'receive'>>> {
	if (servedBrowsers.has(browser) && page.context) {
		const served = assets.allow({ roots: bundle.roots, files: bundle.files }, errors);
		page.on('close', served.release);
		try {
			await page.context().addCookies([{ name: PAGE_COOKIE, value: served.id, url: ORIGIN }]);
		} catch (error) {
			served.release();
			throw error;
		}
		return served;
	}
	await page.route(`${ORIGIN}/**`, (route) => serveAllowed(route, bundle, errors));
	return { release() {} };
}

/** The path a cut-out not composed yet will have (its range folder resolved), else null. */
async function uncomposedCutOut(file: string): Promise<string | null> {
	const cutOut = subjectRequest(file);
	if (!cutOut) return null;
	return path.join(await fs.realpath(cutOut.folder), 'subject', path.basename(file));
}

/** The file to serve for `real`: a cut-out not composed yet is composed first, with its block. */
async function composeCutOut(real: string): Promise<string> {
	const cutOut = subjectRequest(real);
	if (!cutOut || existsSync(real)) return real;
	try {
		return (await ensureSubjectFrame(cutOut.folder, cutOut.frame, ffmpeg)) ?? real;
	} catch (error) {
		throw new Error(`Could not make the cut-out ${real}: ${(error as Error).message}`);
	}
}

/**
 * How a page hands over a captured frame: PNG (lossless, the default) or JPEG at
 * `JPEG_QUALITY`, which is faster to encode and to move over the DevTools protocol. JPEG is for
 * opaque frames that go straight into a lossy H.264 encode. `raw` is the PNG's pixels as RGBA
 * bytes, posted to the asset server: the encoder gets the same frames without compressing,
 * base64 or the DevTools protocol. `yuv` is posted too, already converted to what the encoder
 * stores (`yuv.ts`): less than half the bytes of `raw`, and chroma averaged by the page instead of
 * ffmpeg. Both need html-in-canvas and a browser from `launch`.
 */
export type CaptureFormat = 'png' | 'jpeg' | 'raw' | 'yuv';
/** Quality of JPEG frame captures (0–1): part of a chunk's hash. */
export const JPEG_QUALITY = 0.95;

export type MotionPage = {
	mode: 'html-in-canvas' | 'dom';
	capture(frame: number, format?: CaptureFormat): Promise<Buffer>;
	check(frames: number[]): Promise<{
		errors: { frame: number; message: string }[];
		warnings: { frame: number; message: string }[];
		/** Program pages: how much of the footage each clip hides at each frame checked. */
		covers: CoverSample[];
	}>;
	close(): Promise<void>;
};

/**
 * Longest a page may take to load a clip or render one frame. A frame normally takes well under a
 * second; past this the page is stuck (a block that never returns, a renderer that stopped).
 */
const PAGE_TIMEOUT_MS = 60_000;

/** The page's own message, without Playwright's prefix and the bundle stack trace. */
function pageMessage(error: unknown): string {
	return (error as Error).message.replace(/^page\.evaluate: (Error: )?/, '').split('\n    at ')[0];
}

/** What the page loads: the clip, or the segment's clips, with the bundle's served props. */
function servedProps(target: StageTarget, props: BundleResult['props'] | undefined): unknown {
	if (!props || !Object.keys(props).length) return target.data;
	const swap = <T extends { id: string; props: Record<string, unknown> }>(clip: T): T =>
		props[clip.id] ? { ...clip, props: props[clip.id] } : clip;
	if (target.load === 'load') return swap(target.data as ResolvedClip);
	const segment = target.data as StageSegment;
	return { ...segment, clips: segment.clips.map(swap) };
}

/** One page with one clip loaded (see `openStagePage`). Exported for tests. */
export async function openClip(
	browser: BrowserLike,
	bundle: Pick<BundleResult, 'html' | 'roots' | 'files'> & Partial<Pick<BundleResult, 'props'>>,
	clip: ResolvedClip,
	opts: { invalidate?: string; timeout?: number } = {}
): Promise<MotionPage> {
	return openStagePage(
		browser,
		bundle,
		{ name: `Clip "${clip.id}"`, size: clip.size, alpha: clip.alpha, load: 'load', data: clip },
		opts
	);
}

/** What a page loads: one clip (`load`) or a segment of the program (`loadSegment`). */
export type StageTarget = {
	/** How errors name it: `Clip "intro"`, `Segment "seg2"`. */
	name: string;
	size: [number, number];
	alpha: boolean;
	load: 'load' | 'loadSegment';
	data: unknown;
};

/**
 * One page with a clip or a segment loaded. Every call fails as soon as the page crashes or
 * stops answering: Playwright leaves a call to a crashed page pending forever, so without this a
 * renderer crash would hang `render` instead of failing it.
 */
export async function openStagePage(
	browser: BrowserLike,
	bundle: Pick<BundleResult, 'html' | 'roots' | 'files'> & Partial<Pick<BundleResult, 'props'>>,
	target: StageTarget,
	opts: { invalidate?: string; timeout?: number } = {}
): Promise<MotionPage> {
	const { name } = target;
	const page = await browser.newPage({
		viewport: { width: target.size[0], height: target.size[1] },
		deviceScaleFactor: 1
	});
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(String(e)));
	page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
	let crashed = false;
	let onCrash: (() => void) | null = null;
	page.on('crash', () => {
		crashed = true;
		onCrash?.();
	});
	const timeout = opts.timeout ?? PAGE_TIMEOUT_MS;
	/** `prefix: message`, unless `settle` already named the clip in it. */
	const named = (prefix: string, error: unknown) => {
		const message = pageMessage(error);
		return message.startsWith(name) ? message : `${prefix}: ${message}`;
	};
	/** `work`, or an error as soon as the page crashes or `ms` pass. One call at a time. */
	async function settle<T>(what: string, work: Promise<T>, ms = timeout): Promise<T> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const failure = new Promise<never>((_, reject) => {
			const crash = () =>
				reject(
					new Error(
						`${name}: the browser page crashed during ${what} (Chromium's renderer process died).`
					)
				);
			if (crashed) return crash();
			onCrash = crash;
			timer = setTimeout(
				() =>
					reject(
						new Error(
							`${name}: ${what} did not finish within ${ms / 1000} s; the page stopped responding (a useFrame or useReady promise that never settles, or an endless loop).`
						)
					),
				ms
			);
		});
		work.catch(() => {}); // still pending when the page crashed; it may reject after the race
		try {
			return await Promise.race([work, failure]);
		} finally {
			clearTimeout(timer);
			onCrash = null;
		}
	}
	const { release, receive } = await serveBundle(browser, page, bundle, errors);
	let sent = 0;
	try {
		await settle(
			'loading',
			page.goto(originUrl(bundle.html) + (opts.invalidate ? `?invalidate=${opts.invalidate}` : ''))
		);
	} catch (error) {
		release();
		throw error;
	}
	let info: { mode: 'html-in-canvas' | 'dom' };
	try {
		info = await settle(
			'loading',
			page.evaluate(({ load, data }) => (window as any).__vfMotionStage[load](data), {
				load: target.load,
				data: servedProps(target, bundle.props)
			})
		);
	} catch (error) {
		release();
		throw new Error([named(`${name} failed to load`, error), ...errors].join('\n'));
	}
	/** What a page posts for a capture format; null for one it returns as an image. */
	const postedAs = (format: CaptureFormat): PixelFormat | null =>
		format === 'raw' ? 'rgba' : format === 'yuv' ? 'i420' : null;
	/** Where the page posts the next frame, and the pixels once they arrive. */
	const postedFrame = (format: CaptureFormat, as: PixelFormat) => {
		if (!receive || info.mode !== 'html-in-canvas')
			throw new Error(`${name}: ${format} capture needs html-in-canvas; use --capture png.`);
		const key = String(++sent);
		const pixels = receive(key, frameBytes(as, target.size));
		pixels.catch(() => {}); // reported through the frame that failed
		return { ask: { raw: framePath(key), as }, pixels };
	};
	return {
		mode: info.mode,
		async capture(frame, format = 'png') {
			if (errors.length) throw new Error(`${name} page errors:\n${errors.join('\n')}`);
			let r: Pick<FrameResult, 'image' | 'paintMs' | 'drawMs' | 'encodeMs'>;
			const as = postedAs(format);
			const posted = as && postedFrame(format, as);
			const t0 = performance.now();
			try {
				r = await settle(
					`frame ${frame}`,
					page.evaluate(
						([n, f]) => (window as any).__vfMotionStage.frame(n, f) as Promise<FrameResult>,
						[frame, posted?.ask ?? (format === 'jpeg' ? { jpeg: JPEG_QUALITY } : true)] as const
					)
				);
			} catch (error) {
				throw new Error(named(`${name}, frame ${frame}`, error));
			}
			if (timings.enabled) {
				const inPage = r.paintMs + (r.drawMs ?? 0) + (r.encodeMs ?? 0);
				timings.add('paint', r.paintMs);
				timings.add('draw', r.drawMs ?? NaN);
				timings.add('capture', r.encodeMs ?? NaN);
				timings.add('roundtrip', performance.now() - t0 - inPage);
			}
			// Thrown outside the frame's own work (an effect): this frame is already wrong.
			const missing = errors.find(isMissingFrame);
			if (missing) throw new Error(`${name}, frame ${frame}: ${missing}`);
			if (posted) return settle(`frame ${frame}`, posted.pixels);
			if (r.image) return Buffer.from(r.image.slice(r.image.indexOf(',') + 1), 'base64');
			return settle(
				`frame ${frame}`,
				page
					.locator('#vf-stage')
					.screenshot(
						format === 'jpeg'
							? { type: 'jpeg', quality: Math.round(JPEG_QUALITY * 100) }
							: { omitBackground: target.alpha, type: 'png' }
					)
			);
		},
		async check(frames) {
			// One call runs the whole list, so it gets the frame budget per ten frames.
			const found = await settle(
				'check',
				page.evaluate((list) => (window as any).__vfMotionStage.check(list), frames),
				timeout * Math.max(1, Math.ceil(frames.length / 10))
			);
			for (const e of errors) found.errors.push({ frame: -1, message: e });
			return found;
		},
		close: () => {
			release();
			return page.close();
		}
	};
}

/**
 * Serves `${ORIGIN}/@fs/<absolute path>` from disk through request interception: only allowed
 * folders and files. Used for browsers `launch` did not start (they cannot reach `assets`), and
 * with VISUALFRIES_ASSET_ROUTE=1.
 */
async function serveAllowed(
	route: RouteLike,
	allowed: Pick<BundleResult, 'roots' | 'files'>,
	errors: string[]
) {
	const answer = await answerFile(
		new URL(route.request().url()).pathname,
		[allowed],
		uncomposedCutOut
	);
	if (answer.status === 403) errors.push(`Blocked a request outside the project: ${answer.abs}`);
	if (answer.status !== 200) return route.fulfill({ status: answer.status });
	let file: string;
	try {
		file = await composeCutOut(answer.file);
	} catch (error) {
		errors.push((error as Error).message);
		return route.fulfill({ status: 404 });
	}
	try {
		const body = await fs.readFile(file);
		return route.fulfill({ status: 200, body, contentType: contentType(answer.abs) });
	} catch {
		return route.fulfill({ status: 404 });
	}
}

// ---------------------------------------------------------------- footage

export type VideoInfo = {
	width: number;
	height: number;
	fps: number;
	frames: number;
	/** Seconds from the first frame to the end of the last one. */
	duration: number;
	/** False when the frame intervals are not all equal (variable frame rate, dropped frames). */
	constant: boolean;
	/**
	 * An input seek reaches any frame: a constant rate in an indexed MP4 or MOV whose file starts
	 * at zero, so its kept timestamps (`-copyts`) are the ones a decode from the start sees.
	 * MPEG-TS seeks by bytes and misses by many frames. A source under one frame a second is not
	 * seeked: the frame showing at a range's start can lie before the seek's lead.
	 */
	seekable: boolean;
	/** Seconds from the file's start to the first frame (the sound often starts first). */
	start: number;
	/** The colour tags of the stream; not in probes older versions made. */
	colour?: SourceColour;
};

/** What `frameWindow` needs to know of a video. */
export type SeekableVideo = Pick<VideoInfo, 'seekable' | 'start'>;

/** A video read from its first frame. */
export const NO_SEEK: SeekableVideo = { seekable: false, start: 0 };

function ffprobeJson(file: string, args: string[]): Promise<any> {
	return new Promise((resolve, reject) => {
		const p = spawn(process.env.FFPROBE_PATH || 'ffprobe', [
			'-v',
			'error',
			...args,
			'-of',
			'json',
			file
		]);
		let out = '';
		let err = '';
		p.stdout.on('data', (d) => (out += d));
		p.stderr.on('data', (d) => (err += d));
		p.on('error', reject);
		p.on('close', (code) =>
			code === 0
				? resolve(JSON.parse(out))
				: reject(new Error(`ffprobe failed for ${file}: ${err.slice(-400)}`))
		);
	});
}

/**
 * Presentation timestamps (in time-base ticks) of the frames the first video stream shows.
 * Packets flagged for discard (edit-list preroll of a stream-copied cut) are left out.
 */
function packetTimestamps(file: string): Promise<number[]> {
	return new Promise((resolve, reject) => {
		const p = spawn(process.env.FFPROBE_PATH || 'ffprobe', [
			'-v',
			'error',
			'-select_streams',
			'v:0',
			'-show_entries',
			'packet=pts,flags',
			'-of',
			'csv=p=0',
			file
		]);
		let out = '';
		let err = '';
		p.stdout.on('data', (d) => (out += d));
		p.stderr.on('data', (d) => (err += d));
		p.on('error', reject);
		p.on('close', (code) =>
			code === 0
				? resolve(
						out
							.split('\n')
							.map((line) => line.split(','))
							.filter(([pts, flags = '']) => {
								const value = pts?.trim();
								return value && value !== 'N/A' && !flags.includes('D');
							})
							.map(([pts]) => Number(pts))
							.filter((n) => Number.isFinite(n))
					)
				: reject(new Error(`ffprobe failed for ${file}: ${err.slice(-400)}`))
		);
	});
}

/**
 * Size, nominal frame rate, frame count and duration of a video's first stream, from its packet
 * timestamps. `constant` is false when any frame interval differs from the others (a dropped or
 * repeated frame, a variable-frame-rate recording).
 */
function quarterTurn(stream: any): boolean {
	const fromSideData = (stream.side_data_list ?? []).find(
		(d: any) => d.rotation !== undefined
	)?.rotation;
	const rotation = Number(fromSideData ?? stream.tags?.rotate ?? 0);
	return Math.abs(rotation) % 180 === 90;
}

export async function probeVideo(file: string): Promise<VideoInfo> {
	const info = await ffprobeJson(file, [
		'-select_streams',
		'v:0',
		'-show_entries',
		'stream=width,height,r_frame_rate,time_base,start_time,color_transfer,color_space:stream_side_data=rotation:stream_tags=rotate:format=format_name,start_time'
	]);
	const stream = info.streams?.[0];
	if (!stream) throw new Error(`No video stream in ${file}`);
	const rate = (value: unknown) => {
		const [num, den] = String(value).split('/').map(Number);
		return den ? num / den : num;
	};
	const fps = rate(stream.r_frame_rate);
	const timeBase = rate(stream.time_base);
	const pts = (await packetTimestamps(file)).sort((x, y) => x - y);
	if (!pts.length) throw new Error(`No video frames in ${file}`);
	const step = 1 / fps / timeBase;
	let constant = true;
	for (let i = 1; i < pts.length; i++) {
		// Allow one tick of rounding; anything else is a gap or a repeat.
		if (Math.abs(pts[i] - pts[i - 1] - step) > 1) {
			constant = false;
			break;
		}
	}
	const start = Number(stream.start_time);
	return {
		// Decoders apply the rotation, so a portrait phone video decodes with swapped sides.
		...(quarterTurn(stream)
			? { width: stream.height, height: stream.width }
			: { width: stream.width, height: stream.height }),
		fps,
		frames: pts.length,
		duration: (pts[pts.length - 1] - pts[0]) * timeBase + 1 / fps,
		constant,
		seekable:
			constant &&
			fps >= 1 &&
			/\b(?:mp4|mov)\b/.test(String(info.format?.format_name)) &&
			Number(info.format?.start_time) === 0 &&
			start >= 0,
		start: start > 0 ? start : 0,
		colour: sourceColour(stream)
	};
}

/** A video's probe with its sound: what the probe cache keeps of a source. */
const probeFile = async (file: string): Promise<SourceProbe> => ({
	...(await probeVideo(file)),
	sound: await probeSound(file).catch(() => null)
});

/**
 * The probe of a footage's video or matte: the one shipped with the project for a URL (the URL
 * is then never probed), else the project's probe cache, made on first use.
 */
const footageProbe = (dir: string, shipped: SourceProbe | undefined, source: string) =>
	shipped && isUrl(source) ? Promise.resolve(shipped) : cachedProbe(dir, source, probeFile);

/** Colour tags read for probes shipped without them, by source. */
const headerColours = new Map<string, Promise<SourceColour>>();

/**
 * A probe shipped by an older version says nothing of the colours: they are read once from the
 * video's header. A header that cannot be read fails the render, or this machine would draw (and
 * cache) other colours than the ones beside it.
 */
async function withColour(probe: SourceProbe, source: string): Promise<SourceProbe> {
	if (probe.colour) return probe;
	const id = sourceId(source);
	if (!headerColours.has(id)) headerColours.set(id, headerColour(source));
	try {
		return { ...probe, colour: await headerColours.get(id) };
	} catch (error) {
		headerColours.delete(id);
		throw error;
	}
}

async function headerColour(source: string): Promise<SourceColour> {
	const entries = 'stream=color_transfer,color_space';
	const args = ['-rw_timeout', '20000000', '-select_streams', 'v:0', '-show_entries', entries];
	const read = () => ffprobeJson(source, args);
	const { streams } = await read()
		.catch(read)
		.catch((error) => {
			throw new Error(
				`The shipped probe of ${sourceId(source)} is from an older version and its colours could not be read. Make it again (visualfries probe <project> --write).`,
				{ cause: error }
			);
		});
	return sourceColour(streams?.[0] ?? {});
}

/**
 * Probes every footage video and matte of a project file and, with `write`, saves them beside it
 * as the probes it ships (`probeFileOf`). Run where the videos are files; the same project with
 * URLs in their place then renders without probing one.
 */
export async function probeProject(project: string, write = false) {
	const abs = path.resolve(project);
	const dir = path.dirname(abs);
	const { footage = {} } = JSON.parse(await fs.readFile(abs, 'utf8')) as MotionProject;
	const probes: ShippedProbes = {};
	for (const [name, { src, matte }] of Object.entries(footage)) {
		probes[name] = { src: await cachedProbe(dir, sourcePath(dir, src), probeFile) };
		if (matte) probes[name].matte = await cachedProbe(dir, sourcePath(dir, matte), probeFile);
	}
	const file = probeFileOf(abs);
	if (write) await fs.writeFile(file, JSON.stringify(probes, null, '\t') + '\n');
	return { file, written: write, probes };
}

/**
 * What stands for a source's content in hashes and cache keys: a file's size and time; a URL has
 * neither, so the frames and the length its probe gives. Null for a file that is not there.
 */
async function contentStamp(
	source: string,
	probe: () => Promise<SourceProbe>
): Promise<[number, number] | null> {
	if (isUrl(source)) {
		const { frames, duration } = await probe();
		return [frames, duration];
	}
	const st = await fs.stat(source).catch(() => null);
	return st ? [st.size, st.mtimeMs] : null;
}

/** What of a footage's `clean` setting decides its pixels: the settings and the image file. */
async function cleanHashInput(clean: NonNullable<MotionFootage['clean']>, dir: string) {
	const spec = clean === true ? {} : clean;
	const image = spec.image ? path.resolve(dir, spec.image) : null;
	const st = image ? await fs.stat(image).catch(() => null) : null;
	return {
		clean: spec.grow ?? null,
		image: image ? [path.relative(dir, image), st?.size, st?.mtimeMs] : null
	};
}

/** Default seconds extracted around the clips, for `offset` and delayed copies. */
export const FOOTAGE_MARGIN_SECONDS = 2;

function edgeFrame(clips: ResolvedClip[], startFrame: number, total: number) {
	if (total <= 0) return { first: 0, last: 0 };
	const before = clips.every((c) => c.startFrame + c.frames <= startFrame);
	const index = before ? 0 : total - 1;
	return { first: index, last: index };
}

/**
 * Cache key of one extracted range: source, matte, their sizes and times, frame rate and range.
 * `masks`: ranges with a matte hold grey masks and make cut-outs on request (footage-subject.ts),
 * a layout older builds cannot serve, so they never share a folder with it. `seek`: ranges
 * extracted by earlier seeks could hold a neighbouring frame (`-ss first/fps` at 29.97 over
 * 30000/1001), so none of them is reused. `colour`: plates made before it kept the video's own
 * matrix and HDR curve, which a JPEG cannot say, and showed other colours than the video.
 */
export function footageCacheKey(input: {
	src: string;
	matte: string | null;
	sizes: ([number, number] | null)[];
	fps: number;
	range: FrameRange;
}): string {
	const { sizes, fps, range } = input;
	const src = sourceId(input.src);
	const matte = input.matte && sourceId(input.matte);
	return createHash('sha1')
		.update(
			JSON.stringify({
				src,
				matte,
				sizes,
				fps,
				range,
				boxes: 1,
				seek: 3,
				colour: 1,
				...(matte ? { masks: 1 } : {})
			})
		)
		.digest('hex')
		.slice(0, 12);
}

export type FootageSource = {
	name: string;
	src: string;
	matte: string | null;
	info: VideoInfo;
	sizes: ([number, number] | null)[];
	/** Same constant frame rate as the project: footage frames are program frames (for `total`). */
	direct: boolean;
	/** How the matte is seeked (see `frameWindow`). */
	matteVideo: SeekableVideo;
	total: number;
	/** How the clean plates are made; null: none. */
	clean: CleanSpec | null;
};

/** Frames kept around what the clips show: `"all"` keeps every frame, otherwise seconds. */
const footageMargin = (margin: number | 'all' | undefined, total: number, fps: number) =>
	margin === 'all' ? total : Math.round((margin ?? FOOTAGE_MARGIN_SECONDS) * fps);

/** How a footage's `clean` setting builds its plates; null without one. */
function cleanSpecOf(
	name: string,
	spec: NonNullable<MotionProject['footage']>[string],
	hasMatte: boolean,
	dir: string
): CleanSpec | null {
	if (spec.clean === undefined) return null;
	if (!hasMatte)
		throw new Error(
			`Footage "${name}": "clean" needs a matte to know where the subject is. Add "matte" (visualfries matte).`
		);
	const options = spec.clean === true ? {} : spec.clean;
	return {
		...(options.image ? { image: path.resolve(dir, options.image) } : {}),
		...(options.grow !== undefined ? { grow: options.grow } : {})
	};
}

/**
 * Checks and probes one footage of the project: files, matte length, frame count, cache sizes.
 * `shipped`: the probes the project ships for it (see `probeFileOf`).
 */
export async function openFootageSource(
	name: string,
	spec: NonNullable<MotionProject['footage']>[string],
	dir: string,
	fps: number,
	shipped?: ShippedProbes[string]
): Promise<FootageSource> {
	const src = sourcePath(dir, spec.src);
	const matte = spec.matte ? sourcePath(dir, spec.matte) : null;
	for (const file of [src, matte])
		if (file && !isUrl(file) && !existsSync(file))
			throw new Error(`Footage "${name}": file not found: ${file}`);
	const info = await withColour(await footageProbe(dir, shipped?.src, src), src);
	let matteVideo: SourceProbe | null = null;
	if (matte) {
		const m = await footageProbe(dir, shipped?.matte, matte);
		matteVideo = m;
		// Two frames of difference are allowed; the epsilon absorbs float rounding.
		if (Math.abs(m.duration - info.duration) > 2 / info.fps + 1e-6)
			throw new Error(
				`Footage "${name}": the matte is ${m.duration.toFixed(2)} s long, the video ${info.duration.toFixed(2)} s. Make the matte from this video (visualfries matte).`
			);
	}
	// Same constant frame rate as the project: footage frames are program frames.
	const direct = info.constant && Math.abs(info.fps - fps) < 0.01;
	const total = direct ? info.frames : Math.round(info.duration * fps);
	const sizes = [
		await contentStamp(src, async () => info),
		matte ? await contentStamp(matte, async () => matteVideo!) : null
	];
	const clean = cleanSpecOf(name, spec, !!matte, dir);
	return { name, src, matte, info, sizes, direct, matteVideo: matteVideo ?? NO_SEEK, total, clean };
}

/**
 * Extracts the footage frames the given clips need (with a margin) into
 * `<project>/.visualfries/footage/`, attaches them to the clips and returns the folders to serve.
 * Inserts mode extracts one range per footage around the clips. Program mode extracts every
 * range of every source the program shows (cuts, the handles their transitions need, shots with
 * a source) plus the margin around what the clips show, each range on its own, and attaches the
 * footage map that turns program frames into source frames. Each range is cached by source,
 * matte, frame rate and range.
 */
export async function prepareFootage(
	loaded: LoadedMotionProject,
	clips: ResolvedClip[]
): Promise<string[]> {
	return (await extractFootage(loaded, clips)).roots;
}

/**
 * The source ranges program mode extracts: every frame `map` shows, and each footage's margin
 * around what the clips show; ranges less than a second apart are one (fewer decoder runs, few
 * extra frames).
 */
export function programRanges(
	loaded: LoadedMotionProject,
	map: FootageMap,
	clips: ResolvedClip[],
	sources: Pick<FootageSource, 'name' | 'total'>[]
): Record<string, FrameRange[]> {
	const fps = loaded.project.fps;
	return footageRanges(map, clips, footageMargins(loaded, sources), Math.round(fps));
}

/** Each footage's margin in frames (see `footageMargin`), by name. */
const footageMargins = (
	loaded: LoadedMotionProject,
	sources: Pick<FootageSource, 'name' | 'total'>[]
) =>
	Object.fromEntries(
		sources.map((s) => [
			s.name,
			footageMargin(loaded.project.footage?.[s.name]?.margin, s.total, loaded.project.fps)
		])
	);

/**
 * `prepareFootage`, also returning the extracted frames and the footage map. `only`: the program
 * frames that will be drawn; footage read from a URL is then extracted only where they read it
 * (see `drawnFootage`), so drawing one chunk of a long program downloads about that chunk. With
 * `only.files` footage files are too (see `narrowToDrawn`): a machine that draws a few chunks
 * decodes about those. Without it files keep the whole program's ranges, whose cache folders every
 * later render finds again.
 */
async function extractFootage(
	loaded: LoadedMotionProject,
	clips: ResolvedClip[],
	drawn?: ResolvedProgram,
	only?: DrawnSpans
): Promise<{
	roots: string[];
	frames: Record<string, FootageFrames>;
	map: FootageMap | null;
	warnings: string[];
	heads?: StageSegment['heads'];
	tops?: StageSegment['tops'];
}> {
	const footage = loaded.project.footage ?? {};
	const fps = loaded.project.fps;
	const sources: FootageSource[] = [];
	for (const [name, spec] of Object.entries(footage))
		sources.push(await openFootageSource(name, spec, loaded.dir, fps, loaded.probes[name]));

	const roots: string[] = [];
	const frames: Record<string, FootageFrames> = {};
	const warnings: string[] = [];
	const extract = async (source: FootageSource, range: FrameRange) => {
		const extracted = await extractFootageRange(loaded.dir, source, fps, range);
		roots.push(extracted.dir);
		if (extracted.cleanFull.length)
			warnings.push(cleanFullWarning(source.name, extracted.cleanFull, fps));
		return extracted.range;
	};
	const attach = (
		source: FootageSource,
		startFrame: number,
		ranges: FootageRange[],
		whole?: FrameRange[]
	) => {
		frames[source.name] = {
			url: ranges[0]?.url ?? '',
			first: ranges[0]?.first ?? 0,
			last: ranges[0]?.last ?? -1,
			ranges,
			...(whole ? { whole } : {}),
			total: source.total,
			width: source.info.width,
			height: source.info.height,
			startFrame,
			subject: !!source.matte,
			...(source.clean ? { clean: true } : {}),
			boxes: ranges[0]?.boxes
		};
	};

	if (loaded.cutList.mode === 'inserts') {
		for (const source of sources) {
			const spec = footage[source.name];
			const startFrame = Math.round((spec.start ?? 0) * fps);
			const margin = footageMargin(spec.margin, source.total, fps);
			// Clips that never overlap the footage hold its nearest edge frame; "all" extracts every frame.
			const range =
				spec.margin === 'all'
					? { first: 0, last: Math.max(0, source.total - 1) }
					: (footageFrameRange(clips, startFrame, source.total, margin) ??
						edgeFrame(clips, startFrame, source.total));
			attach(source, startFrame, [await extract(source, range)]);
		}
		for (const clip of clips) clip.footage = frames;
		return { roots, frames, map: null, warnings };
	}

	// Items that fail to resolve are left out; `check` and `program` report them.
	const program = drawn ?? resolveProgram(loaded.project, loaded.inputs);
	const map = footageMap(program, Object.fromEntries(sources.map((s) => [s.name, s.total])));
	const gap = Math.round(fps);
	const excerpt = drawn?.excerpt;
	// An excerpt draws nothing new under its end card (it holds the last frame).
	let wanted = programRanges(
		loaded,
		excerpt ? { ...map, frames: excerpt.frames } : map,
		clips,
		sources
	);
	const whole = excerpt?.footage ? excerptFootage(excerpt.footage) : null;
	if (whole) wanted = mergeRanges(unite(wanted, whole.wanted), gap);
	// An excerpt's ranges are already its own.
	const drawnOnly =
		only && !excerpt ? await narrowToDrawn(loaded, program, map, sources, wanted, only) : {};
	for (const source of sources) {
		const all = wanted[source.name] ?? [];
		const narrowed = drawnOnly[source.name];
		const own = narrowed ?? { ranges: all, readsMatte: () => true };
		// A range the program never reads the matte in (see `matteReads`) is drawn the same
		// without it: a chunk that only shows the speaker downloads and decodes no matte.
		const plain = { ...source, matte: null, clean: null, sizes: [source.sizes[0]] };
		const ranges: FootageRange[] = [];
		for (const range of own.ranges)
			ranges.push(await extract(own.readsMatte(range) ? source : plain, range));
		attach(source, 0, ranges, narrowed && all.map((w) => asExtracted(w, own.ranges, ranges)));
	}
	for (const clip of clips) {
		clip.footage = frames;
		clip.footageMap = map;
	}
	return {
		roots,
		frames,
		map,
		warnings,
		...(whole ? { heads: whole.heads(frames), tops: whole.tops(frames) } : {})
	};
}

/**
 * Range `whole` as extracting it gives it: a footage a frame shorter than its length says ends
 * the range early, which shows on the part of it extracted to that end.
 */
function asExtracted(whole: FrameRange, asked: FrameRange[], got: FrameRange[]): FrameRange {
	const i = asked.findIndex((r) => r.last === whole.last);
	return { first: whole.first, last: got[i]?.last ?? whole.last };
}

const isRemote = (s: { src: string; matte?: string | null }) =>
	isUrl(s.src) || (!!s.matte && isUrl(s.matte));

/**
 * The sources extracted only where the program frames of `only` read them, by name: their ranges
 * of `wanted` (the whole program's), and whether a range needs the matte. Those behind a URL, and
 * with `only.files` files too, unless a render extracted the whole program's ranges here already.
 * A block that reads something else there draws from the whole ranges (see `forBlock`).
 */
async function narrowToDrawn(
	loaded: LoadedMotionProject,
	program: ResolvedProgram,
	map: FootageMap,
	sources: FootageSource[],
	wanted: Record<string, FrameRange[]>,
	only: DrawnSpans
): Promise<Record<string, { ranges: FrameRange[]; readsMatte(range: FrameRange): boolean }>> {
	const rangesOf = (s: FootageSource) => wanted[s.name] ?? [];
	const extracted = (s: FootageSource) =>
		rangesOf(s).every((range) =>
			existsSync(path.join(footageFolder(loaded.dir, s, loaded.project.fps, range), 'done.json'))
		);
	const narrowed = sources.filter((s) => isRemote(s) || (only.files && !extracted(s)));
	if (!narrowed.length) return {};
	const { subjectClips, offsetClips, programReads } = await import('./matte-project.js');
	const subject = await subjectClips(loaded.dir, program);
	const read = drawnFootage(
		program,
		map,
		only.spans,
		new Set([...wholeShotMeasures(program), ...subject]),
		footageMargins(loaded, sources),
		new Set([...subject, ...(await offsetClips(loaded.dir, program))])
	);
	const matteRead = await programReads(loaded, program);
	const near = smoothReach(program);
	return Object.fromEntries(
		narrowed.map((s) => [
			s.name,
			{
				ranges: intersectRanges(rangesOf(s), read[s.name] ?? []),
				readsMatte: (range) => readsMatteNear(range, rangesOf(s), matteRead[s.name] ?? [], near)
			}
		])
	);
}

/** Ranges of both lists per source (not merged). */
const unite = (a: Record<string, FrameRange[]>, b: Record<string, FrameRange[]>) => {
	const out: Record<string, FrameRange[]> = {};
	for (const list of [a, b])
		for (const [name, ranges] of Object.entries(list)) (out[name] ??= []).push(...ranges);
	return out;
};

/**
 * What an excerpt's framing reads of the whole program's footage (see `ExcerptFootage`): the
 * frames to extract besides its own, and `heads` and `tops`, the head size and how high the
 * head gets of each shot across an edge that reads them, over its whole shot, once they are
 * extracted.
 */
function excerptFootage(footage: ExcerptFootage) {
	const runs = Object.values(footage.heads).flat();
	const ranges: Record<string, FrameRange[]> = {};
	for (const run of runs)
		(ranges[run.source] ??= []).push({
			first: run.frame,
			last: run.held ? run.frame : run.frame + run.frames - 1
		});
	return {
		wanted: unite(footage.around, ranges),
		heads: (frames: Record<string, FootageFrames>) => byShot(footage, frames, headOfRuns),
		tops: (frames: Record<string, FootageFrames>) => byShot(footage, frames, topOfRuns)
	};
}

/** A measure of each shot's runs (see `ExcerptFootage.heads`), by shot and source. */
function byShot(
	footage: ExcerptFootage,
	frames: Record<string, FootageFrames>,
	measure: typeof headOfRuns
) {
	return Object.fromEntries(
		Object.entries(footage.heads).map(([shot, list]) => [
			shot,
			Object.fromEntries(Object.keys(frames).map((name) => [name, measure(list, frames, name)]))
		])
	);
}

/**
 * The warning about frames of a footage whose matte covers the whole picture, which keep the
 * footage instead of a clean plate.
 */
function cleanFullWarning(name: string, full: number[], fps: number): string {
	return `Footage "${name}": the clean plate cannot be built for ${full.length} frame${full.length > 1 ? 's' : ''} (${frameList(full, fps)}): the matte covers the whole picture, so there is no background to fill from and the plate keeps the footage. Use "clean": { "image": … } or keep holes off those frames.`;
}

/**
 * The clean plate warnings of the plates already built for the project's current footage and
 * settings (`program` tells them without extracting anything; `check` and `render` build the
 * plates and tell theirs).
 */
export async function cleanPlateWarnings(loaded: LoadedMotionProject): Promise<string[]> {
	const out: string[] = [];
	const root = path.join(loaded.dir, '.visualfries', 'footage');
	if (!existsSync(root)) return out;
	const folders = await fs.readdir(root);
	for (const [name, spec] of Object.entries(loaded.project.footage ?? {})) {
		if (spec.clean === undefined || !spec.matte) continue;
		const src = path.resolve(loaded.dir, spec.src);
		const matte = path.resolve(loaded.dir, spec.matte);
		const stats = await Promise.all([src, matte].map((f) => fs.stat(f).catch(() => null)));
		if (!stats[0] || !stats[1]) continue;
		const sizes = stats.map((st) => [st!.size, st!.mtimeMs] as [number, number]);
		const options = spec.clean === true ? {} : spec.clean;
		const clean: CleanSpec = {
			...(options.image ? { image: path.resolve(loaded.dir, options.image) } : {}),
			...(options.grow !== undefined ? { grow: options.grow } : {})
		};
		// Folders overlap once chunks were drawn on their own, or a cut moved.
		const full = new Set<number>();
		for (const folder of folders.filter((f) => f.startsWith(`${name}-`)).sort()) {
			const done = await fs
				.readFile(path.join(root, folder, 'done.json'), 'utf8')
				.then(JSON.parse, () => null);
			if (!done) continue;
			// Only ranges of this source and matte as they are now (older ones linger in the cache).
			const range = { first: done.first, last: done.last };
			const key = footageCacheKey({ src, matte, sizes, fps: loaded.project.fps, range });
			if (folder !== `${name}-${key}`) continue;
			const plates = path.join(
				root,
				folder,
				await cleanFolder(clean, [done.width, done.height]).catch(() => '')
			);
			const built = await fs
				.readFile(path.join(plates, 'done.json'), 'utf8')
				.then(JSON.parse, () => null);
			for (const frame of built?.full ?? []) full.add(frame);
		}
		const frames = [...full].sort((a, b) => a - b);
		if (frames.length) out.push(cleanFullWarning(name, frames, loaded.project.fps));
	}
	return out;
}

/** Source frames as seconds, runs joined: "12.40–13.10 s, 20.00 s". */
function frameList(frames: number[], fps: number): string {
	const runs: [number, number][] = [];
	for (const f of frames) {
		const last = runs[runs.length - 1];
		if (last && f === last[1] + 1) last[1] = f;
		else runs.push([f, f]);
	}
	const s = (f: number) => (f / fps).toFixed(2);
	return runs
		.map(([a, b]) => (a === b ? `${s(a)} s` : `${s(a)}–${s(b)} s`))
		.join(', ')
		.concat(' of the source');
}

/** The cache folder of a range of `source`: complete once it holds a `done.json`. */
function footageFolder(projectDir: string, source: FootageSource, fps: number, range: FrameRange) {
	const { name, src, matte, sizes } = source;
	const key = footageCacheKey({ src, matte, sizes, fps, range });
	return path.join(projectDir, '.visualfries', 'footage', `${name}-${key}`);
}

/** Extracts one range of a footage (plate, subject and boxes), or reuses the cached one. */
async function extractFootageRange(
	projectDir: string,
	source: FootageSource,
	fps: number,
	range: FrameRange
): Promise<{ dir: string; range: FootageRange; cleanFull: number[] }> {
	const { name, src, matte, info, matteVideo, total } = source;
	const dir = footageFolder(projectDir, source, fps, range);
	if (!existsSync(path.join(dir, 'done.json'))) {
		// Ranges a killed run left half extracted.
		await removeOrphans(path.dirname(dir), /\.tmp-(\d+)-[0-9a-f-]{36}$/);
		const tmp = `${dir}.tmp-${process.pid}-${randomUUID()}`;
		await fs.mkdir(path.join(tmp, 'plate'), { recursive: true });
		try {
			const count = range.last - range.first + 1;
			const window = frameWindow(range, fps, info);
			const table = await hdrTable(path.join(projectDir, '.visualfries', 'colour'), info);
			const pick = `fps=${fps},${window.pick},setpts=PTS-STARTPTS,${plateColours(info, table)}`;
			const what = `${count} frames, ${range.first}–${range.last}`;
			const plate = () =>
				ffmpeg([
					'-y',
					...window.input,
					'-i',
					src,
					'-vf',
					pick,
					...EVERY_FRAME,
					'-frames:v',
					String(count),
					'-start_number',
					String(range.first),
					'-q:v',
					'2',
					path.join(tmp, 'plate', '%06d.jpg')
				]);
			// The picture and the matte are decoded side by side: neither waits for the other.
			const [, measured] = await Promise.all([
				timings.time(`footage ${name} plate`, plate, what),
				matte
					? timings.time(
							`footage ${name} matte`,
							() => extractMatte(matte, path.join(tmp, 'mask'), info, fps, range, matteVideo),
							what
						)
					: undefined
			]);
			const written = (await fs.readdir(path.join(tmp, 'plate'))).length;
			let boxes: (SubjectBox | null)[] | undefined;
			if (matte && measured) {
				const cutOuts = (await fs.readdir(path.join(tmp, 'mask'))).length;
				if (cutOuts < written)
					throw new Error(
						`Footage "${name}": ${cutOuts} matte frames for ${written} picture frames; the matte does not cover the clips.`
					);
				boxes = measured.slice(0, written);
			}
			await fs.writeFile(
				path.join(tmp, 'done.json'),
				JSON.stringify({
					name,
					src,
					matte,
					first: range.first,
					last: range.first + written - 1,
					total,
					width: info.width,
					height: info.height,
					boxes,
					measure: BOX_MEASURE
				})
			);
			// Publish atomically. If another run published the same frames first, keep theirs:
			// never delete a published folder another page may be reading.
			await fs.rename(tmp, dir).catch(async (error) => {
				if (!existsSync(path.join(dir, 'done.json'))) throw error;
			});
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	}
	const done = JSON.parse(await fs.readFile(path.join(dir, 'done.json'), 'utf8'));
	// Boxes measured by an earlier `measureSubject` (before heads had a size): measure them again
	// in place, keeping the frames (the cache key, and so every cached frame, stays valid).
	if (matte && done.boxes && done.measure !== BOX_MEASURE) {
		done.boxes = await matteBoxes(matte, info, fps, range, done.last - done.first + 1, matteVideo);
		done.measure = BOX_MEASURE;
		const tmp = path.join(dir, `done.json.tmp-${process.pid}-${randomUUID()}`);
		// A cache that cannot be written (read-only, shared) keeps the new boxes for this run.
		await fs
			.writeFile(tmp, JSON.stringify(done))
			.then(() => fs.rename(tmp, path.join(dir, 'done.json')))
			.catch(() => fs.rm(tmp, { force: true }).catch(() => {}));
	}
	const out: FootageRange = {
		url: originUrl(dir) + '/',
		first: done.first,
		last: done.last,
		boxes: done.boxes
	};
	let cleanFull: number[] = [];
	if (source.clean && matte) {
		const folder = await cleanFolder(source.clean, [info.width, info.height]);
		const report = await buildCleanRange(
			dir,
			folder,
			{ name, src, matte, width: info.width, height: info.height },
			source.clean,
			fps,
			{ first: done.first, last: done.last }
		);
		out.clean = originUrl(path.join(dir, folder)) + '/';
		cleanFull = report.full;
	}
	return { dir, range: out, cleanFull };
}

/**
 * Version of `measureSubject`, kept with every extracted range: boxes of another version are
 * measured again from the matte (see `extractFootageRange`). Raise it when the measure changes.
 */
const BOX_MEASURE = 2;

/** Width of the downscaled matte the subject boxes are measured on. */
const BOX_SAMPLE_WIDTH = 160;

/**
 * Seconds read before a range when seeking: they hold the frames an open GOP loses just before
 * the keyframe a seek lands on, and keep a matte a frame or two shorter than its video readable at
 * the very end, where `tpad` then holds its last frame.
 */
const SEEK_LEAD_SECONDS = 2;

/**
 * Seconds read after a range: the frame that ends the range's last one can come this late, as a
 * seekable video has no longer gap between frames.
 */
const READ_PAST_SECONDS = 2;

/**
 * Output options that write every frame the filters pass, once. Images and raw video are written
 * at a constant rate, and after `setpts` ffmpeg 7 no longer knows the rate and takes 25 fps: a
 * 30 fps range lost every sixth frame and a 24 fps one repeated every 24th. ffmpeg 8 keeps the
 * rate through `setpts`.
 */
export const EVERY_FRAME = ['-fps_mode', 'passthrough'];

/**
 * How ffmpeg reads program frames `first`–`last` of a video at `fps`: input options and a filter
 * that keeps the range, for after `fps=`. A seekable video (`VideoInfo.seekable`) is entered with
 * an input seek shortly before the range. Its timestamps are kept (`-copyts`), so the fps filter
 * puts every frame in the same program frame as a decode from the start does, and the range is
 * picked by time. Without the seek every range of a long recording decoded from frame 0. A video
 * that starts after its file (sound first) has its first program frame where the fps filter
 * rounds that start to, and the window moves with it. A seekable video is also read only to
 * shortly after the range (`-t`): the filters drop later frames without ending the read, so ffmpeg
 * went on downloading and decoding until its encoder was done.
 */
export function frameWindow(
	range: { first: number; last: number },
	fps: number,
	video: SeekableVideo
): { input: string[]; pick: string } {
	const whole = `trim=start_frame=${range.first}:end_frame=${range.last + 1}`;
	if (!video.seekable) return { input: [], pick: whole };
	const from = Math.max(0, range.first - Math.round(SEEK_LEAD_SECONDS * fps));
	const offset = Math.round(video.start * fps);
	const seconds = (range.last + 1 + offset - from) / fps + READ_PAST_SECONDS;
	const limit = ['-t', seconds.toFixed(6)];
	if (!from) return { input: limit, pick: whole };
	const edge = (frame: number) => ((frame + offset - 0.5) / fps).toFixed(6);
	return {
		input: ['-copyts', '-ss', (from / fps).toFixed(6), ...limit],
		pick: `select='between(t,${edge(range.first)},${edge(range.last + 1)})'`
	};
}

/** The size the subject boxes are measured at (see `BOX_SAMPLE_WIDTH`). */
const boxSample = (info: { width: number; height: number }) => ({
	w: BOX_SAMPLE_WIDTH,
	h: Math.max(2, Math.round((info.height / info.width) * BOX_SAMPLE_WIDTH))
});

/**
 * The filters that turn a matte at the project rate into `count` grey frames of a range, scaled
 * by `scale`. The matte is padded before it is cut to the range, so a matte a frame or two short
 * holds its last frame even when only the end of the footage is extracted.
 */
const matteFilter = (scale: string, pick: string) =>
	`${scale},format=gray,tpad=stop_mode=clone:stop_duration=2,${pick},setpts=PTS-STARTPTS`;

/** One subject box per frame of raw grey frames `w`×`h`; null where the frame is missing. */
function boxesOf(raw: Buffer, w: number, h: number, count: number): (SubjectBox | null)[] {
	const boxes: (SubjectBox | null)[] = [];
	for (let i = 0; i < count; i++) {
		const frame = raw.subarray(i * w * h, (i + 1) * w * h);
		boxes.push(frame.length === w * h ? measureSubject(frame, w, h) : null);
	}
	return boxes;
}

/**
 * Extracts a range of a matte in one decode: the grey masks into `dir` (`N.png` at the footage's
 * size; the cut-outs, the plate with the mask as alpha, are composed when a page asks for them,
 * see footage-subject.ts), and the subject box of every frame, measured as `matteBoxes` does.
 */
async function extractMatte(
	matte: string,
	dir: string,
	info: { width: number; height: number },
	fps: number,
	range: FrameRange,
	video: SeekableVideo
): Promise<(SubjectBox | null)[]> {
	await fs.mkdir(dir, { recursive: true });
	const { w, h } = boxSample(info);
	const window = frameWindow(range, fps, video);
	const count = String(range.last - range.first + 1);
	const raw = await ffmpegOutput([
		'-y',
		...window.input,
		'-i',
		matte,
		'-filter_complex',
		[
			`[0:v:0]fps=${fps},split[full][small]`,
			`[full]${matteFilter(`scale=${info.width}:${info.height}`, window.pick)}[masks]`,
			`[small]${matteFilter(`scale=${w}:${h}:flags=area`, window.pick)}[boxes]`
		].join(';'),
		'-map',
		'[masks]',
		...EVERY_FRAME,
		'-frames:v',
		count,
		'-start_number',
		String(range.first),
		'-compression_level',
		'1',
		path.join(dir, '%06d.png'),
		'-map',
		'[boxes]',
		...EVERY_FRAME,
		'-frames:v',
		count,
		'-f',
		'rawvideo',
		'-pix_fmt',
		'gray',
		'pipe:1'
	]);
	return boxesOf(raw, w, h, range.last - range.first + 1);
}

/**
 * Bounding box of the subject in every extracted frame, measured on a downscaled matte
 * (white above half = subject). Frames without a subject get null.
 */
export async function matteBoxes(
	matte: string,
	info: { width: number; height: number },
	fps: number,
	range: { first: number; last: number },
	count: number,
	video: SeekableVideo
): Promise<(SubjectBox | null)[]> {
	const { w, h } = boxSample(info);
	const window = frameWindow(range, fps, video);
	const raw = await ffmpegOutput([
		...window.input,
		'-i',
		matte,
		// The same track as the masks.
		'-map',
		'0:v:0',
		'-vf',
		`fps=${fps},${matteFilter(`scale=${w}:${h}:flags=area`, window.pick)}`,
		...EVERY_FRAME,
		'-frames:v',
		String(count),
		'-f',
		'rawvideo',
		'-pix_fmt',
		'gray',
		'pipe:1'
	]);
	return boxesOf(raw, w, h, count);
}

/**
 * A head from its top to the chin is about this many times its width (ears and hair included),
 * measured on talking-head mattes: the line lands between the lower lip and the chin, so a beard
 * may reach a little below it.
 */
const HEAD_RATIO = 1.4;
/** Rows below the top of the head searched for its widest row, in head widths. */
const HEAD_SPAN = 1.2;
/** The narrowest row that starts a head, as a share of the matte's width (narrower: a speck). */
const HEAD_MIN = 0.04;

/** Subject box of one greyscale matte frame, in 0–1 coordinates. Exported for tests. */
export function measureSubject(gray: Uint8Array, w: number, h: number): SubjectBox | null {
	let x0 = w,
		y0 = h,
		x1 = -1,
		y1 = -1;
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++)
			if (gray[y * w + x] >= 128) {
				if (x < x0) x0 = x;
				if (x > x1) x1 = x;
				if (y < y0) y0 = y;
				if (y > y1) y1 = y;
			}
	if (x1 < 0) return null;
	// The head: the subject's top rows (about a twelfth of the frame height), centred.
	const band = Math.max(1, Math.round(h / 12));
	let sum = 0,
		n = 0;
	for (let y = y0; y < Math.min(h, y0 + band); y++)
		for (let x = x0; x <= x1; x++)
			if (gray[y * w + x] >= 128) {
				sum += x;
				n++;
			}
	// The head's size: its widest row from the top down, until the rows reach HEAD_SPAN times
	// that width below the top (past the widest row of a head, short of the shoulders). A row
	// counts only its run of subject pixels around the head's column, so a hand beside the face
	// or a second person does not widen it, and the count starts at the first row wide enough to
	// be a head, so a speck of matte above it does not end it early.
	const column = Math.round(sum / n);
	const least = Math.max(1, HEAD_MIN * w);
	let top = -1;
	let widest = 0;
	for (let y = y0; y < h && !(top >= 0 && y - top >= HEAD_SPAN * widest); y++) {
		let run = 0;
		let nearest = Infinity;
		for (let x = 0; x < w; ) {
			if (gray[y * w + x] < 128) {
				x++;
				continue;
			}
			const start = x;
			while (x < w && gray[y * w + x] >= 128) x++;
			const off = column < start ? start - column : column >= x ? column - x + 1 : 0;
			if (off < nearest) {
				nearest = off;
				run = x - start;
			}
		}
		if (top < 0 && run >= least) top = y;
		if (top >= 0) widest = Math.max(widest, run);
	}
	const headHeight = top < 0 ? 0 : (top - y0 + HEAD_RATIO * widest) / h;
	const r = (v: number) => Math.round(v * 10000) / 10000;
	return {
		x: r(x0 / w),
		y: r(y0 / h),
		width: r((x1 + 1 - x0) / w),
		height: r((y1 + 1 - y0) / h),
		headX: r((sum / n + 0.5) / w),
		headY: r(y0 / h),
		// Pixels of the downscaled matte are square: its width over its height is the footage's.
		headHeight: r(Math.min(1 - y0 / h, headHeight))
	};
}

// ---------------------------------------------------------------- still / sheet

export type StillRequest = { clip: string; at: string };

/** Frame for "extra", "extra.end+0.3", "2.5s", "f120", "end", "mid". */
export function frameForAt(clip: ResolvedClip, at: string): number {
	const seconds = resolveMoment(at, {
		id: clip.id,
		cues: clip.cues,
		duration: clip.duration,
		fps: clip.fps,
		beats: clip.beats?.map((b) => ({ index: b.index, time: b.local, bar: b.bar, beat: b.beat })),
		noBeats: clip.noBeats
	});
	return Math.max(0, Math.min(clip.frames - 1, Math.round(seconds * clip.fps)));
}

export type ClipCheck = {
	id: string;
	ok: boolean;
	mode?: string;
	errors: { frame?: number; message: string }[];
	warnings: { frame?: number; message: string }[];
	/** Frames whose pixels differed between two seek orders (with `determinism`). */
	nondeterministic?: number[];
};

/**
 * Mount every block and run its logic across the clip without rendering video: resolution
 * errors, runtime errors (unknown cue, bad ease, map order), wall-clock CSS animations and,
 * optionally, whether sampled frames come out identical in two seek orders.
 */
/**
 * Clips behind the subject without a cut list whose footage matte has another aspect ratio than
 * the clip: the holdout scales the matte to the clip's size, so it would not line up.
 */
export async function holdoutAspectWarnings(
	loaded: Pick<LoadedMotionProject, 'project' | 'dir' | 'cutList'>,
	clips: Pick<ResolvedClip, 'id' | 'size'>[]
): Promise<{ clip: string; message: string }[]> {
	const out: { clip: string; message: string }[] = [];
	// With a cut list the stage draws the subject itself; only the encode-time holdout stretches.
	if (loaded.cutList.mode !== 'inserts') return out;
	for (const clip of clips) {
		const holdout = holdoutFootage(loaded.project, clip.id);
		if (!holdout || 'error' in holdout) continue;
		const matte = sourcePath(loaded.dir, loaded.project.footage![holdout.footage].matte!);
		if (!isUrl(matte) && !existsSync(matte)) continue;
		const { width, height } = await probeVideo(matte);
		const [w, h] = clip.size;
		if (Math.abs(width / height - w / h) <= 0.01 * (w / h)) continue;
		out.push({
			clip: clip.id,
			message: `The matte of footage "${holdout.footage}" is ${width}×${height} and the clip ${w}×${h}: the holdout stretches the matte to the clip, so it does not line up with the footage. Render at the footage's aspect ratio.`
		});
	}
	return out;
}

/** The resolver's errors and warnings per wanted clip, before anything is mounted. */
function diagnosticResults(loaded: LoadedMotionProject, wanted: string[]): ClipCheck[] {
	return wanted.map((id) => {
		const diags = loaded.resolved.diagnostics.filter((d) => d.clip === id);
		return {
			id,
			ok: false,
			errors: diags
				.filter((d) => d.level === 'error')
				.map((d) => ({ message: `${d.field}: ${d.message}` })),
			warnings: diags
				.filter((d) => d.level === 'warning')
				.map((d) => ({ message: `${d.field}: ${d.message}` }))
		};
	});
}

/** A brand change reaches a block only through tokens; colours written into it stay put. */
async function addBrandColorWarnings(loaded: LoadedMotionProject, results: ClipCheck[]) {
	const found = new Map<string, string[]>();
	for (const clip of loaded.project.clips) {
		if (clip.block.startsWith(BUILTIN_PREFIX)) continue;
		const file = blockFile(loaded.dir, clip.block);
		if (!found.has(file))
			found.set(file, existsSync(file) ? hardCodedColors(await fs.readFile(file, 'utf8')) : []);
		const colors = found.get(file)!;
		const result = results.find((r) => r.id === clip.id);
		if (colors.length && result)
			result.warnings.push({
				message: `${clip.block} hard-codes ${colors.length} colour${colors.length > 1 ? 's' : ''} (${colors.slice(0, 4).join(', ')}${colors.length > 4 ? ', …' : ''}); a brand change will not reach ${colors.length > 1 ? 'them' : 'it'}. Use var(--brand-…) tokens or clip.brand.`
			});
	}
}

/** Clips without errors that the resolver still left out cannot be mounted: say so. */
function addUnresolvedErrors(loaded: LoadedMotionProject, results: ClipCheck[]) {
	for (const r of results) {
		if (r.errors.length || loaded.resolved.clips.some((c) => c.id === r.id)) continue;
		r.errors.push({
			message: loaded.project.clips.some((c) => c.id === r.id)
				? 'Clip did not resolve, so it was not checked.'
				: `Unknown clip "${r.id}". Clips: ${loaded.project.clips.map((c) => c.id).join(', ')}.`
		});
	}
}

/** Every 5th frame plus the frames around each cue. */
function framesToCheck(clip: ResolvedClip): number[] {
	const frames = new Set<number>();
	for (let f = 0; f < clip.frames; f += 5) frames.add(f);
	for (const cue of Object.values(clip.cues))
		for (const d of [-1, 0, 1, 18]) frames.add(cue.frame + d);
	frames.add(clip.frames - 1);
	return [...frames].filter((f) => f >= 0 && f < clip.frames).sort((a, b) => a - b);
}

/** Captures a sample of the frames forward and backward; the frames whose pixels differ. */
async function frameOrderDifferences(page: MotionPage, list: number[]): Promise<number[]> {
	const sample = list.filter((_, i) => i % Math.max(1, Math.floor(list.length / 12)) === 0);
	const hash = (b: Buffer) => createHash('sha1').update(b).digest('hex');
	const forward = new Map<number, string>();
	for (const f of sample) forward.set(f, hash(await page.capture(f)));
	const differ: number[] = [];
	for (const f of [...sample].reverse())
		if (hash(await page.capture(f)) !== forward.get(f)) differ.push(f);
	return differ.sort((a, b) => a - b);
}

/** Mounts one clip and records what its blocks report (and, optionally, seek-order drift). */
async function checkClipInBrowser(
	browser: Awaited<ReturnType<typeof launch>>,
	bundle: Awaited<ReturnType<typeof bundleMotionProject>>,
	clip: ResolvedClip,
	result: ClipCheck,
	determinism: boolean | undefined
) {
	let page: MotionPage | undefined;
	try {
		page = await openClip(browser, bundle, clip);
		result.mode = page.mode;
		const list = framesToCheck(clip);
		const found = await page.check(list);
		result.errors.push(...found.errors);
		result.warnings.push(...found.warnings);
		if (determinism && !found.errors.length) {
			const differ = await frameOrderDifferences(page, list);
			if (differ.length) {
				result.nondeterministic = differ;
				result.errors.push({
					message: `Frames ${differ.join(', ')} look different depending on seek order. Something depends on history: wall-clock time, stateful random, state kept between frames, or an image that decodes after it mounts (an <img> whose src changes; preload images, see "Images" in docs/MOTION.md).`
				});
			}
		}
	} catch (error) {
		result.errors.push({ message: (error as Error).message });
	} finally {
		await page?.close();
	}
}

export async function checkMotionProject(
	loaded: LoadedMotionProject,
	opts: { clips?: string[]; determinism?: boolean } = {}
): Promise<ClipCheck[]> {
	assertKnownClips(loaded, opts.clips);
	const wanted = opts.clips?.length ? opts.clips : loaded.project.clips.map((c) => c.id);
	const results = diagnosticResults(loaded, wanted);
	if (loaded.project.brand !== undefined) await addBrandColorWarnings(loaded, results);
	addUnresolvedErrors(loaded, results);
	const runnable = results
		.filter((r) => !r.errors.length)
		.map((r) => loaded.resolved.clips.find((c) => c.id === r.id))
		.filter((c): c is ResolvedClip => !!c);
	for (const w of await holdoutAspectWarnings(loaded, runnable))
		results.find((r) => r.id === w.clip)?.warnings.push({ message: `layer: ${w.message}` });
	if (runnable.length) {
		const bundle = await bundleMotionProject(loaded, runnable);
		const browser = await launch();
		try {
			for (const clip of runnable)
				await checkClipInBrowser(
					browser,
					bundle,
					clip,
					results.find((r) => r.id === clip.id)!,
					opts.determinism
				);
		} finally {
			await browser.close();
			await fs.rm(bundle.dir, { recursive: true, force: true });
		}
	}
	for (const r of results) r.ok = r.errors.length === 0;
	return results;
}

/**
 * Colour literals in a block's source (hex, rgb(), hsl()), each listed once. Black, white and
 * their transparent shades (shadows, scrims) and fallbacks inside `var(--x, …)` are left out.
 */
export function hardCodedColors(source: string): string[] {
	const stripped = source
		.replace(/&#x?[0-9a-f]+;/gi, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/var\(\s*--[\w-]+\s*,[^()]*(?:\([^()]*\)[^()]*)*\)/g, '');
	const neutral =
		/^(#(?:0{3,4}|0{6}(?:[0-9a-f]{2})?|f{3,4}|f{6}(?:[0-9a-f]{2})?)|(?:rgba?)\(\s*(?:0\s*[, ]\s*0\s*[, ]\s*0|255\s*[, ]\s*255\s*[, ]\s*255)\b.*)$/i;
	const found = new Set<string>();
	for (const m of stripped.matchAll(
		/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|(?:rgba?|hsla?)\([^)]*\)/g
	)) {
		const literal = m[0].replace(/\s+/g, ' ');
		if (!neutral.test(literal)) found.add(literal.toLowerCase());
	}
	return [...found];
}

/** Moments worth checking: start, each cue + 0.6 s settle, end. */
export function defaultMoments(clip: ResolvedClip): string[] {
	const cueMoments = Object.entries(clip.cues)
		.sort((a, b) => a[1].start - b[1].start)
		.map(([name]) => `${name}+0.6`);
	return ['f0', 'f10', ...cueMoments, 'end'];
}

export async function renderStills(
	loaded: LoadedMotionProject,
	requests: StillRequest[],
	opts: { invalidate?: string } = {}
): Promise<{ clip: string; at: string; frame: number; png: Buffer; mode: string }[]> {
	const byId = new Map(loaded.resolved.clips.map((c) => [c.id, c]));
	const ids = [...new Set(requests.map((r) => r.clip))];
	assertNoErrors(loaded, ids);
	const clips = ids.map((id) => byId.get(id)!);
	const bundle = await bundleMotionProject(loaded, clips);
	const browser = await launch();
	const out: { clip: string; at: string; frame: number; png: Buffer; mode: string }[] = [];
	try {
		for (const clip of clips) {
			const page = await openClip(browser, bundle, clip, { invalidate: opts.invalidate });
			for (const r of requests.filter((q) => q.clip === clip.id)) {
				const frame = frameForAt(clip, r.at);
				out.push({
					clip: clip.id,
					at: r.at,
					frame,
					png: await page.capture(frame),
					mode: page.mode
				});
			}
			await page.close();
		}
	} finally {
		await browser.close();
		await fs.rm(bundle.dir, { recursive: true, force: true });
	}
	return out;
}

/** One labelled grid image so an agent can review many moments in a single look. */
export async function composeSheet(
	images: { label: string; png: Buffer }[],
	opts: { columns?: number; width?: number } = {}
): Promise<Buffer> {
	const columns = opts.columns ?? Math.min(3, images.length);
	const cell = Math.floor((opts.width ?? 1920) / columns);
	const browser = await launch();
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
		const data = images.map((i) => ({
			label: i.label,
			src: 'data:image/png;base64,' + i.png.toString('base64')
		}));
		const url: string = await page.evaluate(
			async ({ data, columns, cell }) => {
				const imgs = await Promise.all(
					data.map(
						(d) =>
							new Promise<HTMLImageElement>((ok, fail) => {
								const im = new Image();
								im.onload = () => ok(im);
								im.onerror = fail;
								im.src = d.src;
							})
					)
				);
				const h = Math.round((cell * imgs[0].height) / imgs[0].width);
				const label = 28;
				const c = document.createElement('canvas');
				c.width = cell * columns;
				c.height = Math.ceil(imgs.length / columns) * (h + label);
				const g = c.getContext('2d')!;
				g.fillStyle = '#111';
				g.fillRect(0, 0, c.width, c.height);
				imgs.forEach((im, i) => {
					const x = (i % columns) * cell;
					const y = Math.floor(i / columns) * (h + label);
					g.fillStyle = '#333';
					g.fillRect(x, y + label, cell, h);
					g.drawImage(im, x, y + label, cell - 2, h - 2);
					g.fillStyle = '#fff';
					g.font = '600 18px sans-serif';
					g.fillText(data[i].label, x + 8, y + 20);
				});
				return c.toDataURL('image/png');
			},
			{ data, columns, cell }
		);
		return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
	} finally {
		await browser.close();
	}
}

// ---------------------------------------------------------------- render

export type RenderedClip = {
	id: string;
	file: string;
	frames: number;
	programStartFrame: number;
	programStart: number;
	programEnd: number;
	alpha: boolean;
	mode: string;
	seconds: number;
	/** Transcript the clip was timed against. */
	transcript: string | null;
	/** Music beats and corrections the clip was timed against (`musicHash`); absent without music. */
	music?: string;
	/** Hash of the brand the clip was rendered with (null: no brand). */
	brand: string | null;
	/** Hash of the layered style the clip was rendered with (null: no style). */
	style: string | null;
	/** Set when the clip was rendered against another transcript or music beats than the newest render. */
	stale?: boolean;
	/** Inserts of a program: frames of the file before the clip's first frame and after its last. */
	handles?: { before: number; after: number };
	/** Inserts of a program: the clip's own program frames (the file without its handles). */
	clip?: { startFrame: number; frames: number };
	/** Inserts of a program: where the program draws the clip. */
	layer?: 'front' | 'behind';
	slot?: string | null;
	/** The subject is cut out of the alpha (`layer: "behind"`). */
	holdout?: boolean;
	/** Inserts of a program: the cut list under the file (program frames → source frames). */
	sources?: {
		cut: string;
		source: string;
		startFrame: number;
		frames: number;
		srcIn: number;
		srcOut: number;
	}[];
	/** Inserts of a program: what the insert leaves to the program render. */
	notes?: string[];
};

function ffmpegOutput(args: string[]): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const p = spawn(process.env.FFMPEG_PATH || 'ffmpeg', args, {
			stdio: ['ignore', 'pipe', 'pipe']
		});
		const out: Buffer[] = [];
		let err = '';
		p.stdout.on('data', (d: Buffer) => out.push(d));
		p.stderr.on('data', (d) => (err += d));
		p.on('error', reject);
		p.on('close', (code) =>
			code === 0
				? resolve(Buffer.concat(out))
				: reject(new Error(`ffmpeg failed (${code}): ${err.slice(-800)}`))
		);
	});
}

export function ffmpeg(args: string[], input?: NodeJS.ReadableStream): Promise<void> {
	return new Promise((resolve, reject) => {
		const p = spawn(process.env.FFMPEG_PATH || 'ffmpeg', args, {
			stdio: ['pipe', 'ignore', 'pipe']
		});
		let err = '';
		p.stderr.on('data', (d) => (err += d));
		p.on('error', reject);
		p.on('close', (code) =>
			code === 0 ? resolve() : reject(new Error(`ffmpeg failed (${code}): ${err.slice(-800)}`))
		);
		if (input) input.pipe(p.stdin);
		else p.stdin.end();
	});
}

/**
 * Video settings of every finished H.264 file: clips, and programs after their one final encode.
 * BT.709, converted and tagged: players read untagged HD video as BT.709, while ffmpeg converts
 * the RGB frames to YUV with BT.601 unless told otherwise, so an untagged file showed slightly
 * shifted colours (greens and skin tones most). The scale filter names the matrix itself, so every
 * ffmpeg version converts with BT.709 (newer ones would follow the output tags alone, older ones
 * would not), and setparams tags the frames, which puts the colours in the MP4 container too.
 */
export const H264_FINAL = [
	'-c:v',
	'libx264',
	'-crf',
	'14',
	'-preset',
	'medium',
	'-vf',
	'scale=out_color_matrix=bt709:out_range=tv,' +
		'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv',
	'-pix_fmt',
	'yuv420p',
	'-colorspace',
	'bt709',
	'-color_primaries',
	'bt709',
	'-color_trc',
	'bt709',
	'-color_range',
	'tv',
	// Also in the H.264 stream itself: some ffmpeg builds drop primaries and transfer from an RGB input.
	'-x264-params',
	'colorprim=bt709:transfer=bt709:colormatrix=bt709',
	'-movflags',
	'+faststart'
];

/** Video settings of every transparent clip: ProRes 4444 with a 16-bit alpha channel. */
export const PRORES_4444 = [
	'-c:v',
	'prores_ks',
	'-profile:v',
	'4444',
	'-pix_fmt',
	'yuva444p10le',
	'-alpha_bits',
	'16'
];

/** The encoder went away while frames were being piped; the frames themselves were fine. */
export class FramePipeError extends Error {}

type FrameSink = { write(png: Buffer): Promise<void>; end(): Promise<void>; kill(): void };

/**
 * ffmpeg reading PNG frames from stdin, in order. `write` resolves once ffmpeg has taken the
 * frame (back-pressure), so at most a few frames are held in memory whatever the clip length.
 */
export function ffmpegFramePipe(args: string[]): FrameSink {
	const p = spawn(process.env.FFMPEG_PATH || 'ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
	let err = '';
	p.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
	const done = new Promise<void>((resolve, reject) => {
		p.on('error', (e) => reject(new FramePipeError(`ffmpeg failed to start: ${e.message}`)));
		p.on('close', (code) =>
			code === 0
				? resolve()
				: reject(new FramePipeError(`ffmpeg failed (${code}): ${err.slice(-800)}`))
		);
	});
	done.catch(() => {}); // surfaced by write() / end()
	p.stdin.on('error', () => {}); // EPIPE: the exit code and stderr in `done` say why
	const gone = () =>
		done.then(() => {
			throw new FramePipeError('ffmpeg exited before all frames were written.');
		});
	return {
		async write(png: Buffer) {
			if (p.exitCode !== null || p.stdin.destroyed) return gone();
			if (!p.stdin.write(png))
				// once() rejects on a stdin 'error' (EPIPE when ffmpeg dies mid-stream); report the
				// process result instead, which carries the exit code and stderr.
				await Promise.race([once(p.stdin, 'drain').catch(gone), gone()]);
		},
		async end() {
			p.stdin.end();
			await done;
		},
		kill() {
			if (p.exitCode === null) p.kill('SIGKILL');
		}
	};
}

/**
 * ffmpeg inputs, filters and mapping that follow the piped frames (input 0): the holdout of a
 * clip with `"layer": "behind"` (alpha × (1 − matte) of the footage `holdoutFootage` names,
 * aligned to the program frame by its `start`) and the sound of the clip's `audio` footage, cut
 * to the clip's program range. Silence fills anything the audio footage does not cover; outside
 * its footage the holdout cuts nothing.
 */
export function encodeInputs(
	loaded: Pick<LoadedMotionProject, 'project' | 'dir'>,
	clip: Pick<
		ResolvedClip,
		'id' | 'audio' | 'alpha' | 'fps' | 'start' | 'startFrame' | 'frames' | 'duration' | 'size'
	>
): string[] {
	const args: string[] = [];
	let video = '0:v';
	let next = 1;
	const holdout = holdoutFootage(loaded.project, clip.id);
	if (holdout && 'error' in holdout) throw new Error(`Clip "${clip.id}": ${holdout.error}`);
	const footage = holdout ? loaded.project.footage![holdout.footage] : null;
	// Footage frame shown at the clip's first frame (same rounding as <Footage>), and the clip
	// frames before the footage starts.
	const first = clip.startFrame - Math.round((footage?.start ?? 0) * clip.fps);
	const pad = Math.max(0, -first);
	const cut = !!footage && pad < clip.frames;
	if (cut) {
		const matte = sourcePath(loaded.dir, footage!.matte!);
		const [w, h] = clip.size;
		args.push('-ss', (Math.max(0, first) / clip.fps).toFixed(6), '-i', matte);
		args.push(
			'-filter_complex',
			[
				'[0:v]format=yuva444p12le,split[vf_c][vf_x]',
				'[vf_x]alphaextract,format=gray[vf_a]',
				// The matte starts `pad` frames into the clip; before it and after it ends, blend
				// passes the alpha through (padding with black would come out as limited-range 16
				// on some ffmpeg builds and cut 6 %).
				`[${next}:v]fps=${clip.fps},scale=${w}:${h}:flags=bicubic,format=gray,` +
					`trim=end_frame=${clip.frames - pad},setpts=(N+${pad})/${clip.fps}/TB,negate[vf_m]`,
				'[vf_a][vf_m]blend=all_mode=multiply:eof_action=pass,format=gray[vf_na]',
				'[vf_c][vf_na]alphamerge,format=yuva444p12le[vf_v]'
			].join(';')
		);
		video = '[vf_v]';
		next++;
	}
	if (clip.audio) {
		const footage = loaded.project.footage?.[clip.audio];
		if (!footage) throw new Error(`Clip "${clip.id}": unknown audio footage "${clip.audio}".`);
		const src = sourcePath(loaded.dir, footage.src);
		// The picture places the footage on a whole frame; the sound follows the same frame.
		const from = clip.start - Math.round((footage.start ?? 0) * clip.fps) / clip.fps;
		const delayMs = Math.max(0, Math.round(-from * 1000));
		args.push(
			'-ss',
			Math.max(0, from).toFixed(6),
			'-i',
			src,
			'-map',
			video,
			'-map',
			`${next}:a:0`,
			'-af',
			`${delayMs ? `adelay=${delayMs}:all=1,` : ''}apad`,
			'-t',
			clip.duration.toFixed(6),
			...(clip.alpha ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '192k'])
		);
	} else if (cut) {
		args.push('-map', video);
	}
	return args;
}

/**
 * Pages take frames in turn (page j renders j, j + jobs, …) and a reorder buffer hands them to
 * ffmpeg in order. A page waits while it is more than a few frames ahead of the encoder, so
 * memory stays flat; frames are deterministic in any order, which `check --determinism` proves.
 */
export async function pipeFrames(
	frames: number,
	jobs: number,
	open: () => Promise<Pick<MotionPage, 'capture' | 'close'>>,
	sink: FrameSink,
	opts: { signal?: AbortSignal; onFrame?: () => void } = {}
) {
	const ahead = jobs * 2;
	const ready = new Map<number, Buffer>();
	const start = performance.now();
	let next = 0;
	let failed: unknown = null;
	let wake: (() => void)[] = [];
	const notify = () => {
		const w = wake;
		wake = [];
		w.forEach((f) => f());
	};
	const writer = (async () => {
		while (next < frames) {
			const png = ready.get(next);
			if (!png) {
				if (failed) return;
				await new Promise<void>((r) => wake.push(r));
				continue;
			}
			ready.delete(next);
			const t0 = performance.now();
			await sink.write(png);
			timings.add('encoder wait', performance.now() - t0);
			if (!next) timings.step('first frame', performance.now() - start, 'page open included');
			next++;
			opts.onFrame?.();
			notify();
		}
	})();
	const worker = async (j: number) => {
		const page = await open();
		try {
			for (let f = j; f < frames; f += jobs) {
				while (f - next >= ahead && !failed) await new Promise<void>((r) => wake.push(r));
				if (failed) return;
				// Another render this one is part of failed: stop at the next frame.
				opts.signal?.throwIfAborted();
				ready.set(f, await page.capture(f));
				notify();
			}
		} finally {
			await page.close();
		}
	};
	const fail = (e: unknown) => {
		failed ??= e;
		notify();
		throw e;
	};
	// Settle everything before reporting, so no page is still capturing when the browser closes.
	const settled = await Promise.allSettled([
		...Array.from({ length: jobs }, (_, j) => worker(j).catch(fail)),
		writer.catch(fail)
	]);
	if (failed) {
		sink.kill();
		throw failed;
	}
	const rejected = settled.find((r) => r.status === 'rejected');
	if (rejected) {
		sink.kill();
		throw (rejected as PromiseRejectedResult).reason;
	}
	await timings.time('encode tail', () => sink.end(), 'after the last frame was handed over');
}

/** The original path, kept as the fallback and for --keep-frames: PNG files, then one encode. */
export async function framesThenEncode(
	clip: Pick<ResolvedClip, 'id' | 'frames' | 'fps'>,
	jobs: number,
	open: () => Promise<MotionPage>,
	encode: string[],
	keep?: boolean
) {
	const framesDir = await fs.mkdtemp(path.join(os.tmpdir(), `vf-frames-${clip.id}-`));
	const per = Math.ceil(clip.frames / jobs);
	try {
		await Promise.all(
			Array.from({ length: Math.min(jobs, clip.frames) }, async (_, j) => {
				const from = j * per;
				const to = Math.min(clip.frames, from + per);
				if (from >= to) return;
				const page = await open();
				for (let f = from; f < to; f++) {
					await fs.writeFile(
						path.join(framesDir, `${String(f).padStart(6, '0')}.png`),
						await page.capture(f)
					);
				}
				await page.close();
			})
		);
		const written = (await fs.readdir(framesDir)).filter((f) => f.endsWith('.png')).length;
		if (written !== clip.frames)
			throw new Error(`Clip "${clip.id}": rendered ${written} of ${clip.frames} frames.`);
		await ffmpeg([
			'-y',
			'-framerate',
			String(clip.fps),
			'-i',
			path.join(framesDir, '%06d.png'),
			...encode
		]);
	} finally {
		if (!keep) await fs.rm(framesDir, { recursive: true, force: true });
	}
}

type RenderOptions = {
	output: string;
	clips?: string[];
	jobs?: number;
	invalidate?: string;
	keepFrames?: boolean;
	onProgress?: (msg: string) => void;
};

/** The clips to render and, when `--output` names one file, that file's path. */
function renderTargets(loaded: LoadedMotionProject, opts: RenderOptions) {
	assertNoErrors(loaded, opts.clips?.length ? opts.clips : undefined);
	const clips = opts.clips?.length
		? opts.clips.map((id) => loaded.resolved.clips.find((x) => x.id === id)!)
		: loaded.resolved.clips;
	// `--output out.mp4` (or `.mov`) names the file itself when one clip is rendered.
	const single = /\.(mp4|mov)$/i.test(opts.output) ? path.resolve(opts.output) : undefined;
	if (single) {
		if (clips.length !== 1)
			throw new Error(
				`--output ${opts.output} names one file, but ${clips.length} clips would render. Pick one with --clip <id>, or pass a directory.`
			);
		const ext = clips[0].alpha ? '.mov' : '.mp4';
		if (path.extname(single).toLowerCase() !== ext)
			throw new Error(
				`Clip "${clips[0].id}" renders ${ext === '.mov' ? 'a transparent .mov' : 'an .mp4'}; use --output <name>${ext}.`
			);
	}
	return { clips, single };
}

/** libx264 with yuv420p needs even dimensions; fail before capturing, not after. */
function assertEvenSizes(clips: ResolvedClip[]) {
	for (const clip of clips) {
		if (!clip.alpha && clip.size.some((n) => n % 2))
			throw new Error(
				`Clip "${clip.id}": size ${clip.size.join('×')} must be even for H.264. Use even dimensions or "alpha": true.`
			);
	}
}

/** Renders one clip next to its target and replaces the target only on success. */
async function renderOneClip(
	loaded: LoadedMotionProject,
	browser: Awaited<ReturnType<typeof launch>>,
	bundle: Awaited<ReturnType<typeof bundleMotionProject>>,
	clip: ResolvedClip,
	file: string,
	jobs: number,
	opts: RenderOptions
): Promise<RenderedClip> {
	const t0 = Date.now();
	const codec = clip.alpha ? PRORES_4444 : H264_FINAL;
	// ffmpeg truncates its output as soon as it opens it, and the piped encode opens it before
	// the first frame. Encode next to the target and replace it only on success, so a failed
	// render keeps the last good file.
	const partial = path.join(
		path.dirname(file),
		`.${path.basename(file, path.extname(file))}.partial-${process.pid}${path.extname(file)}`
	);
	const encode = [...encodeInputs(loaded, clip), ...codec, partial];
	let mode = '';
	const open = async () => {
		const page = await openClip(browser, bundle, clip, { invalidate: opts.invalidate });
		mode = page.mode;
		return page;
	};
	let piped = !opts.keepFrames;
	const untrack = trackPartial(partial);
	try {
		if (piped) {
			try {
				const sink = ffmpegFramePipe([
					'-y',
					'-f',
					'image2pipe',
					'-framerate',
					String(clip.fps),
					'-c:v',
					'png',
					'-i',
					'pipe:0',
					...encode
				]);
				await pipeFrames(clip.frames, Math.min(jobs, clip.frames), open, sink);
			} catch (error) {
				if (!(error instanceof FramePipeError)) throw error;
				// Fallback: the slower path that writes every frame as a file first.
				opts.onProgress?.(
					`${clip.id}: piping frames to ffmpeg failed (${error.message.split('\n')[0]}); rendering again through frame files`
				);
				piped = false;
			}
		}
		if (!piped) await framesThenEncode(clip, jobs, open, encode, opts.keepFrames);
		await fs.rename(partial, file);
	} finally {
		await fs.rm(partial, { force: true });
		untrack();
	}
	const r: RenderedClip = {
		id: clip.id,
		file,
		frames: clip.frames,
		programStartFrame: clip.startFrame,
		programStart: clip.start,
		programEnd: clip.end,
		alpha: clip.alpha,
		mode,
		seconds: (Date.now() - t0) / 1000,
		transcript: loaded.transcriptHash,
		...(loaded.musicHash ? { music: loaded.musicHash } : {}),
		brand: loaded.brand.hash,
		style: loaded.style.hash
	};
	opts.onProgress?.(`${clip.id}: ${clip.frames} frames in ${r.seconds.toFixed(1)} s (${mode})`);
	return r;
}

export async function renderMotionClips(
	loaded: LoadedMotionProject,
	opts: RenderOptions
): Promise<RenderedClip[]> {
	if (opts.jobs !== undefined && !(Number.isInteger(opts.jobs) && opts.jobs > 0)) {
		throw new Error(`--jobs must be a positive integer, got ${opts.jobs}.`);
	}
	const { clips, single } = renderTargets(loaded, opts);
	await fs.mkdir(single ? path.dirname(single) : opts.output, { recursive: true });
	// Partial encodes left by a render that was killed before it could clean up.
	await removeOrphans(single ? path.dirname(single) : opts.output, PARTIAL_CLIP);
	for (const w of await holdoutAspectWarnings(loaded, clips))
		opts.onProgress?.(`Warning: ${w.clip}: ${w.message}`);
	const bundle = await bundleMotionProject(loaded, clips);
	assertEvenSizes(clips);
	if (loaded.brand.hash || loaded.style.hash)
		opts.onProgress?.(
			`Brand ${loaded.brand.hash ?? 'none'}${loaded.brand.file ? ` (${path.relative(process.cwd(), loaded.brand.file)})` : ''}, style ${loaded.style.hash ?? 'none'}${loaded.style.resolved.layers.length ? ` (${loaded.style.resolved.layers.join(' → ')})` : ''}`
		);
	const browser = await launch();
	const jobs = opts.jobs ?? Math.min(6, os.cpus().length);
	const results: RenderedClip[] = [];
	try {
		for (const clip of clips) {
			const file = single ?? path.resolve(opts.output, `${clip.id}.${clip.alpha ? 'mov' : 'mp4'}`);
			results.push(await renderOneClip(loaded, browser, bundle, clip, file, jobs, opts));
		}
	} finally {
		await browser.close();
		await fs.rm(bundle.dir, { recursive: true, force: true });
	}
	if (single) return results;
	await writeRenderManifest(loaded, opts.output, results, opts.onProgress);
	return results;
}

/**
 * Writes `manifest.json` in `output`: the rendered clips merged into the entries of an earlier
 * render that are still in the project, each marked `stale` when it was timed against another
 * transcript or other beats. `extra` adds fields after the project's hashes.
 */
export async function writeRenderManifest(
	loaded: LoadedMotionProject,
	output: string,
	results: RenderedClip[],
	onProgress?: (msg: string) => void,
	extra: Record<string, unknown> = {}
) {
	// Re-rendering some clips updates their entries and keeps the rest of the manifest.
	const manifestPath = path.resolve(output, 'manifest.json');
	let previous: RenderedClip[] = [];
	try {
		previous = JSON.parse(await fs.readFile(manifestPath, 'utf8')).clips ?? [];
	} catch {
		previous = [];
	}
	const rendered = new Set(results.map((r) => r.id));
	const current = new Set(loaded.project.clips.map((c) => c.id));
	const kept = previous
		.filter((c) => !rendered.has(c.id) && current.has(c.id))
		.map((c) => ({
			...c,
			stale:
				c.transcript !== loaded.transcriptHash ||
				(c.music ?? null) !== loaded.musicHash ||
				undefined
		}));
	const stale = kept.filter((c) => c.stale).map((c) => c.id);
	if (stale.length) {
		onProgress?.(
			`Warning: ${stale.join(', ')} were rendered against another transcript or other music beats; their placement may be off. Re-render them.`
		);
	}
	// Entries written before brands existed have no hashes; they count as "no brand, no style".
	const otherLook = kept
		.filter(
			(c) => (c.brand ?? null) !== loaded.brand.hash || (c.style ?? null) !== loaded.style.hash
		)
		.map((c) => c.id);
	if (otherLook.length) {
		onProgress?.(
			`Warning: ${otherLook.join(', ')} were rendered with another brand or style. Re-render them to match.`
		);
	}
	const merged = [...kept, ...results].sort((a, b) => a.programStartFrame - b.programStartFrame);
	await fs.writeFile(
		manifestPath,
		JSON.stringify(
			{
				fps: loaded.project.fps,
				size: loaded.project.size,
				transcript: loaded.transcriptHash,
				...(loaded.musicHash ? { music: loaded.musicHash } : {}),
				brand: loaded.brand.hash,
				style: loaded.style.hash,
				...extra,
				clips: merged
			},
			null,
			2
		)
	);
}
