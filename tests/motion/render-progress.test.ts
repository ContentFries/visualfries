import { describe, expect, it } from 'vitest';
import { frameCounter, progressLines } from '../../src/lib/motion/render-progress.js';

describe('frameCounter', () => {
	it('starts with what the cache holds and counts every drawn frame', () => {
		const seen: [number, number][] = [];
		const counter = frameCounter(10, (drawn, total) => seen.push([drawn, total]));
		counter.start(3);
		counter.frame();
		counter.frame();
		expect(seen).toEqual([
			[7, 10],
			[8, 10],
			[9, 10]
		]);
	});

	it('goes back to the finished chunks when the rest is drawn again', () => {
		const seen: number[] = [];
		const counter = frameCounter(10, (drawn) => seen.push(drawn));
		counter.start(10);
		for (let i = 0; i < 6; i++) counter.frame();
		counter.start(5);
		counter.frame();
		expect(seen.slice(-2)).toEqual([5, 6]);
	});

	it('counts for nobody', () => {
		const counter = frameCounter(1);
		counter.start(1);
		expect(() => counter.frame()).not.toThrow();
	});
});

describe('progressLines', () => {
	it('prints the start, then at most a line per interval, and always the last frame', () => {
		let time = 0;
		const lines: string[] = [];
		const onFrames = progressLines((line) => lines.push(line), { now: () => time });
		onFrames(0, 5);
		for (const [drawn, at] of [
			[1, 400],
			[2, 1000],
			[3, 1400],
			[4, 1900],
			[5, 1950]
		]) {
			time = at;
			onFrames(drawn, 5);
		}
		expect(lines).toEqual(['progress: 0/5 frames', 'progress: 2/5 frames', 'progress: 5/5 frames']);
	});
});
