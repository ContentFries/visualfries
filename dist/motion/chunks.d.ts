import type { ResolvedKey } from './program.js';
/**
 * Chunks: the pieces of the program a render draws, encodes and caches on their own. The
 * program is cut into chunks of equal length, each boundary moved to a shot start near it (see
 * `chunkStarts`), whatever its segments (the ranges one page draws): a chunk holds the parts of
 * every segment inside it, each hashed by what its page sets up for the segment and by the key
 * states of the frames it draws. An edit draws and encodes again only the chunks it changes; the
 * video is the chunks joined as they are.
 */
type Span = {
    startFrame: number;
    frames: number;
};
/**
 * Seconds of a chunk at most (before a boundary moves to a shot start) unless the project
 * (`chunkSeconds`) or the render says otherwise: short enough that a small fix draws little
 * again, long enough that each chunk's first frame, a keyframe of the encoded video, costs little.
 */
export declare const CHUNK_SECONDS = 15;
/** Frames of a chunk of `seconds` at `fps`. */
export declare const chunkFrames: (fps: number, seconds?: number) => number;
/**
 * The first frame of each chunk of a program of `frames` frames. The program is cut into the
 * fewest chunks of `seconds` or less, all the same length (to a frame), so machines that draw
 * one chunk each finish together and no short chunk is left at the end. Each boundary then moves
 * to the nearest of `shotStarts` within `CHUNK_SNAP` of the chunk length, when there is one.
 */
export declare function chunkStarts(frames: number, fps: number, seconds?: number, shotStarts?: readonly number[]): number[];
/** The parts of `span` (a segment): cut at every chunk start inside it. */
export declare function chunkSpans(span: Span, starts: readonly number[]): Span[];
/** A part of a segment: the frames of one segment inside one chunk. */
export type SegmentPart = Span & {
    id: string;
    hash: string;
};
/** A chunk and the segment parts it is drawn from, in program order. */
export type ProgramChunk = Span & {
    id: string;
    /** Covers the chunk's frames and the hash of every part: it changes when one of them does. */
    hash: string;
    parts: (SegmentPart & {
        segment: string;
    })[];
};
/**
 * The chunks of a program of `frames` frames that start at `starts`, from the parts of its
 * segments (see `chunkSpans` with the same starts).
 */
export declare function programChunks(segments: readonly {
    id: string;
    parts: readonly SegmentPart[];
}[], frames: number, starts: readonly number[]): ProgramChunk[];
/**
 * The chunks `--chunks` names, as 0-based indices: `a-b` (both drawn) or one index, of a
 * program with `count` chunks.
 */
export declare function chunkRange(text: string, count: number): {
    from: number;
    to: number;
};
/**
 * What keys make of program frames `[from, to)`, as runs of equal states: per keyed property,
 * the value held before the first key or after the last, the one value two equal keys mix to,
 * or the two keys around the frame and the frame itself. Equal states draw equal values (the
 * same as `createTrack` interpolates), so keys moved elsewhere leave the states of these frames
 * alone.
 */
export declare function keyStates(keys: readonly ResolvedKey[], from: number, to: number): unknown[];
export {};
