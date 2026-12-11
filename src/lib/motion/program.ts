import type { MotionAnchor, MotionProject } from './project.js';
import { sourceId } from './source.js';
import { cutEdges, shotsOffCut, snapSpan } from './flash-frames.js';
import {
	SHOTS,
	TRANSITIONS,
	isProgramProject,
	type Away,
	type Excerpt,
	type ItemAnchor,
	type Key,
	type Provenance,
	type Shot,
	type SourceTime,
	type Transition
} from './timeline.js';
import {
	AnchorError,
	NO_BEATS,
	orderPoint,
	resolveAnchor,
	type AnchorContext,
	type AnchorHit,
	type BeatContext,
	type PhraseOrder
} from './anchors.js';
import { NO_MUSIC_BEATS, pickMusic, type GridBeat } from './beat-grid.js';
import {
	missingBeats,
	musicEnd,
	musicEnds,
	placeMusic,
	type MusicEnd,
	type PlacedMusic
} from './music.js';
import { resolveFormat, type FormatClass, type ResolvedFormat } from './format.js';
import { resolveMoment } from './moment.js';
import {
	propFileRefs,
	resolveMotionClip,
	resolveMotionProject,
	type MotionDiagnostic,
	type ResolvedClip
} from './resolve.js';
import {
	END_CARD_BLOCK,
	sliceProgram,
	type ExcerptFootage,
	type ProgramExcerpt
} from './excerpt.js';
import {
	micro,
	programEnd,
	resolveCutList,
	soundEnd,
	soundLength,
	type ProgramDiagnostic,
	type ProgramInputs,
	type ProgramWord,
	type ResolvedCut
} from './cutlist.js';
import { sha1 } from './sha1.js';
import { footageMap } from './footage-map.js';
import {
	CHUNK_SECONDS,
	chunkSpans,
	chunkStarts,
	keyStates,
	programChunks,
	type ProgramChunk,
	type SegmentPart
} from './chunks.js';
import {
	AWAY_ENTER,
	AWAY_EXIT,
	awayDecisions,
	awayLooks,
	defaultMorph,
	SHOT_MODULES,
	shotAt,
	shotEvents,
	shotLayout,
	shotModule,
	type ShotAway
} from './shots/index.js';
import type { MotionWord } from './transcript.js';
import { clipShowRange, stagedCuts, stagedShots } from './segments.js';
import { parseEase } from './ease.js';
import { NEUTRAL_BRAND, type ResolvedBrand } from './brand.js';
import { clipEnergy, type Energy } from './energy.js';
import { compileKeyTracks, KEY_EASE, PLACEMENT, substituteBrand, type Animatable } from './keys.js';
import {
	screenDirection,
	transitionEvents,
	transitionHandles,
	transitionModule
} from './transitions/index.js';

export type {
	BlockAnimatable,
	ProgramDiagnostic,
	ProgramInputs,
	ProgramWord,
	SourceInfo
} from './cutlist.js';

/** Hashes the node tooling computes from files; they go into the program and its segments. */
export type ProgramHashes = {
	project?: string;
	transcript?: string | null;
	transcripts?: Record<string, string>;
	sources?: Record<string, string>;
	/** Blocks, custom shots and transitions, fonts and CSS files, by project-relative path. */
	assets?: Record<string, string>;
	/** Music beats and their corrections; null without beats. */
	music?: string | null;
	/** Brand values and the contents of its font and logo files; null without a brand. */
	brand?: string | null;
	/** The layered style; null without a style. */
	style?: string | null;
};

export type { FormatClass };
export type { ProgramExcerpt };

/**
 * The frame the program is resolved for ("1080x1920"): its class and the safe insets of the
 * project's `safeZone`, as blocks see them in `clip.format`.
 */
export type ProgramFormat = ResolvedFormat & { name: string; size: [number, number] };

/**
 * A keyframe at a program frame. Lengths stay as written (px or "%") until interpolation; brand
 * tokens in props (`"brand.primary"`) are already replaced by the brand's colours. `ease` shapes
 * the move arriving at this key: the key's own, else the energy's (see `KEY_EASE`).
 */
export type ResolvedKey = {
	frame: number;
	values: Omit<Key, 'at' | 'ease' | 'mix'>;
	ease: string;
	mix: 'oklab' | 'oklch';
};

export type ProgramSource = {
	src: string;
	matte: string | null;
	/** Frames at the project rate; null when the file could not be probed. */
	frames: number | null;
	width: number | null;
	height: number | null;
	fps: number | null;
	/** File the source's sound comes from; null: no sound. */
	audio: string | null;
	provenance?: Provenance;
};

export type ProgramCut = {
	id: string;
	index: number;
	source: string;
	startFrame: number;
	frames: number;
	/** Source frames (project rate): first, and one after the last. */
	srcIn: number;
	srcOut: number;
	/** Source frames available before `srcIn` and after `srcOut`; null: source length unknown. */
	handles: { before: number; after: number | null };
	/**
	 * Program frames at the end of the cut (inside `frames`) that hold source frame `srcOut − 1`,
	 * without sound. Absent: no hold.
	 */
	hold?: number;
	/** Id of the transition into this cut. */
	transition: string | null;
	audio: { edit: number; split: number; crossfade: number; gain: number; mute: boolean };
	native: boolean | null;
};

export type ProgramShot = {
	id: string;
	shot: string;
	/** A gap between written shots, framed `full`. */
	implicit: boolean;
	startFrame: number;
	frames: number;
	/**
	 * Footage framed instead of the cut list's: source frame `srcIn` (0 unless the shot gives
	 * `in`) at the shot start.
	 */
	source: { name: string; srcIn: number } | null;
	params: Record<string, unknown>;
	/** Frames the layout moves from the previous shot's, from the shot start; 0: hard. */
	morphFrames: number;
	/** Ease of that move. */
	morphEase: string;
	transition: string | null;
	keys: ResolvedKey[];
	/** Stretches with the speaker off the frame (see `ShotAway`); absent when the shot has none. */
	away?: ShotAway[];
	native: boolean | null;
};

export type ProgramClip = ResolvedClip & {
	slot: string | null;
	layer: 'front' | 'behind';
	transition: string | null;
	keys: ResolvedKey[];
	/** Stacking order: project order. */
	z: number;
	native: boolean | null;
};

export type ProgramTransition = {
	id: string;
	/** The incoming item that carries it. */
	owner: string;
	kind: 'cut' | 'shot' | 'clip';
	/** The outgoing cut or shot; null for a clip (everything below it is outgoing). */
	outgoing: string | null;
	type: string;
	startFrame: number;
	frames: number;
	/** Program frame of the cut (the incoming item's first frame). */
	cutFrame: number;
	align: 'center' | 'start' | 'end';
	direction: string | null;
	ease: string | null;
	params: Record<string, unknown>;
	sound: string | false | null;
	native: boolean | null;
	/** Frames a side holds its edge frame for lack of handle. */
	held: { out: number; in: number };
};

export type ProgramEvent = { kind: string; frame: number; owner: string; strength?: number };

/** Program seconds `at`, source seconds `srcIn`; `dur` null: to the end of the file or program. */
export type AudioPiece = {
	owner: string;
	file: string;
	srcIn: number;
	dur: number | null;
	at: number;
	fadeIn: number;
	fadeOut: number;
	/** dB. */
	gain: number;
	gainKeys?: { at: number; gain: number }[];
	/** Music only: the end of bar `bar`, the nearest to `target` (where it would end unsnapped). */
	snap?: { bar: number; target: number };
};

export type ProgramSegment = {
	id: string;
	startFrame: number;
	frames: number;
	/** Cuts, shots, clips and transitions on screen in the segment. */
	items: string[];
	hash: string;
	/**
	 * The segment cut at the chunk starts (see `chunkSpans`), in order; a segment inside one chunk
	 * is one part with the segment's id. Each hash covers only what its frames show.
	 */
	parts: SegmentPart[];
};

export type ResolvedProgram = {
	version: 1;
	mode: 'inserts' | 'program';
	format: ProgramFormat;
	fps: number;
	frames: number;
	background: string | null;
	hashes: {
		project: string | null;
		transcript: string | null;
		transcripts: Record<string, string>;
		sources: Record<string, string>;
		assets: Record<string, string>;
		music: string | null;
		brand: string | null;
		style: string | null;
	};
	sources: Record<string, ProgramSource>;
	cuts: ProgramCut[];
	shots: ProgramShot[];
	clips: ProgramClip[];
	transitions: ProgramTransition[];
	words: ProgramWord[];
	events: ProgramEvent[];
	audio: {
		speech: AudioPiece[];
		sfx: AudioPiece[];
		music: AudioPiece[];
		/** dB of effects (their loudest 100 ms) and music under the speech loudness. */
		levels: { sfx: number; music: number };
		/** Integrated loudness (LUFS) and true-peak ceiling (dBTP) of the finished video. */
		master: { lufs: number; truePeak: number };
	};
	segments: ProgramSegment[];
	/** The program on the chunk grid: what a render draws, encodes and caches (see `chunks.ts`). */
	chunks: ProgramChunk[];
	diagnostics: ProgramDiagnostic[];
	/** The project's excerpts as ranges of this program; absent when it has none. */
	excerpts?: ProgramExcerpt[];
	/**
	 * In the program of an excerpt (`resolveProgram` with `excerpt`): which range of the whole
	 * program it is. Frame 0 is that range's first frame; an end card follows its last.
	 */
	excerpt?: ProgramExcerpt;
};

/** Seconds a transition not drawn yet lasts when the project does not say. */
export const DEFAULT_TRANSITION_SECONDS = 0.5;
/**
 * Mix levels when the project does not set them: effects about 10 dB under the speech (issue
 * 07), music at one steady level under it (issue 17), finished videos at −14 LUFS integrated
 * with true peaks at or under −1 dBTP.
 */
export const MIX_DEFAULTS = { sfx: -10, music: -15, loudness: -14, truePeak: -1 } as const;
/** Default music fades: an anti-click fade-in and a one-second fade-out. */
export const MUSIC_FADE = { in: 0.01, out: 1 } as const;

const isCustom = (name: string, ext: RegExp) => ext.test(name);
const CUSTOM_SHOT = /\.(ts|js)$/;
const CUSTOM_TRANSITION = /\.svelte$/;

/** The project's frame, or another size given as "1080x1350". */
export function programFormat(
	project: Pick<MotionProject, 'size' | 'safeZone'>,
	name?: string
): ProgramFormat {
	let size = project.size;
	if (name) {
		const m = /^(\d+)x(\d+)$/.exec(name);
		if (!m) throw new Error(`Unknown format "${name}". Use the project size or WIDTHxHEIGHT.`);
		size = [Number(m[1]), Number(m[2])];
	}
	return { name: `${size[0]}x${size[1]}`, size, ...resolveFormat(size, project.safeZone) };
}

/** The project's music beats for program-level anchors. */
const beatsOf = (inputs: ProgramInputs): BeatContext =>
	inputs.music?.length ? { music: inputs.music, clip: undefined } : NO_BEATS;

/** Beats in seconds from `start`, for `{ moment }` keys; undefined without music beats. */
function localGrid(beats: BeatContext, start: number): GridBeat[] | undefined {
	if (!beats.music.length) return undefined;
	try {
		return pickMusic(beats.music, beats.clip).grid.map((b) => ({ ...b, time: b.time - start }));
	} catch {
		return undefined;
	}
}

/**
 * Orders text by UTF-16 code units, the same on every machine (`localeCompare` follows the
 * locale, which would make the order, and the mix, depend on where it runs).
 */
export const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

type Span = { startFrame: number; frames: number };

/**
 * Resolves a program anchor: `from` makes it an end searched from there on, `order` resolves a
 * repeated phrase by program order (see `PhraseOrder`).
 */
type AnchorAt = (anchor: MotionAnchor, from?: number, order?: PhraseOrder) => AnchorHit;

/** Program order for one item's anchor: hints of picked phrases are info diagnostics of the item. */
function itemOrder(
	diagnostics: ProgramDiagnostic[],
	item: string,
	field: string,
	after: number | null,
	what: string
): PhraseOrder {
	return {
		after,
		what,
		picked: (message) => diagnostics.push({ level: 'info', item, field, message })
	};
}
const endOf = (s: Span) => s.startFrame + s.frames;
const overlaps = (a: Span, b: Span) => a.startFrame < endOf(b) && b.startFrame < endOf(a);

/**
 * Resolves a project into its program for one format: cuts, shots (gaps framed `full`), clips,
 * transition windows with handles and held frames, keys, events, audio pieces and segments.
 * Pure: the same project and inputs give the same JSON, in Node and in the browser.
 */
export function resolveProgram(
	project: MotionProject,
	given: ProgramInputs & { hashes?: ProgramHashes },
	opts: {
		format?: string;
		excerpt?: string;
		/** Seconds of a chunk; the project's `chunkSeconds` (or `CHUNK_SECONDS`) when omitted. */
		chunkSeconds?: number;
	} = {}
): ResolvedProgram {
	const chunkSeconds = chunkSecondsOf(project, opts.chunkSeconds);
	const fps = project.fps;
	// An excerpt resolves the whole program in its own format, then slices it.
	const spec = opts.excerpt === undefined ? null : excerptSpec(project, opts.excerpt);
	const formatName = opts.format ?? spec?.format;
	const format = programFormat(project, formatName);
	const cutList = resolveCutList(project, given);
	const program = cutList.mode === 'program';
	const diagnostics: ProgramDiagnostic[] = [...cutList.diagnostics];
	const words = program ? cutList.words : given.words;
	// Music goes where its anchors put it (program words exist now), and its beats with it.
	// `"end"` anchors read the program end the cut list (or `duration`) fixes.
	const end = programEnd(project, cutList);
	const placement = placeMusic(project, {
		tracks: given.tracks,
		given: given.music,
		words,
		sounds: given.sounds,
		stage: 'program',
		end
	});
	diagnostics.push(...placement.diagnostics);
	const { ends, inputs } = playMusic(project, given, cutList, placement.placed, diagnostics);
	if (!program) warnSnapWithoutProgram(project, diagnostics);
	const warn = (level: ProgramDiagnostic['level'], item: string, field: string, message: string) =>
		diagnostics.push({ level, item, field, message });

	// Clips resolve exactly as in `ResolvedProject`, against the program transcript.
	const resolved = resolveMotionProject(
		formatName ? { ...project, size: format.size } : project,
		words,
		inputs.music ?? [],
		{ ...inputs.look, end, files: inputs.files, cutEdges: cutEdges(cutList.cuts) }
	);
	diagnostics.push(...resolved.diagnostics);
	checkEvents(resolved.clips, inputs, end, diagnostics);
	const hitAt = programAnchors(project, inputs, words, end, resolved.clips);
	const at = (anchor: MotionAnchor) => hitAt(anchor).time;

	const frames = programFrames(project, cutList, resolved.clips, placement.placed);

	const sources = programSources(project, inputs);
	const cuts = programCuts(cutList.cuts, sources);

	const brand = inputs.look?.brand ?? NEUTRAL_BRAND;
	const shots = program
		? resolveShots(project, inputs, words, cuts, frames, hitAt, diagnostics, format.size, end)
		: [];
	const clips = resolved.clips.map((clip) =>
		programClip(clip, {
			project,
			inputs,
			program,
			words,
			end,
			brand,
			size: format.size,
			diagnostics
		})
	);
	if (program) {
		checkBehind(clips, cuts, shots, project, diagnostics);
		checkSubjectLayers(clips, cuts, shots, project, diagnostics);
		checkSlots(clips, shots, format, fps, diagnostics);
	}
	const transitions = program
		? resolveTransitions(project, cutList.cuts, cuts, shots, clips, fps, format.class, warn)
		: [];
	// Where an away move decides its side, the picture the whole program shows there.
	if (program && shots.some((s) => s.away?.some((r) => !r.side)))
		awayLooks(shots, footageMap({ frames, sources, cuts, shots, transitions }), fps);
	if (program && cuts.length) checkHardCuts(shots, cutList.cuts, transitions, diagnostics);
	const events = resolveEvents(shots, transitions);
	if (program) {
		checkShotOrder(shots, diagnostics);
		diagnostics.push(...writtenShotsOffCut(project, shots, cuts, fps));
		checkEventClash(events, shots, fps, diagnostics);
	}
	const audio = programAudio({
		project,
		cutList,
		program,
		inputs,
		sources,
		transitions,
		placed: placement.placed,
		ends,
		frames,
		hitAt,
		at,
		diagnostics
	});
	// Clips, music and sfx share one id space only in a program (inserts mode keeps them apart).
	if (program) checkIds(project, cuts, shots, clips, diagnostics);
	checkMissingBeats(project, diagnostics);

	const base = {
		version: 1 as const,
		mode: cutList.mode,
		format,
		fps,
		frames,
		background: project.background ?? null,
		hashes: programHashes(given.hashes),
		sources,
		cuts,
		shots,
		clips,
		transitions
	};
	const excerpts = project.excerpts?.length
		? resolveExcerpts(project, program, frames, format, hitAt, diagnostics, spec?.id)
		: null;
	const whole: ResolvedProgram = {
		...base,
		words: cutList.words ?? [],
		events,
		audio,
		...withChunks(base, project, undefined, chunkSeconds),
		diagnostics,
		...(excerpts ? { excerpts } : {})
	};
	warnUnaskedEndCards(project, inputs, excerpts, spec?.id, format, diagnostics);
	const range = spec && excerpts?.find((e) => e.id === spec.id);
	// An excerpt that does not resolve leaves the whole program, with the error saying why.
	if (!spec || !range) return whole;
	return sliceExcerpt(whole, { project, inputs, spec, range, format, chunkSeconds, diagnostics });
}

/** The whole program cut down to one excerpt, with its end card and its own segments and chunks. */
function sliceExcerpt(
	whole: ResolvedProgram,
	ctx: {
		project: MotionProject;
		inputs: ProgramInputs;
		spec: Excerpt;
		range: ProgramExcerpt;
		format: ProgramFormat;
		chunkSeconds: number;
		diagnostics: ProgramDiagnostic[];
	}
): ResolvedProgram {
	const { project, inputs, spec, range, format, chunkSeconds, diagnostics } = ctx;
	const card = endCard(project, inputs, spec, range, format, diagnostics);
	const { excerpts: _all, ...rest } = whole;
	const field = `excerpts[${project.excerpts!.indexOf(spec)}]`;
	const sliced = sliceProgram(rest, range, card, inputs.sounds, field);
	const hold = range.end ? { from: range.frames, clips: [range.end.clip] } : undefined;
	return {
		...sliced,
		...withChunks(sliced, project, { hold, footage: sliced.excerpt?.footage }, chunkSeconds)
	};
}

/** Anchors of the program: against its words, beats and the events of its clips. */
function programAnchors(
	project: MotionProject,
	inputs: ProgramInputs,
	words: MotionWord[] | null,
	end: number | null | undefined,
	clips: ResolvedClip[]
): AnchorAt {
	const anchorCtx: AnchorContext = {
		words,
		fps: project.fps,
		window: null,
		localBase: null,
		beats: beatsOf(inputs),
		end,
		event: (name, clip) => clipEvent(clips, project, inputs, name, clip)
	};
	return (anchor, from, order) =>
		resolveAnchor(
			anchor,
			{ ...anchorCtx, ...(from === undefined ? {} : { window: { from, to: Infinity } }), order },
			from === undefined ? 'start' : 'end'
		);
}

/** Program length: the cut list, else `duration`, else the latest end of clips or music. */
function programFrames(
	project: MotionProject,
	cutList: ReturnType<typeof resolveCutList>,
	clips: Span[],
	placed: ReturnType<typeof placeMusic>['placed']
): number {
	const musicStops = placed.flatMap((m) =>
		m?.until == null ? [] : [Math.round(m.until * project.fps)]
	);
	return (
		cutList.frames ??
		(project.duration !== undefined
			? Math.round(project.duration * project.fps)
			: Math.max(0, ...clips.map(endOf), ...musicStops))
	);
}

/** Seconds of a chunk: the option, else the project's, else the default; it must be positive. */
function chunkSecondsOf(project: MotionProject, asked: number | undefined): number {
	const chunkSeconds = asked ?? project.chunkSeconds ?? CHUNK_SECONDS;
	if (!(chunkSeconds > 0 && Number.isFinite(chunkSeconds)))
		throw new Error(`chunkSeconds must be a positive number, got ${chunkSeconds}.`);
	return chunkSeconds;
}

/**
 * Which music plays and when each piece ends. Where the cut list (or `duration`) fixes the
 * program length, each item's end is known before anything reads its beats, so beat anchors
 * exist exactly while the music plays. After a broken cut list the length means nothing: no
 * warnings about ends then.
 */
function playMusic(
	project: MotionProject,
	given: ProgramInputs,
	cutList: ReturnType<typeof resolveCutList>,
	placed: ReturnType<typeof placeMusic>['placed'],
	diagnostics: ProgramDiagnostic[]
) {
	const fps = project.fps;
	const fixedFrames =
		cutList.mode === 'program'
			? (cutList.frames ??
				(project.duration !== undefined ? Math.round(project.duration * fps) : null))
			: null;
	const cutsBroken = cutList.diagnostics.some((d) => d.level === 'error');
	const { ends, beats: playing } = musicEnds(
		project,
		placed,
		fixedFrames === null ? null : fixedFrames / fps,
		cutsBroken ? [] : diagnostics
	);
	const inputs = given.tracks ? { ...given, music: playing } : given;
	return { ends, inputs };
}

/**
 * Warnings for written shots whose edges land a few frames off a cut (see `shotsOffCut`), each
 * named by its place in `shots`.
 */
function writtenShotsOffCut(
	project: MotionProject,
	shots: ProgramShot[],
	cuts: ProgramCut[],
	fps: number
): ProgramDiagnostic[] {
	const ids = (project.shots ?? []).map((s, i) => s.id ?? `shot${i + 1}`);
	const written = shots.filter((s) => !s.implicit);
	return shotsOffCut(written, cutEdges(cuts), fps).map((d) => {
		const i = ids.indexOf(d.item);
		return { ...d, field: d.field.replace(/^shots\[\d+\]/, `shots[${i}]`) };
	});
}

/** Inserts mode has no program to snap music to: say so for the first item that asks. */
function warnSnapWithoutProgram(project: MotionProject, diagnostics: ProgramDiagnostic[]) {
	const i = (project.music ?? []).findIndex((m) => m.snap !== undefined);
	if (i >= 0)
		diagnostics.push({
			level: 'warning',
			item: project.music![i].id ?? `music${i + 1}`,
			field: `music[${i}].snap`,
			message:
				'"snap" has no effect without "cuts" or "shots": music is mixed, and ends on a bar, only in a program.'
		});
}

/** The cut list as program cuts: handles from the source lengths, transitions filled in later. */
function programCuts(
	list: ReturnType<typeof resolveCutList>['cuts'],
	sources: ResolvedProgram['sources']
): ProgramCut[] {
	return list.map((c) => ({
		id: c.id,
		index: c.index,
		source: c.source,
		startFrame: c.startFrame,
		frames: c.frames,
		srcIn: c.srcIn,
		srcOut: c.srcOut,
		handles: {
			before: c.srcIn,
			after: sources[c.source]?.frames == null ? null : sources[c.source].frames! - c.srcOut
		},
		...(c.hold ? { hold: c.hold } : {}),
		transition: null,
		audio: { edit: c.edit, split: c.split, crossfade: c.crossfade, gain: c.gain, mute: c.mute },
		native: c.native
	}));
}

/** One resolved clip as a program clip: slot, layer and keys only count in a program. */
function programClip(
	clip: ReturnType<typeof resolveMotionProject>['clips'][number],
	ctx: {
		project: MotionProject;
		inputs: ProgramInputs;
		program: boolean;
		words: MotionWord[] | null;
		end: number | null | undefined;
		brand: typeof NEUTRAL_BRAND;
		size: [number, number];
		diagnostics: ProgramDiagnostic[];
	}
): ProgramClip {
	const { project, inputs, program, words, end, brand, size, diagnostics } = ctx;
	const spec = project.clips.find((c) => c.id === clip.id)!;
	if (!program)
		for (const field of ['slot', 'transition', 'keys'] as const)
			if (spec[field] !== undefined)
				diagnostics.push({
					level: 'warning',
					clip: clip.id,
					field,
					message: `"${field}" has no effect without "cuts" or "shots" (inserts mode).`
				});
	return {
		...clip,
		slot: program ? (spec.slot ?? null) : null,
		layer: spec.layer ?? 'front',
		transition: null,
		keys: program
			? resolveKeys(spec.keys, clip, 'clip', clip.id, {
					words,
					end,
					beats: { music: inputs.music ?? [], clip: spec.music },
					fps: project.fps,
					diagnostics,
					brand,
					energy: clipEnergy(clip),
					size,
					block: clip.block,
					animatable: spec.keys?.some((k) => k.props)
						? blockAnimatable(inputs, clip.block, clip.id, diagnostics)
						: undefined
				})
			: [],
		z: project.clips.indexOf(spec),
		native: spec.native ?? null
	};
}

/** The audio of the program: speech pieces, sfx, music and the mix levels. */
function programAudio(ctx: {
	project: MotionProject;
	cutList: ReturnType<typeof resolveCutList>;
	program: boolean;
	inputs: ProgramInputs;
	sources: ResolvedProgram['sources'];
	transitions: ProgramTransition[];
	placed: ReturnType<typeof placeMusic>['placed'];
	ends: Parameters<typeof resolveMusic>[2];
	frames: number;
	hitAt: AnchorAt;
	at: (anchor: MotionAnchor) => number;
	diagnostics: ProgramDiagnostic[];
}): ResolvedProgram['audio'] {
	const { project, cutList, program, inputs, sources, transitions, frames, diagnostics } = ctx;
	const mix = project.mix ?? {};
	return {
		speech: program
			? speechPieces(project, cutList.cuts, sources, inputs, frames / project.fps)
			: [],
		sfx: resolveSfx(project, transitions, inputs, ctx.hitAt, diagnostics),
		music: resolveMusic(
			project,
			ctx.placed,
			ctx.ends,
			frames / project.fps,
			program,
			inputs,
			ctx.at,
			diagnostics
		),
		levels: { sfx: mix.sfx ?? MIX_DEFAULTS.sfx, music: mix.music ?? MIX_DEFAULTS.music },
		master: {
			lufs: mix.loudness ?? MIX_DEFAULTS.loudness,
			truePeak: mix.truePeak ?? MIX_DEFAULTS.truePeak
		}
	};
}

/** The input hashes the program records; absent ones are null or empty. */
function programHashes(given: ProgramHashes | undefined): ResolvedProgram['hashes'] {
	return {
		project: given?.project ?? null,
		transcript: given?.transcript ?? null,
		transcripts: given?.transcripts ?? {},
		sources: given?.sources ?? {},
		assets: given?.assets ?? {},
		music: given?.music ?? null,
		brand: given?.brand ?? null,
		style: given?.style ?? null
	};
}

/** The end cards of the excerpts not asked for are checked too: their problems are warnings. */
function warnUnaskedEndCards(
	project: MotionProject,
	inputs: ProgramInputs,
	excerpts: ProgramExcerpt[] | null,
	asked: string | undefined,
	format: ProgramFormat,
	diagnostics: ProgramDiagnostic[]
) {
	for (const e of excerpts ?? []) {
		const other = project.excerpts!.find((x) => x.id === e.id)!;
		if (e.id === asked || !other.end) continue;
		const found: ProgramDiagnostic[] = [];
		endCard(project, inputs, other, e, format, found);
		for (const d of found)
			if (d.level !== 'info') diagnostics.push({ ...d, level: 'warning', item: d.item ?? e.id });
	}
}

/** The program's segments and the chunks made of their parts (see `chunkStarts`). */
function withChunks(
	program: Parameters<typeof resolveSegments>[0],
	project: MotionProject,
	excerpt: Parameters<typeof resolveSegments>[2],
	seconds: number
) {
	const starts = chunkStarts(
		program.frames,
		program.fps,
		seconds,
		program.shots.map((s) => s.startFrame)
	);
	const segments = resolveSegments(program, project, excerpt, starts);
	return { segments, chunks: programChunks(segments, program.frames, starts) };
}

/** The excerpt `id` of the project; an unknown id or a project without a program throws. */
function excerptSpec(project: MotionProject, id: string): Excerpt {
	if (!isProgramProject(project))
		throw new Error(
			`--excerpt ${id}: excerpts are ranges of a program; this project has no "cuts" or "shots".`
		);
	const found = project.excerpts?.find((e) => e.id === id);
	if (!found)
		throw new Error(
			`Unknown excerpt "${id}". Excerpts: ${(project.excerpts ?? []).map((e) => e.id).join(', ') || 'none (add "excerpts" to the project)'}`
		);
	return found;
}

/**
 * Where each excerpt lies in the whole program: `from` and `until` resolve as a shot's do (a
 * phrase in `until` searched from `from` on, a repeated one its first occurrence there). A
 * problem is an error of the excerpt asked for and a warning otherwise, so a typo in one teaser
 * does not stop the full video.
 */
function resolveExcerpts(
	project: MotionProject,
	program: boolean,
	frames: number,
	format: ProgramFormat,
	at: AnchorAt,
	diagnostics: ProgramDiagnostic[],
	wanted: string | undefined
): ProgramExcerpt[] {
	const fps = project.fps;
	const out: ProgramExcerpt[] = [];
	const ids = new Set<string>();
	(project.excerpts ?? []).forEach((e, i) => {
		const fail = (field: string, message: string) =>
			diagnostics.push({
				level: e.id === wanted ? 'error' : 'warning',
				item: e.id,
				field: `excerpts[${i}]${field ? `.${field}` : ''}`,
				message
			});
		if (!program) {
			fail('', 'Excerpts are ranges of a program; this project has no "cuts" or "shots".');
			return;
		}
		if (ids.has(e.id)) return fail('id', `Duplicate excerpt id "${e.id}".`);
		ids.add(e.id);
		let start: number;
		let end: number;
		try {
			start = at(e.from).time;
		} catch (error) {
			return fail('from', (error as Error).message);
		}
		try {
			// A phrase said again later is its first occurrence after `from`, as in a shot.
			const order = itemOrder(
				diagnostics,
				e.id,
				`excerpts[${i}].until`,
				start,
				"the excerpt's start"
			);
			end = at(e.until, start, order).time;
		} catch (error) {
			return fail('until', (error as Error).message);
		}
		const startFrame = Math.max(0, Math.round(start * fps));
		const endFrame = Math.min(frames, Math.round(end * fps));
		if (endFrame <= startFrame)
			return fail(
				'until',
				`The excerpt ends (${end.toFixed(2)} s) before it starts (${start.toFixed(2)} s).`
			);
		if (e.format) {
			try {
				programFormat(project, e.format);
			} catch (error) {
				return fail('format', (error as Error).message);
			}
		}
		const id = `${e.id}.end`;
		if (e.end && project.clips.some((c) => c.id === id))
			return fail('end', `The end card's clip id "${id}" is already a clip of the project.`);
		out.push({
			id: e.id,
			startFrame,
			frames: endFrame - startFrame,
			// `--format` overrides the excerpt's own for the excerpt asked for.
			format: e.id === wanted ? format.name : (e.format ?? programFormat(project).name),
			end: e.end ? { clip: id, frames: Math.max(1, Math.round(e.end.duration * fps)) } : null
		});
	});
	return out;
}

/** The end card of excerpt `spec`: its clip after the slice and the sound on its first frame. */
function endCard(
	project: MotionProject,
	inputs: ProgramInputs,
	spec: Excerpt,
	range: ProgramExcerpt,
	format: ProgramFormat,
	diagnostics: ProgramDiagnostic[]
): { clip: ProgramClip | null; sound: AudioPiece | null } {
	if (!spec.end || !range.end) return { clip: null, sound: null };
	const fps = project.fps;
	const from = range.frames / fps;
	const until = (range.frames + range.end.frames) / fps;
	const found: MotionDiagnostic[] = [];
	const clip = resolveMotionClip(
		{
			id: range.end.clip,
			block: spec.end.block ?? END_CARD_BLOCK,
			from,
			until,
			...(spec.end.props ? { props: spec.end.props } : {})
		},
		{ ...project, size: format.size },
		[],
		found,
		[],
		{
			...inputs.look,
			end: until,
			files: inputs.files,
			format: resolveFormat(format.size, project.safeZone)
		}
	);
	diagnostics.push(...found);
	const i = project.excerpts!.indexOf(spec);
	const block = spec.end.block ?? END_CARD_BLOCK;
	const missing = inputs.endBlocks?.[block];
	if (missing)
		diagnostics.push({
			level: 'error',
			item: spec.id,
			field: `excerpts[${i}].end.block`,
			message: missing
		});
	const sound = spec.end.sound
		? effectPiece(
				`${range.end.clip}.sound`,
				`excerpts[${i}].end.sound`,
				spec.end.sound,
				from,
				spec.end.gain ?? 0,
				inputs,
				diagnostics
			)
		: null;
	return {
		clip: clip && {
			...clip,
			slot: null,
			layer: 'front',
			transition: null,
			keys: [],
			z: project.clips.length,
			native: null
		},
		sound
	};
}

/** Clip seconds of a declared event moment, read as the block reads it (`clip.at`). */
function eventMoment(clip: ResolvedClip, moment: string | number): number {
	return resolveMoment(moment, {
		id: clip.id,
		cues: clip.cues,
		duration: clip.duration,
		fps: clip.fps,
		beats: clip.beats?.map((b) => ({ index: b.index, time: b.local, bar: b.bar, beat: b.beat })),
		noBeats: clip.noBeats
	});
}

/**
 * Program seconds of event `name` that the block of clip `id` declares: the clip's start plus
 * the declared moment, read with the clip's cues, length and beats as the block reads it.
 */
function clipEvent(
	clips: ResolvedClip[],
	project: MotionProject,
	inputs: ProgramInputs,
	name: string,
	id: string
): number {
	const clip = clips.find((c) => c.id === id);
	if (!clip)
		throw new AnchorError(
			project.clips.some((c) => c.id === id)
				? `Clip "${id}" did not resolve (see its error), so its events have no time.`
				: `Unknown clip "${id}". Clips: ${project.clips.map((c) => c.id).join(', ') || 'none'}.`
		);
	const declared = inputs.blockEvents?.[clip.block];
	if (declared && 'error' in declared) throw new AnchorError(declared.error);
	const events = declared?.events ?? {};
	if (!Object.hasOwn(events, name)) {
		const names = Object.keys(events);
		throw new AnchorError(
			`Block "${clip.block}" of clip "${id}" declares no event "${name}". ${
				names.length
					? `It declares: ${names.join(', ')}.`
					: `It declares none: add \`export const events = { ${/^[A-Za-z_$][\w$]*$/.test(name) ? name : `'${name}'`}: '<moment>' }\` to its <script module>.`
			}`
		);
	}
	try {
		return clip.start + eventMoment(clip, events[name]);
	} catch (error) {
		throw new AnchorError(
			`Event "${name}" of block "${clip.block}" (clip "${id}"): ${(error as Error).message}`
		);
	}
}

/**
 * The events each clip's block declares, whether or not anything anchors on them: a declaration
 * that cannot be read, a moment the clip does not have, or one outside the clip or after the
 * program end is a warning of the clip.
 */
function checkEvents(
	clips: ResolvedClip[],
	inputs: ProgramInputs,
	end: number | null | undefined,
	diagnostics: ProgramDiagnostic[]
) {
	const fps = clips[0]?.fps ?? 30;
	const seconds = (t: number) => `${t.toFixed(2)} s`;
	for (const clip of clips) {
		const declared = inputs.blockEvents?.[clip.block];
		if (!declared) continue;
		const warn = (message: string) =>
			diagnostics.push({ level: 'warning', clip: clip.id, field: 'block', message });
		if ('error' in declared) {
			warn(declared.error);
			continue;
		}
		for (const [name, moment] of Object.entries(declared.events)) {
			let local: number;
			try {
				local = eventMoment(clip, moment);
			} catch (error) {
				warn(`Event "${name}" of block "${clip.block}": ${(error as Error).message}`);
				continue;
			}
			const at = clip.start + local;
			if (local < -0.5 / fps || local > clip.duration + 0.5 / fps)
				warn(
					`Event "${name}" of block "${clip.block}" is at ${seconds(at)}, outside the clip (${clip.start.toFixed(2)}–${seconds(clip.end)}).`
				);
			else if (typeof end === 'number' && at > end + 0.5 / fps)
				warn(
					`Event "${name}" of block "${clip.block}" is at ${seconds(at)}, after the program end (${seconds(end)}).`
				);
		}
	}
}

function programSources(
	project: MotionProject,
	inputs: ProgramInputs
): Record<string, ProgramSource> {
	const out: Record<string, ProgramSource> = {};
	for (const [name, f] of Object.entries(project.footage ?? {})) {
		const info = inputs.sources?.[name];
		out[name] = {
			src: f.src,
			matte: f.matte ?? null,
			frames: info?.frames ?? null,
			width: info?.width ?? null,
			height: info?.height ?? null,
			fps: info?.fps ?? null,
			audio:
				f.audio === false
					? null
					: typeof f.audio === 'string'
						? f.audio
						: info?.audio === false
							? null
							: f.src,
			...(f.provenance ? { provenance: f.provenance } : {})
		};
	}
	return out;
}

type KeyContext = {
	words: MotionWord[] | null;
	/** The program end, for `"end"` keys. */
	end?: number | null;
	beats: BeatContext;
	fps: number;
	diagnostics: ProgramDiagnostic[];
	/** Replaces brand tokens in props. */
	brand: ResolvedBrand;
	/** Energy whose ease keys without `ease` take. */
	energy: Energy;
	/** Format frame, for "%" lengths. */
	size: [number, number];
	/** Clips: what the block marks animatable (undefined: not known); shots: null (no props). */
	animatable: Animatable | null | undefined;
	block?: string;
};

/**
 * Item-local keys: numbers and frames from the item start, phrases inside it, `{ moment }`.
 * Brand tokens in props become colours; keys without `ease` take the energy's. The keys are
 * then built into tracks exactly as the stage builds them, so whatever the stage could not draw
 * (a prop the block does not mark animatable, px against "%", a linear against a radial
 * gradient, an unknown ease) is an error here.
 */
function resolveKeys(
	keys: Key[] | undefined,
	item: Span,
	kind: 'clip' | 'shot',
	id: string,
	ctx: KeyContext
): ResolvedKey[] {
	const { words, beats, fps, diagnostics } = ctx;
	const start = item.startFrame / fps;
	const duration = item.frames / fps;
	const report = (level: 'error' | 'warning', field: string, message: string) =>
		diagnostics.push({
			level,
			...(kind === 'clip' ? { clip: id } : { item: id }),
			field,
			message
		});
	let broken = false;
	/** Resolved keys with their index as written. */
	const resolved: { key: ResolvedKey; at: number }[] = [];
	(keys ?? []).forEach((key, i) => {
		const field = `keys[${i}].at`;
		let time: number;
		try {
			const anchor = key.at as ItemAnchor;
			if (typeof anchor === 'object' && 'moment' in anchor) {
				const cues = kind === 'clip' ? (item as ResolvedClip).cues : {};
				time =
					start +
					resolveMoment(anchor.moment, { id, cues, duration, fps, beats: localGrid(beats, start) });
			} else {
				time = resolveAnchor(
					anchor,
					{
						words,
						fps,
						window: { from: start - 1e-6, to: start + duration },
						localBase: start,
						scope: kind,
						beats,
						end: ctx.end
					},
					'start'
				).time;
			}
		} catch (error) {
			report('error', field, (error as Error).message);
			broken = true;
			return;
		}
		const frame = Math.round(time * fps);
		if (frame < item.startFrame || frame > endOf(item))
			report(
				'warning',
				field,
				`Key at ${time.toFixed(2)} s is outside the ${kind} (${start.toFixed(2)}–${(start + duration).toFixed(2)} s).`
			);
		if (key.ease !== undefined && !parseEase(key.ease)) {
			report(
				'error',
				`keys[${i}].ease`,
				`Unknown ease "${key.ease}". Use a GSAP name such as "power2.out", "back.out(1.7)", "expo.inOut" or "none".`
			);
			broken = true;
			return;
		}
		const values = Object.fromEntries(
			Object.entries(key).filter(([k]) => k !== 'at' && k !== 'ease' && k !== 'mix')
		) as ResolvedKey['values'];
		if (values.props) {
			const props: Record<string, unknown> = {};
			for (const [name, value] of Object.entries(values.props)) {
				try {
					props[name] = substituteBrand(value, ctx.brand);
				} catch (error) {
					report('error', `keys[${i}].props.${name}`, (error as Error).message);
					broken = true;
				}
			}
			values.props = props;
		}
		resolved.push({
			key: { frame, values, ease: key.ease ?? KEY_EASE[ctx.energy], mix: key.mix ?? 'oklch' },
			at: i
		});
	});
	resolved.sort((a, b) => a.key.frame - b.key.frame);
	const out = resolved.map((r) => r.key);
	const authored = resolved.map((r) => r.at);
	if (!broken && out.length) {
		// Without the block's declaration only placement can be checked here; the stage checks props.
		const checked =
			ctx.animatable === undefined
				? out.map((k) => ({ ...k, values: { ...k.values, props: undefined } }))
				: out;
		const { problems } = compileKeyTracks(checked, {
			size: ctx.size,
			animatable: ctx.animatable ?? undefined,
			block: ctx.block,
			authored
		});
		for (const p of problems)
			report(
				'error',
				p.key === null ? 'keys' : `keys[${p.key}]${p.property ? `.${p.property}` : ''}`,
				p.message
			);
		if (!problems.length) warnLateFirstKeys(out, authored, kind, item, fps, report);
	}
	return out;
}

/**
 * A property first keyed after the item's first key holds that first value from the item's
 * start (a lone `opacity: 0` on the last key hides the item the whole time): a warning, naming
 * the key that sets it first.
 */
function warnLateFirstKeys(
	keys: ResolvedKey[],
	authored: number[],
	kind: 'clip' | 'shot',
	item: Span,
	fps: number,
	report: (level: 'warning', field: string, message: string) => void
) {
	if (keys.length < 2) return;
	const first = keys[0].frame;
	const seconds = (f: number) => `${(f / fps).toFixed(2)} s`;
	const names: [string, (k: ResolvedKey) => unknown][] = [
		...PLACEMENT.map((n): [string, (k: ResolvedKey) => unknown] => [n, (k) => k.values[n]]),
		...[...new Set(keys.flatMap((k) => Object.keys(k.values.props ?? {})))]
			.sort()
			.map((n): [string, (k: ResolvedKey) => unknown] => [`props.${n}`, (k) => k.values.props?.[n]])
	];
	for (const [name, pick] of names) {
		const i = keys.findIndex((k) => pick(k) !== undefined);
		if (i < 0 || keys[i].frame <= first) continue;
		report(
			'warning',
			`keys[${authored[i]}].${name}`,
			`"${name}" is first keyed at ${seconds(keys[i].frame)}, after the ${kind}'s first key (${seconds(first)}), so it is ${JSON.stringify(pick(keys[i]))} from the ${kind}'s start (${seconds(item.startFrame)}). Set "${name}" on the first key too.`
		);
	}
}

/**
 * What `block` marks animatable, from the node tooling's reading of its source: undefined when
 * it was not looked up; an unreadable declaration is an error of the clip.
 */
function blockAnimatable(
	inputs: ProgramInputs,
	block: string,
	clip: string,
	diagnostics: ProgramDiagnostic[]
): Animatable | undefined {
	const found = inputs.animatable?.[block];
	if (!found) return undefined;
	if ('error' in found) {
		diagnostics.push({ level: 'error', clip, field: 'block', message: found.error });
		return {};
	}
	return found.props;
}

/** Whether the shot names a known (or custom) shot; reports the unknown, the bad params and the undrawn. */
function checkShotKind(
	shot: NonNullable<MotionProject['shots']>[number],
	id: string,
	i: number,
	diagnostics: ProgramDiagnostic[],
	fail: (field: string, message: string) => void
): boolean {
	if (!(SHOTS as readonly string[]).includes(shot.shot) && !isCustom(shot.shot, CUSTOM_SHOT)) {
		fail(
			'shot',
			`Unknown shot "${shot.shot}". Built in: ${SHOTS.join(', ')}; or a file such as "shots/My.ts".`
		);
		return false;
	}
	const module = shotModule(shot.shot);
	for (const message of module?.check?.(shot.params ?? {}) ?? []) fail('params', message);
	if (!module)
		diagnostics.push({
			level: 'warning',
			item: id,
			field: `shots[${i}].shot`,
			message: isCustom(shot.shot, CUSTOM_SHOT)
				? `Custom shot files are not drawn yet; "${shot.shot}" is framed full.`
				: `The "${shot.shot}" shot is not drawn yet; it is framed full.`
		});
	return true;
}

/**
 * The frames a shot covers, or null after reporting why it has none. `cursor.previous` is where
 * the shot before it starts (as written); it moves to this shot's start as soon as `from`
 * resolves, also when the shot then fails, so the next shot searches its phrase after it.
 */
function resolveShotRange(
	shot: NonNullable<MotionProject['shots']>[number],
	id: string,
	i: number,
	ctx: {
		at: AnchorAt;
		frames: number;
		fps: number;
		diagnostics: ProgramDiagnostic[];
		order: (field: string, after: number | null, what: string) => PhraseOrder;
		cursor: { previous: number | null };
		/** Cut edges in program frames, for `"snap": "cut"`. */
		edges: number[];
	},
	fail: (field: string, message: string) => void
): { startFrame: number; endFrame: number } | null {
	const { at, frames, fps, diagnostics, order, cursor } = ctx;
	let start: number;
	let end: number;
	try {
		const hit = at(shot.from, undefined, order('from', cursor.previous, 'the previous shot'));
		start = hit.time;
		cursor.previous = orderPoint(hit);
	} catch (error) {
		fail('from', (error as Error).message);
		return null;
	}
	try {
		end = at(shot.until, start, order('until', start, "the shot's start")).time;
	} catch (error) {
		fail('until', (error as Error).message);
		return null;
	}
	({ start, end } = snapSpan(shot.snap, { start, end }, ctx.edges, fps, (_, message) =>
		diagnostics.push({ level: 'warning', item: id, field: `shots[${i}].snap`, message })
	));
	const startFrame = Math.max(0, Math.round(start * fps));
	if (startFrame >= frames) {
		fail(
			'from',
			`Shot starts at ${start.toFixed(2)} s, after the program ends (${(frames / fps).toFixed(2)} s).`
		);
		return null;
	}
	let endFrame = Math.round(end * fps);
	if (endFrame > frames) {
		diagnostics.push({
			level: 'warning',
			item: id,
			field: `shots[${i}].until`,
			message: `Shot ends at ${end.toFixed(2)} s, after the program (${(frames / fps).toFixed(2)} s); it is cut there.`
		});
		endFrame = frames;
	}
	if (endFrame <= startFrame) {
		fail('until', `Shot ends (${end.toFixed(2)} s) before it starts (${start.toFixed(2)} s).`);
		return null;
	}
	return { startFrame, endFrame };
}

/** The footage a shot shows, null for the cut list's own; undefined after reporting a problem. */
function resolveShotSource(
	project: MotionProject,
	inputs: ProgramInputs,
	shot: NonNullable<MotionProject['shots']>[number],
	fail: (field: string, message: string) => void
): ProgramShot['source'] | undefined {
	if (shot.source === undefined) return null;
	const fps = project.fps;
	const name = typeof shot.source === 'string' ? shot.source : shot.source.name;
	const srcTime: SourceTime | undefined =
		typeof shot.source === 'string' ? undefined : shot.source.in;
	if (!project.footage?.[name]) {
		fail(
			'source',
			`Unknown footage "${name}". Footage: ${Object.keys(project.footage ?? {}).join(', ') || 'none'}`
		);
		return undefined;
	}
	let srcIn = 0;
	if (srcTime !== undefined) {
		try {
			srcIn = Math.round(
				resolveAnchor(
					srcTime,
					{
						words: inputs.transcripts?.[name] ?? null,
						fps,
						window: null,
						localBase: null,
						scope: 'source',
						needs: `set "transcript" on footage "${name}"`
					},
					'start'
				).time * fps
			);
		} catch (error) {
			fail('source.in', (error as Error).message);
			return undefined;
		}
	}
	return { name, srcIn };
}

function resolveShots(
	project: MotionProject,
	inputs: ProgramInputs,
	words: MotionWord[] | null,
	cuts: ProgramCut[],
	frames: number,
	at: AnchorAt,
	diagnostics: ProgramDiagnostic[],
	size: [number, number],
	programEndAt: number | null | undefined
): ProgramShot[] {
	const fps = project.fps;
	const written: ProgramShot[] = [];
	/** Where the previous shot (as written) starts, for repeated phrases (see `PhraseOrder`). */
	const cursor: { previous: number | null } = { previous: null };
	/** What each written shot says about its morph: seconds, and whether a transition replaces it. */
	const asked = new Map<ProgramShot, { morph?: number; transition: boolean }>();
	(project.shots ?? []).forEach((shot, i) => {
		const id = shot.id ?? `shot${i + 1}`;
		const fail = (field: string, message: string) =>
			diagnostics.push({ level: 'error', item: id, field: `shots[${i}].${field}`, message });
		if (!checkShotKind(shot, id, i, diagnostics, fail)) return;
		const order = (field: string, after: number | null, what: string) =>
			itemOrder(diagnostics, id, `shots[${i}].${field}`, after, what);
		const range = resolveShotRange(
			shot,
			id,
			i,
			{ at, frames, fps, diagnostics, order, cursor, edges: cutEdges(cuts) },
			fail
		);
		if (!range) return;
		const source = resolveShotSource(project, inputs, shot, fail);
		if (source === undefined) return;
		const span = { startFrame: range.startFrame, frames: range.endFrame - range.startFrame };
		const resolved: ProgramShot = {
			id,
			shot: shot.shot,
			implicit: false,
			...span,
			source,
			params: shot.params ?? {},
			morphFrames: 0,
			morphEase: 'none',
			transition: null,
			keys: resolveKeys(shot.keys, span, 'shot', id, {
				words,
				end: programEndAt,
				beats: beatsOf(inputs),
				fps,
				diagnostics,
				brand: inputs.look?.brand ?? NEUTRAL_BRAND,
				energy: inputs.look?.style?.energy ?? 'balanced',
				size,
				animatable: null
			}),
			native: shot.native ?? null
		};
		if (shot.away !== undefined) {
			const away = resolveAway(shot, i, id, span, { at, fps, words, diagnostics });
			if (away) resolved.away = away;
		}
		written.push(resolved);
		asked.set(resolved, { morph: shot.morph, transition: shot.transition !== undefined });
	});
	written.sort((a, b) => a.startFrame - b.startFrame);
	for (let i = 1; i < written.length; i++) {
		if (overlaps(written[i - 1], written[i]))
			diagnostics.push({
				level: 'error',
				item: written[i].id,
				field: 'shots',
				message: `Shot "${written[i].id}" (${(written[i].startFrame / fps).toFixed(2)} s) starts before shot "${written[i - 1].id}" ends (${(endOf(written[i - 1]) / fps).toFixed(2)} s).`
			});
	}
	if (!cuts.length) return morphs(written, asked, fps);
	// Gaps show the cut list as it is: an implicit full frame.
	const out: ProgramShot[] = [];
	let frame = 0;
	const gap = (until: number) => {
		if (until > frame)
			out.push({
				id: `full-${frame}`,
				shot: 'full',
				implicit: true,
				startFrame: frame,
				frames: until - frame,
				source: null,
				params: {},
				morphFrames: 0,
				morphEase: 'none',
				transition: null,
				keys: [],
				native: null
			});
	};
	for (const shot of written) {
		gap(shot.startFrame);
		out.push(shot);
		frame = Math.max(frame, endOf(shot));
	}
	gap(frames);
	return morphs(out, asked, fps);
}

/**
 * A word said this many seconds or more on one side of an away edge counts: transcripts are a
 * few hundredths off, and a speaker gone in the last breath of a word reads as gone after it.
 */
const AWAY_WORD_SLACK = 0.1;

/**
 * The `away` ranges of a written shot in program frames, or null when one is broken (errors of
 * the shot). Phrases resolve in program order: `from` at or after the previous range's `until`
 * (the shot's start for the first), `until` at or after `from`. Each range must lie inside the
 * shot with its moves (a range from the shot's first frame has no exit, one to its last frame
 * no way back), after the one before it, on a shot that cuts the speaker out. Warns where the
 * speaker is gone while still saying a word, or comes back after he started one.
 */
function resolveAway(
	shot: Shot,
	i: number,
	id: string,
	span: Span,
	ctx: { at: AnchorAt; fps: number; words: MotionWord[] | null; diagnostics: ProgramDiagnostic[] }
): ShotAway[] | null {
	const { at, fps, words, diagnostics } = ctx;
	const field = (j: number | null, name = '') =>
		`shots[${i}].away${j === null ? '' : `[${j}]`}${name ? `.${name}` : ''}`;
	const report = (level: 'error' | 'warning', f: string, message: string) =>
		diagnostics.push({ level, item: id, field: f, message });
	if (!shotModule(shot.shot)?.needsMatte) {
		report(
			'error',
			field(null),
			`"away" needs a shot that draws the speaker cut out by the matte ("behind" or "cutout"): in a "${shot.shot}" shot the speaker is the whole picture, so nothing would stay in the frame when they leave. Use "behind" or "cutout" (with a clip behind them for the world they leave), or move the picture with shot keys.`
		);
		return null;
	}
	const s = (frame: number) => `${(frame / fps).toFixed(2)} s`;
	const end = endOf(span);
	const out: ShotAway[] = [];
	let after = span.startFrame / fps;
	let broken = false;
	for (const [j, spec] of (shot.away ?? []).entries()) {
		const move = (
			given: Away['exit'],
			fallback: { seconds: number; ease: string },
			name: string
		) => {
			const seconds = typeof given === 'number' ? given : (given?.seconds ?? fallback.seconds);
			const ease = (typeof given === 'object' ? given.ease : undefined) ?? fallback.ease;
			if (!parseEase(ease)) {
				report('error', field(j, name), `Unknown ease "${ease}".`);
				return null;
			}
			return { frames: Math.round(seconds * fps), ease };
		};
		const exit = move(spec.exit, AWAY_EXIT, 'exit');
		const enter = move(spec.enter, AWAY_ENTER, 'enter');
		let from: number;
		let until: number;
		try {
			const hit = at(
				spec.from,
				undefined,
				itemOrder(
					diagnostics,
					id,
					field(j, 'from'),
					after,
					j ? `the previous range's "until"` : "the shot's start"
				)
			);
			from = Math.round(hit.time * fps);
		} catch (error) {
			report('error', field(j, 'from'), (error as Error).message);
			broken = true;
			continue;
		}
		try {
			const hit = at(
				spec.until,
				from / fps,
				itemOrder(diagnostics, id, field(j, 'until'), from / fps, `the range's "from"`)
			);
			until = Math.round(hit.time * fps);
			after = orderPoint(hit);
		} catch (error) {
			report('error', field(j, 'until'), (error as Error).message);
			broken = true;
			continue;
		}
		if (!exit || !enter) {
			broken = true;
			continue;
		}
		const fail = (name: string, message: string) => {
			report('error', field(j, name), message);
			broken = true;
		};
		if (until <= from) {
			fail(
				'until',
				`The speaker would be back (${s(until)}) before he is gone (${s(from)}): "until" must come after "from".`
			);
			continue;
		}
		if (from < span.startFrame) {
			fail('from', `"from" (${s(from)}) is before the shot starts (${s(span.startFrame)}).`);
			continue;
		}
		if (until > end) {
			fail(
				'until',
				`"until" (${s(until)}) is after the shot ends (${s(end)}). Write the shot's own end, or "end" in a shot that runs to the program end, to keep the speaker away to its end.`
			);
			continue;
		}
		const leaves = from - exit.frames;
		if (from > span.startFrame && leaves < span.startFrame) {
			fail(
				'from',
				`The exit (${s(exit.frames)}) would start at ${s(leaves)}, before the shot starts (${s(span.startFrame)}). Start the range at the shot's start to have the speaker away from its first frame, or shorten "exit".`
			);
			continue;
		}
		if (until < end && until + enter.frames > end) {
			fail(
				'until',
				`The speaker would still be coming back (${(until / fps).toFixed(2)}–${s(until + enter.frames)}) when the shot ends (${s(end)}). End the range at the shot's end to keep him away to it, or shorten "enter".`
			);
			continue;
		}
		const prev = out[out.length - 1];
		if (prev) {
			const back = prev.until === null ? end : prev.until + prev.enter.frames;
			if (leaves < back) {
				fail(
					'from',
					`Away range ${j + 1} starts leaving at ${s(leaves)} (its exit takes ${s(exit.frames)}), before range ${j} is back (${s(back)}). Start it later, or join the two ranges.`
				);
				continue;
			}
		}
		for (const w of words ?? []) {
			const gone = from / fps;
			if (w.start < gone && w.end - gone >= AWAY_WORD_SLACK)
				report(
					'warning',
					field(j, 'from'),
					`The speaker is wholly off the frame at ${s(from)}, ${(w.end - gone).toFixed(2)} s before he finishes "${w.text}" (${w.start.toFixed(2)}–${w.end.toFixed(2)} s): he leaves mid-word. Anchor "from" on the end of the word ({ "say": …, "edge": "end" }) unless that is meant.`
				);
			const back = until / fps;
			if (until < end && w.end > back && back - w.start >= AWAY_WORD_SLACK)
				report(
					'warning',
					field(j, 'until'),
					`The speaker starts coming back at ${s(until)}, ${(back - w.start).toFixed(2)} s after he starts "${w.text}" (${w.start.toFixed(2)}–${w.end.toFixed(2)} s): he says its start off the frame. Anchor "until" on the start of the word ({ "say": …, "edge": "start" }) unless that is meant.`
				);
		}
		out.push({
			from,
			until: until >= end ? null : until,
			side: spec.side ?? null,
			// From the shot's first frame he is away from the start (and before it, in a shot
			// transition's window): no exit, and a side decided by the shot's own first frame.
			exit: from === span.startFrame ? { ...exit, frames: 0 } : exit,
			enter,
			...(from === span.startFrame ? { atStart: true as const } : {})
		});
	}
	return broken ? null : out;
}

/** The shot before shot `i`: the one ending where it starts, `full` across a gap, else null. */
function previousShot(shots: ProgramShot[], i: number): string | null {
	const before = shots[i - 1];
	if (before && endOf(before) === shots[i].startFrame) return before.shot;
	return shots[i].startFrame > 0 ? 'full' : null;
}

/**
 * Fills in each shot's morph from the shot before it (`full` across a gap): the project's
 * `morph`, else none under a shot transition, else the shots' defaults (see `defaultMorph`).
 * The first shot of the program has nothing to morph from. A morph never outlasts its shot.
 */
function morphs(
	shots: ProgramShot[],
	asked: Map<ProgramShot, { morph?: number; transition: boolean }>,
	fps: number
): ProgramShot[] {
	shots.forEach((shot, i) => {
		const prev = previousShot(shots, i);
		const morph = defaultMorph(prev ?? 'full', shot.shot)!;
		const wish = asked.get(shot);
		const seconds = wish?.morph ?? (prev === null || wish?.transition ? 0 : morph.seconds);
		shot.morphFrames = Math.min(shot.frames, Math.round(seconds * fps));
		shot.morphEase = shot.morphFrames > 0 ? morph.ease : 'none';
	});
	return shots;
}

/**
 * A clip behind the subject, and a shot that cuts the subject out (`behind`), need a matte on
 * every footage on screen with them.
 */
function checkBehind(
	clips: ProgramClip[],
	cuts: ProgramCut[],
	shots: ProgramShot[],
	project: MotionProject,
	diagnostics: ProgramDiagnostic[]
) {
	for (const shot of shots) {
		if (!shotModule(shot.shot)?.needsMatte) continue;
		// A cut transition at either edge of the shot (or inside it) shows the cut before it
		// under the shot's layout too.
		const handedOver = (c: ProgramCut) =>
			project.cuts?.[c.index]?.transition !== undefined &&
			c.startFrame >= shot.startFrame &&
			c.startFrame <= endOf(shot);
		const names = new Set(
			shot.source
				? [shot.source.name]
				: cuts.flatMap((c, i) => [
						...(overlaps(c, shot) ? [c.source] : []),
						...(handedOver(c) && cuts[i - 1] ? [cuts[i - 1].source, c.source] : [])
					])
		);
		const bare = [...names].filter((n) => !project.footage?.[n]?.matte);
		if (bare.length || !names.size)
			diagnostics.push({
				level: 'error',
				item: shot.id,
				field: 'shots',
				message: names.size
					? `The "${shot.shot}" shot needs a matte, but footage ${bare.map((n) => `"${n}"`).join(', ')} has none (visualfries matte).`
					: `The "${shot.shot}" shot needs footage with a matte on screen.`
			});
	}
	for (const clip of clips) {
		if (clip.layer !== 'behind') continue;
		const names = new Set([
			...cuts.filter((c) => overlaps(c, clip)).map((c) => c.source),
			...shots.filter((s) => s.source && overlaps(s, clip)).map((s) => s.source!.name)
		]);
		const bare = [...names].filter((n) => !project.footage?.[n]?.matte);
		if (bare.length || !names.size)
			diagnostics.push({
				level: 'error',
				clip: clip.id,
				field: 'layer',
				message: names.size
					? `"behind" needs a matte, but footage ${bare.map((n) => `"${n}"`).join(', ')} has none (visualfries matte).`
					: '"behind" needs footage with a matte on screen with the clip.'
			});
	}
}

/**
 * The built-in subject layer (`@visualfries/subject`) needs a matte on every footage on screen
 * with it, and while it leaves a hole (the default) a clean plate too. Blocks drawing
 * `<Subject>` report the same when their frames are drawn.
 */
function checkSubjectLayers(
	clips: ProgramClip[],
	cuts: ProgramCut[],
	shots: ProgramShot[],
	project: MotionProject,
	diagnostics: ProgramDiagnostic[]
) {
	for (const clip of clips) {
		if (clip.block !== '@visualfries/subject') continue;
		const props = clip.props as { footage?: unknown; hole?: unknown };
		const named = typeof props.footage === 'string' ? props.footage : null;
		const names = new Set(
			named
				? [named]
				: [
						...cuts.filter((c) => overlaps(c, clip)).map((c) => c.source),
						...shots.filter((s) => s.source && overlaps(s, clip)).map((s) => s.source!.name)
					]
		);
		const spec = (n: string) => project.footage?.[n];
		const unknown = [...names].filter((n) => !spec(n));
		const bare = [...names].filter((n) => spec(n) && !spec(n)!.matte);
		const unclean = [...names].filter((n) => spec(n)?.matte && spec(n)!.clean === undefined);
		const list = (n: string[]) => n.map((x) => `"${x}"`).join(', ');
		if (unknown.length)
			diagnostics.push({
				level: 'error',
				clip: clip.id,
				field: 'props.footage',
				message: `Unknown footage ${list(unknown)}. Footage: ${Object.keys(project.footage ?? {}).join(', ') || 'none'}.`
			});
		else if (!names.size)
			diagnostics.push({
				level: 'error',
				clip: clip.id,
				field: 'block',
				message: 'A subject layer needs footage with a matte on screen with the clip.'
			});
		else if (bare.length)
			diagnostics.push({
				level: 'error',
				clip: clip.id,
				field: 'block',
				message: `A subject layer cuts the speaker out with the matte, but footage ${list(bare)} has none (visualfries matte).`
			});
		else if (props.hole !== false && unclean.length)
			diagnostics.push({
				level: 'error',
				clip: clip.id,
				field: 'block',
				message: `The subject layer leaves a hole in the speaker, and footage ${list(unclean)} has no clean plate to show there. Add "clean": true to the footage (or "hole": false to keep the speaker whole).`
			});
	}
}

/**
 * A slotted clip shows only while the shot on screen frees its slot (or a morph slides the slot
 * in or out); elsewhere it is hidden, which is worth a warning.
 */
function checkSlots(
	clips: ProgramClip[],
	shots: ProgramShot[],
	format: ProgramFormat,
	fps: number,
	diagnostics: ProgramDiagnostic[]
) {
	const names = new Map<string, Set<string>>();
	const slotsOf = (shot: Pick<ProgramShot, 'shot' | 'params'>) => {
		const key = JSON.stringify([shot.shot, shot.params]);
		let found = names.get(key);
		if (!found) {
			const input = { cls: format.class, size: format.size, footage: null, subject: null };
			found = new Set(Object.keys(shotLayout(shot, input).slots));
			names.set(key, found);
		}
		return found;
	};
	for (const clip of clips) {
		if (!clip.slot) continue;
		const hidden: number[] = [];
		for (let f = clip.startFrame; f < endOf(clip); f++) {
			const { shot, prev } = shotAt(shots, f);
			if (!slotsOf(shot).has(clip.slot) && !(prev && slotsOf(prev).has(clip.slot))) hidden.push(f);
		}
		if (!hidden.length) continue;
		const offering = Object.values(SHOT_MODULES)
			.filter((m) => slotsOf({ shot: m.name, params: {} }).has(clip.slot!))
			.map((m) => m.name);
		const from = (hidden[0] / fps).toFixed(2);
		diagnostics.push({
			level: 'warning',
			clip: clip.id,
			field: 'slot',
			message: `No shot frees the "${clip.slot}" slot for ${hidden.length} of the clip's ${clip.frames} frames (first at ${from} s); the clip is hidden there. ${offering.length ? `Shots with a "${clip.slot}" slot: ${offering.join(', ')}.` : `No built-in shot has a "${clip.slot}" slot.`}`
		});
	}
}

/**
 * A written shot whose move (its morph, keys that change, its transition window) is under way
 * on a hard cut carries the move on over different footage, which reads as a glitch. A shot
 * that only frames both sides the same way is the normal jump cut and says nothing.
 */
function checkHardCuts(
	shots: ProgramShot[],
	cuts: ResolvedCut[],
	transitions: ProgramTransition[],
	diagnostics: ProgramDiagnostic[]
) {
	const keysMove = (shot: ProgramShot, frame: number) =>
		shot.keys.some(
			(k, i) =>
				i + 1 < shot.keys.length &&
				k.frame < frame &&
				shot.keys[i + 1].frame > frame &&
				JSON.stringify(k.values) !== JSON.stringify(shot.keys[i + 1].values)
		);
	for (const shot of shots) {
		if (shot.implicit || shot.source) continue;
		const window = transitions.find((t) => t.id === shot.transition);
		const crossed = cuts.filter(
			(c) =>
				c.index > 0 && !c.transition && c.startFrame > shot.startFrame && c.startFrame < endOf(shot)
		);
		for (const cut of crossed) {
			const f = cut.startFrame;
			const moves = [
				...(f > shot.startFrame && f < shot.startFrame + shot.morphFrames ? ['morph'] : []),
				...(keysMove(shot, f) ? ['keys'] : []),
				...(window && f > window.startFrame && f < endOf(window) ? ['transition'] : [])
			];
			if (!moves.length) continue;
			diagnostics.push({
				level: 'warning',
				item: shot.id,
				field: 'shots',
				message: `Shot "${shot.id}" moves across the hard cut into ${cut.id} at frame ${f} (its ${moves.join(' and ')}): the move goes on over different footage. End the move before the cut, or put a transition on the cut.`
			});
		}
	}
}

const normalizeTransition = (t: Transition) => (typeof t === 'string' ? { type: t } : t);

function resolveTransitions(
	project: MotionProject,
	resolvedCuts: ResolvedCut[],
	cuts: ProgramCut[],
	shots: ProgramShot[],
	clips: ProgramClip[],
	fps: number,
	cls: FormatClass,
	warn: (level: ProgramDiagnostic['level'], item: string, field: string, message: string) => void
): ProgramTransition[] {
	const out: ProgramTransition[] = [];
	const window = (
		owner: string,
		kind: ProgramTransition['kind'],
		field: string,
		spec: Transition,
		cutFrame: number,
		outgoing: string | null
	): ProgramTransition | null => {
		const t = normalizeTransition(spec);
		if (
			!(TRANSITIONS as readonly string[]).includes(t.type) &&
			!isCustom(t.type, CUSTOM_TRANSITION)
		) {
			warn(
				'error',
				owner,
				field,
				`Unknown transition "${t.type}". Built in: ${TRANSITIONS.join(', ')}; or a file such as "transitions/My.svelte".`
			);
			return null;
		}
		// Built-in modules give the defaults and check params, ease and direction; the rest cut.
		const module = transitionModule(t.type);
		if (!module)
			warn(
				'warning',
				owner,
				field,
				isCustom(t.type, CUSTOM_TRANSITION)
					? `Custom transition files are not drawn yet; "${t.type}" cuts on the cut.`
					: `The "${t.type}" transition is not drawn yet; it cuts on the cut.`
			);
		for (const message of module?.check?.(t.params ?? {}) ?? [])
			warn('error', owner, `${field}.params`, message);
		if (t.ease !== undefined && !parseEase(t.ease)) {
			warn(
				'error',
				owner,
				`${field}.ease`,
				`Unknown ease "${t.ease}". Use a GSAP ease such as "expo.inOut", "power3.out" or "none".`
			);
			return null;
		}
		const duration = t.duration ?? module?.defaultDuration ?? DEFAULT_TRANSITION_SECONDS;
		const frames = Math.max(1, Math.round(duration * fps));
		const align = t.align ?? 'center';
		const before = align === 'center' ? Math.floor(frames / 2) : align === 'start' ? 0 : frames;
		return {
			id: `${owner}.transition`,
			owner,
			kind,
			outgoing,
			type: t.type,
			startFrame: cutFrame - before,
			frames,
			cutFrame,
			align,
			// Directional modules take a screen direction for this format's class.
			direction: module?.directional
				? screenDirection(t.direction ?? null, cls)
				: (t.direction ?? null),
			ease: t.ease ?? module?.ease ?? null,
			params: t.params ?? {},
			sound: t.sound ?? null,
			native: t.native ?? null,
			held: { out: 0, in: 0 }
		};
	};
	const seconds = (n: number) => (n / fps).toFixed(2);
	const fits = (t: ProgramTransition, prev: Span, next: Span, field: string, name: string) => {
		if (t.startFrame >= prev.startFrame && endOf(t) <= endOf(next)) return true;
		warn(
			'error',
			t.owner,
			field,
			`${name}: the ${t.type} window (${t.frames} frames, ${seconds(t.cutFrame - t.startFrame)} s before the cut, ${seconds(endOf(t) - t.cutFrame)} s after) is longer than a neighbouring range (${prev.frames} and ${next.frames} frames).`
		);
		return false;
	};

	resolvedCuts.forEach((cut, i) => {
		if (!cut.transition) return;
		const field = `cuts[${i}].transition`;
		const name = `cut ${i + 1}`;
		if (i === 0) {
			warn(
				'error',
				cut.id,
				field,
				`${name} is the first cut: there is nothing to transition from.`
			);
			return;
		}
		const t = window(cut.id, 'cut', field, cut.transition, cut.startFrame, cuts[i - 1].id);
		if (!t || !fits(t, cuts[i - 1], cuts[i], field, name)) return;
		// The incoming side starts early (handle before its "in"), the outgoing side runs on past
		// its "out", as far as the transition shows them; without enough source the edge frame
		// holds.
		const { in: needIn, out: needOut } = transitionHandles(t);
		const haveIn = cuts[i].handles.before;
		// A held cut's last frame stays frozen as long as the transition shows it.
		const haveOut = cuts[i - 1].hold ? null : cuts[i - 1].handles.after;
		t.held.in = Math.max(0, needIn - haveIn);
		t.held.out = haveOut === null ? 0 : Math.max(0, needOut - haveOut);
		if (t.held.in)
			warn(
				'warning',
				cut.id,
				field,
				`${name}: ${t.type} needs ${seconds(needIn)} s of incoming handle, ${seconds(haveIn)} s available; the first frame holds ${t.held.in} frames.`
			);
		if (t.held.out)
			warn(
				'warning',
				cut.id,
				field,
				`${name}: ${t.type} needs ${seconds(needOut)} s of outgoing handle, ${seconds(haveOut!)} s available; the last frame holds ${t.held.out} frames.`
			);
		cuts[i].transition = t.id;
		out.push(t);
	});

	const written = project.shots ?? [];
	shots.forEach((shot, i) => {
		if (shot.implicit) return;
		const index = written.findIndex((s, k) => (s.id ?? `shot${k + 1}`) === shot.id);
		const spec = written[index]?.transition;
		if (!spec) return;
		const field = `shots[${index}].transition`;
		const prev = shots[i - 1];
		if (!prev || endOf(prev) !== shot.startFrame) {
			warn(
				'error',
				shot.id,
				field,
				`Shot "${shot.id}" has no shot right before it to transition from.`
			);
			return;
		}
		const t = window(shot.id, 'shot', field, spec, shot.startFrame, prev.id);
		if (!t || !fits(t, prev, shot, field, `shot "${shot.id}"`)) return;
		shot.transition = t.id;
		out.push(t);
	});

	for (const clip of clips) {
		const spec = project.clips.find((c) => c.id === clip.id)?.transition;
		if (!spec) continue;
		const t = window(clip.id, 'clip', 'transition', spec, clip.startFrame, null);
		if (!t) continue;
		if (t.startFrame < 0) {
			warn('error', clip.id, 'transition', `The ${t.type} window starts before the program.`);
			continue;
		}
		// A push slides everything below the clip off the frame (the footage plate, for a clip
		// behind the subject); `check` measures whether a front clip covers the frame.
		if (t.type === 'push' && (clip.layer === 'behind' || clip.slot))
			warn(
				'warning',
				clip.id,
				'transition',
				clip.layer === 'behind'
					? 'A push on a clip behind the subject slides the footage plate off the frame while the speaker stays: the empty stage shows around the speaker. Use wipe, or put the clip in front.'
					: `A push on a slotted clip slides everything below it off the frame, but the clip fills only its "${clip.slot}" slot: the empty stage shows around it. Use wipe, or a clip that covers the frame.`
			);
		// Before its first frame the clip holds that frame.
		t.held.in = t.cutFrame - t.startFrame;
		clip.transition = t.id;
		out.push(t);
	}

	// Cut and shot transitions share the two sides of the stage: one at a time.
	const staged = out.filter((t) => t.kind !== 'clip').sort((a, b) => a.startFrame - b.startFrame);
	for (let i = 1; i < staged.length; i++)
		if (overlaps(staged[i - 1], staged[i]))
			warn(
				'error',
				staged[i].owner,
				'transition',
				`The ${staged[i].type} window into ${staged[i].owner} overlaps the ${staged[i - 1].type} window into ${staged[i - 1].owner}.`
			);
	return out.sort((a, b) => a.startFrame - b.startFrame || a.cutFrame - b.cutFrame);
}

/** A shot that cannot be seen to move from the one before it (a whip after a whip). */
function checkShotOrder(shots: ProgramShot[], diagnostics: ProgramDiagnostic[]) {
	shots.forEach((shot, i) => {
		const prev = previousShot(shots, i);
		const message = prev ? shotModule(shot.shot)?.follows?.(prev) : null;
		if (message) diagnostics.push({ level: 'warning', item: shot.id, field: 'shots', message });
	});
}

/** Frames apart within which a whip and a transition sound like one hit. */
const CLASH = 3;

/**
 * A whip and a transition within a few frames of each other: two sounds on one visual hit
 * (a whip under a shot transition, a cut transition where a whip starts).
 */
function checkEventClash(
	events: ProgramEvent[],
	shots: ProgramShot[],
	fps: number,
	diagnostics: ProgramDiagnostic[]
) {
	const owner = new Map(shots.map((s) => [s.id, s]));
	for (const whip of events.filter((e) => e.kind === 'whip')) {
		const near = events.find(
			(e) => e.kind === 'transition' && Math.abs(e.frame - whip.frame) <= CLASH
		);
		if (!near) continue;
		diagnostics.push({
			level: 'warning',
			item: whip.owner,
			field: 'shots',
			message: `The whip of shot "${whip.owner}" (${(whip.frame / fps).toFixed(2)} s) and the transition "${near.owner}" (${(near.frame / fps).toFixed(2)} s) make two sounds on one move. Drop the transition${owner.get(whip.owner)?.transition ? ' (a whip moves on its own)' : ''}, or move one of them.`
		});
	}
}

function resolveEvents(shots: ProgramShot[], transitions: ProgramTransition[]): ProgramEvent[] {
	const events: ProgramEvent[] = [
		...shots.flatMap((s, i) =>
			shotEvents(s, previousShot(shots, i)).map((e) => ({ ...e, owner: s.id }))
		),
		...transitions.flatMap((t) => transitionEvents(t).map((e) => ({ ...e, owner: t.id })))
	];
	return events.sort((a, b) => a.frame - b.frame || compareText(a.owner, b.owner));
}

/**
 * One piece per cut over its sound range [edit, next edit], widened by half the crossfade on
 * each side so equal-power fades centre on the edit points. A piece never reads outside the
 * source's sound: where the widening would start before it or run past its end, the piece starts
 * (or ends) with the sound and that fade is shorter. Two cuts that continue the same take (same
 * sound, the second starting where the first ends in the source, same gain) meet without a fade:
 * the sound plays on unchanged, where a crossfade would swell by 3 dB. Transitions never touch it.
 */
function speechPieces(
	project: MotionProject,
	cuts: ResolvedCut[],
	sources: Record<string, ProgramSource>,
	inputs: ProgramInputs,
	end: number
): AudioPiece[] {
	const fps = project.fps;
	const pieces: AudioPiece[] = [];
	const file = (cut: ResolvedCut) => sources[cut.source]?.audio ?? null;
	const continues = (a: ResolvedCut | undefined, b: ResolvedCut | undefined) =>
		!!a &&
		!!b &&
		!a.mute &&
		!b.mute &&
		a.source === b.source &&
		file(a) === file(b) &&
		a.gain === b.gain &&
		!a.hold &&
		a.srcOut === b.srcIn;
	cuts.forEach((cut, i) => {
		if (!file(cut) || cut.mute) return;
		const next = cuts[i + 1];
		const xfIn = i && !continues(cuts[i - 1], cut) ? cut.crossfade : 0;
		// A hold is silent: the sound stops where it starts, with the cut's own anti-click fade,
		// unless the next cut's sound takes over first (a J cut into the hold's picture).
		const stop = soundEnd(cuts, i, end, fps);
		const held = cut.hold > 0 && (!next || stop < next.edit);
		const xfOut = held ? cut.crossfade : next && !continues(cut, next) ? next.crossfade : 0;
		let from = i ? Math.max(0, cut.edit - xfIn / 2) : 0;
		let to = held
			? Math.min(end, stop + xfOut / 2)
			: next
				? Math.min(end, next.edit + xfOut / 2)
				: end;
		let fadeIn = xfIn;
		let fadeOut = xfOut;
		// Source seconds = program seconds + shift.
		const shift = cut.srcIn / fps - cut.startFrame / fps;
		const before = -(from + shift);
		if (before > 0) {
			from += before;
			fadeIn = Math.max(0, fadeIn - before);
		}
		const after = to + shift - soundLength(inputs.sources?.[cut.source]);
		if (after > 0) {
			to -= after;
			fadeOut = Math.max(0, fadeOut - after);
		}
		pieces.push({
			owner: cut.id,
			file: file(cut)!,
			srcIn: micro(Math.max(0, from + shift)),
			dur: micro(Math.max(0, to - from)),
			at: micro(from),
			fadeIn: micro(fadeIn),
			fadeOut: micro(fadeOut),
			gain: cut.gain
		});
	});
	return pieces;
}

/**
 * Effects: each `sfx` item, and each transition that names a `sound` (its hit on the
 * transition's first event, the middle of the window for the built-ins). A sound's hit offset
 * comes from the sound library's metadata (`inputs.sounds`); the file then starts that much
 * before the moment, cut off at the program start. Sorted by program time.
 */
function resolveSfx(
	project: MotionProject,
	transitions: ProgramTransition[],
	inputs: ProgramInputs,
	at: AnchorAt,
	diagnostics: ProgramDiagnostic[]
): AudioPiece[] {
	const fps = project.fps;
	const out: AudioPiece[] = [];
	/** Where the previous sfx (as written) plays, for repeated phrases (see `PhraseOrder`). */
	let previous: number | null = null;
	const place = (owner: string, field: string, sound: string, moment: number, gain: number) => {
		const piece = effectPiece(owner, field, sound, moment, gain, inputs, diagnostics);
		if (piece) out.push(piece);
	};
	(project.sfx ?? []).forEach((sfx, i) => {
		const id = sfx.id ?? `sfx${i + 1}`;
		let moment: number;
		try {
			const field = `sfx[${i}].at`;
			const hit = at(
				sfx.at,
				undefined,
				itemOrder(diagnostics, id, field, previous, 'the previous sfx')
			);
			moment = Math.round(hit.time * fps) / fps;
			previous = orderPoint(hit);
		} catch (error) {
			diagnostics.push({
				level: 'error',
				item: id,
				field: `sfx[${i}].at`,
				message: (error as Error).message
			});
			return;
		}
		place(id, `sfx[${i}].sound`, sfx.sound, moment, sfx.gain ?? 0);
	});
	for (const t of transitions) {
		if (typeof t.sound !== 'string') continue;
		const frame = transitionEvents(t)[0]?.frame ?? t.cutFrame;
		place(`${t.id}.sound`, 'transition.sound', t.sound, frame / fps, 0);
	}
	return out.sort((a, b) => a.at - b.at || compareText(a.owner, b.owner));
}

/**
 * A sound effect with its hit (see `SoundInfo`) on program second `moment`, cut off at the
 * program start; null, with an error, when the file is missing or has no sound.
 */
function effectPiece(
	owner: string,
	field: string,
	sound: string,
	moment: number,
	gain: number,
	inputs: ProgramInputs,
	diagnostics: ProgramDiagnostic[]
): AudioPiece | null {
	const info = inputs.sounds?.[sound];
	if (info === null) {
		diagnostics.push({
			level: 'error',
			item: owner,
			field,
			message: `Sound file "${sound}" not found (paths are relative to the project).`
		});
		return null;
	}
	if (info?.error) {
		diagnostics.push({ level: 'error', item: owner, field, message: info.error });
		return null;
	}
	if (info?.warning)
		diagnostics.push({ level: 'warning', item: owner, field, message: info.warning });
	const hit = info?.hit ?? 0;
	return {
		owner,
		file: sound,
		srcIn: micro(Math.max(0, hit - moment)),
		dur: null,
		at: micro(Math.max(0, moment - hit)),
		fadeIn: 0,
		fadeOut: 0,
		gain
	};
}

/**
 * Where each music item plays: from `from` (before 0: the file starts that much further in,
 * after `in`) until its end (see `musicEnd`: `until` or the program end, snapped to a bar end
 * when the music has bars, in a program), with its gain, fades (each at most the piece's length) and gain
 * keys in program seconds. Its level under the speech is the mixer's (`levels.music`).
 */
function resolveMusic(
	project: MotionProject,
	placed: (PlacedMusic | null)[],
	ends: (MusicEnd | null)[],
	end: number,
	program: boolean,
	inputs: ProgramInputs,
	at: (anchor: MotionAnchor) => number,
	diagnostics: ProgramDiagnostic[]
): AudioPiece[] {
	return (project.music ?? []).flatMap((music, i) => {
		const owner = music.id ?? `music${i + 1}`;
		if (inputs.sounds?.[music.src] === null)
			diagnostics.push({
				level: 'error',
				item: owner,
				field: `music[${i}].src`,
				message: `Music file "${music.src}" not found (paths are relative to the project).`
			});
		const error = inputs.sounds?.[music.src]?.error;
		if (error)
			diagnostics.push({ level: 'error', item: owner, field: `music[${i}].src`, message: error });
		const place = placed[i];
		if (!place) return [];
		const start = Math.max(0, place.from);
		// Only a program mixes music; inserts keep the plain end, as before bar snaps existed.
		const target = Math.min(place.until ?? end, end);
		const stop =
			ends[i] ??
			(program
				? musicEnd(music, place, end, 0.5 / project.fps, diagnostics)
				: { end: target, bar: null, target, beatsUntil: target });
		const dur = Math.max(0, stop.end - start);
		const gainKeys: { at: number; gain: number }[] = [];
		(music.keys ?? []).forEach((key, k) => {
			try {
				gainKeys.push({ at: micro(at(key.at)), gain: key.gain });
			} catch (error) {
				diagnostics.push({
					level: 'error',
					item: owner,
					field: `music[${i}].keys[${k}].at`,
					message: (error as Error).message
				});
			}
		});
		gainKeys.sort((a, b) => a.at - b.at);
		return [
			{
				owner,
				file: music.src,
				srcIn: micro(place.in + Math.max(0, -place.from)),
				dur: micro(dur),
				at: micro(start),
				fadeIn: micro(Math.min(dur, music.fade?.in ?? MUSIC_FADE.in)),
				fadeOut: micro(Math.min(dur, music.fade?.out ?? MUSIC_FADE.out)),
				gain: music.gain ?? 0,
				...(gainKeys.length ? { gainKeys } : {}),
				...(stop.bar !== null ? { snap: { bar: stop.bar, target: stop.target } } : {})
			}
		];
	});
}

/**
 * Beat anchors that found no music with beats while the project has music without a beats
 * file: one error on that music says how to make the file.
 */
function checkMissingBeats(project: MotionProject, diagnostics: ProgramDiagnostic[]) {
	const list = project.music ?? [];
	const advise = (i: number) =>
		diagnostics.push({
			level: 'error',
			item: list[i].id ?? `music${i + 1}`,
			field: `music[${i}].beats`,
			message: missingBeats({ music: [list[i]] })!
		});
	const said = diagnostics.map((d) => d.message);
	// An anchor that names music without a beats file.
	const named = list
		.map((m, i) => [m, i] as const)
		.filter(([m]) => !m.beats && m.id && said.some((t) => t.includes(`Unknown music "${m.id}"`)));
	named.forEach(([, i]) => advise(i));
	// Beat anchors found no music with beats: only when no music item has a beats file, since
	// otherwise the music with beats is the one to fix.
	if (!named.length && !list.some((m) => m.beats) && said.some((t) => t.includes(NO_MUSIC_BEATS))) {
		const i = list.findIndex((m) => !m.beats);
		if (i >= 0) advise(i);
	}
}

function checkIds(
	project: MotionProject,
	cuts: ProgramCut[],
	shots: ProgramShot[],
	clips: ProgramClip[],
	diagnostics: ProgramDiagnostic[]
) {
	const seen = new Map<string, string>();
	const items: [string, string][] = [
		...cuts.map((c) => [c.id, 'cut'] as [string, string]),
		...shots.filter((s) => !s.implicit).map((s) => [s.id, 'shot'] as [string, string]),
		...clips.map((c) => [c.id, 'clip'] as [string, string]),
		...(project.music ?? []).map((m, i) => [m.id ?? `music${i + 1}`, 'music'] as [string, string]),
		...(project.sfx ?? []).map((s, i) => [s.id ?? `sfx${i + 1}`, 'sfx'] as [string, string])
	];
	for (const [id, kind] of items) {
		const other = seen.get(id);
		if (other)
			diagnostics.push({
				level: 'error',
				item: id,
				field: 'id',
				message: `The ${kind} id "${id}" is also used by a ${other}; item ids must be unique.`
			});
		else seen.set(id, kind);
	}
}

/**
 * Strings in clip props that may name a project file (no URLs, data or colours), and every
 * `{ "file" }` path, with or without an extension.
 */
export function propFiles(props: (Record<string, unknown> | undefined)[]): string[] {
	const found = new Set<string>();
	for (const p of props) for (const ref of propFileRefs(p)) found.add(ref.file);
	const walk = (value: unknown) => {
		if (typeof value === 'string') {
			if (
				value.length < 512 &&
				/\.[a-z0-9]{1,5}$/i.test(value) &&
				!/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(value)
			)
				found.add(value);
		} else if (Array.isArray(value)) value.forEach(walk);
		else if (value && typeof value === 'object') Object.values(value).forEach(walk);
	};
	props.forEach(walk);
	return [...found].sort();
}

/**
 * Segments split the program at cuts without a transition, never inside a transition window.
 * A segment's hash covers what is on screen in it (resolved data, source files, blocks, custom
 * shots and transitions, fonts, styles), so it changes exactly when its pixels may. An
 * excerpt's `hold` (its end card over the held last frame) is hashed with the segment it is in.
 */
function resolveSegments(
	program: Pick<
		ResolvedProgram,
		| 'format'
		| 'fps'
		| 'frames'
		| 'background'
		| 'hashes'
		| 'sources'
		| 'cuts'
		| 'shots'
		| 'clips'
		| 'transitions'
	>,
	project: MotionProject,
	excerpt: { hold?: { from: number; clips: string[] }; footage?: ExcerptFootage } | undefined,
	starts: readonly number[]
): ProgramSegment[] {
	const hold = excerpt?.hold;
	const inWindow = (frame: number) =>
		program.transitions.some((t) => t.startFrame < frame && frame < endOf(t));
	// Inside the frames, and before an end card (whose page holds the frame before it): an
	// excerpt keeps cuts that start outside its range.
	const bounds = program.cuts
		.filter((c) => c.index > 0 && !c.transition && !inWindow(c.startFrame))
		.map((c) => c.startFrame)
		.filter((f) => f > 0 && f < (hold?.from ?? program.frames));
	const edges = [0, ...bounds, program.frames];
	/** Clips that play on under the end card while the rest holds the frame before it. */
	const live = new Set(hold?.clips ?? []);
	/**
	 * The frames a range draws of everything but the end card: under the card, the frame it
	 * holds (`hold.from − 1`).
	 */
	const drawn = (span: Span): Span =>
		!hold || endOf(span) <= hold.from
			? span
			: span.startFrame < hold.from
				? { startFrame: span.startFrame, frames: hold.from - span.startFrame }
				: { startFrame: hold.from - 1, frames: 1 };
	/**
	 * The key states of the frames a clip draws in a range (null: not on screen in it). Under
	 * the end card and inside a transition window a clip holds a frame: its keys count there.
	 */
	const drawnKeys = (clip: ProgramClip, span: Span) => {
		const d = live.has(clip.id) ? span : drawn(span);
		const show = clipShowRange(clip, program.transitions);
		const from = Math.max(d.startFrame, show.from);
		const to = Math.min(endOf(d), show.until);
		if (from >= to) return null;
		const at = (f: number) => Math.max(clip.startFrame, Math.min(endOf(clip) - 1, f));
		return keyStates(clip.keys, at(from), at(to - 1) + 1);
	};
	/**
	 * What a range of frames shows, hashed. A segment hashes its items whole. A chunk (with its
	 * `segment`) hashes what its page sets up for the whole segment (every clip it mounts, keys
	 * aside, with the value its keyed props mount with; the code of its blocks, shots and
	 * transitions), and of what its own frames draw, the states they take of every key (see
	 * `keyStates`) instead of the keys and the cuts every shot it shows measures its head over.
	 */
	const contentOf = (span: Span, segment?: Span) => {
		const keyed = !!segment;
		const view = keyed ? drawn(span) : span;
		const on = <T extends Span>(list: T[]) => list.filter((x) => overlaps(x, view));
		const transitions = on(program.transitions);
		// What the range shows: the sides of its transition windows and every clip it holds
		// (in an excerpt, a window or a held clip may reach past the range's items).
		const shown = stagedShots(program.shots, transitions, view);
		const cuts = stagedCuts(program.cuts, transitions, view);
		// A shot frames the head it measures over all of its frames (see `shotHead`).
		const measured = keyed
			? program.cuts.filter((c) => !cuts.includes(c) && shown.some((s) => overlaps(c, s)))
			: [];
		const shots = shown.filter(
			(s) =>
				overlaps(s, view) ||
				transitions.some((t) => t.kind === 'shot' && (t.owner === s.id || t.outgoing === s.id))
		);
		const showing = (range: Span) =>
			program.clips.filter((c) => {
				const show = clipShowRange(c, program.transitions);
				return show.from < endOf(range) && show.until > range.startFrame;
			});
		const clips = keyed ? showing(segment) : showing(span);
		// What the page sets up for the whole segment: custom shots and transitions run there too.
		const setUp = keyed
			? {
					shots: stagedShots(program.shots, program.transitions, segment).map((s) => s.shot),
					transitions: program.transitions.filter((t) => overlaps(t, segment)).map((t) => t.type)
				}
			: { shots: shots.map((s) => s.shot), transitions: transitions.map((t) => t.type) };
		// A shot that blurs its moves gives every slotted clip of the segment a streak box.
		const streaks = keyed && setUp.shots.some((s) => shotModule(s)?.blur);
		const sourceNames = [
			...new Set([
				...[...cuts, ...measured].map((c) => c.source),
				...shots.flatMap((s) => (s.source ? [s.source.name] : [])),
				// Where an away move decides its side: footage the range may not show (see `ShotAway.looks`).
				...shown.flatMap((s) =>
					(s.away ?? []).flatMap((r) =>
						[r.looks?.exit, r.looks?.enter].flatMap((l) => (l ? [l.source] : []))
					)
				)
			])
		].sort();
		const assets = [
			...new Set([
				...clips.map((c) => c.block),
				...setUp.shots.filter((s) => isCustom(s, CUSTOM_SHOT)),
				...setUp.transitions.filter((t) => isCustom(t, CUSTOM_TRANSITION)),
				...(project.fonts ?? []).map((f) => f.src),
				...(project.css ?? []),
				// Project files a clip names in its props (hashed when they exist).
				...propFiles(clips.map((c) => c.props)).filter((f) => f in program.hashes.assets)
			])
		];
		const frames = <T extends { keys: ResolvedKey[]; away?: ShotAway[] }>(item: T) => {
			if (!keyed) return item;
			const { keys, ...rest } = item;
			// An away move decides its side by the shot where it starts, maybe outside the range.
			const decided = awayDecisions(item.away, view);
			return {
				...rest,
				keys: keyStates(keys, view.startFrame, endOf(view)),
				...(decided.length ? { decided: decided.map((f) => keyStates(keys, f, f + 1)) } : {})
			};
		};
		/**
		 * A mounted clip: keys aside, with the boxes its root gets (a `.vf-keys` box for placement
		 * keys, a streak box) and its keyed props on its first frame (see `createProgramScene`).
		 */
		const mounted = (clip: ProgramClip) => {
			const { keys, ...rest } = clip;
			const props = keys.map((k) => ({ ...k, values: { props: k.values.props } }));
			const placed = keys.some((k) =>
				PLACEMENT.some((n) => (k.values as Record<string, unknown>)[n] !== undefined)
			);
			return {
				...rest,
				show: clipShowRange(clip, program.transitions),
				mount: {
					boxes: { keys: placed, streak: !!clip.slot && streaks },
					props: keyStates(props, clip.startFrame, clip.startFrame + 1)
				},
				keys: drawnKeys(clip, span)
			};
		};
		const hash = sha1(
			JSON.stringify({
				span,
				format: program.format,
				fps: program.fps,
				background: program.background,
				sources: sourceNames.map((n) => [
					n,
					sourcePicture(program.sources[n]),
					program.hashes.sources[n] ?? null
				]),
				assets: assets.map((a) => [a, program.hashes.assets[a] ?? null]),
				look: [program.hashes.brand, program.hashes.style],
				cuts: cuts.map(picture),
				...(measured.length ? { measured: measured.map(picture) } : {}),
				// The shot a morph starts from shapes the first frames too.
				shots: shown.map(frames),
				clips: keyed ? clips.map(mounted) : clips,
				transitions: transitions.map(picture),
				// An excerpt: the end card's hold in the range it is in, and what its framing reads
				// of the whole program's footage (the head runs of the shots in this range).
				...(excerpt
					? {
							excerpt: {
								...(hold && endOf(span) > hold.from ? { hold } : {}),
								around: excerpt.footage?.around ?? {},
								heads: shown.flatMap((s) =>
									excerpt.footage?.heads[s.id] ? [[s.id, excerpt.footage.heads[s.id]]] : []
								)
							}
						}
					: {})
			})
		);
		return { items: [...cuts, ...shots, ...clips, ...transitions].map((x) => x.id), hash };
	};
	const segments: ProgramSegment[] = [];
	for (let i = 0; i + 1 < edges.length; i++) {
		const span = { startFrame: edges[i], frames: edges[i + 1] - edges[i] };
		if (span.frames <= 0) continue;
		const id = `seg${segments.length + 1}`;
		const parts = chunkSpans(span, starts);
		segments.push({
			id,
			...span,
			...contentOf(span),
			parts: parts.map((part, k) => ({
				id: parts.length > 1 ? `${id}.${k + 1}` : id,
				...part,
				hash: contentOf(part, span).hash
			}))
		});
	}
	return segments;
}

/**
 * An item without its sound (a cut's audio edit, gain and crossfade, a source's audio file, a
 * transition's sound): the final mix lays the sound fresh on every render, so a segment's
 * pictures do not depend on it.
 */
/**
 * `picture` of a source, its URLs without their query: every machine that draws a chunk gets its
 * own signed link to the same video, and the chunk must hash the same on all of them.
 */
const sourcePicture = (source: ProgramSource) => ({
	...picture(source),
	src: sourceId(source.src),
	matte: source.matte && sourceId(source.matte)
});

function picture<T extends object>(item: T): Omit<T, 'audio' | 'sound'> {
	const {
		audio: _audio,
		sound: _sound,
		...rest
	} = item as T & { audio?: unknown; sound?: unknown };
	return rest;
}
