// Layout and camera of the screen block, kept out of the component so they can be tested.
import type { Area, Box } from './block-layout.js';

type Size = { width: number; height: number };

/** Shares of the frame's shorter side. */
const MARGIN = 0.06;
const GAP = 0.045;
const BAR = 0.045;
/** The caption's height above the window, and its width beside it as a share of the frame's. */
const ABOVE = 0.17;
const BESIDE = 0.24;

/** From this width over height the caption stands beside the window: in less it would be small. */
const WIDE = 1.3;

/** The window (bar included), the bar's height and where captions go; all in clip pixels. */
export type ScreenLayout = { window: Box; bar: number; caption: Box | null; beside: boolean };

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** The largest window of the picture's `aspect` in `room`, in its middle. */
function windowIn(room: Box, aspect: number, bar: number): Box {
	const width = Math.max(0, Math.min(room.width, (room.height - bar) * aspect));
	const height = width / aspect + bar;
	return {
		x: room.x + (room.width - width) / 2,
		y: room.y + (room.height - height) / 2,
		width,
		height
	};
}

/**
 * Where the window and its caption stand. The window is a picture and may use the frame up to a
 * margin; the caption stays in the safe area: beside the window in a landscape frame, above it in
 * the others. `aspect` is width over height of the picture in the window.
 */
export function screenLayout(
	{ width: W, height: H, safe }: Area,
	aspect: number,
	opts: { bar: boolean; caption: boolean }
): ScreenLayout {
	const unit = Math.min(W, H);
	const [margin, gap] = [MARGIN * unit, GAP * unit];
	const bar = opts.bar ? Math.round(BAR * unit) : 0;
	const room = { x: margin, y: margin, width: W - 2 * margin, height: H - 2 * margin };
	const beside = W > H * WIDE;
	if (!opts.caption) return { window: windowIn(room, aspect, bar), bar, caption: null, beside };
	if (beside) {
		const width = BESIDE * W;
		const x = W - safe.right - width;
		const window = windowIn({ ...room, width: x - gap - margin }, aspect, bar);
		const height = Math.max(0, Math.min(H - safe.top - safe.bottom, 0.5 * H));
		const y = clamp((H - height) / 2, safe.top, H - safe.bottom - height);
		return { window, bar, caption: { x, y, width, height }, beside };
	}
	const height = ABOVE * unit;
	const head = height + gap;
	const top = safe.top + head;
	const window = windowIn({ ...room, y: top, height: H - margin - top }, aspect, bar);
	// Both together stand around the middle of the safe area.
	const middle = safe.top + (H - safe.top - safe.bottom) / 2;
	const y = Math.max(safe.top, middle - (head + window.height) / 2);
	// Centred over the window, clear of what a platform draws at the sides so high in the frame.
	const half = Math.max(0, W / 2 - Math.max(safe.left, safe.rightUpper));
	return {
		window: { ...window, y: y + head },
		bar,
		caption: { x: W / 2 - half, y, width: 2 * half, height },
		beside
	};
}

/** A part of the recording, as fractions of it: [x, y, width, height]. */
export type Part = [number, number, number, number];
export const WHOLE: Part = [0, 0, 1, 1];

/** Reads a stop's `rect`, or throws naming the stop. */
export function partOf(rect: unknown, stop: number): Part {
	if (rect === undefined) return WHOLE;
	const ok =
		Array.isArray(rect) &&
		rect.length === 4 &&
		rect.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) &&
		rect[2] > 0 &&
		rect[3] > 0;
	if (ok) return rect as Part;
	throw new Error(
		`screen: stops[${stop}] needs "rect": [x, y, width, height] in fractions of the picture (0–1), not pixels (got ${JSON.stringify(rect)}).`
	);
}

/**
 * Where the camera is after gliding through `stops`, each a part of the picture and how far the
 * glide to it is (0–1, eased). Starts on the whole picture.
 */
export function glide(stops: { part: Part; done: number }[]): Part {
	return stops.reduce<Part>(
		(from, { part, done }) => from.map((v, i) => v + (part[i] - v) * done) as Part,
		WHOLE
	);
}

/**
 * Scale and shift that show `part` of a `source` picture in a `view`: all of the part, unless
 * that would show something outside the picture (then the picture fills the view).
 */
export function cameraOn(
	part: Part,
	source: Size,
	view: Size
): { scale: number; x: number; y: number } {
	const fits = Math.min(
		view.width / (part[2] * source.width),
		view.height / (part[3] * source.height)
	);
	const scale = Math.max(fits, view.width / source.width, view.height / source.height);
	const shift = (middle: number, length: number, room: number) =>
		Math.min(0, Math.max(room - length * scale, room / 2 - middle * length * scale));
	return {
		scale,
		x: shift(part[0] + part[2] / 2, source.width, view.width),
		y: shift(part[1] + part[3] / 2, source.height, view.height)
	};
}

/** Shape of the picture in the window: the `aspect` prop, else the picture's own. */
export function aspectOf(aspect: unknown, source: Size): number {
	if (aspect === undefined) return source.width / source.height;
	const [w, h = 1] = String(aspect).split(':').map(Number);
	if (w > 0 && h > 0) return w / h;
	throw new Error(
		`screen: "aspect" must be width:height like "16:9", or a number (got ${JSON.stringify(aspect)}).`
	);
}
