// Layout shared by the showcase blocks (wall, kinetic, arrows, screen), kept out of the
// components so it can be tested.
import type { SafeInsets } from '../format.js';

export type Box = { x: number; y: number; width: number; height: number };

/** Inset of a clip in a slot, as a share of its shorter side: the slot is already placed. */
const SLOT_INSET = 0.05;
/** The safe area is narrowed to stand in the middle of the frame if that costs less than this. */
const CENTRE_COST = 0.1;

type Placed = {
	width: number;
	height: number;
	slot: string | null;
	format: { safe: SafeInsets };
};

/** Insets of the part of a clip where text may go: the format's, or a small one in a slot. */
export function safeInsets(clip: Placed): SafeInsets {
	if (!clip.slot) return clip.format.safe;
	const inset = SLOT_INSET * Math.min(clip.width, clip.height);
	const [top, right, bottom, left] = [inset, inset, inset, inset];
	return { top, right, bottom, left, notchY: clip.height - inset, rightUpper: inset };
}

/**
 * The part of a clip where text may go. Platforms keep more of one side free than of the other;
 * where that is little, the box stands in the middle of the frame instead.
 */
export function safeBox(clip: Placed): Box {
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
export function coverBox(
	source: { width: number; height: number },
	width: number,
	height: number
): Box {
	const s = Math.max(width / source.width, height / source.height);
	const [w, h] = [source.width * s, source.height * s];
	return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}

/** Width of a text in em, in one font. */
export type MeasureEm = (text: string) => number;

/** Font size the measuring canvas uses: large, so rounding to whole pixels does not matter. */
const MEASURE_PX = 200;

/** Measures text in a font on a canvas. Fonts are loaded before a block mounts. */
export function textMeasurer(font: string, weight: number): MeasureEm {
	const ctx = document.createElement('canvas').getContext('2d');
	if (!ctx) return (text) => 0.6 * text.length;
	ctx.font = `${weight} ${MEASURE_PX}px ${font}`;
	return (text) => ctx.measureText(text).width / MEASURE_PX;
}

/** Text broken into lines of word indexes, at one font size. */
export type FittedText = { size: number; lines: number[][] };

/** Breaks words (widths in em) into lines at most `limit` em wide. */
function wrap(widths: number[], space: number, limit: number): { lines: number[][]; em: number } {
	const lines: number[][] = [];
	let em = 0;
	let line = 0;
	widths.forEach((w, i) => {
		const longer = line + space + w;
		if (i && longer <= limit + 1e-6) {
			lines[lines.length - 1].push(i);
			line = longer;
		} else {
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
export function fitWords(
	words: string[],
	opts: {
		box: { width: number; height: number };
		max: number;
		measure: MeasureEm;
		lineHeight?: number;
	}
): FittedText {
	const { box, max, measure, lineHeight = 1 } = opts;
	const widths = words.map(measure);
	const space = measure(' ');
	let best: FittedText = { size: 0, lines: [] };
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
