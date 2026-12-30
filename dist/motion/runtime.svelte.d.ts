import type { FootageFrames, MotionWordRef, ResolvedClip, ResolvedCue, SubjectBox } from './resolve.js';
import { type FootageLayer } from './footage.js';
import { type FootageMap } from './footage-map.js';
import { type MotionBeatRef } from './beat-grid.js';
import { type Energy } from './energy.js';
import { type ResolvedBrand } from './brand.js';
import { type ResolvedStyle } from './style.js';
import { type ResolvedFormat, type SlotArea } from './format.js';
/**
 * Where a moment in the clip is: a cue name ("extra"), a cue edge ("extra.end"),
 * a cue with an offset ("extra+0.4", "extra.end-0.2"), the built-in "start"/"end",
 * "2.5s", "f120", "mid", music beats ("bar 5", "beat 17", "downbeat > extra",
 * "extra.end - 1b"), or clip-local seconds as a number (1.5).
 */
export type At = string | number;
export type Ease = string | ((x: number) => number);
/**
 * Something visual that happens at a moment and may carry a sound: an element entering, one
 * item of a stagger, a counter tick. Collected per clip for the SFX model; nothing plays here.
 */
export type ClipEvent = {
    /** What happened, e.g. "pop", "slam", "tick". */
    name: string;
    /** Clip seconds of the visual moment (the landing of a slam, the middle of a whip). */
    t: number;
    /** Clip frame of `t`. */
    frame: number;
    /** The primitive that emitted it, when one did. */
    move?: string;
    phase?: 'enter' | 'exit' | 'emphasis' | 'count';
    /** Stagger item index and count. */
    item?: number;
    items?: number;
    /** Strength relative to a balanced default (1). */
    intensity?: number;
};
/**
 * Where the stage shows the footage, in the clip's own pixels: the footage frame scaled to
 * `width` × `height` at `x`, `y`, turned `rotation` degrees about `pivot` (a shot's keys).
 */
export type CameraView = {
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
    pivot: {
        x: number;
        y: number;
    };
    /** The footage's own size in pixels. */
    source: {
        width: number;
        height: number;
    };
};
/** One footage frame ready to draw on a canvas (see `clip.picture()`). */
export type FootagePicture = {
    /**
     * Decoded: `ctx.drawImage(pic.image, …)` draws it at once. An image of the extracted frame,
     * or in the live player a canvas with the frame of the proxy video.
     */
    image: HTMLImageElement | HTMLCanvasElement;
    /** The footage and its frame (the source frame the cut list shows, holds included). */
    source: string;
    frame: number;
    width: number;
    height: number;
    layer: FootageLayer;
};
declare const CONTEXT_KEY: unique symbol;
export declare class Clip {
    #private;
    /** Clip-local time in seconds. Reactive: use it directly in markup. */
    t: number;
    /** Clip-local frame. Reactive. */
    frame: number;
    readonly id: string;
    readonly fps: number;
    readonly frames: number;
    readonly duration: number;
    readonly width: number;
    readonly height: number;
    readonly cue: Record<string, ResolvedCue>;
    readonly words: Record<string, MotionWordRef[]>;
    /** The clip's props. Reactive: what changes them during the clip (keys) redraws the block. */
    props: Record<string, unknown>;
    /** Program mode: the area of the frame this clip fills (`slot` in the project); else null. */
    readonly slot: string | null;
    /** Program time of the clip start, for showing transcript timestamps. */
    readonly programStart: number;
    /** Program frame of the clip start; `programStartFrame + frame` is the program frame. */
    readonly programStartFrame: number;
    /**
     * Program frame now: `programStartFrame + frame`. Reactive, like `frame`. Without a program
     * (clip mode, inserts) it is the frame on the project's timeline, where `from` and `until`
     * place the clip; in an excerpt, the excerpt's own frame.
     */
    get programFrame(): number;
    /** Program seconds now (`programFrame / fps`). Reactive, like `t`. */
    get programTime(): number;
    /** Frames of the project's footage (see `<Footage>`). */
    readonly footage: Record<string, FootageFrames>;
    /**
     * Every beat of the clip's music, also outside the clip: `index` (1-based), program `time`,
     * clip-local `local`, `bar` and `beat` (1 = downbeat). Empty without music.
     */
    readonly beats: MotionBeatRef[];
    /**
     * Motion energy for `use:motion` defaults: the clip's `props.energy` when it is `calm`,
     * `balanced` or `punchy` (other values belong to the block), else the project style's
     * energy, else `balanced`.
     */
    readonly energy: Energy;
    /**
     * The project's brand: colours by role, fonts, logo URLs, radius. Also on the clip's root
     * element as `--brand-*` CSS custom properties. `neutral` when the project names no brand.
     */
    readonly brand: ResolvedBrand;
    /** The project's style after layering; `energy` is `calm`, `balanced` or `punchy`. */
    readonly style: ResolvedStyle;
    /**
     * `class` (`landscape`, `square`, `portrait`) and safe insets in px for the project size, also
     * as `--safe-top|right|bottom|left` and a `data-format` attribute on the clip's root.
     */
    readonly format: ResolvedFormat;
    /** With a cut list: which source frame the program shows when; null in inserts mode. */
    readonly footageMap: FootageMap | null;
    /**
     * Program mode: where the stage shows the footage at the current frame, in this clip's pixels
     * (set on every seek; it moves with shot keys and morphs). Null in inserts mode and while no
     * footage is on screen. `<Subject>` uses it to sit exactly on the picture.
     */
    camera: CameraView | null;
    /**
     * Program mode, a clip in a slot: where the slot is at the current frame (stage pixels) and
     * its insets that lie outside the format's safe area, in the slot's own pixels (set on every
     * seek, it follows the slot through morphs). Also on the clip's root as `--slot-safe-top|right|
     * bottom|left`. Null for a clip without a slot.
     */
    slotArea: SlotArea | null;
    /**
     * Program mode: the point (clip pixels) the clip's placement keys scale and turn about, or a
     * function giving it at the current frame; null: the clip's centre. `@visualfries/subject`
     * sets it to the middle of its region, so `rotation` keys spin the region in place.
     */
    pivot: {
        x: number;
        y: number;
    } | (() => {
        x: number;
        y: number;
    } | null) | null;
    constructor(data: ResolvedClip);
    /**
     * Record an event at moment `at`, e.g. one per stagger item: `clip.event('pop', 'list+0.2')`.
     * Register events at setup, not per frame. Returns a function that removes the event again.
     */
    event(name: string, at: At, detail?: Omit<ClipEvent, 'name' | 't' | 'frame'>): () => void;
    /** Every recorded event in time order (ties keep their recording order). */
    events(): ClipEvent[];
    /**
     * Where the subject of footage `name` is at clip frame `frame` (default: the current frame),
     * from its matte, in 0–1 fractions of the footage frame. Smoothed over `smooth` seconds on
     * each side. Null without a matte or with the subject out of frame; with a cut list also
     * while the program does not show that footage.
     */
    subject(name: string, frame?: number, smooth?: number): SubjectBox | null;
    /**
     * The first read of the footage that only a render of the whole program answers (see
     * `forBlock`). Kept: a block reads at setup also while its clip is not on screen, and may
     * catch the error of a picture. The stage throws it when it draws the clip.
     */
    missing: Error | null;
    /** `subject` at source frame `frame`, smoothed over `around` frames (`<Subject>` uses it). */
    subjectAt(footage: FootageFrames, frame: number, around: number): SubjectBox | null;
    /**
     * Which footage frame is on screen at clip frame `frame` (default: the current frame): the
     * source and its frame through the cut list, holds and transition handles included. With
     * `name`, that footage's frame (null while the program does not show it). In inserts mode the
     * footage plays from its `start`.
     */
    shown(name?: string, frame?: number): {
        source: string;
        frame: number;
    } | null;
    /**
     * A footage frame as a decoded picture for canvas drawing, so a block never builds footage
     * URLs: `layer` `plate` (the picture), `subject` (cut out by the matte: its alpha is the
     * matte) or `clean` (the subject removed, `footage.<name>.clean`). `frame` is a clip frame
     * (default: the current one) and `offset` shifts inside the source in seconds; `name` picks a
     * footage (default: whatever the program shows). Await it inside `useFrame`.
     */
    picture(layer?: FootageLayer, opts?: {
        name?: string;
        frame?: number;
        offset?: number;
    }): Promise<FootagePicture>;
    /**
     * Resolve an `At` to clip-local seconds. Besides project cues, `start` (0) and `end`
     * (clip length) always exist, so exits follow the clip when a new voiceover stretches it.
     */
    at(at: At): number;
    /**
     * Phase within the current beat: 0 on the beat, rising to 1 just before the next one
     * (`'bar'`: within the current bar). The frame nearest a beat is 0 even when the beat falls
     * up to half a frame after it. Depends only on time, so it is seek-safe:
     * `scale: 1 + 0.1 * (1 - clip.pulse())` bumps on every beat.
     */
    pulse(on?: 'beat' | 'bar'): number;
    /** Eased 0→1 progress starting at `at`, lasting `duration` seconds. */
    p(at: At, duration?: number, ease?: Ease): number;
    /** Eased 1→0 (for exits). */
    out(at: At, duration?: number, ease?: Ease): number;
    after(at: At): boolean;
    before(at: At): boolean;
    between(a: At, b: At): boolean;
    /** Index of the last passed moment, -1 before the first: `clip.step('a', 'b', 'c')`. */
    step(...moments: At[]): number;
    /**
     * Piecewise-linear map from clip time to a value; equal values create a hold.
     * `clip.map([[0, 0], ['small', 1.2], ['agent', 5.1]])`
     */
    map(points: [At, number][], ease?: Ease): number;
    /** The word is being spoken now. */
    speaking(word: MotionWordRef): boolean;
    /** The word has started. */
    spoken(word: MotionWordRef): boolean;
    /** The word belongs to the word binding `name`, or else to the words of cue `name`. */
    has(name: string, word: MotionWordRef): boolean;
}
export declare const clamp: (x: number, a?: number, b?: number) => number;
export declare const lerp: (a: number, b: number, p: number) => number;
/** A GSAP ease name or function as a function; an unknown name is an error. */
export declare function easeFn(ease: Ease): (x: number) => number;
/**
 * Deterministic noise in [0, 1) for any combination of keys, e.g. `noise(i, clip.frame)`.
 * Safe anywhere, including per-frame code: the same keys always give the same value.
 */
export declare function noise(...keys: number[]): number;
/**
 * Seeded generator for building things once (at setup). Do not call it per frame:
 * its sequence depends on call order, so seeking would change the result. Use `noise`.
 */
export declare function random(seed?: number): () => number;
type TimelineBuild = (ctx: {
    tl: gsap.core.Timeline;
    at: (at: At) => number;
    /** Elements of this clip matching `selector`. */
    q: (selector: string) => Element[];
    clip: Clip;
}) => void;
/** May return a promise (e.g. an image decode); the frame is captured after it settles. */
type FrameFn = (ctx: {
    t: number;
    frame: number;
    /** `clip.programTime` and `clip.programFrame` of this frame. */
    programTime: number;
    programFrame: number;
    clip: Clip;
}) => void | Promise<unknown>;
/**
 * A hole a clip cuts into the subject on the stage while it is on screen (see `<Subject hole>`):
 * for the source frame a side shows, the region in footage pixels, and how its rim looks.
 */
export type HoleSource = (view: {
    source: string;
    frame: number;
}) => {
    shape: import('./subject-region.js').RegionShape;
    mask: string | null;
    rim: import('./subject-canvas.js').Rim | null;
    /** The point an opening rim is centred near (the head), footage pixels. */
    near: {
        x: number;
        y: number;
    } | null;
    /** The hole is everything but `shape` (`<Subject outside>`). */
    outside: boolean;
} | null;
/** What a region layer reports to `check`: the share of the subject its region holds. */
export type RegionProbe = () => Promise<{
    share: number;
    what: string;
} | null>;
export type ClipController = {
    clip: Clip;
    root: HTMLElement;
    timelines: gsap.core.Timeline[];
    frameFns: FrameFn[];
    ready: Promise<unknown>[];
    /** Program mode: holes the clip's `<Subject hole>` layers cut. */
    holes?: HoleSource[];
    /** Program mode: region layers `check` measures. */
    probes?: RegionProbe[];
    /**
     * Where `<Front>` draws: the inside of the clip's front part, a second root of the clip that
     * the stage makes on the first call (in program mode in its front clip layer, above the
     * speaker). Absent on a host without one: `<Front>` then draws its children in place.
     */
    front?: () => HTMLElement;
    /** The clip's other roots (its front part), registered by `registerClipPart`. */
    parts?: HTMLElement[];
};
/** Called by the stage for every mounted clip. */
export declare function registerClipRoot(c: ClipController): void;
/** Called by the stage for a second root of a clip (its front part, see `<Front>`). */
export declare function registerClipPart(c: ClipController, part: HTMLElement): void;
/** The clip an element of a mounted block belongs to. */
export declare function controllerOf(node: Element): ClipController;
/** The current clip: time, cues, bound transcript words, helpers. */
export declare function useClip(): Clip;
/**
 * Build a paused GSAP timeline in clip seconds. VisualFries seeks it to every frame,
 * so there is no wall-clock playback. Selectors via `q` are scoped to this clip, its front
 * part (`<Front>`) included.
 */
export declare function useTimeline(build: TimelineBuild): void;
/**
 * Imperative per-frame drawing (canvas, procedural SVG, third-party engines). Return a promise
 * when the frame needs something loaded first; VisualFries waits for it before capturing.
 */
export declare function useFrame(fn: FrameFn): void;
/** The clip's controller, for components that talk to the stage (`<Subject>`). */
export declare function useController(): ClipController;
/** Delay the first frame until `promise` settles (asset decoding, engine setup). */
export declare function useReady(promise: Promise<unknown>): void;
export { CONTEXT_KEY as MOTION_CONTEXT_KEY };
