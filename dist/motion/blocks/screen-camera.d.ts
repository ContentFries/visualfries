import type { SafeInsets } from '../format.js';
import type { Box } from './block-layout.js';
type Size = {
    width: number;
    height: number;
};
/** The window (bar included), the bar's height and where captions go; all in clip pixels. */
export type ScreenLayout = {
    window: Box;
    bar: number;
    caption: Box | null;
    beside: boolean;
};
/**
 * Where the window and its caption stand. The window is a picture and may use the frame up to a
 * margin; the caption stays in the safe area: beside the window in a landscape frame, above it in
 * the others. `aspect` is width over height of the picture in the window.
 */
export declare function screenLayout(frame: Size, safe: SafeInsets, aspect: number, opts: {
    bar: boolean;
    caption: boolean;
}): ScreenLayout;
/** A part of the recording, as fractions of it: [x, y, width, height]. */
export type Part = [number, number, number, number];
export declare const WHOLE: Part;
/** Reads a stop's `rect`, or throws naming the stop. */
export declare function partOf(rect: unknown, stop: number): Part;
/**
 * Where the camera is after gliding through `stops`, each a part of the picture and how far the
 * glide to it is (0–1, eased). Starts on the whole picture.
 */
export declare function glide(stops: {
    part: Part;
    done: number;
}[]): Part;
/**
 * Scale and shift that show `part` of a `source` picture in a `view`: all of the part, unless
 * that would show something outside the picture (then the picture fills the view).
 */
export declare function cameraOn(part: Part, source: Size, view: Size): {
    scale: number;
    x: number;
    y: number;
};
/** Shape of the picture in the window: the `aspect` prop, else the picture's own. */
export declare function aspectOf(aspect: unknown, source: Size): number;
export {};
