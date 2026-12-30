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
export declare function drawnFootage(program: Pick<ResolvedProgram, 'fps' | 'shots' | 'clips' | 'transitions'>, map: FootageMap, spans: Span[], 
/** Ids of the shots and clips read over their whole length. */
whole: Set<string>, margins?: Record<string, number>, 
/** Ids of the clips whose block may read footage at an offset; every clip when omitted. */
offset?: Set<string>): Record<string, FrameRange[]>;
/**
 * Whether a chunk's extracted `range` needs the matte: the program reads the matte in it
 * (`reads`, see `matteReads`), or within `near` frames of an end of it that is an end of a range
 * of the whole program (`whole`). A matte read between two such ranges holds the edge of the
 * nearer one (`sourceSubjectBox`), up to one reach of the subject's measures away; an end where
 * the chunk only stops extracting has the program's range going on, so nothing holds it.
 */
export declare function readsMatteNear(range: FrameRange, whole: FrameRange[], reads: FrameRange[], near: number): boolean;
export {};
