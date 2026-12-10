import { type FootageMap, type FrameRange } from './footage-map.js';
import type { ResolvedProgram } from './program.js';
type Span = {
    startFrame: number;
    frames: number;
};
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
export declare function drawnFootage(program: Pick<ResolvedProgram, 'fps' | 'shots' | 'clips' | 'transitions'>, map: FootageMap, spans: Span[], 
/** Ids of the shots and clips read over their whole length. */
whole: Set<string>, margins?: Record<string, number>): Record<string, FrameRange[]>;
export {};
