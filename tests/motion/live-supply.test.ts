// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { programFootageAt, type FootageMap } from '../../src/lib/motion/footage-map.js';
import type { StageSegment } from '../../src/lib/motion/segments.js';
import {
	assignVideos,
	bufferedAfter,
	createGrace,
	footageStretches,
	GRACE_MS,
	hasRoom,
	inside,
	MAX_AHEAD,
	needsAt,
	nextFootage,
	preloads,
	ROOM,
	sameStretches,
	stocked,
	supplyOf,
	surplus,
	worstSupply,
	type VideoSupply
} from '../../src/lib/motion/live-supply.js';

const fps = 25;

type Staged = Pick<StageSegment, 'footageMap' | 'transitions' | 'hold'>;
type Cut = [source: string, startFrame: number, frames: number, srcIn: number, last?: number];

const mapOf = (cuts: Cut[], totals: FootageMap['totals'] = {}): FootageMap => ({
	frames: Math.max(...cuts.map(([, start, frames]) => start + frames)),
	totals: { talk: 5000, broll: 5000, city: 5000, ...totals },
	spans: cuts.map(([source, startFrame, frames, srcIn, last], i) => ({
		owner: `c${i}`,
		kind: 'cut',
		source,
		startFrame,
		frames,
		srcIn,
		...(last === undefined ? {} : { last })
	})),
	windows: []
});

const staged = (map: FootageMap | null, over: Partial<Staged> = {}): Staged => ({
	footageMap: map,
	transitions: [],
	...over
});

/** A wipe from `out` to `into`, `frames` long, centred on the cut. */
function wipe(map: FootageMap, out: number, into: number, frames: number) {
	const cutFrame = map.spans[into].startFrame;
	const window = { startFrame: cutFrame - frames / 2, frames, cutFrame };
	const between = { owner: `c${into}`, outgoing: `c${out}` };
	map.windows.push({ ...window, ...between } as FootageMap['windows'][number]);
	return {
		id: 't',
		kind: 'cut',
		type: 'wipe',
		align: 'center',
		params: {},
		...window,
		...between
	} as unknown as StageSegment['transitions'][number];
}

describe('the program’s footage as stretches', () => {
	it('shows what the footage map shows, frame by frame', () => {
		const map = mapOf(
			[
				['talk', 0, 50, 10],
				['broll', 50, 50, 0],
				['talk', 100, 60, 400, 430],
				['talk', 160, 40, 900]
			],
			{ broll: 40 }
		);
		const stretches = footageStretches(staged(map), 200);
		expect(stretches).toHaveLength(4);
		for (let f = 0; f < 200; f++) {
			const view = programFootageAt(map, f)!;
			expect(needsAt(stretches, f)).toMatchObject([
				{ side: 'a', source: view.source, frame: view.frame }
			]);
		}
	});

	it('has none without a footage map', () => {
		expect(footageStretches(staged(null), 100)).toEqual([]);
		expect(needsAt([], 3)).toEqual([]);
		expect(nextFootage([], 3, 500)).toEqual([]);
	});

	it('goes on over a cut that changes nothing, and knows cuts from the rest', () => {
		const map = mapOf([
			['talk', 0, 50, 10],
			['talk', 50, 50, 60],
			['broll', 100, 50, 0]
		]);
		const stretches = footageStretches(staged(map), 150);
		expect(stretches).toHaveLength(2);
		expect(sameStretches(stretches, 40, 60)).toBe(true);
		expect(sameStretches(stretches, 99, 100)).toBe(false);
	});

	it('knows held frames and how much is left to play', () => {
		const map = mapOf([['talk', 0, 50, 0]], { talk: 40 });
		const stretches = footageStretches(staged(map), 50);
		expect(needsAt(stretches, 10)[0]).toMatchObject({ held: false, left: 29 });
		expect(needsAt(stretches, 39)[0]).toMatchObject({ frame: 39, held: true, left: 0 });
		expect(needsAt(stretches, 45)[0]).toMatchObject({ frame: 39, held: true, left: 0 });
	});

	it('holds the picture under an end card and past the footage', () => {
		const map = mapOf([['talk', 0, 100, 10]]);
		const card = footageStretches(staged(map, { hold: { from: 60, clips: ['card'] } }), 120);
		expect(needsAt(card, 59)[0]).toMatchObject({ frame: 69 });
		expect(needsAt(card, 110)[0]).toMatchObject({ frame: 69, held: true, left: 0 });
	});

	it('shows both sides of a transition and plays on from side b to side a', () => {
		const map = mapOf([
			['talk', 0, 100, 0],
			['broll', 100, 100, 50]
		]);
		const stretches = footageStretches(staged(map, { transitions: [wipe(map, 0, 1, 20)] }), 200);
		expect(needsAt(stretches, 80).map((n) => [n.side, n.source])).toEqual([['a', 'talk']]);
		expect(needsAt(stretches, 95).map((n) => [n.side, n.source, n.frame])).toEqual([
			['a', 'talk', 95],
			['b', 'broll', 45]
		]);
		expect(needsAt(stretches, 110).map((n) => [n.side, n.source, n.frame])).toEqual([
			['a', 'broll', 60]
		]);
		// Side b plays on into the picture: there is more than the window left.
		expect(needsAt(stretches, 95)[1].left).toBe(104);
		expect(nextFootage(stretches, 60, 500)).toEqual([
			{ source: 'broll', frame: 40, left: 109, beside: false }
		]);
		expect(nextFootage(stretches, 95, 500)).toEqual([]);
	});
});

describe('the footage to load ahead', () => {
	const map = mapOf([
		['talk', 0, 100, 0],
		['broll', 100, 100, 75],
		['talk', 200, 100, 100],
		['city', 300, 100, 5],
		['broll', 400, 100, 900]
	]);
	const stretches = footageStretches(staged(map), 500);

	it('finds the next ones within reach, nearest first, one per source', () => {
		expect(nextFootage(stretches, 10, 500).map((n) => [n.source, n.frame])).toEqual([
			['broll', 75],
			['talk', 100],
			['city', 5]
		]);
		expect(nextFootage(stretches, 10, 200).map((n) => n.source)).toEqual(['broll', 'talk']);
		expect(nextFootage(stretches, 10, 50)).toEqual([]);
		expect(nextFootage(stretches, 450, 500)).toEqual([]);
	});

	it('finds the jump after a held frame, though the footage lines up with the one before', () => {
		const held = mapOf([
			['talk', 0, 100, 0, 24],
			['talk', 100, 100, 100]
		]);
		expect(nextFootage(footageStretches(staged(held), 200), 50, 500)).toEqual([
			{ source: 'talk', frame: 100, left: 99, beside: false }
		]);
	});

	it('knows a source that is still on screen when its next stretch starts', () => {
		const jump = mapOf([
			['talk', 0, 100, 0],
			['talk', 100, 100, 1000]
		]);
		const cut = footageStretches(staged(jump), 200);
		expect(nextFootage(cut, 10, 500)).toEqual([
			{ source: 'talk', frame: 1000, left: 99, beside: false }
		]);
		const over = footageStretches(staged(jump, { transitions: [wipe(jump, 0, 1, 20)] }), 200);
		expect(nextFootage(over, 10, 500)[0]).toMatchObject({ source: 'talk', beside: true });
	});
});

describe('the videos to load ahead', () => {
	const next = (source: string, frame: number, beside = false) => ({
		source,
		frame,
		left: 50,
		beside
	});
	const using = (source: string, end: number, kind: 'screen' | 'block' = 'screen') => ({
		kind,
		source,
		buffered: [[0, end]] as [number, number][]
	});
	const names = (list: ReturnType<typeof preloads>) =>
		list.map((p) => `${p.kind} ${p.source} ${Math.floor(p.time * fps)}`);

	it('takes the nearest two, never more', () => {
		const coming = ['a', 'b', 'c', 'd'].map((source, i) => next(source, i * 10));
		expect(MAX_AHEAD).toBe(2);
		expect(names(preloads(coming, [], null, fps))).toEqual(['screen a 0', 'screen b 10']);
		expect(preloads(coming, [], -20, fps)).toHaveLength(2);
	});

	it('needs none where the video on screen can jump there', () => {
		const inUse = [using('talk', 10)];
		expect(preloads([next('talk', 200)], inUse, null, fps)).toEqual([]);
		expect(names(preloads([next('talk', 300)], inUse, null, fps))).toEqual(['screen talk 300']);
		expect(names(preloads([next('talk', 200, true)], inUse, null, fps))).toHaveLength(1);
	});

	it('takes one for a block as far off the picture as the block is now', () => {
		const inUse = [using('talk', 10), using('talk', 10, 'block')];
		expect(names(preloads([next('broll', 200)], inUse, -20, fps))).toEqual([
			'screen broll 200',
			'block broll 180'
		]);
		expect(names(preloads([next('broll', 5)], inUse, -20, fps))[1]).toBe('block broll 0');
		// The block's own video of the source seeks there itself.
		expect(names(preloads([next('talk', 300)], inUse, -20, fps))).toEqual(['screen talk 300']);
	});
});

describe('which video shows what', () => {
	const video = (source: string, time: number, onScreen = false) => ({ source, time, onScreen });

	it('takes the video already there, then the one on screen, then any', () => {
		const videos = [video('talk', 4, true), video('talk', 40), video('broll', 0)];
		expect(assignVideos([{ source: 'talk', time: 40.02 }], videos)).toEqual([1]);
		expect(assignVideos([{ source: 'talk', time: 80 }], videos)).toEqual([0]);
		expect(assignVideos([{ source: 'broll', time: 9 }], videos)).toEqual([2]);
		expect(assignVideos([{ source: 'city', time: 9 }], videos)).toEqual([null]);
	});

	it('gives two places of one source two videos, and one place one', () => {
		const videos = [video('talk', 4, true)];
		const two = [
			{ source: 'talk', time: 40 },
			{ source: 'talk', time: 4 }
		];
		expect(assignVideos(two, videos)).toEqual([null, 0]);
		expect(assignVideos([two[1], two[1]], videos)).toEqual([0, 0]);
	});
});

describe('which videos to unload', () => {
	const next = [{ source: 'broll', frame: 200, left: 50, beside: false }];
	const video = (source: string, unused: number, over = {}) => ({
		source,
		time: 2,
		loading: false,
		unused,
		...over
	});

	it('unloads what still loads for nothing soon, and the rest after a while', () => {
		expect(surplus(video('talk', 100, { loading: true }), next, fps)).toBe(false);
		expect(surplus(video('talk', 300, { loading: true }), next, fps)).toBe(true);
		expect(surplus(video('talk', 300), next, fps)).toBe(false);
		expect(surplus(video('talk', 4000), next, fps)).toBe(true);
		expect(surplus(video('talk', 4000), [], fps)).toBe(true);
	});

	it('keeps a video of a source that comes, unless it loads another part of it', () => {
		expect(surplus(video('broll', 9000), next, fps)).toBe(false);
		expect(surplus(video('broll', 300, { loading: true }), next, fps)).toBe(true);
		expect(surplus(video('broll', 9000, { loading: true, time: 8 }), next, fps)).toBe(false);
	});
});

describe('whether footage is there', () => {
	const video = (over: Partial<VideoSupply> = {}): VideoSupply => ({
		seeking: false,
		readyState: 4,
		currentTime: 5,
		failed: false,
		buffered: [[0, 20]],
		duration: 60,
		idle: false,
		...over
	});
	const at = (time: number, held = false, left = 500) => ({ time, held, left });

	it('is there, late while it seeks in loaded data, missing when not loaded', () => {
		expect(supplyOf(video(), at(5), fps)).toBe('there');
		expect(supplyOf(video({ seeking: true, readyState: 1 }), at(5), fps)).toBe('late');
		expect(supplyOf(video(), at(12), fps)).toBe('late');
		expect(supplyOf(video({ readyState: 2 }), at(5), fps)).toBe('late');
		expect(supplyOf(video({ readyState: 2, buffered: [[0, 5]] }), at(5), fps)).toBe('missing');
		// Only its first frames are in: they would run out within the grace.
		const few = video({ readyState: 2, buffered: [[0, 5.1]] });
		expect(supplyOf(few, at(5), fps)).toBe('missing');
		expect(supplyOf(few, at(5, false, 3), fps)).toBe('late');
		expect(supplyOf(video({ seeking: true }), at(40), fps)).toBe('missing');
		expect(supplyOf(video({ readyState: 0, buffered: [] }), at(5), fps)).toBe('missing');
		expect(supplyOf(video({ failed: true }), at(5), fps)).toBe('missing');
	});

	it('asks no more than the frame of held footage and of a video at its end', () => {
		const ran = { readyState: 2, buffered: [[0, 5]] as [number, number][] };
		expect(supplyOf(video(ran), at(5, true), fps)).toBe('there');
		const short = video({ ...ran, duration: 5.02, currentTime: 5 });
		expect(supplyOf(short, at(5), fps)).toBe('there');
		// A proxy a frame or two shorter than its source.
		expect(supplyOf(short, at(5.3), fps)).toBe('there');
	});

	it('goes on with headroom, or with all there is left', () => {
		const slow = (end: number, over = {}) =>
			video({ readyState: 2, buffered: [[0, end]], ...over });
		const want = (left: number) => ({ time: 5, left });
		expect(stocked(slow(5.5), want(500), fps)).toBe(false);
		expect(stocked(slow(6.1), want(500), fps)).toBe(true);
		expect(stocked(slow(5.5), want(10), fps)).toBe(true);
		expect(stocked(slow(5), want(0), fps)).toBe(true);
		expect(stocked(slow(5.5, { duration: 5.5 }), want(500), fps)).toBe(true);
		expect(stocked(slow(5.1, { readyState: 4 }), want(500), fps)).toBe(true);
		expect(stocked(slow(5.1, { readyState: 3, idle: true }), want(500), fps)).toBe(true);
		expect(stocked(slow(9, { seeking: true }), want(500), fps)).toBe(false);
		expect(stocked(slow(9, { readyState: 1 }), want(500), fps)).toBe(false);
		expect(stocked(slow(9, { failed: true }), want(500), fps)).toBe(false);
		expect(stocked(slow(9, { currentTime: 4 }), want(500), fps)).toBe(false);
	});

	it('leaves the link to the next videos only with plenty buffered, and until it runs low', () => {
		const loaded = (seconds: number, over = {}) => video({ buffered: [[0, 5 + seconds]], ...over });
		const want = (left: number) => ({ time: 5, left });
		expect(hasRoom(loaded(ROOM.start + 0.1), want(500), false, fps)).toBe(true);
		// The browser thinks it can play through: not with others on the same link.
		expect(hasRoom(loaded(ROOM.start - 0.5), want(500), false, fps)).toBe(false);
		expect(hasRoom(loaded(ROOM.start - 0.5), want(500), true, fps)).toBe(true);
		expect(hasRoom(loaded(ROOM.stop - 0.5), want(500), true, fps)).toBe(false);
		expect(hasRoom(loaded(1), want(20), false, fps)).toBe(true);
		expect(hasRoom(loaded(1, { idle: true }), want(500), false, fps)).toBe(true);
		expect(hasRoom(loaded(9, { failed: true }), want(500), false, fps)).toBe(false);
	});

	it('keeps a time inside a proxy that ends before its source', () => {
		expect(inside({ duration: 19.6 }, 19.64, fps)).toBeCloseTo(19.58);
		expect(inside({ duration: Infinity }, 19.64, fps)).toBe(19.64);
		expect(inside({ duration: 19.6 }, -1, fps)).toBe(0);
	});

	it('measures what is buffered from a time on', () => {
		expect(bufferedAfter([[0, 5]], 3)).toBe(2);
		expect(bufferedAfter([[0.04, 5]], 0)).toBe(5);
		expect(
			bufferedAfter(
				[
					[0, 5],
					[9, 12]
				],
				7
			)
		).toBeNull();
	});

	it('takes the worst of several', () => {
		expect(worstSupply([])).toBe('there');
		expect(worstSupply(['there', 'late'])).toBe('late');
		expect(worstSupply(['late', 'missing', 'there'])).toBe('missing');
	});

	it('waits at once for what is missing, and after a grace for what is late', () => {
		const grace = createGrace();
		expect(grace.exceeded('there', 0)).toBe(false);
		expect(grace.exceeded('missing', 0)).toBe(true);
		expect(grace.exceeded('late', 1000)).toBe(false);
		expect(grace.exceeded('late', 1000 + GRACE_MS - 1)).toBe(false);
		expect(grace.exceeded('late', 1000 + GRACE_MS)).toBe(true);
		// There in between: the grace starts over.
		expect(grace.exceeded('there', 1300)).toBe(false);
		expect(grace.exceeded('late', 1310)).toBe(false);
		grace.reset();
		expect(grace.exceeded('late', 1600)).toBe(false);
	});
});
