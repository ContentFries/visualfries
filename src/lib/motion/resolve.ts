import type { MotionClip, MotionProject, MotionWords } from './project.js';
import type { MotionWord } from './transcript.js';
import { snapSpan } from './flash-frames.js';
import { pickMusic, type MotionBeatRef, type MusicBeats } from './beat-grid.js';
import {
	AnchorError,
	isProgramEnd,
	orderPoint,
	resolveAnchor,
	resolvePhrase,
	type AnchorContext,
	type BeatContext,
	type PhraseOrder,
	type Window
} from './anchors.js';
import type { FootageMap } from './footage-map.js';
import type { FootageLayer } from './footage.js';
import { NEUTRAL_BRAND, type ResolvedBrand } from './brand.js';
import { NEUTRAL_STYLE, type ResolvedStyle } from './style.js';
import { resolveFormat, type ResolvedFormat } from './format.js';

export type MotionWordRef = MotionWord & {
	/** Seconds relative to the clip start. */
	localStart: number;
	localEnd: number;
};

export type ResolvedCue = {
	/** Clip-local seconds. */
	start: number;
	end: number;
	/** Clip-local frame of `start`. */
	frame: number;
	words: MotionWordRef[];
};

export type ResolvedClip = {
	id: string;
	block: string;
	fps: number;
	size: [number, number];
	/** Program seconds, frame-aligned. */
	start: number;
	end: number;
	startFrame: number;
	frames: number;
	duration: number;
	cues: Record<string, ResolvedCue>;
	words: Record<string, MotionWordRef[]>;
	props: Record<string, unknown>;
	alpha: boolean;
	background: string | null;
	/** Footage whose sound the render muxes into this clip. */
	audio: string | null;
	/**
	 * Every beat of the clip's music (also those outside the clip), for beat moments,
	 * `clip.beats` and `clip.pulse()`. Absent when the project has no music with beats, so
	 * such projects resolve exactly as before; `noBeats` says why a clip with music has none.
	 */
	beats?: MotionBeatRef[];
	noBeats?: string;
	/** The project's brand (the neutral brand when it names none). */
	brand: ResolvedBrand;
	/** The project's style after layering. */
	style: ResolvedStyle;
	/** Format class and safe insets of the project size. */
	format: ResolvedFormat;
	/** Frames of the project's footage, filled in by the node tooling before a page loads. */
	footage?: Record<string, FootageFrames>;
	/** Program mode: which source frame the program shows when (filled in with `footage`). */
	footageMap?: FootageMap;
	/** Program mode: the area of the frame the clip fills (see `ProgramClip`). */
	slot?: string | null;
};

/** One extracted range of footage frames, in its own folder. */
export type FootageRange = {
	/** URL prefix; frames are `<url>plate/000123.jpg` and `<url>subject/000123.png`. */
	url: string;
	/** First and last extracted footage frame (inclusive). */
	first: number;
	last: number;
	/** Subject box of every frame of the range (`first`…`last`), measured on the matte. */
	boxes?: (SubjectBox | null)[];
	/** URL prefix of the clean plates (`<clean>000123.jpg`), with `footage.<name>.clean`. */
	clean?: string;
};

/** Extracted frames of one footage, served to the page (see `<Footage>`). */
export type FootageFrames = {
	/** URL prefix of the first range (see `ranges`). */
	url: string;
	/** First and last frame of the first range (see `ranges`). */
	first: number;
	last: number;
	/**
	 * Every extracted range, in order. Inserts mode extracts one; program mode one per stretch of
	 * the source the program shows (none for a source it never shows). Without it the one range
	 * is `url`, `first`, `last` and `boxes`.
	 */
	ranges?: FootageRange[];
	/**
	 * What a render of the whole program extracts, when only what some chunks read was (`render
	 * --chunks`, footage behind a URL): a block's read that would come out different there is an
	 * error here (see `sourceSubjectBox`), never another picture. Absent when `ranges` is all.
	 */
	whole?: { first: number; last: number }[];
	/** Frames in the whole footage (at the project frame rate). */
	total: number;
	width: number;
	height: number;
	/** Program frame at which footage frame 0 plays. */
	startFrame: number;
	/** Whether a matte was given, so `subject` frames exist. */
	subject: boolean;
	/** Whether clean plates exist (`footage.<name>.clean`); absent: none. */
	clean?: boolean;
	/** Subject boxes of the first range (see `ranges`). */
	boxes?: (SubjectBox | null)[];
	/**
	 * The live player only: draws source frame `frame` from its proxy video, as there are no
	 * extracted frames (see `footagePicture`). Absent everywhere else.
	 */
	picture?: (frame: number, layer: FootageLayer) => Promise<HTMLCanvasElement>;
};

/**
 * Where the subject is in a footage frame, from its matte. Coordinates are fractions of the
 * footage frame (0–1, origin top left). `headX`/`headY` is the top of the subject's head,
 * `headHeight` how far down from there the chin is, in fractions of the footage height
 * (estimated from the head's width; absent in boxes measured before it existed).
 */
export type SubjectBox = {
	x: number;
	y: number;
	width: number;
	height: number;
	headX: number;
	headY: number;
	headHeight?: number;
};

export type MotionDiagnostic = {
	level: 'error' | 'warning' | 'info';
	clip?: string;
	field: string;
	message: string;
};

export type ResolvedProject = {
	fps: number;
	size: [number, number];
	clips: ResolvedClip[];
	diagnostics: MotionDiagnostic[];
};

function toRef(word: MotionWord, clipStart: number): MotionWordRef {
	return { ...word, localStart: word.start - clipStart, localEnd: word.end - clipStart };
}

function resolveWords(
	spec: MotionWords,
	words: MotionWord[] | null,
	fps: number,
	window: Window,
	clipStart: number,
	beats: BeatContext
): MotionWord[] {
	if (!words)
		throw new AnchorError('Word bindings need a transcript; set "transcript" in the project.');
	if (spec === 'clip') return words.filter((w) => w.start >= window.from && w.start < window.to);
	const ctx: AnchorContext = { words, fps, window, localBase: clipStart, beats };
	if (typeof spec === 'string') return resolvePhrase(spec, ctx, undefined).words;
	const a = resolveAnchor(spec.from, ctx, 'start');
	const b = resolveAnchor(spec.until, ctx, 'end');
	return words.filter((w) => w.start >= a.time - 1e-6 && w.start < b.time);
}

/** Brand and style resolved from their files (node side); neutral when the project names none. */
export type ProjectLook = { brand?: ResolvedBrand; style?: ResolvedStyle };

/**
 * In a program: its end in seconds (`"end"` anchors, and clips are cut there), or null while
 * its length is not fixed. Absent in inserts mode, where `"end"` is a phrase.
 */
export type ProgramEnd = {
	end?: number | null;
	/** In a program: the cut edges in program frames, for `"snap": "cut"` (see `cutEdges`). */
	cutEdges?: number[];
};

/**
 * Project files that clip props name as `{ "file": … }`, checked by the node tooling: by the path
 * as written, why it cannot be served (outside the project folder, not found), or null when it
 * can. Absent: not checked (in the browser).
 */
export type ProjectFiles = { files?: Record<string, string | null> };

/** A project file in block props: `{ "file": "assets/home.png" }`, relative to the project. */
export type PropFile = { file: string };

/** Whether a props value names a project file: an object with a string `file` and nothing else. */
export function isPropFile(value: unknown): value is PropFile {
	return (
		!!value &&
		typeof value === 'object' &&
		!Array.isArray(value) &&
		Object.keys(value).length === 1 &&
		typeof (value as PropFile).file === 'string'
	);
}

/** Every `{ file }` in props, with where it sits (`shot`, `items[2].icon`). */
export function propFileRefs(
	props: Record<string, unknown> | undefined
): { at: string; file: string }[] {
	return walkProps(props).filter((r): r is { at: string; file: string } => r.file !== null);
}

/**
 * Objects in props with a `file` key, by where they sit: `file` is the path of a `{ file }`, or
 * null for an object that has other keys next to it (handed to the block as it is).
 */
function walkProps(props: Record<string, unknown> | undefined) {
	const out: { at: string; file: string | null }[] = [];
	const walk = (value: unknown, at: string) => {
		if (isPropFile(value)) out.push({ at, file: value.file });
		else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${at}[${i}]`));
		else if (value && typeof value === 'object') {
			if ('file' in value) out.push({ at, file: null });
			for (const [k, v] of Object.entries(value)) walk(v, `${at}.${k}`);
		}
	};
	for (const [k, v] of Object.entries(props ?? {})) walk(v, k);
	return out;
}

/**
 * Props with every `{ file }` replaced by `url(file)`: the node tooling serves those files to the
 * page, so a block reads a URL string. Props without files come back as they are.
 */
export function withFileUrls(
	props: Record<string, unknown>,
	url: (file: string) => string
): Record<string, unknown> {
	if (!propFileRefs(props).length) return props;
	const swap = (value: unknown): unknown =>
		isPropFile(value)
			? url(value.file)
			: Array.isArray(value)
				? value.map(swap)
				: value && typeof value === 'object'
					? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, swap(v)]))
					: value;
	return Object.fromEntries(Object.entries(props).map(([k, v]) => [k, swap(v)]));
}

/**
 * Where the previous clip stands in program order (see `orderPoint`); null before the first.
 * `resolveMotionClip` reads it for a repeated phrase in `from` and moves it to its own start.
 */
export type ClipOrder = { at: number | null };

/** Records why a clip's `field` could not be resolved. */
function failField(
	diagnostics: MotionDiagnostic[],
	clip: MotionClip,
	field: string,
	error: unknown
) {
	diagnostics.push({ level: 'error', clip: clip.id, field, message: (error as Error).message });
}

/** Where the clip starts and ends in seconds (`tail` included), or null once a diagnostic says why not. */
function resolveClipSpan(
	clip: MotionClip,
	words: MotionWord[] | null,
	fps: number,
	beats: BeatContext,
	programEnd: number | null | undefined,
	previous: ClipOrder,
	diagnostics: MotionDiagnostic[],
	edges: number[] | null = null
): { startSec: number; endSec: number } | null {
	const order = (field: string, after: number | null, what: string): PhraseOrder => ({
		after,
		what,
		picked: (message) => diagnostics.push({ level: 'info', clip: clip.id, field, message })
	});
	let startSec: number;
	let endSec: number;
	try {
		const hit = resolveAnchor(
			clip.from,
			{
				words,
				fps,
				window: null,
				localBase: null,
				beats,
				end: programEnd,
				order: order('from', previous.at, 'the previous clip')
			},
			'start'
		);
		startSec = hit.time;
		previous.at = orderPoint(hit);
	} catch (error) {
		failField(diagnostics, clip, 'from', error);
		return null;
	}
	try {
		endSec = resolveAnchor(
			clip.until,
			{
				words,
				fps,
				window: { from: startSec, to: Infinity },
				localBase: null,
				beats,
				end: programEnd,
				order: order('until', startSec, "the clip's start")
			},
			'end'
		).time;
	} catch (error) {
		failField(diagnostics, clip, 'until', error);
		return null;
	}
	// The tail belongs to the end the clip shows, so the snap moves the end with its tail.
	const end = endSec + (clip.tail ?? 0);
	const snapped = snapSpan(clip.snap, { start: startSec, end }, edges, fps, (_, message) =>
		diagnostics.push({ level: 'warning', clip: clip.id, field: 'snap', message })
	);
	return { startSec: snapped.start, endSec: snapped.end };
}

/** A one-word phrase anchor easily matches the wrong spot after a re-take; say so. */
function warnOneWordAnchors(
	clip: MotionClip,
	programEnd: number | null | undefined,
	diagnostics: MotionDiagnostic[]
) {
	for (const field of ['from', 'until'] as const) {
		const anchor = clip[field];
		const say =
			typeof anchor === 'string' && !isProgramEnd(anchor, { end: programEnd })
				? anchor
				: typeof anchor === 'object' && 'say' in anchor
					? anchor.say
					: null;
		if (say && say.trim().split(/\s+/).length === 1) {
			diagnostics.push({
				level: 'warning',
				clip: clip.id,
				field,
				message: `One-word anchor "${say}" is searched ${field === 'until' ? 'from the clip start onward' : 'in the whole transcript'} and easily becomes ambiguous after a re-take. Use 2–3 words.`
			});
		}
	}
}

/** The clip's end frame, cut at the program end when it runs past it (with a diagnostic). */
function cutAtProgramEnd(
	clip: MotionClip,
	startSec: number,
	endSec: number,
	startFrame: number,
	endFrame: number,
	fps: number,
	programEnd: number | null | undefined,
	diagnostics: MotionDiagnostic[]
): number {
	const programFrames = typeof programEnd === 'number' ? Math.round(programEnd * fps) : null;
	if (programFrames !== null && startFrame >= programFrames)
		diagnostics.push({
			level: 'warning',
			clip: clip.id,
			field: 'from',
			message: `Clip starts at ${startSec.toFixed(2)} s, at or after the program end (${programEnd!.toFixed(2)} s): it is never shown.`
		});
	// A clip that runs past the program end is cut there, its own length included.
	else if (programFrames !== null && endFrame > programFrames) {
		diagnostics.push({
			level: 'info',
			clip: clip.id,
			field: 'until',
			message: `Clip ends at ${endSec.toFixed(2)} s, after the program (${programEnd!.toFixed(2)} s); it is cut there. "until": "end" ends it with the program.`
		});
		return programFrames;
	}
	return endFrame;
}

/** The clip's named cues, in clip-local time; a cue that fails or never shows says so. */
function resolveCues(
	clip: MotionClip,
	words: MotionWord[] | null,
	fps: number,
	window: Window,
	start: number,
	end: number,
	beats: BeatContext,
	diagnostics: MotionDiagnostic[]
): Record<string, ResolvedCue> {
	const cues: Record<string, ResolvedCue> = {};
	for (const [name, anchor] of Object.entries(clip.cues ?? {})) {
		try {
			const hit = resolveAnchor(anchor, { words, fps, window, localBase: start, beats }, 'start');
			const local = hit.time - start;
			if (local < -1 / fps || local >= end - start) {
				diagnostics.push({
					level: 'warning',
					clip: clip.id,
					field: `cues.${name}`,
					message: `Cue at ${hit.time.toFixed(2)}s is never shown: the clip covers ${start.toFixed(2)}–${end.toFixed(2)}s (end exclusive).`
				});
			}
			cues[name] = {
				start: local,
				end: hit.end - start,
				frame: Math.round(local * fps),
				words: hit.words.map((w) => toRef(w, start))
			};
		} catch (error) {
			failField(diagnostics, clip, `cues.${name}`, error);
		}
	}
	return cues;
}

/** The clip's named word ranges, in clip-local time. */
function resolveBoundWords(
	clip: MotionClip,
	words: MotionWord[] | null,
	fps: number,
	window: Window,
	start: number,
	beats: BeatContext,
	diagnostics: MotionDiagnostic[]
): Record<string, MotionWordRef[]> {
	const bound: Record<string, MotionWordRef[]> = {};
	for (const [name, spec] of Object.entries(clip.words ?? {})) {
		try {
			bound[name] = resolveWords(spec, words, fps, window, start, beats).map((w) =>
				toRef(w, start)
			);
			if (!bound[name].length) {
				diagnostics.push({
					level: 'warning',
					clip: clip.id,
					field: `words.${name}`,
					message: 'No words matched.'
				});
			}
		} catch (error) {
			failField(diagnostics, clip, `words.${name}`, error);
		}
	}
	return bound;
}

/** Warns about `file` objects the block gets as they are, and fails files the tooling cannot serve. */
function checkPropFiles(
	clip: MotionClip,
	files: Record<string, string | null> | undefined,
	diagnostics: MotionDiagnostic[]
) {
	for (const ref of walkProps(clip.props)) {
		if (ref.file === null)
			diagnostics.push({
				level: 'warning',
				clip: clip.id,
				field: `props.${ref.at}`,
				message:
					'This object has "file" next to other keys, so the block gets it as it is. To name a project file, write { "file": "…" } alone (the block then gets its URL) and put the other values beside it.'
			});
		else if (files?.[ref.file])
			failField(diagnostics, clip, `props.${ref.at}`, new Error(files[ref.file]!));
	}
}

/** The clip's beat grid in clip-local time, or why it has none; null without music. */
function resolveMusicFields(
	clip: MotionClip,
	music: MusicBeats[],
	beats: BeatContext,
	start: number
): { beats: MotionBeatRef[] } | { noBeats: string } | null {
	// Without music the clip gets no beat fields at all, so it resolves exactly as before.
	if (!music.length) return null;
	try {
		return {
			beats: pickMusic(beats.music, beats.clip).grid.map(({ index, time, bar, beat }) => ({
				index,
				time,
				local: time - start,
				bar,
				beat
			}))
		};
	} catch (error) {
		return { noBeats: (error as Error).message };
	}
}

export function resolveMotionClip(
	clip: MotionClip,
	project: Pick<MotionProject, 'fps' | 'size' | 'background' | 'safeZone'>,
	words: MotionWord[] | null,
	diagnostics: MotionDiagnostic[],
	music: MusicBeats[] = [],
	look: ProjectLook & ProgramEnd & ProjectFiles & { format?: ResolvedFormat } = {},
	previous: ClipOrder = { at: null }
): ResolvedClip | null {
	const fps = project.fps;
	const beats: BeatContext = { music, clip: clip.music };
	const programEnd = look.end;
	const span = resolveClipSpan(
		clip,
		words,
		fps,
		beats,
		programEnd,
		previous,
		diagnostics,
		look.cutEdges ?? null
	);
	if (!span) return null;
	const { startSec, endSec } = span;
	warnOneWordAnchors(clip, programEnd, diagnostics);
	const startFrame = Math.round(startSec * fps);
	const endFrame = cutAtProgramEnd(
		clip,
		startSec,
		endSec,
		startFrame,
		Math.round(endSec * fps),
		fps,
		programEnd,
		diagnostics
	);
	if (endFrame <= startFrame) {
		failField(
			diagnostics,
			clip,
			'until',
			new Error(`Clip ends (${endSec.toFixed(2)}s) before it starts (${startSec.toFixed(2)}s).`)
		);
		return null;
	}
	const start = startFrame / fps;
	const end = endFrame / fps;
	// Search with the unrounded anchors too: a word at 1.02 s must not fall out of a clip
	// whose first frame lands at 1.0333 s.
	const window = { from: Math.min(start, startSec) - 1e-6, to: Math.max(end, endSec) };

	const cues = resolveCues(clip, words, fps, window, start, end, beats, diagnostics);
	const bound = resolveBoundWords(clip, words, fps, window, start, beats, diagnostics);
	checkPropFiles(clip, look.files, diagnostics);
	const musicFields = resolveMusicFields(clip, music, beats, start);

	return {
		id: clip.id,
		block: clip.block,
		fps,
		size: project.size,
		start,
		end,
		startFrame,
		frames: endFrame - startFrame,
		duration: end - start,
		cues,
		words: bound,
		props: clip.props ?? {},
		alpha: clip.alpha ?? false,
		background: clip.alpha ? null : (clip.background ?? project.background ?? null),
		audio: clip.audio ?? null,
		...musicFields,
		brand: look.brand ?? NEUTRAL_BRAND,
		style: look.style ?? NEUTRAL_STYLE,
		format: look.format ?? resolveFormat(project.size, project.safeZone)
	};
}

/** `music`: beats of the project's music items, placed in the program (see `programBeats`). */
export function resolveMotionProject(
	project: MotionProject,
	words: MotionWord[] | null,
	music: MusicBeats[] = [],
	look: ProjectLook & ProgramEnd & ProjectFiles = {}
): ResolvedProject {
	const diagnostics: MotionDiagnostic[] = [];
	const format = resolveFormat(project.size, project.safeZone);
	// A project-wide setting: one warning for the project, not one per clip.
	if (format.fallback)
		diagnostics.push({ level: 'warning', field: 'safeZone', message: format.fallback });
	const ids = new Set<string>();
	const clips: ResolvedClip[] = [];
	const previous: ClipOrder = { at: null };
	for (const clip of project.clips) {
		if (ids.has(clip.id)) {
			diagnostics.push({
				level: 'error',
				clip: clip.id,
				field: 'id',
				message: 'Duplicate clip id.'
			});
			continue;
		}
		ids.add(clip.id);
		if (clip.audio && !project.footage?.[clip.audio]) {
			diagnostics.push({
				level: 'error',
				clip: clip.id,
				field: 'audio',
				message: `Unknown footage "${clip.audio}". Footage: ${Object.keys(project.footage ?? {}).join(', ') || 'none'}`
			});
		}
		if (clip.music && !music.some((m) => m.id === clip.music)) {
			diagnostics.push({
				level: 'error',
				clip: clip.id,
				field: 'music',
				message: `Unknown music "${clip.music}". Music with beats: ${music.map((m) => m.id ?? m.name).join(', ') || 'none'}`
			});
		}
		const resolved = resolveMotionClip(
			clip,
			project,
			words,
			diagnostics,
			music,
			{ ...look, format },
			previous
		);
		if (resolved) clips.push(resolved);
	}
	return { fps: project.fps, size: project.size, clips, diagnostics };
}
