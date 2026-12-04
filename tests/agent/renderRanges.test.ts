import { describe, expect, it } from 'vitest';
import { playRangeFrames, resolveAudioMixRanges, resolveEffectiveRenderRanges } from '$lib/agent';

const baseScene = {
	id: 'render-ranges-test',
	settings: {
		width: 1080,
		height: 1920,
		duration: 10,
		fps: 10,
		backgroundColor: '#000000'
	},
	assets: [],
	layers: []
};

describe('agent render range helpers', () => {
	it('keeps the original frame range when no trim zones exist', () => {
		expect(resolveEffectiveRenderRanges({ scene: baseScene, fromFrame: 0, toFrame: 20 })).toEqual({
			ranges: [{ fromFrame: 0, toFrame: 20, startSec: 0, endSec: 2 }],
			trimAppliedInRanges: false
		});
	});

	it('splits a contiguous frame range around trim zones', () => {
		const result = resolveEffectiveRenderRanges({
			scene: {
				...baseScene,
				settings: {
					...baseScene.settings,
					trimZones: [{ start: 0.5, end: 1 }]
				}
			},
			fromFrame: 0,
			toFrame: 20
		});

		expect(result).toEqual({
			ranges: [
				{ fromFrame: 0, toFrame: 5, startSec: 0, endSec: 0.5 },
				{ fromFrame: 10, toFrame: 20, startSec: 1, endSec: 2 }
			],
			trimAppliedInRanges: true
		});
	});

	it('ignores trim zones outside the requested boundary', () => {
		expect(
			resolveEffectiveRenderRanges({
				scene: {
					...baseScene,
					settings: {
						...baseScene.settings,
						trimZones: [{ start: 3, end: 4 }]
					}
				},
				fromFrame: 0,
				toFrame: 20
			})
		).toEqual({
			ranges: [{ fromFrame: 0, toFrame: 20, startSec: 0, endSec: 2 }],
			trimAppliedInRanges: false
		});
	});

	it('returns an empty range when trim zones fully cover the requested boundary', () => {
		expect(
			resolveEffectiveRenderRanges({
				scene: {
					...baseScene,
					settings: {
						...baseScene.settings,
						trimZones: [{ start: 0, end: 2 }]
					}
				},
				fromFrame: 0,
				toFrame: 20
			})
		).toEqual({
			ranges: [],
			trimAppliedInRanges: true
		});
	});
});

// Pause cuts the way ContentFries makes them: word timestamps in milliseconds, off the frame grid.
const pauseCuts = (count: number) =>
	Array.from({ length: count }, (_, index) => ({
		start: Number((2.137 + index * 2.9).toFixed(3)),
		end: Number((2.137 + index * 2.9 + 0.413).toFixed(3))
	}));

const cutScene = (trimZones: Array<{ start: number; end: number }>) => ({
	...baseScene,
	settings: { ...baseScene.settings, duration: 120, fps: 30, trimZones }
});

describe('one timeline for the video and the audio of a trimmed render', () => {
	it.each([1, 8, 40])('keeps the audio in step with the picture across %i cuts', (count) => {
		const cuts = pauseCuts(count);
		const scene = cutScene(cuts);
		const video = resolveEffectiveRenderRanges({ scene, fromFrame: 0, toFrame: 3600, fps: 30 });
		const audio = resolveAudioMixRanges(scene, 0, 120);

		// Counted frame by frame, apart from the range code: a frame is kept when its time lies
		// in no zone. Rounding a cut outward (the old rule) keeps more frames than this.
		const keptFrames = Array.from({ length: 3600 }, (_, frame) => frame / 30).filter(
			(time) => !cuts.some((cut) => time >= cut.start && time < cut.end)
		).length;
		const videoFrames = video.ranges.reduce((sum, r) => sum + (r.toFrame - r.fromFrame), 0);
		const audioSec = audio.reduce((sum, r) => sum + (r.end - r.start), 0);
		expect(videoFrames).toBe(keptFrames);
		expect(Math.abs(audioSec - keptFrames / 30)).toBeLessThan(1e-9);
		// Every kept piece of sound starts and ends with its piece of picture.
		expect(audio).toEqual(
			video.ranges.map((range) => ({ start: range.fromFrame / 30, end: range.toFrame / 30 }))
		);
	});

	it('starts at frame 0 when asked for frames before it, as the page does', () => {
		const scene = cutScene([{ start: 0.5, end: 0.6 }]);
		const { ranges } = resolveEffectiveRenderRanges({
			scene,
			fromFrame: -30,
			toFrame: 30,
			fps: 30
		});

		expect(ranges.map((range) => [range.fromFrame, range.toFrame])).toEqual([
			[0, 15],
			[18, 30]
		]);
		expect(ranges[0].startSec).toBe(0);
	});

	it('renders no frame twice around a trim zone shorter than a frame', () => {
		const scene = cutScene([{ start: 1.01, end: 1.02 }]);
		const { ranges } = resolveEffectiveRenderRanges({ scene, fromFrame: 0, toFrame: 90, fps: 30 });

		expect(ranges.map((range) => [range.fromFrame, range.toFrame])).toEqual([[0, 90]]);
	});
});

describe('playRangeFrames', () => {
	it('covers the whole scene when it has no play range', () => {
		expect(playRangeFrames(baseScene, 10)).toEqual({ fromFrame: 0, toFrame: 100 });
	});

	it('starts on the frame of the in-point and stops before the out-point', () => {
		const scene = { ...baseScene, settings: { ...baseScene.settings, startAt: 2.55, endAt: 7.21 } };
		expect(playRangeFrames(scene, 10)).toEqual({ fromFrame: 25, toFrame: 73 });
	});

	it('treats settings.endAt 0 as no out-point, as the runtime does', () => {
		const scene = { ...baseScene, settings: { ...baseScene.settings, endAt: 0 } };
		expect(playRangeFrames(scene, 10)).toEqual({ fromFrame: 0, toFrame: 100 });
	});

	it.each([
		[{ startAt: 6, endAt: 4 }, /settings\.startAt \(6 s\) is not before settings\.endAt \(4 s\)/],
		[{ startAt: 10 }, /settings\.startAt \(10 s\) is not before the end of the scene \(10 s\)/]
	])('refuses an empty play range %o with a clear error', (playRange, message) => {
		const scene = { ...baseScene, settings: { ...baseScene.settings, ...playRange } };
		expect(() => playRangeFrames(scene, 10)).toThrow(message);
	});

	it('stops at the end of the scene when the out-point lies past it', () => {
		const scene = { ...baseScene, settings: { ...baseScene.settings, endAt: 12 } };
		expect(playRangeFrames(scene, 10).toFrame).toBe(100);
	});
});
