import { describe, expect, it } from 'vitest';
import {
	collectAudioSourcesForRanges,
	createMixAudioArgs,
	createPrepareSourceAudioArgs,
	resolveAudioMixRanges
} from '$lib/agent';

const scene = {
	id: 'audio-test',
	settings: {
		width: 1080,
		height: 1920,
		duration: 10,
		fps: 30,
		backgroundColor: '#000000'
	},
	assets: [{ id: 'voice', type: 'VIDEO', url: 'file:///tmp/voice.mp4' }],
	audioTracks: [
		{
			id: 'music',
			url: 'file:///tmp/music.wav',
			startAt: 1,
			endAt: 5,
			volume: 0.25
		}
	],
	layers: [
		{
			id: 'main',
			components: [
				{
					id: 'voice-video',
					type: 'VIDEO',
					source: { assetId: 'voice', startAt: 4 },
					timeline: { startAt: 2, endAt: 8 },
					appearance: { x: 0, y: 0, width: 1080, height: 1920 },
					volume: 0.8,
					muted: false
				}
			]
		}
	]
};

describe('agent audio mixer helpers', () => {
	it('resolves audio ranges with scene trim zones', () => {
		const ranges = resolveAudioMixRanges(
			{
				...scene,
				settings: {
					...scene.settings,
					trimZones: [{ start: 2, end: 3 }]
				}
			},
			1,
			4
		);

		expect(ranges).toEqual([
			{ start: 1, end: 2 },
			{ start: 3, end: 4 }
		]);
	});

	it('keeps the sound of a render that starts before settings.startAt under its picture', () => {
		// The picture stands on the in-point until second 5, so the sound must wait for it.
		const startsLate = { ...scene, settings: { ...scene.settings, startAt: 5 } };
		const ranges = resolveAudioMixRanges(startsLate, 0, 10);

		expect(ranges.reduce((sum, range) => sum + range.end - range.start, 0)).toBeCloseTo(10, 9);
		expect(
			collectAudioSourcesForRanges(startsLate, ranges).find((plan) => plan.id === 'voice-video')
		).toMatchObject({ startInChunkSec: 5, sourceOffsetSec: 7, durationSec: 3 });
	});

	it('leaves the frames after settings.endAt silent but keeps their time', () => {
		const endsEarly = { ...scene, settings: { ...scene.settings, endAt: 3 } };
		const ranges = resolveAudioMixRanges(endsEarly, 0, 10);

		expect(ranges).toEqual([{ start: 0, end: 10 }]);
		expect(collectAudioSourcesForRanges(endsEarly, ranges)).toEqual([
			expect.objectContaining({ id: 'voice-video', startInChunkSec: 2, durationSec: 1 }),
			expect.objectContaining({ id: 'music', startInChunkSec: 1, durationSec: 2 })
		]);
	});

	it('plans no sound for a range that lies wholly before settings.startAt', () => {
		const startsLate = { ...scene, settings: { ...scene.settings, startAt: 5 } };
		expect(collectAudioSourcesForRanges(startsLate, [{ start: 1, end: 4 }])).toEqual([]);
	});

	it('resolves no range when the chunk is empty or past the scene', () => {
		expect(resolveAudioMixRanges(scene, 4, 4)).toEqual([]);
		expect(resolveAudioMixRanges(scene, 12, 14)).toEqual([]);
	});

	it('collects component and track audio with timeline offsets', () => {
		const plans = collectAudioSourcesForRanges(scene, [{ start: 3, end: 4 }]);

		expect(plans).toEqual([
			expect.objectContaining({
				id: 'voice-video',
				kind: 'component',
				url: 'file:///tmp/voice.mp4',
				startInChunkSec: 0,
				durationSec: 1,
				sourceOffsetSec: 5,
				volume: 0.8
			}),
			expect.objectContaining({
				id: 'music',
				kind: 'track',
				url: 'file:///tmp/music.wav',
				startInChunkSec: 0,
				durationSec: 1,
				sourceOffsetSec: 2,
				volume: 0.25
			})
		]);
	});

	it('builds ffmpeg args for preparing and mixing sources', () => {
		const [source] = collectAudioSourcesForRanges(scene, [{ start: 3, end: 4 }]);
		const prepareArgs = createPrepareSourceAudioArgs(source, '/tmp/prepared.flac');
		const mixArgs = createMixAudioArgs(
			[{ plan: source, path: '/tmp/prepared.flac' }],
			'/tmp/mixed.flac',
			1
		);

		expect(prepareArgs).toContain('-ss');
		expect(prepareArgs).toContain('5.000');
		expect(prepareArgs).toContain('/tmp/prepared.flac');
		expect(mixArgs).toContain('-filter_complex');
		expect(mixArgs.join(' ')).toContain('amix=inputs=1');
		expect(mixArgs).toContain('/tmp/mixed.flac');
	});

	it('pads the mix with silence to the full length of the picture', () => {
		// Sound that ends early (an out-point, a quiet tail) must not end the video with it: the
		// frame-sequence encoder stops at the shorter stream.
		const source = collectAudioSourcesForRanges(scene, [{ start: 3, end: 4 }])[0];
		const mixArgs = createMixAudioArgs([{ plan: source, path: '/tmp/a.flac' }], '/tmp/m.flac', 2.5);

		expect(mixArgs.join(' ')).toContain('[mixraw]apad=whole_dur=2.500000,atrim=0:2.500000');
	});

	it('treats settings.endAt 0 as no out-point, as the runtime does', () => {
		const noOutPoint = { ...scene, settings: { ...scene.settings, endAt: 0 } };
		expect(collectAudioSourcesForRanges(noOutPoint, [{ start: 3, end: 4 }])).toHaveLength(2);
	});
});
