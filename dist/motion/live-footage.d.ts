import type { FootagePictures } from './program-stage.js';
import type { FootageLayer } from './footage.js';
import type { LiveSource } from './live-manifest.js';
import { type Stretch, type Supply } from './live-supply.js';
export type DriftSample = {
    at: number;
    drift: number;
    source: string;
};
export type LiveFootage = FootagePictures & {
    /**
     * Keeps the videos on the clock and paints the pictures shown since the last tick: `t` is the
     * program time in seconds, `frame` the program frame drawn. While playback waits (`waiting`),
     * a picture still showing another source than wanted is hidden after the grace.
     */
    tick(t: number, frame: number, playing: boolean, waiting?: boolean): void;
    /**
     * A program frame is about to be drawn: what blocks asked for before no longer counts. After a
     * `jump` (a seek, another revision) asks still waiting are dropped.
     */
    drawing(jump: boolean): void;
    /** Whether the footage of program frame `frame`, and what blocks asked for, is there. */
    supply(frame: number): Supply;
    /** Whether a playback that waits can go on from `frame` (see `stocked`). */
    ready(frame: number): boolean;
    /** Stands the videos on program frame `frame`, not drawn yet, while playback waits for it. */
    stand(frame: number): void;
    /**
     * Loads the footage the program comes to after `frame` and stands it on its first frame, so a
     * cut finds it decoded (see `nextFootage`); unloads videos nothing needs any more.
     */
    ahead(frame: number): void;
    /**
     * An explicit seek to program time `t`: seeks every video on screen to where it should be at
     * once, playing too (`tick` would only let it catch up).
     */
    align(t: number): void;
    /**
     * Resolves once every video on screen shows the frame it should (after a seek), or at once
     * after `destroy`; rejects when one fails to load or is still not there after 15 s.
     */
    settled(): Promise<void>;
    /**
     * Source frame `frame` of `source` as a picture of its own, for blocks (`<Footage>`,
     * `<Subject>`, `clip.picture()`): `plate`, or `subject` with the matte as its alpha.
     */
    picture(source: string, frame: number, layer: FootageLayer): Promise<HTMLCanvasElement>;
    /** Forgets the pictures (a new scene makes its own); the videos stay loaded. */
    reset(stretches: Stretch[]): void;
    stats: {
        resyncs: number;
        drift: DriftSample[];
        stalls: number;
    };
    destroy(): void;
};
/**
 * Footage pictures for `createProgramScene` that play proxy videos instead of loading extracted
 * frames: a video per source on screen, kept on the program clock (`tick`), drawn into canvases
 * the scene places, turns and filters like its `<img>` pictures. A source has a second video
 * where a transition shows two stretches of it, and while a jump to a part not loaded comes up.
 * The subject comes from the packed matte through WebGL. The videos sit hidden in `parent`.
 * `stretches` says which footage the program shows when (`footageStretches`).
 */
export declare function createLiveFootage(sources: Record<string, LiveSource>, fps: number, clockAt: (perf: number) => number, stretches: Stretch[], parent: HTMLElement): LiveFootage;
