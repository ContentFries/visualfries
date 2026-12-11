import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	collectLocalDeterministicMediaComponents,
	normalizeDeterministicPublicBasePath,
	prepareLocalDeterministicMedia,
	resolveLocalDeterministicActiveWindow,
	resolveLocalPredecodedExtractionPlan,
	toLocalDeterministicFrameIndex
} from '$lib/agent';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mediaFrameIndexAtSceneTime } from '$lib/agent/sceneTime';

const scene = {
	id: 'det-media-test',
	settings: {
		width: 1080,
		height: 1920,
		duration: 10,
		fps: 30,
		backgroundColor: '#000000'
	},
	assets: [{ id: 'source-video', type: 'VIDEO', url: 'file:///tmp/source.mp4' }],
	layers: [
		{
			id: 'video-layer',
			components: [
				{
					id: 'clip',
					type: 'VIDEO',
					source: { assetId: 'source-video', startAt: 4, endAt: 12 },
					timeline: { startAt: 2, endAt: 8 },
					appearance: { x: 0, y: 0, width: 1080, height: 1920 },
					muted: true
				}
			]
		}
	]
};

describe('agent deterministic media helpers', () => {
	it('collects VIDEO components through asset references', () => {
		const media = collectLocalDeterministicMediaComponents(scene);

		expect(media).toEqual([
			expect.objectContaining({
				id: 'clip',
				type: 'VIDEO',
				sourceUrl: 'file:///tmp/source.mp4',
				sourceStartAt: 4,
				sourceEndAt: 12,
				timelineStartAt: 2,
				timelineEndAt: 8
			})
		]);
	});

	it('resolves the active render window and deterministic frame index space', () => {
		const [media] = collectLocalDeterministicMediaComponents(scene);
		const activeWindow = resolveLocalDeterministicActiveWindow(media, 90, 180, 30);

		expect(activeWindow).toEqual({
			activeStartSec: 3,
			activeEndSec: 6,
			activeStartFrame: 90,
			activeEndFrame: 180,
			sourceStartSec: 5
		});
		expect(toLocalDeterministicFrameIndex(media, 90, 30)).toBe(150);
		expect(toLocalDeterministicFrameIndex(media, 179, 30)).toBe(239);
	});

	it('limits extraction when a source end cuts the requested output short', () => {
		const plan = resolveLocalPredecodedExtractionPlan(10, 10.1, 10, 30);

		expect(plan).toEqual({
			sourceStartSec: 10,
			extractFrameCount: 3,
			outputFrameCount: 10,
			sourceEndLimited: true
		});
	});

	it('rejects deterministic public base paths that can escape the work directory', () => {
		expect(normalizeDeterministicPublicBasePath('/deterministic-media')).toBe(
			'/deterministic-media'
		);
		expect(() => normalizeDeterministicPublicBasePath('../escape')).toThrow(/publicBasePath/);
		expect(() => normalizeDeterministicPublicBasePath('/safe/../escape')).toThrow(/publicBasePath/);
	});

	it('skips deterministic media outside the requested frame window without probing sources', async () => {
		const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'visualfries-det-media-'));
		try {
			// The clip is on screen from second 2: not in frames 0-30, not where the scene tree builds.
			const result = await prepareLocalDeterministicMedia({
				scene,
				workDir,
				fromFrame: 0,
				toFrame: 30
			});

			expect(result.media).toEqual([]);
			expect(result.payload.frameManifest).toEqual({});
		} finally {
			await fs.rm(workDir, { recursive: true, force: true });
		}
	});

	it('names the missing source of media that is on screen where the scene tree builds', async () => {
		const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'visualfries-det-media-'));
		try {
			// Frames 90-120 do not show the clip, but the scene tree is built at second 2.
			await expect(
				prepareLocalDeterministicMedia({
					scene: { ...scene, settings: { ...scene.settings, startAt: 2 } },
					workDir,
					fromFrame: 270,
					toFrame: 300
				})
			).rejects.toThrow('deterministic media source does not exist: file:///tmp/source.mp4');
		} finally {
			await fs.rm(workDir, { recursive: true, force: true });
		}
	});
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

// A 30 fps scene of 100 s, prepared for the chunk of frames 1351-2676 (45.03 s - 89.2 s).
describe.skipIf(!hasFfmpeg)('frames prepared for a chunk from the middle of a scene', () => {
	const FPS = 30;
	const MISSING_SOURCE = 'file:///tmp/visualfries-no-such-source.mp4';
	let dir: string;
	let sourceUrl: string;
	// A 15 fps source, a 50 fps source whose last picture lies at 1.12 s, and a 59.94 fps
	// source with a 1/60000 time base.
	let sourceUrl15: string;
	let sourceUrl50: string;
	let sourceUrl5994: string;
	// A 20 fps Matroska source (1 ms timestamps), a source with pictures at 0 s and 1 s and then
	// every 0.1 s, a 120 fps source, and a 30 fps source of 14 s.
	let sourceUrlMkv20: string;
	let sourceUrlGap: string;
	let sourceUrl120: string;
	let sourceUrl30Long: string;
	// Sources a chunk past their first seconds seeks into.
	let seekSources: Record<string, string>;

	type Clip = ReturnType<typeof clip>;
	const clip = (
		id: string,
		startAt: number,
		endAt: number,
		sourceStartAt: number,
		overrides: Record<string, unknown> = {}
	) => ({
		id,
		type: 'VIDEO',
		source: { url: sourceUrl, startAt: sourceStartAt },
		timeline: { startAt, endAt },
		appearance: { x: 0, y: 0, width: 64, height: 48 },
		muted: true,
		...overrides
	});

	const chunkClips = (): Clip[] => [
		clip('ended-before', 0, 40, 0),
		clip('cut-by-chunk-start', 40, 50, 1),
		clip('inside-chunk', 60, 70, 0),
		clip('cut-by-chunk-end', 85, 95, 2),
		clip('starts-after', 96, 99, 3)
	];

	const prepare = async (
		name: string,
		input: {
			settings?: Record<string, unknown>;
			layers?: Array<Record<string, unknown>>;
			fromFrame?: number;
			toFrame?: number;
			renderTimes?: number[];
			seekTimes?: number[];
			extractionTimeoutMs?: number;
		} = {}
	) => {
		const workDir = path.join(dir, name);
		await fs.mkdir(workDir);
		const result = await prepareLocalDeterministicMedia({
			scene: {
				id: 'chunk',
				settings: { width: 64, height: 48, duration: 100, fps: FPS, ...input.settings },
				assets: [],
				layers: input.layers ?? [{ id: 'media', components: chunkClips() }]
			},
			workDir,
			fromFrame: input.fromFrame ?? 1351,
			toFrame: input.toFrame ?? 2676,
			renderTimes: input.renderTimes,
			seekTimes: input.seekTimes,
			extractionTimeoutMs: input.extractionTimeoutMs
		});
		const frames = (id: string) =>
			Object.keys(result.payload.frameManifest[id] ?? {})
				.map(Number)
				.sort((a, b) => a - b);
		const folders = async () =>
			(await fs.readdir(path.join(workDir, 'deterministic-media/predecoded'))).sort();
		const picture = (id: string, frame: number) =>
			fs.readFile(path.join(workDir, result.payload.frameManifest[id][String(frame)]));
		return { result, frames, folders, picture, workDir, manifest: result.payload.frameManifest };
	};

	beforeAll(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'visualfries-det-chunk-'));
		const source = path.join(dir, 'source.mp4');
		const made = spawnSync('ffmpeg', [
			'-y',
			'-f',
			'lavfi',
			'-i',
			`testsrc=size=64x48:rate=${FPS}:duration=12`,
			'-pix_fmt',
			'yuv420p',
			source
		]);
		expect(made.status).toBe(0);
		sourceUrl = pathToFileURL(source).href;
		const makeSource = (
			name: string,
			rate: number | string,
			duration: number,
			extra: string[] = [],
			lavfi?: string
		) => {
			const file = path.join(dir, name);
			const result = spawnSync('ffmpeg', [
				'-y',
				'-f',
				'lavfi',
				'-i',
				lavfi ?? `testsrc=size=64x48:rate=${rate}:duration=${duration}`,
				'-pix_fmt',
				'yuv420p',
				...extra,
				file
			]);
			expect(result.status).toBe(0);
			return pathToFileURL(file).href;
		};
		sourceUrl15 = makeSource('source15.mp4', 15, 4);
		sourceUrl50 = makeSource('source50.mp4', 50, 1.14);
		// testsrc draws the same picture on neighbouring frames of this rate and size.
		sourceUrl5994 = makeSource(
			'source5994.mp4',
			'60000/1001',
			34,
			['-video_track_timescale', '60000'],
			"nullsrc=size=64x48:rate=60000/1001:duration=34,geq=lum='mod(N*37+X+Y,256)':cb=128:cr=128"
		);
		sourceUrlMkv20 = makeSource('source20.mkv', 20, 5);
		sourceUrlGap = makeSource('source-gap.mp4', 10, 3, [
			'-vf',
			'select=eq(n\\,0)+gte(n\\,10)',
			'-fps_mode',
			'vfr'
		]);
		sourceUrl120 = makeSource('source120.mp4', 120, 1);
		sourceUrl30Long = makeSource('source30long.mp4', 30, 14);
		const x264 = (gop: number, ...extra: string[]) => [
			'-c:v',
			'libx264',
			'-g',
			String(gop),
			...extra
		];
		const testsrc2 = (rate: number, duration: number) =>
			`testsrc2=size=64x48:rate=${rate}:duration=${duration}`;
		// Two MPEG-TS files one after the other: the time starts again at the join.
		const joinedTs = path.join(dir, 'joined.ts');
		await fs.writeFile(
			joinedTs,
			Buffer.concat(
				await Promise.all(
					[
						makeSource('part1.ts', 30, 5, x264(30), testsrc2(30, 5)),
						makeSource('part2.ts', 30, 5, x264(30))
					].map((url) => fs.readFile(new URL(url)))
				)
			)
		);
		const sizeChangeTs = path.join(dir, 'size-change.ts');
		await fs.writeFile(
			sizeChangeTs,
			Buffer.concat(
				await Promise.all(
					[
						makeSource('small.ts', 30, 4, x264(30), 'testsrc2=size=48x32:rate=30:duration=4'),
						makeSource('large.ts', 30, 4, [...x264(30), '-output_ts_offset', '4'])
					].map((url) => fs.readFile(new URL(url)))
				)
			)
		);
		seekSources = {
			'Matroska with millisecond timestamps': makeSource(
				'long20.mkv',
				20,
				14,
				x264(20),
				testsrc2(20, 14)
			),
			// Key pictures 10 s apart, and a stream that starts at 1.4 s.
			'MPEG-TS with a long key picture interval': makeSource(
				'gop10.ts',
				25,
				14,
				x264(250, '-output_ts_offset', '1.4'),
				testsrc2(25, 14)
			),
			'MPEG-TS whose time starts again': pathToFileURL(joinedTs).href,
			'MPEG-TS whose picture size changes': pathToFileURL(sizeChangeTs).href,
			// No pictures from 3 s to 8 s, and B-frames.
			'MP4 with B-frames and a gap': makeSource(
				'bframe-gap.mp4',
				30,
				12,
				[
					...x264(30, '-bf', '3'),
					// A comment that reads like the log line of the first picture.
					'-metadata',
					'comment=[Parsed_showinfo_1 @ 0x1] n:   0 pts:      0 pts_time:0',
					'-vf',
					'select=lt(t\\,3)+gte(t\\,8)',
					'-fps_mode',
					'vfr'
				],
				testsrc2(30, 12)
			),
			'60 fps MP4 whose last picture rounds to the frame after it': makeSource(
				'eof60.mp4',
				60,
				10,
				x264(60),
				testsrc2(60, 10)
			),
			GIF: makeSource('long.gif', 10, 8, [], testsrc2(10, 8))
		};
	}, 60_000);

	afterAll(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	it('gives media that ended before the chunk one frame, because the scene tree builds on it', async () => {
		const { result, frames, manifest } = await prepare('ended-before');

		// The scene tree is built at second 0, where the clip shows its frame 0.
		expect(frames('ended-before')).toEqual([0]);
		expect(new Set(Object.values(manifest['ended-before']))).toEqual(
			new Set(['/deterministic-media/predecoded/0-ended-before/1.jpg'])
		);
		// It is a bootstrap frame only: the component is not part of the chunk's media.
		expect(result.media.map((item) => item.componentId)).toEqual([
			'cut-by-chunk-start',
			'inside-chunk',
			'cut-by-chunk-end'
		]);
	}, 60_000);

	it('extracts nothing for media that starts after the chunk, so its missing source does not fail the chunk', async () => {
		const clips = chunkClips();
		clips[4] = clip('starts-after', 96, 99, 3, { source: { url: MISSING_SOURCE, startAt: 3 } });
		const { manifest, folders } = await prepare('starts-after', {
			layers: [{ id: 'media', components: clips }]
		});

		expect(manifest['starts-after']).toBeUndefined();
		expect(await folders()).toEqual([
			'0-ended-before',
			'1-cut-by-chunk-start',
			'2-inside-chunk',
			'3-cut-by-chunk-end'
		]);
	}, 60_000);

	it('prepares the frames inside the chunk of media the chunk cuts in two', async () => {
		const { result, frames, manifest } = await prepare('cut');
		const prepared = Object.fromEntries(
			result.media.map((item) => [item.componentId, item.framesPrepared])
		);

		// Scene frames 1351-1499 of a clip on 1200-1500 whose source starts at frame 30.
		expect(prepared['cut-by-chunk-start']).toBe(149);
		expect(manifest['cut-by-chunk-start']['181']).toBe(
			'/deterministic-media/predecoded/1-cut-by-chunk-start/1.jpg'
		);
		expect(manifest['cut-by-chunk-start']['329']).toBe(
			'/deterministic-media/predecoded/1-cut-by-chunk-start/149.jpg'
		);
		// Its first frame (30) with slack, the 149 frames, and two frames of slack after the last.
		expect(frames('cut-by-chunk-start')).toEqual([
			28,
			29,
			30,
			31,
			32,
			...Array.from({ length: 151 }, (_, index) => 181 + index)
		]);

		// Scene frames 2550-2675 of a clip on 2550-2850 whose source starts at frame 60.
		expect(prepared['cut-by-chunk-end']).toBe(126);
		expect(frames('cut-by-chunk-end')).toEqual(
			Array.from({ length: 130 }, (_, index) => 58 + index)
		);
		expect(manifest['cut-by-chunk-end']['185']).toBe(
			'/deterministic-media/predecoded/3-cut-by-chunk-end/126.jpg'
		);

		expect(prepared['inside-chunk']).toBe(300);
	}, 60_000);

	it('prepares the frame at the scene in-point for media that ended before the chunk', async () => {
		const { frames, manifest } = await prepare('in-point', { settings: { startAt: 20 } });

		// The scene tree builds at second 20, where the clip shows its frame 600. Its frame 0
		// is never asked for.
		expect(frames('ended-before')).toEqual([600]);
		expect(manifest['ended-before']['600']).toBe(
			'/deterministic-media/predecoded/0-ended-before/1.jpg'
		);
		// Media that is not on screen at second 20 gets no such frame.
		expect(frames('starts-after')).toEqual([]);
		expect(frames('inside-chunk')).toEqual(Array.from({ length: 302 }, (_, index) => index));
	}, 60_000);

	it('prepares frame 600 for media that ends at an in-point of 20.015 s', async () => {
		// The runtime shows an in-point of 20.015 s on its frame, 600 (second 20.0), and there
		// a clip on 0-20.015 is still on screen.
		const { frames } = await prepare('fractional-in-point', {
			settings: { startAt: 20.015 },
			layers: [{ id: 'media', components: [clip('ends-at-in-point', 0, 20.015, 0)] }]
		});

		expect(frames('ends-at-in-point')).toEqual([600]);
	}, 60_000);

	it('prepares the frame of a seek outside the chunk', async () => {
		// A frame to explain: the page seeks to second 97, where the clip (source from 3 s)
		// shows its frame 120.
		const { frames } = await prepare('seek-time', { seekTimes: [97] });

		expect(frames('starts-after')).toEqual([120]);
	}, 60_000);

	it('keeps the frames of two components whose ids map to the same file name', async () => {
		const { result, manifest, workDir, folders } = await prepare('same-file-name', {
			layers: [
				{
					id: 'media',
					components: [
						clip('clip/a', 0, 1, 0),
						clip('clip_a', 0, 1, 2),
						// Not on screen in the window, but where the scene tree builds.
						clip('CLIP_A', 0, 0.1, 4)
					]
				}
			],
			fromFrame: 6,
			toFrame: 16
		});

		expect(await folders()).toEqual(['0-clip_a', '1-clip_a', '2-CLIP_A']);
		expect(result.media.map((item) => item.framesPrepared)).toEqual([10, 10]);
		expect(manifest['clip/a']['6']).toBe('/deterministic-media/predecoded/0-clip_a/1.jpg');
		expect(manifest['clip_a']['66']).toBe('/deterministic-media/predecoded/1-clip_a/1.jpg');
		expect(manifest['CLIP_A']['120']).toBe('/deterministic-media/predecoded/2-CLIP_A/1.jpg');
		// Every frame the manifest names is still on disk, and the two clips show different
		// pictures (their sources start 2 s apart).
		const urls = Object.values(manifest).flatMap((frames) => Object.values(frames));
		expect(urls.filter((url) => !existsSync(path.join(workDir, url)))).toEqual([]);
		const first = await fs.readFile(path.join(workDir, manifest['clip/a']['6']));
		const second = await fs.readFile(path.join(workDir, manifest['clip_a']['66']));
		expect(first.equals(second)).toBe(false);
	}, 60_000);

	it('prepares no frames for media of a muted layer, and leaves the scene as it is', async () => {
		const { result, manifest } = await prepare('muted-layer', {
			layers: [
				{ id: 'shown', components: [clip('shown', 0, 100, 0)] },
				{ id: 'muted', muted: true, components: [clip('in-muted-layer', 0, 100, 0)] }
			],
			fromFrame: 0,
			toFrame: 5
		});
		const visible = Object.fromEntries(
			result.preparedScene.layers.flatMap((layer) =>
				layer.components.map((component) => [component.id, component.visible])
			)
		);

		expect(Object.keys(manifest)).toEqual(['shown']);
		// The client environment draws this video, so the scene must not hide it. The server
		// render asks for no frame of it (DeterministicMediaManager.expectsFrames).
		expect(visible).toEqual({ shown: true, 'in-muted-layer': true });
	}, 60_000);

	it('prepares the one frame of a clip that starts and ends at the same time', async () => {
		// The runtime shows a clip of no length on the frame of its time: frame 60.
		const { result, frames, manifest } = await prepare('zero-length', {
			layers: [{ id: 'media', components: [clip('zero-length', 2, 2, 1)] }],
			fromFrame: 60,
			toFrame: 62
		});

		expect(result.media.map((item) => item.framesPrepared)).toEqual([1]);
		expect(frames('zero-length')).toEqual([30]);
		expect(manifest['zero-length']['30']).toBe(
			'/deterministic-media/predecoded/0-zero-length/1.jpg'
		);
	}, 60_000);

	it('adds the frame the page asks for first to a clip whose times lie between two frames', async () => {
		// The page puts both starts on their frames (0 and 0), so scene frame 300 asks for
		// frame 300. The window keys that scene frame as 301 (it rounds the distance of the two
		// starts): those keys stay, and frame 300 gets its picture from a run of its own.
		const { frames, manifest, picture } = await prepare('between-frames', {
			layers: [{ id: 'media', components: [clip('between-frames', 0.003, 20, 0.03)] }],
			fromFrame: 300,
			toFrame: 310
		});
		const whole = await prepare('between-frames-whole', {
			layers: [{ id: 'media', components: [clip('between-frames', 0.003, 20, 0.03)] }],
			fromFrame: 0,
			toFrame: 310
		});
		const file = (frame: number) => manifest['between-frames'][String(frame)];

		expect(frames('between-frames').slice(-13)).toEqual(
			Array.from({ length: 13 }, (_, index) => 300 + index)
		);
		expect(file(300)).toBe('/deterministic-media/predecoded/0-between-frames-outside/1.jpg');
		expect(file(301)).toBe('/deterministic-media/predecoded/0-between-frames/1.jpg');
		expect(file(309)).toBe('/deterministic-media/predecoded/0-between-frames/9.jpg');
		// It is the picture frame 300 has in a render of the whole clip.
		expect(
			(await picture('between-frames', 300)).equals(await whole.picture('between-frames', 300))
		).toBe(true);
	}, 60_000);

	it('adds that frame with its own picture when the two starts lie half a frame apart', async () => {
		// The starts are 1.5 frames apart: the page asks for frame 298 on scene frame 300, and
		// the window keys that scene frame as 299. Every run seeks on the frame of its first
		// index, so the added frame has the picture a render of the whole clip has for 298.
		const components = () => [clip('half-apart', 0.083, 20, 0.033)];
		const { manifest, picture } = await prepare('half-apart', {
			layers: [{ id: 'media', components: components() }],
			fromFrame: 300,
			toFrame: 310
		});
		const whole = await prepare('half-apart-whole', {
			layers: [{ id: 'media', components: components() }],
			fromFrame: 0,
			toFrame: 310
		});
		const added = await picture('half-apart', 298);

		expect(manifest['half-apart']['298']).toBe(
			'/deterministic-media/predecoded/0-half-apart-outside/1.jpg'
		);
		expect(manifest['half-apart']['299']).toBe(
			'/deterministic-media/predecoded/0-half-apart/1.jpg'
		);
		expect(added.equals(await picture('half-apart', 299))).toBe(false);
		expect(added.equals(await whole.picture('half-apart', 298))).toBe(true);
	}, 60_000);

	it('gives the first frame of a clip whose source starts between two frames its own picture', async () => {
		// Source start 0.02 s is frame 0.6: the window keys scene frame 0 as frame 1, and the
		// page asks for frame 0 there. Frame 0 gets a run of its own instead of the window's
		// first file, which repeated the picture of frame 1.
		const { manifest, picture } = await prepare('source-between-frames', {
			layers: [{ id: 'media', components: [clip('video', 0, 3, 0.02)] }],
			fromFrame: 0,
			toFrame: 5
		});

		expect([0, 1, 2, 3, 4].map((frame) => manifest['video'][String(frame)])).toEqual([
			'/deterministic-media/predecoded/0-video-outside/1.jpg',
			...[1, 2, 3, 4].map((file) => `/deterministic-media/predecoded/0-video/${file}.jpg`)
		]);
		expect((await picture('video', 0)).equals(await picture('video', 1))).toBe(false);
	}, 60_000);

	describe('a chunk of a clip whose source starts between two frames', () => {
		// Word-based cuts put `source.startAt` anywhere: 0.0123 s is frame 0.37, 1.517 s is
		// frame 45.51. A chunk must draw every frame with the picture a render of the whole
		// scene draws there.
		type DrawnClip = {
			sourceStartAt: number;
			sourceEndAt?: number;
			timelineStartAt?: number;
			timelineEndAt?: number;
			url?: string;
		};
		const drawn = async (
			name: string,
			clipInput: DrawnClip,
			fromFrame: number,
			toFrame: number
		): Promise<Buffer[]> => {
			const { sourceStartAt, timelineStartAt = 0, timelineEndAt = 4 } = clipInput;
			const media = { type: 'VIDEO' as const, sourceStartAt, timelineStartAt, timelineEndAt };
			const settings = { fps: FPS, duration: Math.max(4, timelineEndAt) };
			const component = clip('video', timelineStartAt, timelineEndAt, sourceStartAt, {
				source: {
					url: clipInput.url ?? sourceUrl,
					startAt: sourceStartAt,
					...(clipInput.sourceEndAt === undefined ? {} : { endAt: clipInput.sourceEndAt })
				}
			});
			const { picture } = await prepare(name, {
				settings,
				layers: [{ id: 'media', components: [component] }],
				fromFrame,
				toFrame
			});
			const pictures: Buffer[] = [];
			for (let frame = fromFrame; frame < toFrame; frame += 1) {
				const index = mediaFrameIndexAtSceneTime(media, frame / FPS, settings);
				pictures.push(await picture('video', index!));
			}
			return pictures;
		};

		// The frames of chunks from `cuts` whose picture is not the one of the whole render.
		const differingFrames = async (
			name: string,
			clipInput: DrawnClip,
			range: { from: number; to: number; cuts: number[]; chunkTo?: number }
		): Promise<string[]> => {
			const whole = await drawn(`${name}-whole`, clipInput, range.from, range.to);
			const differing: string[] = [];
			for (const cut of range.cuts) {
				const chunk = await drawn(
					`${name}-chunk-${cut}`,
					clipInput,
					cut,
					range.chunkTo ?? range.to
				);
				chunk.forEach((pic, offset) => {
					if (!pic.equals(whole[cut - range.from + offset]))
						differing.push(`chunk ${cut}: frame ${cut + offset}`);
				});
			}
			return differing;
		};

		for (const sourceStartAt of [0.0123, 1.517]) {
			it(`draws the pictures of the whole render from source start ${sourceStartAt}`, async () => {
				const tag = String(sourceStartAt).replace('.', '_');
				expect(
					await differingFrames(tag, { sourceStartAt }, { from: 0, to: 100, cuts: [37, 60, 91] })
				).toEqual([]);
			}, 120_000);
		}

		it('draws the source frame the page asks for, also on the first frame of a chunk', async () => {
			// Source start 0.0123 s: the page asks for frame f on scene frame f. A clip with
			// source start 0 has those pictures.
			const reference = await drawn('reference', { sourceStartAt: 0 }, 60, 63);
			const chunk = await drawn('chunk-60', { sourceStartAt: 0.0123 }, 60, 63);

			expect(chunk.map((pic, offset) => pic.equals(reference[offset]))).toEqual([true, true, true]);
		}, 60_000);

		it('draws the source frame the page asks for on the first frame of the clip', async () => {
			// Source start 1.517 s is frame 45.51: the page asks for frame 45 on scene frame 0,
			// the same frame a clip from 1.5 s shows there.
			const reference = await drawn('clip-start-reference', { sourceStartAt: 1.5 }, 0, 3);
			const clipStart = await drawn('clip-start', { sourceStartAt: 1.517 }, 0, 3);

			expect(clipStart.map((pic, offset) => pic.equals(reference[offset]))).toEqual([
				true,
				true,
				true
			]);
		}, 60_000);

		it('draws the frame the page asks for after the window when the two starts lie apart', async () => {
			// Timeline start 0.03 s (frame 0.9), source start 0.003 s (frame 0.09): the page asks
			// for frame 60 on scene frame 60, where the window of a chunk [60, 61) keys frame 59.
			const clipInput = { sourceStartAt: 0.003, timelineStartAt: 0.03 };
			expect(
				await differingFrames('apart', clipInput, { from: 1, to: 70, cuts: [60], chunkTo: 61 })
			).toEqual([]);
		}, 60_000);

		it('holds the picture of a source with fewer frames than the scene across a chunk start', async () => {
			for (const sourceStartAt of [0, 0.012]) {
				const tag = String(sourceStartAt).replace('.', '_');
				const clipInput = { sourceStartAt, url: sourceUrl15 };
				expect(
					await differingFrames(`fps15-${tag}`, clipInput, { from: 0, to: 40, cuts: [1, 7, 20] })
				).toEqual([]);
			}
		}, 120_000);

		it('draws a chunk that starts after the last picture of the source but before its end', async () => {
			// 50 fps source, last picture at 1.12 s, end at 1.14 s; source start 0.018 s. The
			// window of a chunk from scene frame 33 starts at frame 34 (1.133 s).
			const clipInput = { sourceStartAt: 0.018, url: sourceUrl50 };
			expect(
				await differingFrames('fps50-end', clipInput, { from: 0, to: 34, cuts: [33] })
			).toEqual([]);
		}, 60_000);

		it('draws the last picture of the source on a frame the page asks for after it', async () => {
			// The same 50 fps source, timeline start 0.03 s and source start 0.003 s: on scene
			// frame 35 the page asks for frame 35, past the last picture (frame 33.6), where a
			// render of the whole clip holds the last picture.
			const clipInput = { sourceStartAt: 0.003, timelineStartAt: 0.03, url: sourceUrl50 };
			expect(
				await differingFrames('fps50-after-end', clipInput, { from: 1, to: 36, cuts: [35] })
			).toEqual([]);
		}, 60_000);

		describe('a chunk that seeks into its source', () => {
			// Cuts far enough into the source that a chunk seeks instead of reading from the start.
			const cuts = [95, 181, 239, 241, 300, 344];
			for (const name of [
				'Matroska with millisecond timestamps',
				'MPEG-TS with a long key picture interval',
				'MPEG-TS whose time starts again',
				'MPEG-TS whose picture size changes',
				'MP4 with B-frames and a gap',
				'60 fps MP4 whose last picture rounds to the frame after it',
				'GIF'
			]) {
				it(`draws the pictures of the whole render from a ${name}`, async () => {
					const tag = name.replace(/[^a-z0-9]+/gi, '-');
					const clipInput = {
						sourceStartAt: 0,
						timelineEndAt: 12,
						url: seekSources[name]
					};
					expect(
						await differingFrames(tag, clipInput, { from: 0, to: 350, cuts, chunkTo: 350 })
					).toEqual([]);
				}, 240_000);
			}

			it('holds the last picture for a chunk seconds after the end of the source', async () => {
				// The 50 fps source ends at 1.14 s; the chunk starts at 4 s.
				const clipInput = { sourceStartAt: 0, timelineEndAt: 5, url: sourceUrl50 };
				expect(
					await differingFrames('long-after-end', clipInput, { from: 0, to: 125, cuts: [120] })
				).toEqual([]);
			}, 60_000);
		});

		it('rounds a source picture half a frame from the grid the way a whole render does', async () => {
			// 59.94 fps, time base 1/60000: picture 1999 lies at scene frame 1000.4995, and a
			// render from frame 0 draws it on frame 1000.
			const layers = [{ id: 'media', components: [clip('video', 0, 40, 0)] }];
			layers[0].components[0].source.url = sourceUrl5994;
			const settings = { duration: 40 };
			const whole = await prepare('fps5994-whole', {
				settings,
				layers,
				fromFrame: 0,
				toFrame: 1003
			});
			const chunk = await prepare('fps5994-chunk', {
				settings,
				layers,
				fromFrame: 1000,
				toFrame: 1003
			});
			const same: boolean[] = [];
			for (const frame of [1000, 1001, 1002]) {
				same.push(
					(await chunk.picture('video', frame)).equals(await whole.picture('video', frame))
				);
			}

			expect(same).toEqual([true, true, true]);
		}, 60_000);

		it('draws the pictures of the whole render from a source with millisecond timestamps', async () => {
			// Matroska counts in 1 ms: a seek to 0.3333 s lands on 0.334 s. Chunks read the source
			// on its own timestamps, so where a seek lands does not move a picture.
			const clipInput = { sourceStartAt: 0.012, url: sourceUrlMkv20 };
			expect(
				await differingFrames('mkv20', clipInput, { from: 0, to: 90, cuts: [10, 23, 47] })
			).toEqual([]);
		}, 120_000);

		it('holds a picture across a gap in the source longer than a quarter second', async () => {
			// Pictures at 0 s and 1 s: a whole render holds the first one up to scene frame 29.
			const clipInput = { sourceStartAt: 0, url: sourceUrlGap };
			expect(
				await differingFrames('gap', clipInput, { from: 0, to: 60, cuts: [15, 20, 29, 31] })
			).toEqual([]);
		}, 120_000);

		it('holds the last picture for a chunk that starts long after it', async () => {
			// The 50 fps source's last picture lies at 1.12 s; the chunk starts at 1.5 s, where a
			// whole render still holds it.
			const clipInput = { sourceStartAt: 0, url: sourceUrl50 };
			expect(
				await differingFrames('fps50-long-after', clipInput, { from: 0, to: 60, cuts: [45] })
			).toEqual([]);
		}, 60_000);

		it('starts a run after the source end on the frame grid', async () => {
			// 120 fps source cut at 0.007-0.090 s, timeline 0.020-0.103 s: a chunk from scene
			// frame 3 starts after the source end, and holds the picture a whole render pads with.
			const clipInput = {
				sourceStartAt: 0.007,
				sourceEndAt: 0.09,
				timelineStartAt: 0.02,
				timelineEndAt: 0.103,
				url: sourceUrl120
			};
			expect(await differingFrames('fps120-end', clipInput, { from: 1, to: 4, cuts: [3] })).toEqual(
				[]
			);
		}, 60_000);

		it('holds the last picture before the source end, never an earlier one', async () => {
			// A word cut: source 8.836-13.276 s, timeline 2.733-7.173 s. Scene frame 215 asks for
			// index 399, at or after the source end: it holds picture 398 like frame 214.
			const clipInput = {
				sourceStartAt: 8.836,
				sourceEndAt: 13.276,
				timelineStartAt: 2.733,
				timelineEndAt: 7.173,
				url: sourceUrl30Long
			};
			const whole = await drawn('word-cut-end', clipInput, 210, 216);
			expect(whole[5].equals(whole[4])).toBe(true);
			expect(
				await differingFrames('word-cut', clipInput, { from: 82, to: 216, cuts: [214, 215] })
			).toEqual([]);
		}, 120_000);

		it('extracts sparse frames the window does not hold in runs of their own', async () => {
			// Source start 0.02 s (frame 0.6): the window [0, 2) keys frames 1 and 2, the page
			// draws frames 0 and 300. They get one frame each, not a run over the 300 between.
			const { result, manifest } = await prepare('sparse', {
				layers: [{ id: 'media', components: [clip('sparse', 0, 11, 0.02)] }],
				fromFrame: 0,
				toFrame: 2,
				renderTimes: [0, 10]
			});

			expect(result.media.map((item) => item.framesPrepared)).toEqual([4]);
			expect(manifest['sparse']['0']).toBe(
				'/deterministic-media/predecoded/0-sparse-outside/1.jpg'
			);
			expect(manifest['sparse']['300']).toBe(
				'/deterministic-media/predecoded/0-sparse-outside-2/1.jpg'
			);
		}, 60_000);
	});

	describe('a GIF', () => {
		const gif = (startAt: number, endAt: number, sourceStartAt: number) => ({
			id: 'gif',
			type: 'GIF',
			source: { url: sourceUrl, startAt: sourceStartAt },
			timeline: { startAt, endAt },
			appearance: { x: 0, y: 0, width: 64, height: 48 }
		});

		it('gives its first frame its own picture when it has a source start', async () => {
			// 10 fps, source start 0.1 s: the window keys scene frame 0 as frame 1. The page
			// leaves the source start of a GIF out and asks for frame 0 there, which gets a run
			// of its own.
			const { manifest, picture } = await prepare('gif-from-0', {
				settings: { fps: 10 },
				layers: [{ id: 'media', components: [gif(0, 2, 0.1), clip('video', 0, 2, 0.1)] }],
				fromFrame: 0,
				toFrame: 5
			});

			expect([0, 1, 2, 3, 4].map((frame) => manifest['gif'][String(frame)])).toEqual([
				'/deterministic-media/predecoded/0-gif-outside/1.jpg',
				...[1, 2, 3, 4].map((file) => `/deterministic-media/predecoded/0-gif/${file}.jpg`)
			]);
			expect((await picture('gif', 1)).equals(await picture('video', 1))).toBe(true);
			expect((await picture('gif', 0)).equals(await picture('gif', 1))).toBe(false);
		}, 60_000);

		it('gets the frames the page asks for when it starts later on the timeline', async () => {
			// Scene frames 60 and 61 are keyed 30 and 31 (source start 1 s); the page asks for
			// frames 0 and 1, and those are the first pictures of the GIF.
			const { frames, manifest, picture } = await prepare('gif-from-2', {
				layers: [{ id: 'media', components: [gif(2, 4, 1), clip('video', 2, 4, 0)] }],
				fromFrame: 60,
				toFrame: 62
			});

			expect(frames('gif')).toEqual([0, 1, 28, 29, 30, 31, 32, 33]);
			expect(manifest['gif']['1']).toBe('/deterministic-media/predecoded/0-gif-outside/2.jpg');
			expect((await picture('gif', 0)).equals(await picture('video', 0))).toBe(true);
		}, 60_000);
	});

	it('gives a frame the page only looks at its own picture when a run holds it', async () => {
		// 10 fps, frames 1 and 4 are drawn and frame 2 is explained: frame 2 has its own file
		// in the run, and no neighbour's picture takes its place.
		const { manifest } = await prepare('looked-at', {
			settings: { fps: 10 },
			layers: [{ id: 'media', components: [clip('video', 0, 3, 0)] }],
			fromFrame: 1,
			toFrame: 5,
			renderTimes: [0.1, 0.4],
			seekTimes: [0.2]
		});

		expect(manifest['video']['2']).toBe('/deterministic-media/predecoded/0-video/2.jpg');
	}, 60_000);

	it('prepares the picture of the out-point for frames after it', async () => {
		const layers = [{ id: 'media', components: [clip('long', 0, 25, 0)] }];
		const atOutPoint = await prepare('out-point-wanted', { layers, fromFrame: 150, toFrame: 151 });
		// Frames 180 and 181 lie after the out-point: the page shows second 5 on both, and
		// asks the clip for its frame 150.
		const afterOutPoint = await prepare('out-point', {
			settings: { endAt: 5 },
			layers,
			fromFrame: 180,
			toFrame: 182
		});

		// The two frames of the window, as before, and a run of one frame for the out-point.
		expect(afterOutPoint.result.media.map((item) => item.framesPrepared)).toEqual([3]);
		expect(afterOutPoint.manifest['long']['150']).toBe(
			'/deterministic-media/predecoded/0-long-outside/1.jpg'
		);
		expect(
			(await afterOutPoint.picture('long', 150)).equals(await atOutPoint.picture('long', 150))
		).toBe(true);
	}, 60_000);

	it('starts the run at the first frame of the clip in the window, also before the in-point', async () => {
		// Frames 0-60 all show the in-point (frame 60), where the clip is asked for frame 90.
		// The run still starts at scene frame 15, where the clip starts, as it did before:
		// with a source time between two frames, another start gives another picture.
		const { result, manifest } = await prepare('run-start', {
			settings: { startAt: 2.02 },
			layers: [{ id: 'media', components: [clip('early', 0.5, 9, 1.51)] }],
			fromFrame: 0,
			toFrame: 90
		});

		expect(result.media.map((item) => item.framesPrepared)).toEqual([75]);
		expect(manifest['early']['90']).toBe('/deterministic-media/predecoded/0-early/46.jpg');
		expect(manifest['early']['119']).toBe('/deterministic-media/predecoded/0-early/75.jpg');
	}, 60_000);

	it('does not look at media the render times never show', async () => {
		// A range render leaves out the frames in a trim zone (4-9 s), so the page never
		// shows the clip that lives only there. Its missing source does not matter.
		const { manifest, frames } = await prepare('trimmed-out', {
			settings: { trimZones: [{ start: 4, end: 9 }] },
			layers: [
				{
					id: 'media',
					components: [
						clip('in-trim-zone', 4, 5, 0, { source: { url: MISSING_SOURCE, startAt: 0 } }),
						clip('after-trim-zone', 9, 20, 0)
					]
				}
			],
			fromFrame: 150,
			toFrame: 273,
			renderTimes: [9, 271 / 30, 272 / 30]
		});

		expect(manifest['in-trim-zone']).toBeUndefined();
		expect(frames('after-trim-zone')).toEqual([0, 1, 2, 3, 4]);
	}, 60_000);

	it('prepares a window that reaches far past the end of the scene without walking it', async () => {
		const { result, frames } = await prepare('past-the-end', {
			settings: { duration: 2 },
			layers: [{ id: 'media', components: [clip('short', 0, 2, 0)] }],
			fromFrame: 0,
			toFrame: 1_000_000_001
		});

		// Frames 0-59 show the clip; every later frame shows second 2, where it is over.
		expect(result.media.map((item) => item.framesPrepared)).toEqual([60]);
		expect(frames('short')).toEqual(Array.from({ length: 62 }, (_, index) => index));
	}, 10_000);

	it('cuts a long id so that its folder name fits a file system', async () => {
		const id = 'x'.repeat(254);
		const { folders, manifest } = await prepare('long-id', {
			layers: [{ id: 'media', components: [clip(id, 0, 1, 0)] }],
			fromFrame: 0,
			toFrame: 2
		});

		expect(await folders()).toEqual([`0-${'x'.repeat(80)}`]);
		expect(manifest[id]['0']).toBe(`/deterministic-media/predecoded/0-${'x'.repeat(80)}/1.jpg`);
	}, 60_000);

	it('stops an extraction whose source never answers', async () => {
		const server = http.createServer(() => {
			// Accepts the request and never answers it.
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const { port } = server.address() as { port: number };
		try {
			await expect(
				prepare('stuck-source', {
					layers: [
						{
							id: 'media',
							components: [
								clip('stuck', 0, 100, 0, {
									source: { url: `http://127.0.0.1:${port}/stuck.mp4`, startAt: 0 }
								})
							]
						}
					],
					fromFrame: 0,
					toFrame: 5,
					extractionTimeoutMs: 500
				})
			).rejects.toThrow(
				'[visualfries deterministic media][stuck] ffmpeg timed out: no result for 500 ms.'
			);
		} finally {
			server.closeAllConnections();
			await new Promise((resolve) => server.close(resolve));
		}
	}, 60_000);
});
