import { footageAt, mergeRanges, type FootageMap, type FrameRange } from './footage-map.js';
import type { ResolvedProgram } from './program.js';
import { clipShowRange, stagedShots } from './segments.js';
import { awayMovesDuring } from './shots/index.js';
import { smoothReach } from './matte-use.js';

type Span = { startFrame: number; frames: number };
const endOf = (s: Span) => s.startFrame + s.frames;

/**
 * The shots whose layout frames of `span` are laid out with: those on screen in it, the shot
 * each of them morphs from while the span is inside that morph (past it the shot before decides
 * nothing, see `shotAt`), and both shots of every shot transition whose window touches the span.
 */
function decidingShots(
	shots: ResolvedProgram['shots'],
	transitions: ResolvedProgram['transitions'],
	span: Span
) {
	const touches = (s: Span) => s.startFrame < endOf(span) && span.startFrame < endOf(s);
	const named = new Set(
		transitions.filter((t) => t.kind === 'shot' && touches(t)).flatMap((t) => [t.owner, t.outgoing])
	);
	return shots.filter((s, i) => {
		const next = shots[i + 1];
		const morphedFrom =
			!!next &&
			next.startFrame === endOf(s) &&
			touches({ startFrame: next.startFrame, frames: next.morphFrames });
		return touches(s) || morphedFrom || named.has(s.id);
	});
}

/**
 * The source frames that drawing program frames `spans` reads, per source, as sorted ranges:
 * what a machine that draws only some chunks of a program must extract to draw them as a render
 * of the whole program does. Pure.
 *
 * Besides the frames the spans show, a frame reads:
 * - the transition windows it is in, with the frame before each (a clip holds its last or first
 *   frame through a window);
 * - every shot of `whole` that decides its layout, whole: a shot framed by the head frames the
 *   one head size it measures over all of its frames (`shotHead`; see `wholeShotMeasures`);
 * - every clip of `whole` it shows, whole: a block that reads the subject may read it at any
 *   frame of its clip (a piece frozen at the clip's start, `clip.subject(name, 0)`; see
 *   `subjectClips`);
 * - the subject around each of those source frames, twice as far as its measures reach
 *   (`smoothReach`): a measure reads up to one reach away, and a read that falls between two
 *   ranges of the whole program holds the edge of the nearer one (`sourceSubjectBox`), which is
 *   then at most one more reach away;
 * - a footage's `margins` around the frames a clip of `offset` is on screen in, for a block's
 *   `offset` (a frame outside them is an error of the page, also where the whole program extracts
 *   it for another moment: `drawChunks` then draws from the whole program's ranges);
 * - where an away move decides its side (`AwayLook`).
 *
 * The caller keeps only what the whole program extracts too (`intersectRanges`): a frame the
 * whole program does not have must be missing here as well, or the two would measure apart.
 */
export function drawnFootage(
	program: Pick<ResolvedProgram, 'fps' | 'shots' | 'clips' | 'transitions'>,
	map: FootageMap,
	spans: Span[],
	/** Ids of the shots and clips read over their whole length. */
	whole: Set<string>,
	margins: Record<string, number> = {},
	/** Ids of the clips whose block may read footage at an offset; every clip when omitted. */
	offset: Set<string> = new Set(program.clips.map((c) => c.id))
): Record<string, FrameRange[]> {
	const reach = 2 * smoothReach(program);
	/** Program frames read, and whether a clip of `offset` is on screen there. */
	const frames = new Map<number, boolean>();
	const found: Record<string, FrameRange[]> = {};
	const show = (from: number, to: number) => {
		for (let f = Math.max(0, from); f < Math.min(map.frames, to); f++)
			if (!frames.has(f)) frames.set(f, false);
	};
	for (const span of spans) {
		const windows = program.transitions.filter(
			(t) => t.startFrame < endOf(span) && endOf(t) > span.startFrame
		);
		const from = Math.min(span.startFrame, ...windows.map((t) => t.startFrame - 1));
		const to = Math.max(endOf(span), ...windows.map(endOf));
		show(from, to);
		const here = { startFrame: from, frames: to - from };
		for (const shot of decidingShots(program.shots, program.transitions, here))
			if (whole.has(shot.id)) show(shot.startFrame, endOf(shot));
		for (const shot of stagedShots(program.shots, program.transitions, here))
			for (const { look } of awayMovesDuring(shot.away, here))
				if (look) (found[look.source] ??= []).push({ first: look.first, last: look.last });
		for (const clip of program.clips) {
			const on = clipShowRange(clip, program.transitions);
			if (whole.has(clip.id) && on.from < to && on.until > from) show(on.from, on.until);
		}
	}
	for (const clip of program.clips) {
		if (!offset.has(clip.id)) continue;
		const on = clipShowRange(clip, program.transitions);
		for (let f = on.from; f < on.until; f++) if (frames.has(f)) frames.set(f, true);
	}
	for (const [f, offsets] of frames)
		for (const v of footageAt(map, f)) {
			const around = offsets ? Math.max(reach, margins[v.source] ?? 0) : reach;
			(found[v.source] ??= []).push({ first: v.frame - around, last: v.frame + around });
		}
	return mergeRanges(found);
}

/**
 * Whether a chunk's extracted `range` needs the matte: the program reads the matte in it
 * (`reads`, see `matteReads`), or within `near` frames of an end of it that is an end of a range
 * of the whole program (`whole`). A matte read between two such ranges holds the edge of the
 * nearer one (`sourceSubjectBox`), up to one reach of the subject's measures away; an end where
 * the chunk only stops extracting has the program's range going on, so nothing holds it.
 */
export function readsMatteNear(
	range: FrameRange,
	whole: FrameRange[],
	reads: FrameRange[],
	near: number
): boolean {
	const first = whole.some((w) => w.first === range.first) ? range.first - near : range.first;
	const last = whole.some((w) => w.last === range.last) ? range.last + near : range.last;
	return reads.some((r) => r.first <= last && first <= r.last);
}
