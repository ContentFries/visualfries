import { type FrameRange } from './footage-map.js';
import { type MattePlanOptions } from './matte-use.js';
import { type LoadedMotionProject } from './node.js';
import { type ResolvedProgram } from './program.js';
import { type RangeMatteOptions } from './matte.js';
/** Whether a block draws or measures the subject (see `SUBJECT_USE` and `blockUses`). */
export declare const blockReadsSubject: (dir: string, block: string) => Promise<boolean>;
/**
 * The clips of a program that read the subject (their block does, or their props name it), by
 * id. Such a clip may read the footage at any of its frames, not only the one it draws: a piece
 * frozen at the clip's start (`<Subject freeze>`), the head where the clip began
 * (`clip.subject(name, 0)`).
 */
export declare function subjectClips(dir: string, program: Pick<ResolvedProgram, 'clips'>): Promise<string[]>;
/**
 * The clips of a program that may draw footage away from the frame on screen (see
 * `FOOTAGE_USE`), by id: only around them does a chunk render keep a footage's margin.
 */
export declare function offsetClips(dir: string, program: Pick<ResolvedProgram, 'clips'>): Promise<string[]>;
/** Whether a block of a program reads the extracted ranges themselves (see `RANGES_USE`). */
export declare function readsRanges(dir: string, program: Pick<ResolvedProgram, 'clips'>): Promise<boolean>;
/** What else a render draws that reads the matte: an inserts export's handles. */
type ReadsExtra = {
    /** Frames of handle around each insert (`render --export inserts --handles`). */
    handles?: number;
};
/**
 * Source frames a program reads each matte at (see `matteReads`), by footage name: outside them
 * a render draws the same with or without the matte.
 */
export declare function programReads(loaded: LoadedMotionProject, program: ResolvedProgram, extra?: ReadsExtra): Promise<Record<string, FrameRange[]>>;
/** One footage with a matte: its files and its frame count and rate. */
type MattedFootage = {
    name: string;
    src: string;
    matte: string;
    frames: number;
    fps: number;
    duration: number;
};
export type FootageMattePlan = MattedFootage & {
    /** Frames of the footage (its own rate) the programs read the matte at. */
    reads: FrameRange[];
    /** Frames to matte: the reads widened, out of words, joined (see `planMatteRanges`). */
    ranges: FrameRange[];
};
/**
 * What `visualfries matte <project>` mattes of each footage with a matte: the frames the program
 * reads it at, in the project's frame size, in each excerpt and in each of `formats` (frame sizes
 * `render --format` draws, with each excerpt in them too), with the handles of an inserts export
 * (`handles`, default 10 frames), widened by a margin, moved out of words and joined. A project
 * without cuts or shots (inserts mode) reads every frame.
 */
export declare function projectMattePlan(loaded: LoadedMotionProject, opts?: {
    formats?: string[];
} & ReadsExtra & Pick<MattePlanOptions, 'margin' | 'gap'>): Promise<FootageMattePlan[]>;
/**
 * Throws when `program` reads a partial matte (one `visualfries matte <project>` made) at a
 * frame it does not cover, where it is black: the program changed since. Mattes without a
 * ranges file cover the whole footage and pass. `format` and `handles` (an inserts export's)
 * say how the program is drawn, for the reads and for the command the error suggests.
 */
export declare function assertMatteCovers(loaded: LoadedMotionProject, program: ResolvedProgram, opts?: {
    format?: string;
} & ReadsExtra): Promise<void>;
/**
 * Throws when a project without cuts or shots (inserts mode, every footage frame can be drawn)
 * has a partial matte that does not cover its whole footage.
 */
export declare function assertClipsMatteCovers(loaded: LoadedMotionProject): Promise<void>;
export type ProjectMatteReport = {
    footage: string;
    matte: string;
    /** Frames of the footage, the frames the matte covers, and those matted in this run. */
    frames: number;
    covered: number;
    matted: number;
    ranges: FrameRange[];
    fps: number;
    seconds: number;
    /** Seconds a matte of every frame would take at this run's pace; null when nothing was matted. */
    fullSeconds: number | null;
    written: boolean;
};
type RunOptions = Omit<RangeMatteOptions, 'output' | 'ranges' | 'cacheDir'> & {
    /** Matte what the program reads also over a full matte made before (no ranges file). */
    force?: boolean;
};
/**
 * `visualfries matte <project>`: for each footage with a `matte`, mattes only the frames the
 * program reads it at (see `projectMattePlan`), plus what an earlier run covered, into one
 * full-length matte at that path, black elsewhere, with its ranges file. Blocks matted before
 * are reused from `.visualfries/matte/<footage>/`. A footage whose matte the program never reads
 * gets a black matte when it has none, and an existing matte is left as it is. A full matte made
 * before (no ranges file, every frame) covers everything and is left alone unless `force`. `loaded` keeps
 * the hashes of the mattes it was loaded with: load the project again before drawing with it.
 */
export declare function matteProject(loaded: LoadedMotionProject, opts: RunOptions & {
    formats?: string[];
} & ReadsExtra): Promise<ProjectMatteReport[]>;
/** What `matteProject` did, one line per footage for the terminal. */
export declare function matteReportLines(reports: ProjectMatteReport[]): string[];
/**
 * `--ranges` of `visualfries matte <video>`: seconds as `from-to` pairs separated by commas
 * ("12.5-20,31-40.2"), as sorted, joined frame ranges of a video at `fps` with `total` frames.
 */
export declare function parseRangesFlag(text: string, fps: number, total: number): FrameRange[];
export {};
