import type { Box } from './block-layout.js';
/** A point as fractions 0–1: [x, y]. */
export type Point = [number, number];
/** A rect as fractions 0–1: [x, y, width, height]. */
export type FractionRect = [number, number, number, number];
/** What the fractions are of, in clip pixels; a shot's keys may turn it about `pivot`. */
export type Plane = Box & {
    rotation?: number;
    pivot?: {
        x: number;
        y: number;
    };
};
/** Reads fractions from a prop, or throws naming it: pixels are the usual mistake. */
export declare function fractions(value: unknown, length: 2 | 4, prop: string): number[];
/** A point of `plane` in clip pixels. */
export declare function onPlane([fx, fy]: Point, plane: Plane): Point;
/** A rect of `plane` in clip pixels, before the plane's rotation. */
export declare const rectOn: ([x, y, w, h]: FractionRect, plane: Plane) => Box;
/**
 * The first part (0–1) of an arrow from `a` to `b`: its path, where its tip is and which way
 * the tip points (degrees). `bend` pushes the curve sideways by that fraction of its length
 * (positive: to the left of the way it points).
 */
export declare function arrowAt(a: Point, b: Point, bend: number, part: number): {
    d: string;
    tip: Point;
    angle: number;
};
/** The middle of a `width` × `height` label, moved as little as needed to keep it in `area`. */
export declare function keepIn([x, y]: Point, size: {
    width: number;
    height: number;
}, area: Box): Point;
