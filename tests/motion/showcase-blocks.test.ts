import { describe, expect, it } from 'vitest';
import {
	coverBox,
	fitWords,
	safeBox,
	safeInsets,
	textMeasurer
} from '../../src/lib/motion/blocks/block-layout.js';
import {
	autoPhrases,
	LEAD,
	namedPhrases,
	phraseBox,
	phraseTimes
} from '../../src/lib/motion/blocks/kinetic-phrases.js';
import {
	arrowAt,
	fractions,
	keepIn,
	onPlane,
	rectOn
} from '../../src/lib/motion/blocks/arrows-geometry.js';
import {
	aspectOf,
	cameraOn,
	glide,
	partOf,
	screenLayout,
	WHOLE
} from '../../src/lib/motion/blocks/screen-camera.js';
import {
	tileOffset,
	wallPoint,
	wallSlots,
	wallTiles,
	wallTransform
} from '../../src/lib/motion/blocks/wall-layout.js';
import type { MotionWordRef } from '../../src/lib/motion/resolve.js';

const insets = (top: number, right: number, bottom: number, left: number) => ({
	top,
	right,
	bottom,
	left,
	notchY: 0,
	rightUpper: right
});
const landscape = { width: 1920, height: 1080 };
const portrait = { width: 1080, height: 1920 };
/** One em per letter, half an em per space. */
const measure = (text: string) => [...text].reduce((em, c) => em + (c === ' ' ? 0.5 : 1), 0);

/** Words said one after another, 0.3 s each; a number is a pause in seconds. */
function say(...parts: (string | number)[]): MotionWordRef[] {
	const words: MotionWordRef[] = [];
	let t = 0;
	for (const part of parts) {
		if (typeof part === 'number') {
			t += part;
			continue;
		}
		const text = part.replace(/[.,?!]$/, '');
		const at = { start: t, end: t + 0.25, localStart: t, localEnd: t + 0.25 };
		words.push({ text, raw: part, ...at } as MotionWordRef);
		t += 0.3;
	}
	return words;
}
const said = (phrases: { words: MotionWordRef[] }[]) =>
	phrases.map((p) => p.words.map((w) => w.text).join(' '));

describe('block layout', () => {
	it('uses the format’s safe area, or a small inset in a slot', () => {
		const clip = { ...portrait, slot: null, format: { safe: insets(288, 300, 672, 120) } };
		expect(safeInsets(clip)).toBe(clip.format.safe);
		expect(safeBox(clip)).toEqual({ x: 120, y: 288, width: 660, height: 960 });
		const slot = { ...clip, width: 800, height: 400, slot: 'panel' };
		expect(safeBox(slot)).toEqual({ x: 20, y: 20, width: 760, height: 360 });
	});

	it('stands in the middle of the frame where that costs little width', () => {
		const clip = { ...landscape, slot: null, format: { safe: insets(100, 162, 100, 38) } };
		expect(safeBox(clip)).toEqual({ x: 162, y: 100, width: 1596, height: 880 });
	});

	it('covers a frame with a picture of another shape', () => {
		expect(coverBox({ width: 640, height: 360 }, 1080, 1920)).toEqual({
			x: (1080 - 1920 * (16 / 9)) / 2,
			y: 0,
			width: 1920 * (16 / 9),
			height: 1920
		});
	});

	it('breaks words into the lines that allow the largest type', () => {
		const box = { width: 400, height: 400 };
		expect(fitWords(['aaaa', 'bbbb'], { box, max: 500, measure })).toEqual({
			size: 100,
			lines: [[0], [1]]
		});
		// Small type fits on one line: no needless break.
		expect(fitWords(['aaaa', 'bbbb'], { box, max: 20, measure })).toEqual({
			size: 20,
			lines: [[0, 1]]
		});
	});

	it('makes the type smaller for a word that is too long, never breaking it', () => {
		const words = ['a', 'x'.repeat(40)];
		const { size, lines } = fitWords(words, { box: { width: 400, height: 90 }, max: 80, measure });
		expect(size).toBeCloseTo(10, 5);
		expect(lines.flat()).toEqual([0, 1]);
		expect(fitWords([], { box: landscape, max: 80, measure }).lines).toEqual([]);
	});

	it('still measures where there is no canvas', () => {
		expect(textMeasurer('sans-serif', 800)('abc')).toBeGreaterThanOrEqual(0);
	});
});

describe('kinetic phrases', () => {
	it('breaks at punctuation, pauses and the word limit', () => {
		const words = say('One,', 'two', 'three', 0.6, 'four', 'five', 'six', 'seven');
		expect(said(autoPhrases(words, 3))).toEqual(['One', 'two three', 'four five six', 'seven']);
	});

	it('finds the phrases in order, so a repeated word means the next one', () => {
		const words = say('go', 'on', 'and', 'go', 'home');
		const phrases = namedPhrases(words, ['go', { say: 'go home', color: 'accent' }]);
		expect(phrases.map((p) => p.words.map((w) => words.indexOf(w)))).toEqual([[0], [3, 4]]);
		expect(phrases[1].color).toBe('accent');
	});

	it('says which phrase or option is wrong', () => {
		const words = say('small', 'steps');
		expect(() => namedPhrases(words, ['big steps'])).toThrow(/"big steps" is not in the bound/);
		expect(() => namedPhrases(words, ['steps', 'small'])).toThrow(/after the phrase before it/);
		expect(() => namedPhrases(words, [{ say: 'small', enter: 'spin' as never }])).toThrow(
			/"enter" must be one of flip, rise, slam/
		);
		expect(() => namedPhrases(words, [{ say: 'small', exit: 'spin' as never }])).toThrow(
			/"exit" must be one of fold, burst, drop/
		);
	});

	it('shows a phrase until the next one, or until its hold ends', () => {
		const phrases = autoPhrases(say('One.', 'Two.', 2, 'Three.'), 4);
		const [one, two, three] = phraseTimes(phrases, 3, 0.6);
		expect(one.start).toBeCloseTo(-LEAD);
		expect(one.gone).toBeCloseTo(two.start);
		expect(two.gone).toBeCloseTo(0.55 + 0.6);
		expect(three.gone).toBeLessThanOrEqual(3);
	});

	it('has the letters of a burst gone by the end of the clip', () => {
		const phrases = autoPhrases(say('Bang.'), 4).map((p) => ({ ...p, exit: 'burst' as const }));
		const [time] = phraseTimes(phrases, 0.8, 5);
		expect(time.gone).toBeCloseTo(0.8);
	});

	it('centres a phrase where it is asked to, inside the safe area', () => {
		const safe = { x: 100, y: 200, width: 800, height: 1000 };
		expect(phraseBox(safe, portrait)).toEqual(safe);
		const low = phraseBox(safe, portrait, 0.25, 0.5);
		expect(low).toEqual({ x: 100, y: 720, width: 340, height: 480 });
		expect(() => phraseBox(safe, portrait, 0.99)).toThrow(/outside the safe area/);
	});
});

describe('arrows geometry', () => {
	const plane = { x: -100, y: 50, width: 1000, height: 500 };

	it('reads fractions and refuses pixels', () => {
		expect(fractions([0.5, 1.1], 2, 'to')).toEqual([0.5, 1.1]);
		for (const bad of [[640, 360], [0.5], undefined, 'left', [0.1, NaN]])
			expect(() => fractions(bad, 2, 'arrows[0].to')).toThrow(/"arrows\[0\]\.to" must be \[x, y\]/);
		expect(() => fractions([1, 2, 3], 4, 'rect')).toThrow(/\[x, y, width, height\]/);
	});

	it('maps fractions onto the picture, also a turned one', () => {
		expect(onPlane([0.5, 0.5], plane)).toEqual([400, 300]);
		expect(rectOn([0.1, 0.2, 0.3, 0.4], plane)).toEqual({ x: 0, y: 150, width: 300, height: 200 });
		const turned = onPlane([1, 0.5], { ...plane, rotation: 90, pivot: { x: 400, y: 300 } });
		expect(turned[0]).toBeCloseTo(400);
		expect(turned[1]).toBeCloseTo(800);
	});

	it('draws the arrow from its tail to its tip, pointing along the curve', () => {
		expect(arrowAt([0, 0], [100, 0], 0, 1)).toEqual({
			d: 'M 0.00 0.00 Q 50.00 0.00 100.00 0.00',
			tip: [100, 0],
			angle: 0
		});
		expect(arrowAt([0, 0], [100, 0], 0.2, 0).tip).toEqual([0, 0]);
		const half = arrowAt([0, 0], [100, 0], 0.2, 0.5);
		expect(half.tip).toEqual([50, -10]);
		expect(half.angle).toBeCloseTo(0);
		expect(arrowAt([0, 0], [100, 0], 0.2, 1).angle).toBeGreaterThan(0);
		expect(arrowAt([0, 0], [100, 0], -0.2, 1).angle).toBeLessThan(0);
	});

	it('moves a label into the area only as far as needed', () => {
		const area = { x: 100, y: 100, width: 400, height: 200 };
		const size = { width: 100, height: 40 };
		expect(keepIn([300, 200], size, area)).toEqual([300, 200]);
		expect(keepIn([0, 900], size, area)).toEqual([150, 280]);
		expect(keepIn([0, 200], { width: 900, height: 40 }, area)).toEqual([300, 200]);
	});
});

describe('screen camera', () => {
	const both = { bar: true, caption: true };
	const inside = (
		box: { x: number; y: number; width: number; height: number },
		frame: { width: number; height: number }
	) =>
		box.x >= 0 &&
		box.y >= 0 &&
		box.x + box.width <= frame.width &&
		box.y + box.height <= frame.height;

	it('puts the caption beside the window in landscape and above it in portrait', () => {
		const wide = screenLayout(landscape, insets(184, 162, 386, 38), 16 / 9, both);
		expect(wide.beside).toBe(true);
		expect(wide.window.x + wide.window.width).toBeLessThan(wide.caption!.x);
		const tall = screenLayout(portrait, insets(288, 300, 672, 120), 16 / 9, both);
		expect(tall.beside).toBe(false);
		expect(tall.caption!.y).toBeGreaterThanOrEqual(288);
		expect(tall.caption!.y + tall.caption!.height).toBeLessThan(tall.window.y);
	});

	it('keeps any picture in every frame, in its own shape', () => {
		const safe = insets(60, 60, 60, 60);
		for (const frame of [landscape, portrait, { width: 1080, height: 1080 }])
			for (const aspect of [16 / 9, 1, 9 / 19.5])
				for (const caption of [true, false])
					for (const bar of [true, false]) {
						const at = screenLayout(frame, safe, aspect, { bar, caption });
						expect(inside(at.window, frame)).toBe(true);
						expect(at.window.width / (at.window.height - at.bar)).toBeCloseTo(aspect, 5);
						expect(at.bar > 0).toBe(bar);
						expect(at.caption !== null).toBe(caption);
						if (at.caption) expect(inside(at.caption, frame)).toBe(true);
					}
	});

	it('reads the rect of a stop', () => {
		expect(partOf(undefined, 0)).toBe(WHOLE);
		expect(partOf([0, 0.5, 0.5, 0.5], 0)).toEqual([0, 0.5, 0.5, 0.5]);
		for (const bad of [[100, 200, 300, 400], [0, 0, 0, 1], [0, 0, 1, 0], [0, 0], 'all'])
			expect(() => partOf(bad, 1)).toThrow(/stop 2 needs "rect"/);
	});

	it('glides from the whole picture through the stops', () => {
		const part: [number, number, number, number] = [0.5, 0.5, 0.5, 0.5];
		expect(glide([])).toEqual(WHOLE);
		expect(glide([{ part, done: 0.5 }])).toEqual([0.25, 0.25, 0.75, 0.75]);
		expect(
			glide([
				{ part, done: 1 },
				{ part: WHOLE, done: 1 }
			])
		).toEqual(WHOLE);
	});

	it('shows the part in the middle, and never anything outside the picture', () => {
		const source = { width: 1000, height: 500 };
		const view = { width: 500, height: 250 };
		expect(cameraOn(WHOLE, source, view)).toEqual({ scale: 0.5, x: 0, y: 0 });
		expect(cameraOn([0.4, 0.4, 0.2, 0.2], source, view)).toEqual({ scale: 2.5, x: -1000, y: -500 });
		const corner = cameraOn([0.9, 0.95, 0.1, 0.05], source, view);
		expect(corner.x + source.width * corner.scale).toBeCloseTo(view.width);
		expect(corner.y + source.height * corner.scale).toBeCloseTo(view.height);
		// A tall view of a wide picture is filled, not letterboxed.
		expect(cameraOn(WHOLE, source, { width: 200, height: 400 }).scale).toBe(0.8);
	});

	it('takes the shape from the aspect prop or the picture', () => {
		expect(aspectOf(undefined, { width: 300, height: 200 })).toBe(1.5);
		expect(aspectOf('16:9', landscape)).toBeCloseTo(16 / 9);
		expect(aspectOf(1.25, landscape)).toBe(1.25);
		for (const bad of ['wide', '0:9', 0])
			expect(() => aspectOf(bad, landscape)).toThrow(/"aspect" must be width:height/);
	});
});

describe('wall layout', () => {
	it('puts eight tiles around the middle one, the nearest first', () => {
		const slots = wallSlots(100, 50, 10);
		expect(slots).toHaveLength(8);
		expect(slots[0].x).toBe(-110);
		expect(slots[0].y).toBeCloseTo(7.2);
		expect(slots[1].x).toBe(110);
		expect(slots[1].y).toBeCloseTo(-7.2);
		expect(slots[2].x).toBeCloseTo(0);
		expect(slots[2].y).toBeCloseTo(-60);
		// No tile touches the middle one.
		for (const s of slots) expect(Math.abs(s.x) >= 110 || Math.abs(s.y) >= 60).toBe(true);
	});

	it('repeats few tiles and names a wrong one', () => {
		const [a, b] = [{ image: 'a.png' }, { footage: 'b' }];
		expect(wallTiles([a, b])).toEqual([a, b, a, b, a, b, a, b]);
		expect(wallTiles(Array(12).fill(a))).toHaveLength(8);
		expect(() => wallTiles([])).toThrow(/needs at least one/);
		expect(() => wallTiles(undefined)).toThrow(/needs at least one/);
		expect(() => wallTiles([a, {}])).toThrow(/tile 2 needs either/);
		expect(() => wallTiles([{ ...a, ...b }])).toThrow(/tile 1 needs either/);
		expect(() => wallTiles([null])).toThrow(/tile 1 needs either/);
	});

	it('shifts a footage tile so it shows its second when the wall opens', () => {
		expect(tileOffset(undefined, 90, 30)).toBe(0);
		expect(tileOffset(5, 90, 30)).toBe(2);
	});

	it('leaves the picture alone while the wall is closed', () => {
		const closed = { open: 0, scale: 0.3, tilt: 9 };
		expect(wallTransform(closed)).toBe('none');
		expect(wallTransform({ ...closed, open: 1 })).toBe(
			'scale(0.30000) rotateX(9.0000deg) rotateZ(-3.5000deg)'
		);
		const point = wallPoint([100, 900], closed, landscape);
		expect(point.x).toBeCloseTo(100);
		expect(point.y).toBeCloseTo(900);
		point.matrix.forEach((v, i) => expect(v).toBeCloseTo([1, 0, 0, 1][i]));
	});

	it('finds a point of the leaning wall, and how the wall lies there', () => {
		const pose = { open: 1, scale: 0.3, tilt: 9 };
		const at = (x: number, y: number) => wallPoint([x, y], pose, landscape);
		expect(at(960, 540)).toMatchObject({ x: 960, y: 540 });
		// The matrix is how far the point moves with the wall's x and y.
		const [p, right, down] = [at(-500, 1500), at(-499, 1500), at(-500, 1501)];
		const moved = [right.x - p.x, right.y - p.y, down.x - p.x, down.y - p.y];
		moved.forEach((v, i) => expect(v).toBeCloseTo(p.matrix[i], 3));
		// The lower part leans towards the camera, so it is larger.
		expect(at(960, 2000).matrix[0]).toBeGreaterThan(at(960, -900).matrix[0]);
	});
});
