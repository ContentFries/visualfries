// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildLocalMixedAudioTrack } from '$lib/agent';

// Every chunk with frames gets a sound track of exactly its length, silent where nothing
// sounds. Chunks are joined with a stream copy, which takes the stream layout of the first
// chunk: a first chunk without sound would drop the sound of the whole video.
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

const probe = (file: string) => {
	const result = spawnSync('ffprobe', [
		'-v',
		'error',
		'-show_entries',
		'stream=codec_name,sample_rate,channels:format=duration',
		'-of',
		'json',
		file
	]);
	const json = JSON.parse(result.stdout.toString()) as {
		streams: Array<{ codec_name: string; sample_rate: string; channels: number }>;
		format: { duration: string };
	};
	return { stream: json.streams[0], durationSec: Number(json.format.duration) };
};

describe.skipIf(!hasFfmpeg)('buildLocalMixedAudioTrack for a chunk where nothing sounds', () => {
	let dir: string;
	let toneUrl: string;
	let silentVideoUrl: string;

	beforeAll(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-audio-silence-'));
		const tone = path.join(dir, 'tone.wav');
		const video = path.join(dir, 'no-sound.mp4');
		const run = (args: string[]) =>
			expect(spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]).status).toBe(0);
		run(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=12', tone]);
		run([
			'-f',
			'lavfi',
			'-i',
			'testsrc=size=64x48:rate=30:duration=2',
			'-pix_fmt',
			'yuv420p',
			video
		]);
		toneUrl = pathToFileURL(tone).href;
		silentVideoUrl = pathToFileURL(video).href;
	});

	afterAll(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	const sceneWith = (settings: Record<string, unknown>, components: unknown[] = []) => ({
		id: 'audio-silence',
		settings: {
			width: 64,
			height: 48,
			duration: 12,
			fps: 30,
			backgroundColor: '#000000',
			...settings
		},
		assets: [],
		layers: [{ id: 'media', components }]
	});

	const expectSilentTrack = async (scene: unknown, durationSec: number, name: string) => {
		const result = await buildLocalMixedAudioTrack({
			scene,
			ranges: [{ start: 0, end: durationSec }],
			workDir: path.join(dir, name)
		});

		expect(result.audioPath).not.toBeNull();
		expect(result.selectedSources).toBe(0);
		// The same format as a mix, so the encoder makes the same AAC stream for every chunk.
		const { stream, durationSec: probed } = probe(result.audioPath!);
		expect(stream).toMatchObject({ codec_name: 'flac', sample_rate: '48000', channels: 2 });
		expect(Math.abs(probed - durationSec)).toBeLessThan(0.001);
	};

	it('makes silence as long as a chunk that lies wholly before settings.startAt', async () => {
		// Frames 0-60 of a scene with its in-point at 2.017 s: the sound starts in a later chunk.
		const scene = sceneWith({ startAt: 2.017, endAt: 9.5, audio: { src: toneUrl } });
		await expectSilentTrack(scene, 2, 'before-in-point');
	});

	it('makes silence as long as a chunk whose only media has no sound', async () => {
		const scene = sceneWith({}, [
			{
				id: 'mute-source',
				type: 'VIDEO',
				source: { url: silentVideoUrl },
				timeline: { startAt: 0, endAt: 2 },
				appearance: { x: 0, y: 0, width: 64, height: 48 },
				muted: false
			}
		]);
		await expectSilentTrack(scene, 1.9, 'no-sound-source');
	});
});
