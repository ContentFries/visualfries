import { type Scene } from '../schemas/scene/index.js';
export type TimeRange = {
    start: number;
    end: number;
};
export type EffectiveRenderRange = {
    fromFrame: number;
    toFrame: number;
    startSec: number;
    endSec: number;
};
export type EffectiveRenderRangesResult = {
    ranges: EffectiveRenderRange[];
    trimAppliedInRanges: boolean;
};
export declare const normalizeAndFilterRanges: (ranges: TimeRange[], boundary: TimeRange) => TimeRange[];
export declare const mergeOverlappingRanges: (ranges: TimeRange[]) => TimeRange[];
export declare const invertRemovedRanges: (removedRanges: TimeRange[], boundary: TimeRange) => TimeRange[];
/** The first frame whose time is not before `time`: the page shows that time on it, unmoved. */
export declare const firstFrameAtOrAfter: (time: number, fps: number) => number;
/**
 * The frames of a render, split around the trim zones. This is the one timeline of a render:
 * the picture is these frames and the sound is cut to the same frames
 * (`audioRangesForRenderRanges`), so the two cannot drift apart however many cuts there are.
 * A trim zone removes the frames whose time lies inside it, so one shorter than a frame removes
 * at most one frame and never renders one twice.
 */
export declare function resolveEffectiveRenderRanges(input: {
    scene: Scene | unknown;
    fromFrame: number;
    toFrame: number;
    fps?: number;
}): EffectiveRenderRangesResult;
/** The sound of each render range: exactly the time of its frames. */
export declare const audioRangesForRenderRanges: (ranges: EffectiveRenderRange[]) => TimeRange[];
/**
 * The frames a whole-scene render covers when the caller names none: the play range
 * (`settings.startAt` to `settings.endAt`). The first one is the frame of the in-point, which
 * the runtime shows from the in-point on; the last one is the last frame before the out-point.
 */
export declare function playRangeFrames(scene: Scene | unknown, fps: number): {
    fromFrame: number;
    toFrame: number;
};
