import { type CaptureFormat, type LoadedMotionProject } from './node.js';
import { type ProgramChunk } from './chunks.js';
import { type MixReport, type StemName } from './audio.js';
import { type OnFrames } from './render-progress.js';
/** ffmpeg's input options for the frames pages hand over (`size`: of the program's format). */
export declare function frameInput(capture: CaptureFormat, [w, h]: [number, number], fps: number): string[];
/**
 * The chunk encode for frames captured as `capture`. ffmpeg decodes a JPEG as full-range YUV
 * tagged BT.601, so its frames take a second matrix conversion on the way to BT.709: accurate
 * rounding keeps them as close to the source as PNG frames. YUV frames are converted already.
 */
export declare function chunkEncode(capture: CaptureFormat): string[];
/** A chunk of the grid as the render drew or found it. */
export type RenderedChunk = {
    id: string;
    startFrame: number;
    frames: number;
    hash: string;
    /** The parts of segments it is drawn from, in order: each on a page of its segment. */
    parts: ProgramChunk['parts'];
    /** The encoded chunk in the cache. */
    file: string;
    /** True when the chunk came from an earlier render. */
    cached: boolean;
    /** Seconds spent drawing and encoding it (0 when cached). */
    seconds: number;
};
export type RenderedProgram = {
    file: string;
    /** The resolved program saved beside the video (`<name>.program.json`). */
    program: string;
    format: string;
    fps: number;
    frames: number;
    /** `mixed`: speech, effects and music, normalised; `silent`: the program has no sound. */
    audio: 'mixed' | 'silent';
    /** Levels and loudness of the mix; null when silent. */
    mix: MixReport | null;
    /** With `stems`: the WAV file of each stem beside the video. */
    stems: Record<StemName, string> | null;
    mode: string;
    /** Every chunk of the program, in order. */
    chunks: RenderedChunk[];
    /** Seconds for the whole render, and for the final join alone. */
    seconds: number;
    encodeSeconds: number;
};
export type ProgramRenderOptions = {
    /**
     * A `.mp4` file, or a directory that gets `<project name>[.<format>].mp4`
     * (`<project name>.<excerpt>[.<format>].mp4` for an excerpt).
     */
    output: string;
    /** `WIDTHxHEIGHT`; the project size (an excerpt's own format) when omitted. */
    format?: string;
    /** An excerpt's id: that range of the program, sliced from the whole (see `excerpt.ts`). */
    excerpt?: string;
    jobs?: number;
    /** Seconds of a chunk; the project's `chunkSeconds` (15 by default) when omitted. */
    chunkSeconds?: number;
    invalidate?: string;
    /**
     * How pages hand frames to the encoder: `png` (lossless, the default), `raw` (the same pixels
     * uncompressed: the same video, faster), `yuv` (converted to the video's YUV by the page:
     * the fastest, the same to the eye) or `jpeg` (the frames are then compressed twice). The
     * chunks of `yuv` and `jpeg` have hashes of their own; see `CaptureFormat`.
     */
    capture?: CaptureFormat;
    /** Draw every segment again, replacing what the cache holds. */
    fresh?: boolean;
    /**
     * Also write the stems beside the video (`<name>.speech.wav`, `.sfx.wav`, `.music.wav`):
     * 48 kHz 32-bit float, with the master gain and limiter applied, so they add up to the mix
     * before encoding (within about 1e-5). Without it, stems of that name are removed.
     */
    stems?: boolean;
    /**
     * How pages share the work: `auto` (whole parts of chunks per page when there are at least
     * as many parts to draw as jobs, none much longer than its share), or always `segments`
     * (whole parts) or always `frames`. For measurements.
     */
    schedule?: 'auto' | 'segments' | 'frames';
    onProgress?: (msg: string) => void;
    /** Called when drawing starts and after every frame, of any page, that is drawn. */
    onFrames?: OnFrames;
};
/** What `render --chunks` takes: the options of a render that decide a chunk and how it is drawn. */
export type ProgramChunksOptions = Omit<ProgramRenderOptions, 'output' | 'stems'> & {
    /** The chunks to draw, 0-based: `4-7` or `5`; every chunk when omitted. */
    chunks?: string;
    /** Name the chunks and their files; draw nothing, and write no cache folder or program file. */
    dryRun?: boolean;
};
/** What `render --sound` takes: the options of a render that decide the sound. */
export type ProgramSoundRenderOptions = Pick<ProgramRenderOptions, 'format' | 'excerpt' | 'fresh' | 'onProgress'>;
export type RenderedProgramSound = {
    /** The encoded sound in the cache (`.visualfries/segments/`); null for a silent program. */
    file: string | null;
    audio: 'mixed' | 'silent';
    /** Levels and loudness of the mix; null when silent. */
    mix: MixReport | null;
    /** True when the sound came from an earlier run. */
    cached: boolean;
    seconds: number;
};
export type RenderedProgramChunks = {
    format: string;
    fps: number;
    frames: number;
    /** Chunks of the whole program: `--chunks` takes indices 0 to `chunkCount - 1`. */
    chunkCount: number;
    /** The cache directory the chunk files are in (`.visualfries/segments/`). */
    segments: string;
    mode: string;
    /**
     * The chunks asked for, in order. `index` is what `--chunks` takes (0-based); `id` is the
     * chunk's name in the progress lines and in `<name>.program.json` (`chunk1` is index 0).
     * `cached` is false for the ones this run drew.
     */
    chunks: (Omit<RenderedChunk, 'parts'> & {
        index: number;
    })[];
    seconds: number;
};
/**
 * `render --chunks`: draws and encodes only some chunks of the program into the cache. No
 * sound, no join, no pruning: the machine that has every chunk file renders the video.
 */
export declare function renderProgramChunks(loaded: LoadedMotionProject, opts: ProgramChunksOptions): Promise<RenderedProgramChunks>;
/**
 * `render --sound`: mixes and encodes only the program's sound into the cache, where the render
 * that joins the video finds it. It draws nothing, so it can run while `render --chunks` does.
 */
export declare function renderProgramSound(loaded: LoadedMotionProject, opts?: ProgramSoundRenderOptions): Promise<RenderedProgramSound>;
/** Renders the program of a project with `cuts` or `shots` into one video. */
export declare function renderProgramVideo(loaded: LoadedMotionProject, opts: ProgramRenderOptions): Promise<RenderedProgram>;
