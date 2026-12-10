import type { ResolvedKey } from './program.js';
import { sha1 } from './sha1.js';

/**
 * Chunks: the pieces of the program a render draws, encodes and caches on their own. The
 * program is cut on a fixed grid of program frames, whatever its segments (the ranges one page
 * draws): a chunk holds the parts of every segment inside it, each hashed by what its page sets
 * up for the segment and by the key states of the frames it draws. An edit draws and encodes
 * again only the chunks it changes; the video is the chunks joined as they are.
 */

type Span = { startFrame: number; frames: number };

/**
 * Seconds of a chunk unless the project (`chunkSeconds`) or the render says otherwise: short
 * enough that a small fix draws little again, long enough that each chunk's first frame, a
 * keyframe of the encoded video, costs little.
 */
export const CHUNK_SECONDS = 15;

/** Frames of a chunk at `fps`. */
export const chunkFrames = (fps: number, seconds = CHUNK_SECONDS) =>
	Math.max(1, Math.round(seconds * fps));

/**
 * The parts of `span` (a segment): cut at every multiple of the chunk length in program frames,
 * so the grid stays put when the segment's edges move.
 */
export function chunkSpans(span: Span, fps: number, seconds = CHUNK_SECONDS): Span[] {
	const size = chunkFrames(fps, seconds);
	const from = span.startFrame;
	const to = span.startFrame + span.frames;
	const edges = [from];
	for (let f = Math.floor(from / size) * size + size; f < to; f += size) edges.push(f);
	edges.push(to);
	return edges.slice(0, -1).map((f, i) => ({ startFrame: f, frames: edges[i + 1] - f }));
}

/** A part of a segment: the frames of one segment inside one chunk. */
export type SegmentPart = Span & { id: string; hash: string };

/** A chunk of the grid and the segment parts it is drawn from, in program order. */
export type ProgramChunk = Span & {
	id: string;
	/** Covers the chunk's frames and the hash of every part: it changes when one of them does. */
	hash: string;
	parts: (SegmentPart & { segment: string })[];
};

/**
 * The chunks of a program of `frames` frames from the parts of its segments (see `chunkSpans`
 * with the same grid).
 */
export function programChunks(
	segments: readonly { id: string; parts: readonly SegmentPart[] }[],
	frames: number,
	fps: number,
	seconds = CHUNK_SECONDS
): ProgramChunk[] {
	const size = chunkFrames(fps, seconds);
	const chunks: ProgramChunk[] = [];
	for (let from = 0; from < frames; from += size) {
		const span = { startFrame: from, frames: Math.min(size, frames - from) };
		const parts = segments.flatMap((seg) =>
			seg.parts
				.filter((p) => p.startFrame >= from && p.startFrame < from + size)
				.map((p) => ({ ...p, segment: seg.id }))
		);
		parts.sort((a, b) => a.startFrame - b.startFrame);
		chunks.push({
			id: `chunk${chunks.length + 1}`,
			...span,
			hash: sha1(
				JSON.stringify({ span, parts: parts.map((p) => [p.startFrame, p.frames, p.hash]) })
			),
			parts
		});
	}
	return chunks;
}

/**
 * The chunks `--chunks` names, as 0-based indices: `a-b` (both drawn) or one index, of a
 * program with `count` chunks.
 */
export function chunkRange(text: string, count: number): { from: number; to: number } {
	const m = /^(\d+)(?:-(\d+))?$/.exec(text.trim());
	if (!m) throw new Error(`--chunks takes a range of chunk indices like 4-7 or 5, got "${text}".`);
	const from = Number(m[1]);
	const to = Number(m[2] ?? m[1]);
	if (from > to) throw new Error(`--chunks ${text}: the first chunk comes after the last.`);
	if (to >= count)
		throw new Error(
			`--chunks ${text}: the program has ${count} chunk${count === 1 ? '' : 's'} (0–${count - 1}).`
		);
	return { from, to };
}

/**
 * What keys make of program frames `[from, to)`, as runs of equal states: per keyed property,
 * the value held before the first key or after the last, the one value two equal keys mix to,
 * or the two keys around the frame and the frame itself. Equal states draw equal values (the
 * same as `createTrack` interpolates), so keys moved elsewhere leave the states of these frames
 * alone.
 */
export function keyStates(keys: readonly ResolvedKey[], from: number, to: number): unknown[] {
	const tracks = new Map<string, { frame: number; value: unknown; ease: string; mix: string }[]>();
	const add = (name: string, k: ResolvedKey, value: unknown) => {
		if (value === undefined) return;
		if (!tracks.has(name)) tracks.set(name, []);
		tracks.get(name)!.push({ frame: k.frame, value, ease: k.ease, mix: k.mix });
	};
	for (const k of keys) {
		const { props, ...placement } = k.values as Record<string, unknown> & {
			props?: Record<string, unknown>;
		};
		for (const [name, value] of Object.entries(placement)) add(name, k, value);
		for (const [name, value] of Object.entries(props ?? {})) add(`props.${name}`, k, value);
	}
	const names = [...tracks.keys()].sort();
	for (const name of names) tracks.get(name)!.sort((a, b) => a.frame - b.frame);
	const state = (f: number) =>
		names.map((name) => {
			const own = tracks.get(name)!;
			if (f < own[0].frame) return [name, 'hold', own[0].value];
			let i = own.length - 1;
			while (own[i].frame > f) i--;
			if (i === own.length - 1) return [name, 'hold', own[i].value];
			const [a, b] = [own[i], own[i + 1]];
			if (same(a.value, b.value)) return [name, 'mix', a.value, b.mix];
			return [name, 'between', a.frame, a.value, b.frame, b.value, b.ease, b.mix, f];
		});
	const runs: [number, string][] = [];
	for (let f = from; f < to; f++) {
		const s = JSON.stringify(state(f));
		const last = runs[runs.length - 1];
		if (last && last[1] === s) last[0]++;
		else runs.push([1, s]);
	}
	return runs;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
