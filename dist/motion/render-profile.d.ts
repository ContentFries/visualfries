/**
 * Where a render spends its time, frame by frame: opt in with `VISUALFRIES_PROFILE=1`. Each
 * stage of a frame (paint in the page, draw and encode of the capture, the trip back to Node,
 * serving footage files to the page, waiting for ffmpeg) adds its milliseconds here; `summary`
 * turns them into one line per stage (count, total, mean, p50, p95) for the render log.
 */
export type ProfileStage = 'paint' | 'draw' | 'encode' | 'roundtrip' | 'decode' | 'serve' | 'sink';
export type RenderProfile = {
    readonly enabled: boolean;
    add(stage: ProfileStage, ms: number, bytes?: number): void;
    /** One line per stage that has samples, slowest total first; empty when disabled or unused. */
    summary(): string[];
    reset(): void;
};
/** The value at quantile `q` (0..1) of `sorted`, nearest rank. */
export declare function quantile(sorted: number[], q: number): number;
export declare function createRenderProfile(enabled: boolean): RenderProfile;
/** The process-wide profile, on when `VISUALFRIES_PROFILE` is set to anything but 0 or empty. */
export declare const renderProfile: RenderProfile;
