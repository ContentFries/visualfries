import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StageSegment } from '../../src/lib/motion/segments.js';
import { Superseded } from '../../src/lib/motion/live-sync.js';
import type { Supply } from '../../src/lib/motion/live-supply.js';

// The player's page shell, with the scene and the proxy videos stubbed: what it does with the
// clock, the sound and the footage when the host plays, pauses, seeks and destroys it.

/** What the stubbed footage says about the frames asked for. */
const there = { supply: (_f: number): Supply => 'there', ready: (_f: number) => true };
const loaded = { ...there };

const footage = {
	stats: { resyncs: 0, drift: [], stalls: 0 },
	live: true,
	tick: vi.fn(),
	align: vi.fn(),
	drawing: vi.fn(),
	supply: (f: number) => there.supply(f),
	ready: (f: number) => there.ready(f),
	stand: vi.fn(),
	ahead: vi.fn(),
	settled: vi.fn(async () => {}),
	picture: vi.fn(),
	reset: vi.fn(),
	destroy: vi.fn(),
	create: vi.fn(),
	show: vi.fn()
};

const scene = { draw: vi.fn(async (_f: number) => {}) };

vi.mock('../../src/lib/motion/program-stage.js', () => ({
	createProgramScene: () => ({
		ready: [],
		seek() {},
		draw: (f: number) => scene.draw(f),
		destroy() {}
	})
}));
vi.mock('../../src/lib/motion/live-footage.js', () => ({
	createLiveFootage: () => footage
}));

const { createProgramPlayer } = await import('../../src/lib/motion/live-player.js');

/** An <audio> whose `play()` the test settles (`started`), like a browser waiting for data. */
class FakeAudio {
	static last: FakeAudio;
	currentTime = 0;
	paused = true;
	readyState = 4;
	duration = 10;
	error: unknown = null;
	/** The browser says no to `play()` (no click on the page yet). */
	refuses = false;
	plays = 0;
	src = '';
	crossOrigin = '';
	preload = '';
	#pending: { resolve(): void; reject(e: Error): void } | null = null;
	constructor() {
		FakeAudio.last = this;
	}
	play() {
		this.plays++;
		if (this.refuses) return Promise.reject(new Error('NotAllowedError'));
		return new Promise<void>((resolve, reject) => {
			this.#pending = {
				resolve: () => {
					this.paused = false;
					resolve();
				},
				reject
			};
		});
	}
	/** The sound starts playing. */
	started() {
		this.#pending?.resolve();
		this.#pending = null;
	}
	pause() {
		this.paused = true;
		this.#pending?.reject(new Error('AbortError'));
		this.#pending = null;
	}
	removeAttribute() {}
}

const fps = 25;
const segment = {
	id: 'all',
	fps,
	startFrame: 0,
	frames: 250,
	size: [1920, 1080],
	clips: [],
	shots: [],
	transitions: [],
	footage: {},
	footageMap: null
} as unknown as StageSegment;

/** talk 0–99, then broll 100–249: a cut to another source four seconds in. */
const twoSources = {
	...segment,
	footageMap: {
		frames: 250,
		totals: { talk: 1000, broll: 1000 },
		spans: [
			{ owner: 'c1', kind: 'cut', source: 'talk', startFrame: 0, frames: 100, srcIn: 0 },
			{ owner: 'c2', kind: 'cut', source: 'broll', startFrame: 100, frames: 150, srcIn: 0 }
		],
		windows: []
	}
} as unknown as StageSegment;

async function player(audio = true, program = segment) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	return createProgramPlayer(host, program, {}, {}, { footage: {}, audio: audio ? 'a.m4a' : null });
}

/** Lets pending promises run. */
const flush = async () => {
	for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(() => {
	Object.assign(there, loaded);
	vi.useFakeTimers({
		toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date']
	});
	vi.stubGlobal('Audio', FakeAudio);
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe() {}
			disconnect() {}
		}
	);
	Object.defineProperty(document, 'fonts', {
		configurable: true,
		value: { ready: Promise.resolve(), add() {}, delete() {}, load: async () => [] }
	});
	for (const fn of Object.values(footage)) if (vi.isMockFunction(fn)) fn.mockClear();
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('live player: starting with the sound', () => {
	it('plays once the sound does, from where the sound is', async () => {
		const p = await player();
		const playing = p.play();
		FakeAudio.last.currentTime = 0.04;
		FakeAudio.last.started();
		await playing;
		expect(p.playing).toBe(true);
		expect(p.time).toBeCloseTo(0.04);
		p.destroy();
	});

	it('does not start after a pause while the sound was starting', async () => {
		const p = await player();
		const playing = p.play();
		p.pause();
		await playing;
		expect(p.playing).toBe(false);
		vi.advanceTimersByTime(500);
		expect(p.time).toBe(0);
		p.destroy();
	});

	it('does not start after destroy while the sound was starting', async () => {
		const p = await player();
		const playing = p.play();
		p.destroy();
		FakeAudio.last.started();
		await playing;
		expect(p.playing).toBe(false);
		await p.play();
		expect(p.playing).toBe(false);
	});

	it('starts where a seek while the sound was starting put it', async () => {
		const p = await player();
		const playing = p.play();
		const seeking = p.seek(3);
		await flush();
		vi.advanceTimersByTime(50);
		await seeking;
		FakeAudio.last.started();
		await playing;
		expect(p.playing).toBe(true);
		expect(p.time).toBeCloseTo(3);
		p.destroy();
	});
});

describe('live player: a buffering sound', () => {
	it('holds the picture at the sound while it buffers, and the videos with it', async () => {
		const p = await player();
		const playing = p.play();
		FakeAudio.last.started();
		await playing;
		const audio = FakeAudio.last;
		audio.currentTime = 9.5;
		audio.readyState = 2;
		footage.tick.mockClear();
		// Two seconds of buffering at the end of a ten-second program: no running on to the end.
		for (let i = 0; i < 125; i++) vi.advanceTimersByTime(16);
		expect(p.playing).toBe(true);
		expect(p.time).toBeCloseTo(9.5);
		expect(footage.tick.mock.calls.at(-1)?.[2]).toBe(false);
		// Data again: the clock follows the sound on.
		audio.readyState = 4;
		audio.currentTime = 9.6;
		vi.advanceTimersByTime(16);
		expect(p.time).toBeCloseTo(9.6, 1);
		expect(footage.tick.mock.calls.at(-1)?.[2]).toBe(true);
		p.destroy();
	});
});

describe('live player: explicit seeks', () => {
	it('jumps the videos too while playing and waits for them', async () => {
		const p = await player(false);
		await p.play();
		vi.advanceTimersByTime(1000);
		let settle = () => {};
		footage.settled.mockImplementationOnce(() => new Promise<void>((r) => (settle = r)));
		let done = false;
		const seeking = p.seek(p.time + 0.2).then(() => (done = true));
		expect(footage.align).toHaveBeenCalledTimes(1);
		expect(footage.align.mock.calls[0][0]).toBeCloseTo(1.2, 1);
		vi.advanceTimersByTime(100);
		await flush();
		expect(done).toBe(false);
		settle();
		await flush();
		vi.advanceTimersByTime(50);
		await seeking;
		expect(done).toBe(true);
		p.destroy();
	});

	it('rejects a seek whose footage does not show up, and stays usable', async () => {
		const p = await player(false);
		footage.settled.mockImplementationOnce(async () => {
			throw new Error('The live proxy of footage "talk" is not ready after 15 s.');
		});
		await expect(p.seek(2)).rejects.toThrow(/not ready/);
		expect(p.time).toBeCloseTo(2);
		const again = p.seek(4);
		await flush();
		vi.advanceTimersByTime(50);
		await again;
		expect(p.time).toBeCloseTo(4);
		await p.play();
		expect(p.playing).toBe(true);
		p.destroy();
	});
});

/** Plays at `t` seconds of the two-source program, its sound with it. */
async function playing(t: number, audio = true) {
	const p = await player(audio, twoSources);
	const waits: boolean[] = [];
	p.onWaiting((w) => waits.push(w));
	const drawn: number[] = [];
	p.onFrame((f) => drawn.push(f.frame));
	const seeking = p.seek(t);
	await flush();
	vi.advanceTimersByTime(50);
	await seeking;
	const started = p.play();
	if (audio) FakeAudio.last.started();
	await started;
	return { p, waits, drawn, audio: FakeAudio.last };
}

/** Lets `ms` pass, the sound playing along. */
async function pass(ms: number, sound?: FakeAudio) {
	for (let i = 0; i < ms / 16; i++) {
		if (sound && !sound.paused) sound.currentTime += 0.016;
		vi.advanceTimersByTime(16);
		await flush();
	}
}

/** broll (from frame 100 on) has not loaded. */
function brollMissing() {
	there.supply = (f) => (f >= 100 ? 'missing' : 'there');
	there.ready = (f) => f < 100;
}

describe('live player: waiting for footage', () => {
	it('stops the clock and the sound at a cut to footage that is not there, then goes on', async () => {
		brollMissing();
		const { p, waits, drawn, audio } = await playing(3.8);
		await pass(3000, audio);
		expect(p.playing).toBe(true);
		expect(p.waiting).toBe(true);
		expect(waits).toEqual([true]);
		expect(audio.paused).toBe(true);
		expect(p.time).toBeCloseTo(4, 1);
		expect(p.time).toBeLessThan(4);
		// The cut is not drawn: the last good frame stays while the videos stand on the next.
		expect(drawn.at(-1)).toBe(99);
		expect(footage.stand).toHaveBeenLastCalledWith(100);

		Object.assign(there, loaded);
		await pass(32);
		expect(audio.plays).toBe(2);
		expect(p.waiting).toBe(true);
		audio.started();
		await pass(500, audio);
		expect(waits).toEqual([true, false]);
		expect(p.time).toBeGreaterThan(4.3);
		expect(drawn).toContain(100);
		p.destroy();
	});

	it('never goes back over the cut while the sound is slow to move again', async () => {
		brollMissing();
		const { p, waits, drawn, audio } = await playing(3.8);
		await pass(500, audio);
		Object.assign(there, loaded);
		await pass(32);
		const before = drawn.length;
		// `play()` has resolved, but nothing is heard yet.
		audio.started();
		await pass(150);
		expect(audio.currentTime).toBeGreaterThanOrEqual(4);
		expect(p.time).toBeCloseTo(4, 2);
		await pass(300, audio);
		const after = drawn.slice(before);
		expect(after[0]).toBe(100);
		expect(after).toEqual([...after].sort((a, b) => a - b));
		expect(waits).toEqual([true, false]);
		p.destroy();
	});

	it('goes on without sound the same way', async () => {
		brollMissing();
		const { p, waits } = await playing(3.8, false);
		await pass(1000);
		expect(p.time).toBeLessThan(4);
		Object.assign(there, loaded);
		await pass(300);
		expect(p.time).toBeGreaterThan(4.1);
		expect(waits).toEqual([true, false]);
		p.destroy();
	});

	it('stops within a stretch that has not loaded on, at the frame it shows', async () => {
		const { p, audio } = await playing(1);
		await pass(200, audio);
		there.supply = () => 'missing';
		there.ready = () => false;
		await pass(1000, audio);
		expect(p.waiting).toBe(true);
		expect(p.time).toBeCloseTo(1.2, 1);
		expect(footage.stand).not.toHaveBeenCalled();
		// The videos stand still, and a picture of another source may be hidden.
		expect(footage.tick.mock.calls.at(-1)?.slice(2)).toEqual([false, true]);
		p.destroy();
	});

	it('lets a seek in loaded data pass, but not one that takes longer than the grace', async () => {
		const { p, waits, audio } = await playing(3.8);
		there.supply = () => 'late';
		await pass(200, audio);
		there.supply = loaded.supply;
		await pass(200, audio);
		expect(waits).toEqual([]);
		expect(audio.plays).toBe(1);
		there.supply = () => 'late';
		there.ready = () => false;
		await pass(400, audio);
		expect(waits).toEqual([true]);
		p.destroy();
	});

	it('stays paused after a pause while it waits', async () => {
		brollMissing();
		const { p, waits, audio } = await playing(3.8);
		await pass(500, audio);
		p.pause();
		expect(p.playing).toBe(false);
		expect(waits).toEqual([true, false]);
		const at = p.time;
		Object.assign(there, loaded);
		await pass(3000, audio);
		expect(audio.paused).toBe(true);
		expect(audio.plays).toBe(1);
		expect(p.time).toBe(at);
		p.destroy();
	});

	it('stays paused after a pause while the sound starts again', async () => {
		brollMissing();
		const { p, audio } = await playing(3.8);
		await pass(500, audio);
		Object.assign(there, loaded);
		await pass(32);
		expect(audio.plays).toBe(2);
		p.pause();
		audio.started();
		await pass(3000, audio);
		expect(audio.paused).toBe(true);
		expect(p.playing).toBe(false);
		p.destroy();
	});

	it('waits for the frame a seek moves it to, and plays on from there', async () => {
		brollMissing();
		const { p, waits, drawn, audio } = await playing(3.8);
		await pass(500, audio);
		void p.seek(1);
		await pass(32);
		audio.started();
		await pass(300, audio);
		expect(waits).toEqual([true, false]);
		expect(drawn).toContain(25);
		expect(p.time).toBeGreaterThan(1.2);
		expect(p.time).toBeLessThan(1.5);
		// And on to footage that is not there: it waits at once, at the new place.
		void p.seek(6);
		await pass(500, audio);
		expect(p.waiting).toBe(true);
		expect(p.time).toBeCloseTo(6, 1);
		expect(drawn.at(-1)).toBe(150);
		p.destroy();
	});

	it('takes another revision while it waits', async () => {
		brollMissing();
		const { p, audio } = await playing(3.8);
		await pass(500, audio);
		Object.assign(there, loaded);
		await p.update({ ...twoSources, footageMap: null } as StageSegment);
		expect(footage.reset).toHaveBeenLastCalledWith([]);
		expect(p.waiting).toBe(true);
		await pass(32);
		audio.started();
		await pass(300, audio);
		expect(p.waiting).toBe(false);
		expect(p.time).toBeGreaterThan(4);
		p.destroy();
	});

	it('does nothing more after destroy while it waits', async () => {
		brollMissing();
		const { p, waits, audio } = await playing(3.8);
		await pass(500, audio);
		p.destroy();
		Object.assign(there, loaded);
		await pass(500, audio);
		expect(p.playing).toBe(false);
		expect(p.waiting).toBe(false);
		expect(waits).toEqual([true]);
		expect(audio.plays).toBe(1);
	});

	it('waits from the start when play finds nothing loaded', async () => {
		there.supply = () => 'missing';
		there.ready = () => false;
		const p = await player(true, twoSources);
		await p.play();
		const audio = FakeAudio.last;
		expect(p.playing).toBe(true);
		expect(p.waiting).toBe(true);
		expect(audio.paused).toBe(true);
		await p.play();
		await pass(1000, audio);
		expect(p.time).toBeLessThan(0.05);
		Object.assign(there, loaded);
		await pass(32);
		audio.started();
		await pass(300, audio);
		expect(p.waiting).toBe(false);
		expect(p.time).toBeGreaterThan(0.2);
		p.destroy();
	});

	it('plays to its end and stops there', async () => {
		const { p, waits, audio } = await playing(9.8);
		await pass(1000, audio);
		expect(p.playing).toBe(false);
		expect(waits).toEqual([]);
		expect(p.time).toBeCloseTo(9.96);
		p.destroy();
	});

	it('draws where it is after a long gap instead of waiting far back', async () => {
		brollMissing();
		const { p, drawn, audio } = await playing(1);
		await pass(100, audio);
		// The tab was hidden: the sound went on, no frames came.
		audio.currentTime = 7;
		await pass(100, audio);
		expect(p.waiting).toBe(true);
		expect(p.time).toBeCloseTo(7, 1);
		expect(drawn.at(-1)).toBe(175);
		p.destroy();
	});
});

describe('live player: waiting for the sound', () => {
	it('says it waits once the sound has buffered longer than the grace', async () => {
		const { p, waits, audio } = await playing(1);
		audio.readyState = 2;
		await pass(200);
		expect(waits).toEqual([]);
		await pass(200);
		expect(waits).toEqual([true]);
		expect(p.playing).toBe(true);
		audio.readyState = 4;
		await pass(64, audio);
		expect(waits).toEqual([true, false]);
		p.destroy();
	});

	it('says so too while a slow sound starts', async () => {
		const p = await player();
		void p.play();
		await pass(400);
		expect([p.playing, p.waiting]).toEqual([true, true]);
		FakeAudio.last.started();
		await pass(64, FakeAudio.last);
		expect([p.playing, p.waiting]).toEqual([true, false]);
		p.destroy();
	});

	it('plays on when the browser refuses the sound after a wait, and asks again', async () => {
		brollMissing();
		const { p, audio } = await playing(3.8);
		await pass(500, audio);
		audio.refuses = true;
		Object.assign(there, loaded);
		await pass(500, audio);
		expect(p.waiting).toBe(false);
		expect(p.time).toBeGreaterThan(4.2);
		expect(audio.plays).toBe(2);
		await pass(700, audio);
		expect(audio.plays).toBe(3);
		audio.refuses = false;
		await pass(1100, audio);
		audio.started();
		await pass(100, audio);
		expect(audio.paused).toBe(false);
		expect(Math.abs(p.time - audio.currentTime)).toBeLessThan(0.05);
		const { plays } = audio;
		await pass(2000, audio);
		expect(audio.plays).toBe(plays);
		p.destroy();
	});

	it('never asks again for a refused sound after a pause', async () => {
		const p = await player();
		FakeAudio.last.refuses = true;
		await p.play();
		expect(p.playing).toBe(true);
		p.pause();
		await pass(3000);
		expect(FakeAudio.last.plays).toBe(1);
		p.destroy();
	});

	it('goes on without a sound that is over', async () => {
		brollMissing();
		const { p, audio } = await playing(3.8);
		audio.duration = 3.9;
		await pass(500, audio);
		Object.assign(there, loaded);
		await pass(1500, audio);
		expect(audio.plays).toBe(1);
		expect(p.time).toBeGreaterThan(5);
		p.destroy();
	});
});

describe('live player: what blocks draw', () => {
	it('reports a block’s error, but not a frame a jump made useless', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const p = await player(false);
		scene.draw.mockRejectedValueOnce(new Error('Clip "x"', { cause: new Superseded() }));
		void p.seek(1);
		await flush();
		expect(errors).not.toHaveBeenCalled();
		scene.draw.mockRejectedValueOnce(new Error('Clip "x": broken'));
		void p.seek(2);
		await flush();
		expect(errors).toHaveBeenCalledTimes(1);
		expect(footage.drawing).toHaveBeenLastCalledWith(true);
		// A frame still being drawn when the player goes.
		let fail = (_e: Error) => {};
		scene.draw.mockImplementationOnce(() => new Promise<void>((_, no) => (fail = no)));
		void p.seek(3);
		p.destroy();
		fail(new Error('Clip "x": no canvas'));
		await flush();
		expect(errors).toHaveBeenCalledTimes(1);
		errors.mockRestore();
	});
});
