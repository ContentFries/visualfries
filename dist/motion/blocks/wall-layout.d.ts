import type { Clip } from '../runtime.svelte.js';
/** One entry of the `tiles` prop. */
export type WallTile = {
    image?: string;
    footage?: string;
    at?: number;
    label?: string;
};
/**
 * Where the eight tiles around the middle one stand (their top left corner; the middle one is at
 * 0, 0), nearest first, so a wall of few pictures shows each of them close by. The left column is
 * shifted down and the right one up.
 */
export declare function wallSlots(width: number, height: number, gap: number): {
    x: number;
    y: number;
}[];
/**
 * Eight tiles from the `tiles` prop: fewer are repeated, so the wall has no holes. A label stands
 * on the first of them only.
 */
export declare function wallTiles(tiles: unknown): WallTile[];
/**
 * The frame of footage `name` that is due at clip frame `frame`. Without a cut list it can lie
 * outside the footage: `<Footage>` adds a tile's offset first and clamps after it.
 */
export declare function dueFrame(clip: Pick<Clip, 'footage' | 'footageMap' | 'programStartFrame' | 'shown'>, name: string, frame: number): number;
/**
 * `offset` (seconds) for a tile's `<Footage>`, so that the tile shows second `at` of its footage
 * when the wall opens. `due` is the footage's frame for that moment (`dueFrame`). Without `at`
 * the tile plays in step with the edit.
 */
export declare function tileOffset(at: number | undefined, due: number, fps: number): number;
/** How the wall stands: how far it is open (0–1), a tile's size on it, and its lean in degrees. */
export type WallPose = {
    open: number;
    scale: number;
    tilt: number;
};
/** The camera's distance from the wall (the CSS `perspective`), in px. */
export declare const wallDistance: (width: number, height: number) => number;
/**
 * The transform of the wall's plane. Closed it is `none`, so the middle tile is exactly the
 * picture under the clip.
 */
export declare function wallTransform(pose: WallPose): string;
/**
 * Where the wall shows its point (`x`, `y`) (px of the closed wall), and how it is stretched and
 * turned there, as a CSS matrix without perspective. Labels are placed with it: on a GPU
 * Chromium draws text under a perspective transform a rounding step differently each time.
 */
export declare function wallPoint([x, y]: [number, number], pose: WallPose, { width, height }: {
    width: number;
    height: number;
}): {
    x: number;
    y: number;
    matrix: [number, number, number, number];
};
