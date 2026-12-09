import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SceneShape, type Scene } from '../schemas/scene/index.js';
import { frameIndexAtTime } from '../utils/frameTime.js';
import {
	audioRangesForRenderRanges,
	firstFrameAtOrAfter,
	resolveEffectiveRenderRanges
} from './renderRanges.js';

export type AudioMixRange = {
	start: number;
	end: number;
};

export type AudioSourcePlan = {
	id: string;
	kind: 'component' | 'track' | 'scene';
	url: string;
	startInChunkSec: number;
	durationSec: number;
	sourceOffsetSec: number;
	volume: number;
};

export type BuildLocalMixedAudioResult = {
	/** The sound of the chunk, silence where nothing sounds; null only for a chunk without frames. */
	audioPath: string | null;
	selectedSources: number;
	skippedSources: number;
	plannedSources: AudioSourcePlan[];
};

const REMOTE_AUDIO_INPUT_OPTIONS = [
	'-reconnect',
	'1',
	'-reconnect_streamed',
	'1',
	'-reconnect_on_network_error',
	'1',
	'-multiple_requests',
	'1',
	'-rw_timeout',
	'15000000'
];

const isRemoteUrl = (value: string): boolean => /^https?:\/\//i.test(value);

const toFfmpegInput = (value: string): string =>
	value.startsWith('file://') ? fileURLToPath(value) : value;

const safeVolume = (input: unknown): number => {
	if (typeof input !== 'number' || Number.isNaN(input)) return 1;
	return Math.max(0, Math.min(1, input));
};

const sourceUrlForComponent = (
	scene: Scene,
	component: Scene['layers'][number]['components'][number]
): string | undefined => {
	if (!('source' in component)) return undefined;
	const directUrl = component.source?.url ?? component.source?.streamUrl;
	if (directUrl) return directUrl;
	const assetId = component.source?.assetId;
	return assetId ? scene.assets.find((asset) => asset.id === assetId)?.url : undefined;
};

const clampRange = (range: AudioMixRange, boundary: AudioMixRange): AudioMixRange | null => {
	const start = Math.max(range.start, boundary.start);
	const end = Math.min(range.end, boundary.end);
	return end > start ? { start, end } : null;
};

/**
 * The sound of a render of the scene from `chunkStartSec` to `chunkEndSec`: the time of the
 * frames the picture keeps around the trim zones (`resolveEffectiveRenderRanges`), so the sound
 * lasts exactly as long as the picture. Outside the play range the sources are silent
 * (`collectAudioSourcesForRanges`), but the time stays in the ranges.
 */
export function resolveAudioMixRanges(
	sceneInput: unknown,
	chunkStartSec: number,
	chunkEndSec: number
): AudioMixRange[] {
	const scene = SceneShape.parse(sceneInput);
	const fps = Math.max(1, Number(scene.settings.fps || 30));
	const sceneDuration = Math.max(0, Number(scene.settings.duration || 0));
	const fromFrame = firstFrameAtOrAfter(Math.min(chunkStartSec, sceneDuration), fps);
	const toFrame = firstFrameAtOrAfter(Math.min(chunkEndSec, sceneDuration), fps);
	if (toFrame <= fromFrame) return [];

	return audioRangesForRenderRanges(
		resolveEffectiveRenderRanges({ scene, fromFrame, toFrame, fps }).ranges
	);
}

// StateManager.startTime and endTime: outside them the picture stands on the in- or out-point.
// The frame of an in-point off the frame grid lies before it, and the sound starts with that frame.
const audiblePlayRange = (scene: Scene): AudioMixRange => {
	const { fps, duration, startAt, endAt } = scene.settings;
	return {
		start: frameIndexAtTime(startAt || 0, fps) / fps,
		end: Math.min(endAt || duration, duration)
	};
};

type SceneComponent = Scene['layers'][number]['components'][number];

// Plans one VIDEO or AUDIO component for a boundary, or null when it is silent there.
// `index` is the number of plans collected so far, used for the fallback id.
function planComponentAudio(
	scene: Scene,
	component: SceneComponent,
	boundary: AudioMixRange,
	outputOffsetSec: number,
	index: number
): AudioSourcePlan | null {
	if (component.type !== 'VIDEO' && component.type !== 'AUDIO') return null;
	const muted = 'muted' in component ? component.muted === true : false;
	const volume = safeVolume('volume' in component ? component.volume : 1);
	if (muted || volume <= 0) return null;

	const url = sourceUrlForComponent(scene, component);
	if (!url) return null;

	const timelineStart = component.timeline?.startAt ?? 0;
	const timelineEnd = component.timeline?.endAt ?? scene.settings.duration;
	const active = clampRange({ start: timelineStart, end: timelineEnd }, boundary);
	if (!active) return null;

	const source = 'source' in component ? component.source : undefined;
	const sourceStart = source?.startAt ?? 0;
	const sourceEnd = source?.endAt;
	const sourceOffsetSec = sourceStart + (active.start - timelineStart);
	let durationSec = active.end - active.start;

	if (typeof sourceEnd === 'number') {
		durationSec = Math.min(durationSec, sourceEnd - sourceOffsetSec);
	}
	if (durationSec <= 0) return null;

	return {
		id: component.id || `component-${index}`,
		kind: 'component',
		url,
		startInChunkSec: outputOffsetSec + (active.start - boundary.start),
		durationSec,
		sourceOffsetSec,
		volume
	};
}

function planTrackAudio(
	scene: Scene,
	track: Scene['audioTracks'][number],
	boundary: AudioMixRange,
	outputOffsetSec: number,
	index: number
): AudioSourcePlan | null {
	if (!track || track.muted) return null;
	const volume = safeVolume(track.volume);
	if (volume <= 0 || !track.url) return null;

	const startAt = track.startAt ?? 0;
	const endAt = typeof track.endAt === 'number' ? track.endAt : scene.settings.duration;
	const active = clampRange({ start: startAt, end: endAt }, boundary);
	if (!active) return null;

	return {
		id: track.id || `track-${index}`,
		kind: 'track',
		url: track.url,
		startInChunkSec: outputOffsetSec + (active.start - boundary.start),
		durationSec: active.end - active.start,
		sourceOffsetSec: active.start - startAt,
		volume
	};
}

function planSceneAudio(
	scene: Scene,
	boundary: AudioMixRange,
	outputOffsetSec: number
): AudioSourcePlan | null {
	const sceneAudio = scene.settings.audio;
	if (!sceneAudio?.src || sceneAudio.muted === true || safeVolume(sceneAudio.volume) <= 0) {
		return null;
	}
	return {
		id: 'scene-audio',
		kind: 'scene',
		url: sceneAudio.src,
		startInChunkSec: outputOffsetSec,
		durationSec: boundary.end - boundary.start,
		sourceOffsetSec: boundary.start,
		volume: safeVolume(sceneAudio.volume)
	};
}

function collectAudioSourcesForBoundary(
	scene: Scene,
	boundary: AudioMixRange,
	outputOffsetSec: number
): AudioSourcePlan[] {
	const plans: AudioSourcePlan[] = [];

	for (const layer of scene.layers ?? []) {
		if (layer.muted) continue;
		for (const component of layer.components ?? []) {
			const plan = planComponentAudio(scene, component, boundary, outputOffsetSec, plans.length);
			if (plan) plans.push(plan);
		}
	}

	for (const track of scene.audioTracks ?? []) {
		const plan = planTrackAudio(scene, track, boundary, outputOffsetSec, plans.length);
		if (plan) plans.push(plan);
	}

	const sceneAudioPlan = planSceneAudio(scene, boundary, outputOffsetSec);
	if (sceneAudioPlan) plans.push(sceneAudioPlan);

	return plans;
}

export function collectAudioSourcesForRanges(
	sceneInput: unknown,
	ranges: AudioMixRange[]
): AudioSourcePlan[] {
	const scene = SceneShape.parse(sceneInput);
	const playRange = audiblePlayRange(scene);
	const plans: AudioSourcePlan[] = [];
	let outputOffsetSec = 0;

	for (const range of ranges) {
		if (range.end <= range.start) continue;
		// Silent outside the play range, but the range keeps its length under the picture.
		const audible = clampRange(range, playRange);
		if (audible) {
			const offset = outputOffsetSec + (audible.start - range.start);
			plans.push(...collectAudioSourcesForBoundary(scene, audible, offset));
		}
		outputOffsetSec += range.end - range.start;
	}

	return plans;
}

const runProcess = async (
	command: string,
	args: string[],
	label: string,
	options: { debug?: boolean } = {}
): Promise<{ stdout: string }> => {
	return await new Promise((resolve, reject) => {
		const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
		let stdout = '';
		let stderr = '';
		child.stdout?.on('data', (chunk) => {
			stdout += String(chunk);
		});
		child.stderr?.on('data', (chunk) => {
			const text = String(chunk);
			if (options.debug) process.stderr.write(`[${label}] ${text}`);
			stderr = (stderr + text).slice(-4000);
		});
		child.on('error', reject);
		child.on('close', (code) => {
			if (code === 0) {
				resolve({ stdout });
			} else {
				reject(new Error(`${label} failed with exit code ${code}. ${stderr}`));
			}
		});
	});
};

export async function sourceHasAudio(url: string): Promise<boolean> {
	const input = toFfmpegInput(url);
	const { stdout } = await runProcess(
		process.env.FFPROBE_PATH || 'ffprobe',
		[
			'-v',
			'error',
			'-select_streams',
			'a',
			'-show_entries',
			'stream=index',
			'-of',
			'csv=p=0',
			input
		],
		'ffprobe-audio'
	);
	return stdout.trim().length > 0;
}

export function createPrepareSourceAudioArgs(
	source: AudioSourcePlan,
	outputPath: string
): string[] {
	const input = toFfmpegInput(source.url);
	return [
		'-y',
		...(isRemoteUrl(source.url) ? REMOTE_AUDIO_INPUT_OPTIONS : []),
		'-ss',
		source.sourceOffsetSec.toFixed(3),
		'-i',
		input,
		'-t',
		source.durationSec.toFixed(3),
		'-vn',
		'-ac',
		'2',
		'-ar',
		'48000',
		'-acodec',
		'flac',
		outputPath
	];
}

export function createMixAudioArgs(
	inputs: Array<{ plan: AudioSourcePlan; path: string }>,
	outputPath: string,
	chunkDurationSec: number
): string[] {
	const args = ['-y'];
	for (const input of inputs) {
		args.push('-i', input.path);
	}

	const filterSegments: string[] = [];
	const mixInputs: string[] = [];
	for (let index = 0; index < inputs.length; index += 1) {
		const source = inputs[index].plan;
		const delayMs = Math.max(0, Math.round(source.startInChunkSec * 1000));
		const label = `a${index}`;
		filterSegments.push(
			`[${index}:a]adelay=${delayMs}|${delayMs},volume=${source.volume.toFixed(6)}[${label}]`
		);
		mixInputs.push(`[${label}]`);
	}

	filterSegments.push(
		`${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=longest:normalize=false[mixraw]`
	);
	filterSegments.push(
		// Silence up to the full length: sound that ends early must not cut the picture short.
		`[mixraw]apad=whole_dur=${chunkDurationSec.toFixed(6)},atrim=0:${chunkDurationSec.toFixed(6)},asetpts=PTS-STARTPTS[mixtrim]`
	);

	args.push(
		'-filter_complex',
		filterSegments.join(';'),
		'-map',
		'[mixtrim]',
		'-ac',
		'2',
		'-ar',
		'48000',
		'-acodec',
		'flac',
		outputPath
	);
	return args;
}

/**
 * Silence of exactly `durationSec`, in the format of a mix (FLAC, 48 kHz, stereo), so the
 * encoder makes the same sound stream for a silent chunk as for one with sound.
 */
export function createSilentAudioArgs(outputPath: string, durationSec: number): string[] {
	return [
		'-y',
		'-f',
		'lavfi',
		'-i',
		'anullsrc=channel_layout=stereo:sample_rate=48000',
		'-af',
		`atrim=0:${durationSec.toFixed(6)},asetpts=PTS-STARTPTS`,
		'-ac',
		'2',
		'-ar',
		'48000',
		'-acodec',
		'flac',
		outputPath
	];
}

// Every chunk with frames gets a sound track, silent where nothing sounds: chunks are joined
// with a stream copy, which takes its streams from the first chunk, so a first chunk without
// sound would drop the sound of the whole video.
const writeSilentAudioTrack = async (
	workDir: string,
	durationSec: number,
	debug: boolean | undefined
): Promise<string> => {
	await fs.mkdir(workDir, { recursive: true });
	const silentPath = path.join(workDir, `silence-${durationSec.toFixed(6)}.flac`);
	if (!existsSync(silentPath)) {
		await runProcess(
			process.env.FFMPEG_PATH || 'ffmpeg',
			createSilentAudioArgs(silentPath, durationSec),
			'visualfries-audio-silence',
			{ debug }
		);
	}
	return silentPath;
};

export async function buildLocalMixedAudioTrack(input: {
	scene: unknown;
	ranges: AudioMixRange[];
	workDir: string;
	renderId?: string;
	debug?: boolean;
}): Promise<BuildLocalMixedAudioResult> {
	const scene = SceneShape.parse(input.scene);
	const chunkDurationSec = input.ranges.reduce(
		(sum, range) => sum + Math.max(0, range.end - range.start),
		0
	);
	if (chunkDurationSec <= 0) {
		return { audioPath: null, selectedSources: 0, skippedSources: 0, plannedSources: [] };
	}

	const plannedSources = collectAudioSourcesForRanges(scene, input.ranges);
	const silence = async (skippedSources: number): Promise<BuildLocalMixedAudioResult> => ({
		audioPath: await writeSilentAudioTrack(input.workDir, chunkDurationSec, input.debug),
		selectedSources: 0,
		skippedSources,
		plannedSources
	});
	if (plannedSources.length === 0) return silence(0);

	await fs.mkdir(input.workDir, { recursive: true });
	const preparedInputs: Array<{ plan: AudioSourcePlan; path: string }> = [];
	let skippedSources = 0;

	for (let index = 0; index < plannedSources.length; index += 1) {
		const source = plannedSources[index];
		if (!(await sourceHasAudio(source.url))) {
			skippedSources += 1;
			continue;
		}

		const hash = crypto
			.createHash('sha1')
			.update(
				JSON.stringify({
					url: source.url,
					offset: source.sourceOffsetSec.toFixed(3),
					duration: source.durationSec.toFixed(3),
					volume: source.volume.toFixed(3)
				})
			)
			.digest('hex');
		const preparedPath = path.join(input.workDir, `prepared-${index}-${hash}.flac`);

		if (!existsSync(preparedPath)) {
			await runProcess(
				process.env.FFMPEG_PATH || 'ffmpeg',
				createPrepareSourceAudioArgs(source, preparedPath),
				'visualfries-audio-prepare',
				{ debug: input.debug }
			);
		}

		preparedInputs.push({ plan: source, path: preparedPath });
	}

	if (preparedInputs.length === 0) return silence(skippedSources);

	const checksum = crypto
		.createHash('sha1')
		.update(
			JSON.stringify({
				renderId: input.renderId ?? 'local',
				// The mix is padded to its full length; a mix cached before that may be shorter.
				padded: true,
				chunkDurationSec: chunkDurationSec.toFixed(6),
				inputs: preparedInputs.map((entry) => ({
					id: entry.plan.id,
					path: entry.path,
					delay: entry.plan.startInChunkSec.toFixed(3),
					volume: entry.plan.volume.toFixed(3)
				}))
			})
		)
		.digest('hex');
	const mixedPath = path.join(input.workDir, `mixed-${checksum}.flac`);

	if (!existsSync(mixedPath)) {
		await runProcess(
			process.env.FFMPEG_PATH || 'ffmpeg',
			createMixAudioArgs(preparedInputs, mixedPath, chunkDurationSec),
			'visualfries-audio-mix',
			{ debug: input.debug }
		);
	}

	return {
		audioPath: mixedPath,
		selectedSources: preparedInputs.length,
		skippedSources,
		plannedSources
	};
}
