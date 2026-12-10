import { footageAt, mergeRanges, type FootageMap, type FrameRange } from './footage-map.js';
import type { ResolvedProgram } from './program.js';
import { clipShowRange, stagedShots } from './segments.js';
import { awayMovesDuring } from './shots/index.js';
import { SUBJECT_SMOOTH } from './shots/layout.js';

type Span = { startFrame: number; frames: number };
const endOf = (s: Span) => s.startFrame + s.frames;

/**
 * The source frames that drawing program frames `spans` reads, per source, as sorted ranges:
 * what a machine that draws only some chunks of a program must extract to draw them as a render
 * of the whole program does. Pure.
 *
 * Besides the frames the spans show, a frame reads:
 * - the transition windows it is in, with the frame before each (a clip holds its last or first
 *   frame through a window);
 * - every shot of `whole` that decides its layout, whole: a shot framed by the head frames the
 *   one head size it measures over all of its frames (`shotHead`; see `wholeShotReads`);
 * - every clip of `whole` it shows, whole: a block that reads the subject may read it at any
 *   frame of its clip (a piece frozen at the clip's start, `clip.subject(name, 0)`; see
 *   `subjectClips`);
 * - the subject around each of those source frames: the smoothing window, taken four times over.
 *   How high the head gets smooths twice (`headTopOf`), and a frame just past an extracted range
 *   holds the range's edge, which must be the edge the whole program's range has;
 * - a footage's `margins` around them, for a block's `offset`;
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
	margins: Record<string, number> = {}
): Record<string, FrameRange[]> {
	const reach = 4 * Math.round(SUBJECT_SMOOTH * program.fps);
	const frames = new Set<number>();
	const found: Record<string, FrameRange[]> = {};
	const show = (from: number, to: number) => {
		for (let f = Math.max(0, from); f < Math.min(map.frames, to); f++) frames.add(f);
	};
	for (const span of spans) {
		const windows = program.transitions.filter(
			(t) => t.startFrame < endOf(span) && endOf(t) > span.startFrame
		);
		const from = Math.min(span.startFrame, ...windows.map((t) => t.startFrame - 1));
		const to = Math.max(endOf(span), ...windows.map(endOf));
		show(from, to);
		const here = { startFrame: from, frames: to - from };
		for (const shot of stagedShots(program.shots, program.transitions, here)) {
			if (whole.has(shot.id)) show(shot.startFrame, endOf(shot));
			for (const { look } of awayMovesDuring(shot.away, here))
				if (look) (found[look.source] ??= []).push({ first: look.first, last: look.last });
		}
		for (const clip of program.clips) {
			const on = clipShowRange(clip, program.transitions);
			if (whole.has(clip.id) && on.from < to && on.until > from) show(on.from, on.until);
		}
	}
	for (const f of frames)
		for (const v of footageAt(map, f)) {
			const around = Math.max(reach, margins[v.source] ?? 0);
			(found[v.source] ??= []).push({ first: v.frame - around, last: v.frame + around });
		}
	return mergeRanges(found);
}
