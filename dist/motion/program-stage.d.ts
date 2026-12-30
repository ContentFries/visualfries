import { type Component } from 'svelte';
import { type FootageLayer } from './footage.js';
import type { FootageFrames } from './resolve.js';
import { type StageSegment } from './segments.js';
import { type Animatable } from './keys.js';
import { type Nested3d } from './flash-frames.js';
export type ProgramScene = {
    readonly fps: number;
    /** `useReady` promises of every clip. */
    readonly ready: Promise<unknown>[];
    /** Sets every clip's time for program frame `f`, shows and hides roots, seeks timelines. */
    seek(f: number): void;
    /** Draws the footage and runs `useFrame` of the clips on screen; resolves once all settle. */
    draw(f: number): Promise<void>;
    /**
     * To call once the frame is painted: throws a clip's read since `draw` that only a whole render
     * answers. An effect, an animation frame or a nested canvas's `paint` still reads after it.
     */
    painted(): void;
    /** What `check` should warn about at the frame last drawn (see `pushGaps`). */
    warnings(f: number): string[];
    /**
     * Measures what `check` cannot see from the plan at the frame last drawn (frames checked in
     * ascending order): subject region layers whose region holds none of the speaker for half a
     * second or more, text that covers the speaker's face (see `faceText`), content that does not
     * fit the frame (see `frameFit`), captions drawn over a shot move (see `movingCaptions`) and
     * text behind the speaker that the speaker covers (see `textBehind`).
     */
    measure(f: number): Promise<string[]>;
    /**
     * How much of the footage (0–1) each front clip on screen hides at the frame last drawn, for
     * the flash-frame check (see `flashFrames`).
     */
    covers(): Record<string, number>;
    /**
     * Clips on screen at the frame last drawn with nested CSS 3D (`preserve-3d` inside
     * `preserve-3d`), each clip looked at about once a second until found, and told once.
     */
    nested3d(f: number): Nested3d[];
    /**
     * A holdout insert's second pass: `true` shows the subject alone (as drawn at the frame last
     * drawn) and returns whether there is one to cut out; `false` shows the clips again.
     */
    holdout(on: boolean): boolean;
    /**
     * A holdout insert's third pass, for a clip with a front part (see `<Front>`): `true` shows
     * the front part alone and returns whether it is on screen; `false` hides it again. The front
     * part of a holdout insert stays out of the first two passes, so the holdout never cuts it.
     */
    frontPass(on: boolean): boolean;
    destroy(): void;
};
/**
 * Where a scene's footage pictures come from. By default each is an `<img>` showing the frame
 * extracted for it (render, still and check: frame-accurate in any seek order). A live player
 * passes its own: an element placed, turned and filtered as the `<img>` would be, and a `show`
 * that puts a source frame into it, from a playing video for instance.
 */
export type FootagePictures = {
    create(layer: 'plate' | 'subject', side: 'a' | 'b', backdrop: boolean): HTMLElement;
    /**
     * Shows `frame` of `source` in `el`; a promise the frame waits for, or null. With `live`,
     * `look` is the room and motion blur the scene would otherwise filter the element with.
     */
    show(el: HTMLElement, source: string, frames: FootageFrames, frame: number, layer: FootageLayer, look?: PictureLook): Promise<unknown> | null;
    /**
     * The pictures draw their own looks (`look` in `show`) and the scene leaves out its SVG
     * filters: on the pictures and the motion blur of behind and slotted clips. A preview trade:
     * those filters cost more than a frame at 25 fps where nothing rasterises them on a GPU.
     */
    live?: boolean;
};
/** A picture's look: the room's dim and blur (px at the stage), its edge for a subject, motion blur. */
export type PictureLook = {
    dim: number;
    blur: number;
    /** Subject only: the dimmed room darkens the matte's soft edge by alpha^edge. */
    edge?: number;
    motionBlur?: {
        x: number;
        y: number;
    };
};
/**
 * Builds the layer tree in `stage` and mounts every clip of the segment. `animatable` holds what
 * each block exports as `animatable`; a keyed prop missing there is an error of the clip.
 */
export declare function createProgramScene(stage: HTMLDivElement, seg: StageSegment, blocks: Record<string, Component<Record<string, unknown>>>, animatable?: Record<string, Animatable | undefined>, pictures?: FootagePictures): ProgramScene;
