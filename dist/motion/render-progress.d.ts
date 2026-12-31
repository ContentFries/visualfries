/** Told while a program is drawn: frames done, those found in the cache included, of all. */
export type OnFrames = (drawn: number, total: number) => void;
/** Counts the frames of one render as its pages hand them to the encoders. */
export declare function frameCounter(total: number, onFrames?: OnFrames): {
    /** Drawing starts, or starts again, with `left` frames to draw. */
    start(left: number): void;
    frame(): void;
};
export type FrameCounter = ReturnType<typeof frameCounter>;
/**
 * `--progress`: a line `progress: 312/2072 frames` at most every `everyMs`, and always one when
 * drawing starts and one with the last frame.
 */
export declare function progressLines(log: (line: string) => void, { everyMs, now }?: {
    everyMs?: number | undefined;
    now?: (() => number) | undefined;
}): OnFrames;
