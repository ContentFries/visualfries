import type { SafeInsets } from '../format.js';
export type Box = {
    x: number;
    y: number;
    width: number;
    height: number;
};
type Placed = {
    width: number;
    height: number;
    slot: string | null;
    format: {
        safe: SafeInsets;
    };
};
/** Insets of the part of a clip where text may go: the format's, or a small one in a slot. */
export declare function safeInsets(clip: Placed): SafeInsets;
/**
 * The part of a clip where text may go. Platforms keep more of one side free than of the other;
 * where that is little, the box stands in the middle of the frame instead.
 */
export declare function safeBox(clip: Placed): Box;
/** A picture of `source` size covering a `width` × `height` frame, centred (`object-fit: cover`). */
export declare function coverBox(source: {
    width: number;
    height: number;
}, width: number, height: number): Box;
/** Width of a text in em, in one font. */
export type MeasureEm = (text: string) => number;
/** Measures text in a font on a canvas. Fonts are loaded before a block mounts. */
export declare function textMeasurer(font: string, weight: number): MeasureEm;
/** Text broken into lines of word indexes, at one font size. */
export type FittedText = {
    size: number;
    lines: number[][];
};
/**
 * The largest type (up to `max` px) that keeps all `words` inside `box`, and its line breaks:
 * every width a line of these words can have is tried. A word is never broken, so a very long
 * one makes the type smaller instead of running off the frame.
 */
export declare function fitWords(words: string[], opts: {
    box: {
        width: number;
        height: number;
    };
    max: number;
    measure: MeasureEm;
    lineHeight?: number;
}): FittedText;
export {};
