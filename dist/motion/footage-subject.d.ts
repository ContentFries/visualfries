/** Frames composed together when a page asks for one that is missing. */
export declare const SUBJECT_BLOCK = 25;
/** The frame number and range folder of a `<folder>/subject/NNNNNN.png` path, or null. */
export declare function subjectRequest(file: string): {
    folder: string;
    frame: number;
} | null;
/** The first frame of the block `frame` belongs to, not before the range's `first`. */
export declare function blockStart(frame: number, first: number, block?: number): number;
export declare const padFrame: (n: number) => string;
/** ffmpeg arguments that compose `count` cut-outs from `start` into `out` (an image pattern). */
export declare function composeArgs(folder: string, start: number, count: number, out: string): string[];
type Run = (args: string[]) => Promise<void>;
/** How long a failed block answers with its error before it is tried again (disk freed, …). */
export declare const RETRY_FAILED_MS = 30000;
/**
 * Where cut-outs of a range that cannot be written go: a folder of this process only (mkdtemp:
 * unpredictable, mode 0700), one subfolder per range, removed when the process exits.
 */
export declare function fallbackSubjectDir(folder: string): string;
/**
 * The file of `<folder>/subject/<frame>.png`, composing its block from the plates and masks when
 * the range has masks: in the range's own `subject/`, or in a temp folder when the cache cannot be
 * written. Returns null when the frame cannot be made (no masks: an older range, or no matte;
 * outside the range; links). Concurrent asks for one block share one run; a failed run throws
 * its error, then and on asks for the block in the next RETRY_FAILED_MS.
 */
export declare function ensureSubjectFrame(folder: string, frame: number, run: Run): Promise<string | null>;
export {};
