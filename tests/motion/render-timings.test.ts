// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createRenderTimings } from '$lib/motion/render-timings.js';

/** Timings on a clock that moves only when told. */
function clocked(enabled = true) {
	const lines: string[] = [];
	let t = 0;
	const timings = createRenderTimings(
		enabled,
		(line) => lines.push(line),
		() => t
	);
	return { lines, timings, pass: (ms: number) => (t += ms) };
}

describe('render timings', () => {
	it('writes one line per step, with what the step says about its result', async () => {
		const { lines, timings, pass } = clocked();
		const result = await timings.time(
			'bundle',
			async () => {
				pass(1234);
				return 3;
			},
			(n) => `${n} blocks`
		);
		expect(result).toBe(3);
		timings.step('page open seg1', 500);
		expect(lines).toEqual(['timing bundle: 1.23 s (3 blocks)', 'timing page open seg1: 0.50 s']);
	});

	it('adds up what every frame repeats, slowest stage first, and starts over', () => {
		const { lines, timings } = clocked();
		timings.add('paint', 10);
		timings.add('capture', 40);
		timings.add('capture', 50);
		timings.add('paint', Number.NaN);
		timings.frames();
		expect(lines).toEqual([
			'timing frames capture: 0.09 s (2×, mean 45.0 ms)',
			'timing frames paint: 0.01 s (1×, mean 10.0 ms)'
		]);
		timings.frames();
		expect(lines).toHaveLength(2);
	});

	it('writes nothing when off, and still runs the work', async () => {
		const { lines, timings } = clocked(false);
		expect(await timings.time('step', async () => 'done')).toBe('done');
		timings.step('step', 10);
		timings.add('paint', 10);
		timings.frames();
		expect(lines).toEqual([]);
	});
});
