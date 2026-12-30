import type { SafeInsets, SlotArea } from '../format.js';
export type Box = {
    x: number;
    y: number;
    width: number;
    height: number;
};
/** The pixels a block draws in, and the insets of the part of them where text may go. */
export type Area = {
    width: number;
    height: number;
    safe: SafeInsets;
};
/**
 * The area a clip fills now: the frame with the format's safe insets, or its slot with the
 * slot's own (a slotted clip's `width` and `height` are the frame's). A slot moves and grows with
 * a shot's morph, so read it in a `$derived`.
 */
export declare function blockArea(clip: {
    width: number;
    height: number;
    format: {
        safe: SafeInsets;
    };
    slotArea: SlotArea | null;
}): Area;
/**
 * The part of an area where text may go. Platforms keep more of one side free than of the other;
 * where that is little, the box stands in the middle of the frame instead.
 */
export declare function safeBox({ width, height, safe }: Area): Box;
/**
 * The middle of a box of `size`, moved as little as needed to keep it in `area`; one that is too
 * large stands in the middle of it.
 */
export declare function keepIn([x, y]: [number, number], size: {
    width: number;
    height: number;
}, area: Box): [number, number];
/** The footage on screen now, else the project's first one (undefined without footage). */
export declare function filmOf<T>(clip: {
    footage: Record<string, T>;
    shown(): {
        source: string;
    } | null;
}): T | undefined;
/** A picture of `source` size covering a `width` × `height` frame, centred (`object-fit: cover`). */
export declare function coverBox(source: {
    width: number;
    height: number;
}, width: number, height: number): Box;
/**
 * Width of a text in em, in one font, at `px` (default: large). A font with optical sizes is
 * relatively wider at small ones.
 */
export type MeasureEm = (text: string, px?: number) => number;
/** Measures text in a font on a canvas. Fonts are loaded before a block mounts. */
export declare function textMeasurer(font: string, weight: number): MeasureEm;
/** Text broken into lines of word indexes, at one font size, and the widest line in px. */
export type FittedText = {
    size: number;
    lines: number[][];
    width: number;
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
