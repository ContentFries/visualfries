/** The least inset of a clip in a slot, as a share of the slot's shorter side. */
const SLOT_INSET = 0.05;
/** The safe area is narrowed to stand in the middle of the frame if that costs less than this. */
const CENTRE_COST = 0.1;
/**
 * The area a clip fills now: the frame with the format's safe insets, or its slot with the
 * slot's own (a slotted clip's `width` and `height` are the frame's). A slot moves and grows with
 * a shot's morph, so read it in a `$derived`.
 */
export function blockArea(clip) {
    if (!clip.slotArea)
        return { width: clip.width, height: clip.height, safe: clip.format.safe };
    const { width, height, safe } = clip.slotArea;
    const least = SLOT_INSET * Math.min(width, height);
    const [top, right, bottom, left] = [safe.top, safe.right, safe.bottom, safe.left].map((v) => Math.max(v, least));
    const notchY = height - bottom;
    return { width, height, safe: { top, right, bottom, left, notchY, rightUpper: right } };
}
/**
 * The part of an area where text may go. Platforms keep more of one side free than of the other;
 * where that is little, the box stands in the middle of the frame instead.
 */
export function safeBox({ width, height, safe }) {
    const room = Math.max(0, width - safe.left - safe.right);
    const side = Math.max(safe.left, safe.right);
    const centred = width - 2 * side >= room * (1 - CENTRE_COST);
    return {
        x: centred ? side : safe.left,
        y: safe.top,
        width: centred ? width - 2 * side : room,
        height: Math.max(0, height - safe.top - safe.bottom)
    };
}
/**
 * The middle of a box of `size`, moved as little as needed to keep it in `area`; one that is too
 * large stands in the middle of it.
 */
export function keepIn([x, y], size, area) {
    const clamp = (v, from, length, own) => own >= length
        ? from + length / 2
        : Math.min(from + length - own / 2, Math.max(from + own / 2, v));
    return [clamp(x, area.x, area.width, size.width), clamp(y, area.y, area.height, size.height)];
}
/** The footage on screen now, else the project's first one (undefined without footage). */
export function filmOf(clip) {
    return clip.footage[clip.shown()?.source ?? ''] ?? Object.values(clip.footage)[0];
}
/** A picture of `source` size covering a `width` × `height` frame, centred (`object-fit: cover`). */
export function coverBox(source, width, height) {
    const s = Math.max(width / source.width, height / source.height);
    const [w, h] = [source.width * s, source.height * s];
    return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}
/** Font size the measuring canvas uses: large, so rounding to whole pixels does not matter. */
const MEASURE_PX = 200;
/** Measures text in a font on a canvas. Fonts are loaded before a block mounts. */
export function textMeasurer(font, weight) {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx)
        return (text) => 0.6 * text.length;
    return (text, px = MEASURE_PX) => {
        ctx.font = `${weight} ${px}px ${font}`;
        return ctx.measureText(text).width / px;
    };
}
/** Breaks words (widths in em) into lines at most `limit` em wide. */
function wrap(widths, space, limit) {
    const lines = [];
    let em = 0;
    let line = 0;
    widths.forEach((w, i) => {
        const longer = line + space + w;
        if (i && longer <= limit + 1e-6) {
            lines[lines.length - 1].push(i);
            line = longer;
        }
        else {
            lines.push([i]);
            line = w;
        }
        em = Math.max(em, line);
    });
    return { lines, em };
}
/**
 * The largest type (up to `max` px) that keeps all `words` inside `box`, and its line breaks:
 * every width a line of these words can have is tried. A word is never broken, so a very long
 * one makes the type smaller instead of running off the frame.
 */
export function fitWords(words, opts) {
    const { box, max, measure, lineHeight = 1 } = opts;
    const widths = words.map((word) => measure(word));
    const space = measure(' ');
    let best = { size: 0, lines: [] };
    for (let from = 0; from < words.length; from++) {
        let limit = -space;
        for (let to = from; to < words.length; to++) {
            limit += space + widths[to];
            const { lines, em } = wrap(widths, space, limit);
            const size = Math.min(max, box.width / em, box.height / (lines.length * lineHeight));
            const better = size - best.size;
            if (better > 0.01 || (better > -0.01 && lines.length < best.lines.length))
                best = { size, lines };
        }
    }
    // The widths above are those of large type: measure the lines again at the size they get.
    const texts = best.lines.map((line) => line.map((i) => words[i]).join(' '));
    const widest = (px) => Math.max(0, ...texts.map((text) => measure(text, px)));
    if (best.size <= 0)
        return { ...best, width: 0 };
    const size = Math.min(best.size, box.width / widest(best.size));
    return { size, lines: best.lines, width: size * widest(size) };
}
