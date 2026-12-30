/** Inset of a clip in a slot, as a share of its shorter side: the slot is already placed. */
const SLOT_INSET = 0.05;
/** The safe area is narrowed to stand in the middle of the frame if that costs less than this. */
const CENTRE_COST = 0.1;
/** Insets of the part of a clip where text may go: the format's, or a small one in a slot. */
export function safeInsets(clip) {
    if (!clip.slot)
        return clip.format.safe;
    const inset = SLOT_INSET * Math.min(clip.width, clip.height);
    const [top, right, bottom, left] = [inset, inset, inset, inset];
    return { top, right, bottom, left, notchY: clip.height - inset, rightUpper: inset };
}
/**
 * The part of a clip where text may go. Platforms keep more of one side free than of the other;
 * where that is little, the box stands in the middle of the frame instead.
 */
export function safeBox(clip) {
    const safe = safeInsets(clip);
    const room = clip.width - safe.left - safe.right;
    const side = Math.max(safe.left, safe.right);
    const centred = clip.width - 2 * side >= room * (1 - CENTRE_COST);
    return {
        x: centred ? side : safe.left,
        y: safe.top,
        width: centred ? clip.width - 2 * side : room,
        height: clip.height - safe.top - safe.bottom
    };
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
    ctx.font = `${weight} ${MEASURE_PX}px ${font}`;
    return (text) => ctx.measureText(text).width / MEASURE_PX;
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
    const widths = words.map(measure);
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
    return best;
}
