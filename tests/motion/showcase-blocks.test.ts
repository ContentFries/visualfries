import { describe, expect, it, vi } from 'vitest';
import { NEUTRAL_BRAND } from '../../src/lib/motion/brand.js';
import { footageFrameAt } from '../../src/lib/motion/footage.js';
import { slotArea } from '../../src/lib/motion/format.js';
import {
	blockArea,
	coverBox,
	filmOf,
	fitWords,
	keepIn,
	safeBox,
	textMeasurer
} from '../../src/lib/motion/blocks/block-layout.js';
import {
	colorOf,
	needsAt,
	oneOf,
	pageId,
	share,
	textOn
} from '../../src/lib/motion/blocks/block-props.js';
import {
	autoPhrases,
	fallen,
	flown,
	LEAD,
	namedPhrases,
	phraseBox,
	phraseTimes
} from '../../src/lib/motion/blocks/kinetic-phrases.js';
import {
	arrowAt,
	fractions,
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
	dueFrame,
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
	it('uses the frame and the format’s safe area', () => {
		const clip = { ...portrait, slotArea: null, format: { safe: insets(288, 300, 672, 120) } };
		expect(blockArea(clip)).toEqual({ ...portrait, safe: clip.format.safe });
		expect(safeBox(blockArea(clip))).toEqual({ x: 120, y: 288, width: 660, height: 960 });
	});

	it('uses the slot and its own insets for a clip in a slot, whose size is the frame’s', () => {
		const format = { ...portrait, safe: insets(288, 300, 672, 120) };
		const at = (slot: { x: number; y: number; width: number; height: number }) =>
			blockArea({ ...portrait, format, slotArea: slotArea(slot, format) });
		// The panel under a 9:16 strip: a part of it lies under the platform's bottom UI.
		const panel = at({ x: 0, y: 864, width: 1080, height: 1056 });
		expect(panel).toMatchObject({ width: 1080, height: 1056 });
		expect(panel.safe).toMatchObject({ right: 300, bottom: 672, left: 120, rightUpper: 300 });
		// An edge inside the safe area still gets a small inset.
		expect(panel.safe.top).toBeCloseTo(52.8);
		const box = safeBox(panel);
		expect(box.y + box.height).toBeCloseTo(384);
		// A slot that is still outside the safe area leaves no room, never a negative one.
		const below = safeBox(at({ x: 0, y: 1900, width: 1080, height: 1056 }));
		expect(below.height).toBe(0);
	});

	it('stands in the middle of the frame where that costs little width', () => {
		expect(safeBox({ ...landscape, safe: insets(100, 162, 100, 38) })).toEqual({
			x: 162,
			y: 100,
			width: 1596,
			height: 880
		});
	});

	it('takes the footage on screen, not the project’s first one', () => {
		const footage = { talk: { width: 640 }, rec: { width: 360 } };
		expect(filmOf({ footage, shown: () => ({ source: 'rec' }) })).toBe(footage.rec);
		expect(filmOf({ footage, shown: () => null })).toBe(footage.talk);
		expect(filmOf({ footage: {}, shown: () => null })).toBeUndefined();
	});

	it('moves a box into the area only as far as needed', () => {
		const area = { x: 100, y: 100, width: 400, height: 200 };
		const size = { width: 100, height: 40 };
		expect(keepIn([300, 200], size, area)).toEqual([300, 200]);
		expect(keepIn([0, 900], size, area)).toEqual([150, 280]);
		expect(keepIn([0, 200], { width: 900, height: 40 }, area)).toEqual([300, 200]);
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
			lines: [[0], [1]],
			width: 400
		});
		// Small type fits on one line: no needless break.
		expect(fitWords(['aaaa', 'bbbb'], { box, max: 20, measure })).toEqual({
			size: 20,
			lines: [[0, 1]],
			width: 170
		});
	});

	it('makes the type smaller for a word that is too long, never breaking it', () => {
		const words = ['a', 'x'.repeat(40)];
		const { size, lines } = fitWords(words, { box: { width: 400, height: 90 }, max: 80, measure });
		expect(size).toBeCloseTo(10, 5);
		expect(lines.flat()).toEqual([0, 1]);
		const nothing = { size: 0, lines: [], width: 0 };
		expect(fitWords([], { box: landscape, max: 80, measure })).toEqual(nothing);
		expect(fitWords(words, { box: { width: 0, height: 0 }, max: 80, measure })).toEqual(nothing);
	});

	it('fits a font that is wider at small sizes, and gives the width it really has', () => {
		// 1 em per letter at 200 px, a fifth more below 20 px.
		const optical = (text: string, px = 200) => measure(text) * (px < 20 ? 1.2 : 1);
		const box = { width: 400, height: 400 };
		const small = fitWords(['x'.repeat(40)], { box, max: 80, measure: optical });
		expect(small.width).toBeCloseTo(400, 5);
		expect(small.size).toBeCloseTo(400 / 48, 5);
		const large = fitWords(['xx', 'xx'], { box, max: 80, measure: optical });
		expect(large).toEqual({ size: 80, lines: [[0, 1]], width: 360 });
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

	it('breaks at punctuation inside closing quotes and brackets too', () => {
		for (const close of ['"', '”', '“', '»', '’', ')', '."', '”)']) {
			const [first, next] = say('Hello', 'Next');
			const words = [{ ...first, raw: `Hello.${close}` }, next];
			expect(said(autoPhrases(words, 4)), close).toEqual(['Hello', 'Next']);
		}
		const [first, next] = say('"Hello"', 'Next');
		expect(autoPhrases([{ ...first, raw: '"Hello"' }, next], 4)).toHaveLength(1);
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
		expect(() => namedPhrases(words, ['small', { text: 'steps' } as never])).toThrow(
			/phrases\[1\] needs "say"/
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

	it('leaves only when the last word has landed, also in fast speech and at the end', () => {
		/** Words of `each` seconds without a pause between them. */
		const fast = (count: number, each: number) =>
			Array.from({ length: count }, (_, i) => ({
				...say('go')[0],
				localStart: i * each,
				localEnd: (i + 1) * each
			}));
		for (const each of [0.12, 0.15, 0.2, 0.35, 0.6])
			for (const exit of ['fold', 'burst', 'drop'] as const)
				for (const perPhrase of [1, 2]) {
					const phrases = autoPhrases(fast(4, each), perPhrase).map((p) => ({ ...p, exit }));
					// The clip ends with the last word: no time for a whole burst after it.
					const times = phraseTimes(phrases, 4 * each, 0.6);
					times.forEach((time, i) => {
						const last = phrases[i].words[perPhrase - 1].localStart - LEAD;
						const label = `${exit}, ${perPhrase} × ${each} s, phrase ${i}`;
						// A word fades in within 0.08 s: it is fully drawn before it leaves.
						expect(time.leave - last, label).toBeGreaterThan(0.075);
						expect(time.gone, label).toBeGreaterThanOrEqual(time.leave);
						expect(time.gone, label).toBeLessThanOrEqual(4 * each + 1e-9);
					});
				}
	});

	it('flies and falls the same way in a shorter exit, every word of it', () => {
		expect(flown(0)).toBe(0);
		expect(flown(1)).toBe(0.5);
		expect(fallen(0.1, 0, 3)).toBeCloseTo(0.05);
		expect(fallen(0.1, 2, 3)).toBe(0);
		// The last of many words falls too, before the phrase is gone.
		expect(fallen(0.6, 24, 25)).toBeGreaterThan(0);
	});

	it('centres a phrase where it is asked to, moved into the safe area', () => {
		const safe = { x: 100, y: 200, width: 800, height: 1000 };
		const size = { width: 400, height: 200 };
		expect(phraseBox(safe, portrait, size)).toEqual({ x: 300, y: 600, ...size });
		expect(phraseBox(safe, portrait, size, 0.5, 0.5)).toEqual({ x: 340, y: 860, ...size });
		// Every value works in every format; the type keeps its size.
		expect(phraseBox(safe, portrait, size, 0, 0)).toEqual({ x: 100, y: 200, ...size });
		expect(phraseBox(safe, portrait, size, 1, 0.75)).toEqual({ x: 500, y: 1000, ...size });
		expect(() => phraseBox(safe, portrait, size, 540)).toThrow(/"x" must be a number from 0 to 1/);
	});
});

describe('block props', () => {
	const brand = {
		...NEUTRAL_BRAND,
		colors: {
			...NEUTRAL_BRAND.colors,
			primary: 'linear-gradient(90deg, #1e3a8a, #000)',
			onPrimary: '#fefefe',
			extra: { sky: '#00aaff' }
		}
	};
	const { accent, onAccent } = brand.colors;

	it('names a wrong option, share or missing moment', () => {
		oneOf('arrows: "on"', undefined, ['frame']);
		oneOf('arrows: "on"', 'frame', ['frame']);
		expect(() => oneOf('arrows: "on"', 'fotage', ['frame', 'footage'])).toThrow(
			'arrows: "on" must be one of frame, footage (got "fotage").'
		);
		expect(share('dim', undefined, 0)).toBe(0);
		expect(share('dim', 0.4, 0)).toBe(0.4);
		for (const bad of ['half', 1.5, -1, NaN, null])
			expect(() => share('arrows: "dim"', bad, 0)).toThrow(/"dim" must be a number from 0 to 1/);
		for (const at of [0, 1.5, 'cue+0.2'])
			expect(() => needsAt('arrows: rings[0]', { at })).not.toThrow();
		for (const bad of [{}, { at: ' ' }, { at: null }, null, undefined])
			expect(() => needsAt('arrows: rings[0]', bad)).toThrow(/^arrows: rings\[0\] needs "at"/);
	});

	it('reads the brand’s colours by every name they have, and CSS colours', () => {
		for (const name of ['accent', 'brand.accent', 'var(--brand-accent)'])
			expect(colorOf('color', name, brand)).toBe(accent);
		expect(colorOf('color', 'var(--brand-on-accent)', brand)).toBe(onAccent);
		expect(colorOf('color', 'var(--brand-extra-sky)', brand)).toBe('#00aaff');
		// A line cannot be a gradient: its first colour.
		expect(colorOf('color', 'primary', brand)).toBe('#1e3a8a');
		for (const css of ['gold', '#1e3a8a', 'rgb(1 2 3 / 0.5)', 'hsl(20 50% 50%)'])
			expect(colorOf('color', css, brand)).toBe(css);
		for (const bad of ['acent', 'var(--mine)', 12, ''])
			expect(() => colorOf('arrows: "color"', bad, brand)).toThrow(
				/^arrows: "color" must be text, accent, primary/
			);
		expect(() => colorOf('color', 'brand.acent', brand)).toThrow(/Unknown brand colour/);
	});

	it('writes on a colour in one that is readable on it', () => {
		expect(textOn(accent, brand)).toBe(onAccent);
		expect(textOn('#1e3a8a', brand)).toBe('#fefefe');
		expect(textOn('navy', brand)).toBe('#ffffff');
		expect(textOn('gold', brand)).toBe(brand.colors.background);
	});

	it('gives ids no other copy of the module on the page gives', async () => {
		const first = pageId('spot');
		vi.resetModules();
		const other = await import('../../src/lib/motion/blocks/block-props.js');
		expect(other.pageId).not.toBe(pageId);
		expect(new Set([first, other.pageId('spot'), pageId('spot')]).size).toBe(3);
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
		const wide = screenLayout({ ...landscape, safe: insets(184, 162, 386, 38) }, 16 / 9, both);
		expect(wide.beside).toBe(true);
		expect(wide.window.x + wide.window.width).toBeLessThan(wide.caption!.x);
		const tall = screenLayout({ ...portrait, safe: insets(288, 300, 672, 120) }, 16 / 9, both);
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
						const at = screenLayout({ ...frame, safe }, aspect, { bar, caption });
						expect(inside(at.window, frame)).toBe(true);
						expect(at.window.width / (at.window.height - at.bar)).toBeCloseTo(aspect, 5);
						expect(at.bar > 0).toBe(bar);
						expect(at.caption !== null).toBe(caption);
						if (at.caption) expect(inside(at.caption, frame)).toBe(true);
					}
	});

	it('never has a negative size in a slot that is still opening', () => {
		for (const [width, height] of [
			[1080, 4],
			[4, 1080]
		]) {
			const at = screenLayout({ width, height, safe: insets(9, 9, 9, 9) }, 16 / 9, both);
			for (const box of [at.window, at.caption!])
				expect(Math.min(box.width, box.height), `${width} × ${height}`).toBeGreaterThanOrEqual(0);
		}
	});

	it('reads the rect of a stop', () => {
		expect(partOf(undefined, 0)).toBe(WHOLE);
		expect(partOf([0, 0.5, 0.5, 0.5], 0)).toEqual([0, 0.5, 0.5, 0.5]);
		for (const bad of [[100, 200, 300, 400], [0, 0, 0, 1], [0, 0, 1, 0], [0, 0], 'all'])
			expect(() => partOf(bad, 1)).toThrow(/stops\[1\] needs "rect"/);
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
		// A label stands once: a repeated picture is decoration.
		const labels = wallTiles([{ ...a, label: 'Monday' }, b]).map((tile) => tile.label);
		expect(labels.filter(Boolean)).toEqual(['Monday']);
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

	it('shows the asked second without a cut list, also when the footage has not begun or is over', () => {
		const talk = { startFrame: 150, total: 300, first: 0, last: 299, url: 'talk/' } as never;
		for (const start of [0, 200, 600]) {
			const clip = {
				footage: { talk },
				footageMap: null,
				programStartFrame: start,
				shown: () => null
			};
			const offset = tileOffset(2, dueFrame(clip, 'talk', 6), 30);
			const drawn = footageFrameAt(
				clip.footage,
				null,
				'talk',
				start + 6,
				'plate',
				Math.round(offset * 30)
			);
			expect(drawn.frame, `clip at frame ${start}`).toBe(60);
		}
	});

	it('takes the frame from the cut list when there is one', () => {
		const clip = { footage: {}, footageMap: {} as never, programStartFrame: 600 };
		const shown = (_?: string, frame = 0) => ({ source: 'talk', frame: 40 + frame });
		expect(dueFrame({ ...clip, shown }, 'talk', 6)).toBe(46);
		expect(dueFrame({ ...clip, shown: () => null }, 'talk', 6)).toBe(0);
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
