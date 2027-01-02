import { type CoverSample } from './flash-frames.js';
import { type MotionFont, type MotionMusic, type MotionProject } from './project.js';
import { type ResolvedBrand } from './brand.js';
import { type ResolvedStyle } from './style.js';
import { type MotionWord } from './transcript.js';
import { type CutList, type ProgramInputs } from './cutlist.js';
import { type ResolvedProgram } from './program.js';
import { type ResolvedClip, type ResolvedProject } from './resolve.js';
import { type CleanSpec } from './clean-node.js';
import { type BarRow, type BeatsFile, type MusicBeats } from './beat-grid.js';
import { type MusicTrack, type PlacedMusic } from './music.js';
import { type FootageMap, type FrameRange } from './footage-map.js';
import type { FootageFrames, SubjectBox } from './resolve.js';
import type { StageSegment } from './segments.js';
import { type SourceColour } from './source-colour.js';
import { type ShippedProbes } from './probe-cache.js';
/** `.<clip>.partial-<pid>.mp4|mov`: a clip's encode before it replaces the file. */
export declare const PARTIAL_CLIP: RegExp;
/** The URL a page reads the file at `abs` from (`openStagePage` serves it). */
export declare const originUrl: (abs: string) => string;
export type LoadedMotionProject = {
    file: string;
    dir: string;
    project: MotionProject;
    /** Program-time words the clips resolve against (the program transcript in program mode). */
    words: MotionWord[] | null;
    /** Short hash of the transcript's words and times; changes with every re-take. */
    transcriptHash: string | null;
    /** The project's music items with their beats (corrected and placed in the program). */
    music: LoadedMusic[];
    /**
     * Short hash of every beats file and its corrections (`from`, `until`, `shift`, `downbeat`,
     * `tempo`); null without music beats. Beat-anchored clips move when it changes.
     */
    musicHash: string | null;
    brand: LoadedBrand;
    style: LoadedStyle;
    resolved: ResolvedProject;
    /**
     * What the program resolves from: the project-level transcript, transcripts of single footage
     * sources (`footage.<name>.transcript`, source time) and, in program mode only, the probed
     * footage files whose lengths the cut list needs.
     */
    inputs: ProgramInputs;
    /**
     * Short hashes: project file, transcripts by source, footage picture files (video and matte,
     * size and time; the sound is mixed fresh on every render).
     */
    hashes: {
        project: string;
        transcript: string | null;
        transcripts: Record<string, string>;
        sources: Record<string, string>;
    };
    /** The probes shipped beside the project, for its URL footage (see `probeFileOf`). */
    probes: ShippedProbes;
    cutList: CutList;
};
export type LoadedMusic = {
    music: MotionMusic;
    /** Absolute path of the beats file; null when the item has none. */
    beatsFile: string | null;
    analysis: BeatsFile | null;
    /** SHA-256 of the beats file as read; null when the item has none. */
    beatsHash: string | null;
    /** Its corrected beats in seconds of the music file; null without a beats file. */
    track: MusicTrack | null;
    /** Where the music sits in the program; null when its anchors failed (see the diagnostics). */
    placed: PlacedMusic | null;
    /** Its beats placed in the program; null without a beats file or a place. */
    beats: MusicBeats | null;
    /** Bars in program seconds, for the `check` grid. */
    bars: BarRow[];
};
export type LoadedBrand = {
    resolved: ResolvedBrand;
    /** Short hash of the brand's values and the contents of its font and logo files; null without a brand. */
    hash: string | null;
    /** The brand file, null for an inline brand or none. */
    file: string | null;
    /** Font faces to load, with absolute paths. */
    fonts: MotionFont[];
    /** Absolute paths of every file the brand references (fonts, logos), served to the page. */
    assets: string[];
};
export type LoadedStyle = {
    resolved: ResolvedStyle;
    /** Short hash of the layered style; null without a style. */
    hash: string | null;
};
/** Read and resolve the project's brand: a file next to the project or an inline object. */
export declare function loadBrand(project: MotionProject, dir: string): Promise<LoadedBrand>;
/** Resolve the project's style through its `extends` chain (built-ins, style files, inline). */
export declare function loadStyle(project: MotionProject, dir: string): LoadedStyle;
/** `transcript` overrides the project's transcript (e.g. a re-recorded voiceover); relative to cwd. */
export declare function loadMotionProject(file: string, opts?: {
    transcript?: string;
    /**
     * Measure the speech at every audio edit point (see `measureSpeechEdges`), so the warnings
     * about words cut by an edit point trust the sound. `program`, `check` and `render` do.
     */
    editPoints?: boolean;
}): Promise<LoadedMotionProject>;
/**
 * The bar grid of each music item with beats, as text for `check`: one line per bar with its
 * program time, tempo, energy and first beats. A BPM column at twice (or half) the tempo you
 * hear means the analyzer chose the wrong level: set `"tempo": "half"` (or `"double"`).
 */
export declare function describeMusicGrid(loaded: LoadedMotionProject): string;
/**
 * The files every entry of a build reads, by entry (absolute paths): what each entry imports,
 * followed through the metafile. Inputs that are not files (`ns:…`) are left out. Pure.
 */
export declare function entryInputs(metafile: {
    inputs: Record<string, {
        imports: {
            path: string;
        }[];
    }>;
    outputs: Record<string, {
        entryPoint?: string;
    }>;
}, dir: string): Map<string, string[]>;
/**
 * The resolved program for one format (see `resolveProgram`), with the hashes of the files
 * behind it; with `excerpt`, that excerpt's program. `write` also saves it as
 * `.visualfries/program/<format>.json` (`<excerpt>.<format>.json`) next to the project.
 */
export declare function motionProgram(loaded: LoadedMotionProject, opts?: {
    format?: string;
    excerpt?: string;
    chunkSeconds?: number;
    write?: boolean;
}): Promise<{
    program: ResolvedProgram;
    file: string | null;
}>;
/** Throws when a requested clip id does not exist in the project. */
export declare function assertKnownClips(loaded: LoadedMotionProject, clipIds?: string[]): void;
/** Throws on errors of the given clips (all clips when omitted), including clips that failed to resolve. */
export declare function assertNoErrors(loaded: LoadedMotionProject, clipIds?: string[]): void;
/**
 * What the page may read: whole `roots` (the bundle and extracted footage) and single `files`
 * (declared fonts and assets the project CSS points to). Nothing else in the project is served.
 */
export type BundleResult = {
    dir: string;
    html: string;
    roots: string[];
    files: string[];
    /**
     * Extracted footage and, in program mode, the map from program to source frames; `warnings`
     * about frames that could not be made (a clean plate without background); for an excerpt,
     * `heads` and `tops` (see `StageSegment.heads`).
     */
    footage: {
        frames: Record<string, FootageFrames>;
        map: FootageMap | null;
        warnings?: string[];
        heads?: StageSegment['heads'];
        tops?: StageSegment['tops'];
    };
    /** The project's brand; the program stage sets its tokens on the whole stage. */
    brand: ResolvedBrand;
    /**
     * Props of the clips that name project files, by clip id, with each `{ file }` replaced by its
     * served URL. The pages get these; the resolved clips keep the paths.
     */
    props: Record<string, Record<string, unknown>>;
};
export declare function blockFile(dir: string, block: string): string;
/** The package ships .js; tests bundle straight from the TypeScript source. */
export declare const ownModule: (name: string) => string;
/**
 * esbuild with the settings blocks are bundled with: Svelte components and `.svelte.js`
 * modules compiled for the browser, `visualfries/motion` resolved to this package, and other
 * packages found from the importing file as Node finds them (node_modules of the project and
 * the folders above it). Svelte and GSAP are always VisualFries's own copies, also when the
 * project has others installed: the page runs one Svelte runtime and one GSAP.
 */
export declare function bundleOptions(): Promise<{
    esbuild: {
        default: typeof import("esbuild");
        build<T extends import("esbuild").BuildOptions>(options: import("esbuild").SameShape<import("esbuild").BuildOptions, T>): Promise<import("esbuild").BuildResult<T>>;
        context<T extends import("esbuild").BuildOptions>(options: import("esbuild").SameShape<import("esbuild").BuildOptions, T>): Promise<import("esbuild").BuildContext<T>>;
        transform<T extends import("esbuild").TransformOptions>(input: string | Uint8Array, options?: import("esbuild").SameShape<import("esbuild").TransformOptions, T>): Promise<import("esbuild").TransformResult<T>>;
        formatMessages(messages: import("esbuild").PartialMessage[], options: import("esbuild").FormatMessagesOptions): Promise<string[]>;
        analyzeMetafile(metafile: import("esbuild").Metafile | string, options?: import("esbuild").AnalyzeMetafileOptions): Promise<string>;
        buildSync<T extends import("esbuild").BuildOptions>(options: import("esbuild").SameShape<import("esbuild").BuildOptions, T>): import("esbuild").BuildResult<T>;
        transformSync<T extends import("esbuild").TransformOptions>(input: string | Uint8Array, options?: import("esbuild").SameShape<import("esbuild").TransformOptions, T>): import("esbuild").TransformResult<T>;
        formatMessagesSync(messages: import("esbuild").PartialMessage[], options: import("esbuild").FormatMessagesOptions): string[];
        analyzeMetafileSync(metafile: import("esbuild").Metafile | string, options?: import("esbuild").AnalyzeMetafileOptions): string;
        initialize(options: import("esbuild").InitializeOptions): Promise<void>;
        stop(): Promise<void>;
        version: string;
    };
    options: {
        bundle: boolean;
        nodePaths: string[];
        conditions: string[];
        mainFields: string[];
        logLevel: "silent";
        loader: {
            '.png': "dataurl";
            '.jpg': "dataurl";
            '.svg': "text";
        };
        plugins: import("esbuild").Plugin[];
    };
}>;
/**
 * A bundle error that says how to install the packages blocks import but the project lacks
 * (one line per package, naming the files that import it), or null when no package is missing.
 * A package that is installed but has no such file or export, a Node built-in and a `#` import
 * keep esbuild's own message and its notes.
 */
export declare function missingPackages(error: unknown, dir: string, nodePaths: string[]): Error | null;
/** The program frames pages will draw, and whether footage files are extracted for them alone. */
export type DrawnSpans = {
    spans: Spans;
    files: boolean;
};
type Spans = {
    startFrame: number;
    frames: number;
}[];
/**
 * Compile the project's blocks together with the stage runtime into one page. `program` is the
 * program the pages draw when it is not the project's own (another format, an excerpt): its
 * footage map then decides which footage frames are extracted. `only`: the program frames the
 * pages will draw (see `extractFootage`); a list of them alone narrows only footage behind a URL.
 */
export declare function bundleMotionProject(loaded: LoadedMotionProject, clips: ResolvedClip[], program?: ResolvedProgram, only?: DrawnSpans | Spans): Promise<BundleResult>;
/**
 * The blocks `clips` use, each checked to exist: an entry's `import` lines and the `blocks` and
 * `animatable` objects (JavaScript source) that name them.
 */
export declare function blockImports(loaded: LoadedMotionProject, clips: ResolvedClip[]): {
    imports: string[];
    blocks: string;
    animatable: string;
};
/**
 * What a page loads besides its bundle, with every file as its served URL (`originUrl`): the
 * fonts, the props of clips that name files, the project CSS, and `files`, every file named.
 */
export declare function pageAssets(loaded: LoadedMotionProject, clips: ResolvedClip[]): Promise<{
    fonts: {
        family: string;
        url: string;
        weight: string | number | undefined;
        style: "normal" | "italic" | undefined;
    }[];
    files: string[];
    props: Record<string, Record<string, unknown>>;
    css: string;
}>;
export declare function findChromium(): string | undefined;
type RouteLike = {
    request(): {
        url(): string;
    };
    fulfill(response: {
        status: number;
        body?: Buffer | string;
        contentType?: string;
    }): Promise<void>;
};
type PageLike = {
    goto(url: string): Promise<unknown>;
    route(url: string, handler: (route: RouteLike) => unknown): Promise<void>;
    context?(): {
        addCookies(cookies: {
            name: string;
            value: string;
            url: string;
        }[]): Promise<void>;
    };
    evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
    locator(sel: string): {
        screenshot(opts: {
            omitBackground?: boolean;
            type?: 'png' | 'jpeg';
            quality?: number;
        }): Promise<Buffer>;
    };
    on(event: 'pageerror' | 'console' | 'crash' | 'close', fn: (e: any) => void): void;
    close(): Promise<void>;
};
export type BrowserLike = {
    newPage(opts: object): Promise<PageLike>;
    close(): Promise<void>;
};
/**
 * The Chromium binary `launch` starts: the one `findChromium` finds, else Playwright's own
 * build; null without either.
 */
export declare function chromiumExecutable(): Promise<string | null>;
export declare function launch(): Promise<BrowserLike>;
/**
 * How a page hands over a captured frame: PNG (lossless, the default) or JPEG at
 * `JPEG_QUALITY`, which is faster to encode and to move over the DevTools protocol. JPEG is for
 * opaque frames that go straight into a lossy H.264 encode. `raw` is the PNG's pixels as RGBA
 * bytes, posted to the asset server: the encoder gets the same frames without compressing,
 * base64 or the DevTools protocol. `yuv` is posted too, already converted to what the encoder
 * stores (`yuv.ts`): less than half the bytes of `raw`, and chroma averaged by the page instead of
 * ffmpeg. Both need html-in-canvas and a browser from `launch`.
 */
export type CaptureFormat = 'png' | 'jpeg' | 'raw' | 'yuv';
/** Quality of JPEG frame captures (0–1): part of a chunk's hash. */
export declare const JPEG_QUALITY = 0.95;
export type MotionPage = {
    mode: 'html-in-canvas' | 'dom';
    capture(frame: number, format?: CaptureFormat): Promise<Buffer>;
    check(frames: number[]): Promise<{
        errors: {
            frame: number;
            message: string;
        }[];
        warnings: {
            frame: number;
            message: string;
        }[];
        /** Program pages: how much of the footage each clip hides at each frame checked. */
        covers: CoverSample[];
    }>;
    close(): Promise<void>;
};
/** One page with one clip loaded (see `openStagePage`). Exported for tests. */
export declare function openClip(browser: BrowserLike, bundle: Pick<BundleResult, 'html' | 'roots' | 'files'> & Partial<Pick<BundleResult, 'props'>>, clip: ResolvedClip, opts?: {
    invalidate?: string;
    timeout?: number;
}): Promise<MotionPage>;
/** What a page loads: one clip (`load`) or a segment of the program (`loadSegment`). */
export type StageTarget = {
    /** How errors name it: `Clip "intro"`, `Segment "seg2"`. */
    name: string;
    size: [number, number];
    alpha: boolean;
    load: 'load' | 'loadSegment';
    data: unknown;
};
/**
 * One page with a clip or a segment loaded. Every call fails as soon as the page crashes or
 * stops answering: Playwright leaves a call to a crashed page pending forever, so without this a
 * renderer crash would hang `render` instead of failing it.
 */
export declare function openStagePage(browser: BrowserLike, bundle: Pick<BundleResult, 'html' | 'roots' | 'files'> & Partial<Pick<BundleResult, 'props'>>, target: StageTarget, opts?: {
    invalidate?: string;
    timeout?: number;
}): Promise<MotionPage>;
export type VideoInfo = {
    width: number;
    height: number;
    fps: number;
    frames: number;
    /** Seconds from the first frame to the end of the last one. */
    duration: number;
    /** False when the frame intervals are not all equal (variable frame rate, dropped frames). */
    constant: boolean;
    /**
     * An input seek reaches any frame: a constant rate in an indexed MP4 or MOV whose file starts
     * at zero, so its kept timestamps (`-copyts`) are the ones a decode from the start sees.
     * MPEG-TS seeks by bytes and misses by many frames. A source under one frame a second is not
     * seeked: the frame showing at a range's start can lie before the seek's lead.
     */
    seekable: boolean;
    /** Seconds from the file's start to the first frame (the sound often starts first). */
    start: number;
    /** The colour tags of the stream; not in probes older versions made. */
    colour?: SourceColour;
};
/** What `frameWindow` needs to know of a video. */
export type SeekableVideo = Pick<VideoInfo, 'seekable' | 'start'>;
/** A video read from its first frame. */
export declare const NO_SEEK: SeekableVideo;
export declare function probeVideo(file: string): Promise<VideoInfo>;
/**
 * Probes every footage video and matte of a project file and, with `write`, saves them beside it
 * as the probes it ships (`probeFileOf`). Run where the videos are files; the same project with
 * URLs in their place then renders without probing one.
 */
export declare function probeProject(project: string, write?: boolean): Promise<{
    file: string;
    written: boolean;
    probes: ShippedProbes;
}>;
/** Default seconds extracted around the clips, for `offset` and delayed copies. */
export declare const FOOTAGE_MARGIN_SECONDS = 2;
/**
 * Cache key of one extracted range: source, matte, their sizes and times, frame rate and range.
 * `masks`: ranges with a matte hold grey masks and make cut-outs on request (footage-subject.ts),
 * a layout older builds cannot serve, so they never share a folder with it. `seek`: ranges
 * extracted by earlier seeks could hold a neighbouring frame (`-ss first/fps` at 29.97 over
 * 30000/1001), so none of them is reused. `colour`: plates made before it kept the video's own
 * matrix and HDR curve, which a JPEG cannot say, and showed other colours than the video.
 */
export declare function footageCacheKey(input: {
    src: string;
    matte: string | null;
    sizes: ([number, number] | null)[];
    fps: number;
    range: FrameRange;
}): string;
export type FootageSource = {
    name: string;
    src: string;
    matte: string | null;
    info: VideoInfo;
    sizes: ([number, number] | null)[];
    /** Same constant frame rate as the project: footage frames are program frames (for `total`). */
    direct: boolean;
    /** How the matte is seeked (see `frameWindow`). */
    matteVideo: SeekableVideo;
    total: number;
    /** How the clean plates are made; null: none. */
    clean: CleanSpec | null;
};
/**
 * Checks and probes one footage of the project: files, matte length, frame count, cache sizes.
 * `shipped`: the probes the project ships for it (see `probeFileOf`).
 */
export declare function openFootageSource(name: string, spec: NonNullable<MotionProject['footage']>[string], dir: string, fps: number, shipped?: ShippedProbes[string]): Promise<FootageSource>;
/**
 * Extracts the footage frames the given clips need (with a margin) into
 * `<project>/.visualfries/footage/`, attaches them to the clips and returns the folders to serve.
 * Inserts mode extracts one range per footage around the clips. Program mode extracts every
 * range of every source the program shows (cuts, the handles their transitions need, shots with
 * a source) plus the margin around what the clips show, each range on its own, and attaches the
 * footage map that turns program frames into source frames. Each range is cached by source,
 * matte, frame rate and range.
 */
export declare function prepareFootage(loaded: LoadedMotionProject, clips: ResolvedClip[]): Promise<string[]>;
/**
 * The source ranges program mode extracts: every frame `map` shows, and each footage's margin
 * around what the clips show; ranges less than a second apart are one (fewer decoder runs, few
 * extra frames).
 */
export declare function programRanges(loaded: LoadedMotionProject, map: FootageMap, clips: ResolvedClip[], sources: Pick<FootageSource, 'name' | 'total'>[]): Record<string, FrameRange[]>;
/**
 * The clean plate warnings of the plates already built for the project's current footage and
 * settings (`program` tells them without extracting anything; `check` and `render` build the
 * plates and tell theirs).
 */
export declare function cleanPlateWarnings(loaded: LoadedMotionProject): Promise<string[]>;
/**
 * Output options that write every frame the filters pass, once. Images and raw video are written
 * at a constant rate, and after `setpts` ffmpeg 7 no longer knows the rate and takes 25 fps: a
 * 30 fps range lost every sixth frame and a 24 fps one repeated every 24th. ffmpeg 8 keeps the
 * rate through `setpts`.
 */
export declare const EVERY_FRAME: string[];
/**
 * How ffmpeg reads program frames `first`–`last` of a video at `fps`: input options and a filter
 * that keeps the range, for after `fps=`. A seekable video (`VideoInfo.seekable`) is entered with
 * an input seek shortly before the range. Its timestamps are kept (`-copyts`), so the fps filter
 * puts every frame in the same program frame as a decode from the start does, and the range is
 * picked by time. Without the seek every range of a long recording decoded from frame 0. A video
 * that starts after its file (sound first) has its first program frame where the fps filter
 * rounds that start to, and the window moves with it. A seekable video is also read only to
 * shortly after the range (`-t`): the filters drop later frames without ending the read, so ffmpeg
 * went on downloading and decoding until its encoder was done.
 */
export declare function frameWindow(range: {
    first: number;
    last: number;
}, fps: number, video: SeekableVideo): {
    input: string[];
    pick: string;
};
/**
 * Bounding box of the subject in every extracted frame, measured on a downscaled matte
 * (white above half = subject). Frames without a subject get null.
 */
export declare function matteBoxes(matte: string, info: {
    width: number;
    height: number;
}, fps: number, range: {
    first: number;
    last: number;
}, count: number, video: SeekableVideo): Promise<(SubjectBox | null)[]>;
/** Subject box of one greyscale matte frame, in 0–1 coordinates. Exported for tests. */
export declare function measureSubject(gray: Uint8Array, w: number, h: number): SubjectBox | null;
export type StillRequest = {
    clip: string;
    at: string;
};
/** Frame for "extra", "extra.end+0.3", "2.5s", "f120", "end", "mid". */
export declare function frameForAt(clip: ResolvedClip, at: string): number;
export type ClipCheck = {
    id: string;
    ok: boolean;
    mode?: string;
    errors: {
        frame?: number;
        message: string;
    }[];
    warnings: {
        frame?: number;
        message: string;
    }[];
    /** Frames whose pixels differed between two seek orders (with `determinism`). */
    nondeterministic?: number[];
};
/**
 * Mount every block and run its logic across the clip without rendering video: resolution
 * errors, runtime errors (unknown cue, bad ease, map order), wall-clock CSS animations and,
 * optionally, whether sampled frames come out identical in two seek orders.
 */
/**
 * Clips behind the subject without a cut list whose footage matte has another aspect ratio than
 * the clip: the holdout scales the matte to the clip's size, so it would not line up.
 */
export declare function holdoutAspectWarnings(loaded: Pick<LoadedMotionProject, 'project' | 'dir' | 'cutList'>, clips: Pick<ResolvedClip, 'id' | 'size'>[]): Promise<{
    clip: string;
    message: string;
}[]>;
export declare function checkMotionProject(loaded: LoadedMotionProject, opts?: {
    clips?: string[];
    determinism?: boolean;
}): Promise<ClipCheck[]>;
/**
 * Colour literals in a block's source (hex, rgb(), hsl()), each listed once. Black, white and
 * their transparent shades (shadows, scrims) and fallbacks inside `var(--x, …)` are left out.
 */
export declare function hardCodedColors(source: string): string[];
/** Moments worth checking: start, each cue + 0.6 s settle, end. */
export declare function defaultMoments(clip: ResolvedClip): string[];
export declare function renderStills(loaded: LoadedMotionProject, requests: StillRequest[], opts?: {
    invalidate?: string;
}): Promise<{
    clip: string;
    at: string;
    frame: number;
    png: Buffer;
    mode: string;
}[]>;
/** One labelled grid image so an agent can review many moments in a single look. */
export declare function composeSheet(images: {
    label: string;
    png: Buffer;
}[], opts?: {
    columns?: number;
    width?: number;
}): Promise<Buffer>;
export type RenderedClip = {
    id: string;
    file: string;
    frames: number;
    programStartFrame: number;
    programStart: number;
    programEnd: number;
    alpha: boolean;
    mode: string;
    seconds: number;
    /** Transcript the clip was timed against. */
    transcript: string | null;
    /** Music beats and corrections the clip was timed against (`musicHash`); absent without music. */
    music?: string;
    /** Hash of the brand the clip was rendered with (null: no brand). */
    brand: string | null;
    /** Hash of the layered style the clip was rendered with (null: no style). */
    style: string | null;
    /** Set when the clip was rendered against another transcript or music beats than the newest render. */
    stale?: boolean;
    /** Inserts of a program: frames of the file before the clip's first frame and after its last. */
    handles?: {
        before: number;
        after: number;
    };
    /** Inserts of a program: the clip's own program frames (the file without its handles). */
    clip?: {
        startFrame: number;
        frames: number;
    };
    /** Inserts of a program: where the program draws the clip. */
    layer?: 'front' | 'behind';
    slot?: string | null;
    /** The subject is cut out of the alpha (`layer: "behind"`). */
    holdout?: boolean;
    /** Inserts of a program: the cut list under the file (program frames → source frames). */
    sources?: {
        cut: string;
        source: string;
        startFrame: number;
        frames: number;
        srcIn: number;
        srcOut: number;
    }[];
    /** Inserts of a program: what the insert leaves to the program render. */
    notes?: string[];
};
export declare function ffmpeg(args: string[], input?: NodeJS.ReadableStream): Promise<void>;
/**
 * Video settings of every finished H.264 file: clips, and programs after their one final encode.
 * BT.709, converted and tagged: players read untagged HD video as BT.709, while ffmpeg converts
 * the RGB frames to YUV with BT.601 unless told otherwise, so an untagged file showed slightly
 * shifted colours (greens and skin tones most). The scale filter names the matrix itself, so every
 * ffmpeg version converts with BT.709 (newer ones would follow the output tags alone, older ones
 * would not), and setparams tags the frames, which puts the colours in the MP4 container too.
 */
export declare const H264_FINAL: string[];
/** Video settings of every transparent clip: ProRes 4444 with a 16-bit alpha channel. */
export declare const PRORES_4444: string[];
/** The encoder went away while frames were being piped; the frames themselves were fine. */
export declare class FramePipeError extends Error {
}
type FrameSink = {
    write(png: Buffer): Promise<void>;
    end(): Promise<void>;
    kill(): void;
};
/**
 * ffmpeg reading PNG frames from stdin, in order. `write` resolves once ffmpeg has taken the
 * frame (back-pressure), so at most a few frames are held in memory whatever the clip length.
 */
export declare function ffmpegFramePipe(args: string[]): FrameSink;
/**
 * ffmpeg inputs, filters and mapping that follow the piped frames (input 0): the holdout of a
 * clip with `"layer": "behind"` (alpha × (1 − matte) of the footage `holdoutFootage` names,
 * aligned to the program frame by its `start`) and the sound of the clip's `audio` footage, cut
 * to the clip's program range. Silence fills anything the audio footage does not cover; outside
 * its footage the holdout cuts nothing.
 */
export declare function encodeInputs(loaded: Pick<LoadedMotionProject, 'project' | 'dir'>, clip: Pick<ResolvedClip, 'id' | 'audio' | 'alpha' | 'fps' | 'start' | 'startFrame' | 'frames' | 'duration' | 'size'>): string[];
/**
 * Pages take frames in turn (page j renders j, j + jobs, …) and a reorder buffer hands them to
 * ffmpeg in order. A page waits while it is more than a few frames ahead of the encoder, so
 * memory stays flat; frames are deterministic in any order, which `check --determinism` proves.
 */
export declare function pipeFrames(frames: number, jobs: number, open: () => Promise<Pick<MotionPage, 'capture' | 'close'>>, sink: FrameSink, opts?: {
    signal?: AbortSignal;
    onFrame?: () => void;
}): Promise<void>;
/** The original path, kept as the fallback and for --keep-frames: PNG files, then one encode. */
export declare function framesThenEncode(clip: Pick<ResolvedClip, 'id' | 'frames' | 'fps'>, jobs: number, open: () => Promise<MotionPage>, encode: string[], keep?: boolean): Promise<void>;
type RenderOptions = {
    output: string;
    clips?: string[];
    jobs?: number;
    invalidate?: string;
    keepFrames?: boolean;
    onProgress?: (msg: string) => void;
};
export declare function renderMotionClips(loaded: LoadedMotionProject, opts: RenderOptions): Promise<RenderedClip[]>;
/**
 * Writes `manifest.json` in `output`: the rendered clips merged into the entries of an earlier
 * render that are still in the project, each marked `stale` when it was timed against another
 * transcript or other beats. `extra` adds fields after the project's hashes.
 */
export declare function writeRenderManifest(loaded: LoadedMotionProject, output: string, results: RenderedClip[], onProgress?: (msg: string) => void, extra?: Record<string, unknown>): Promise<void>;
export {};
