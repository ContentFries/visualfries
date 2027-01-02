#!/usr/bin/env node
import fs from 'node:fs/promises';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
	applyAgentCueFile,
	createCaptionScene,
	createAgentCuePreset,
	compileProductionPlan,
	getAgentCatalog,
	inspectScene,
	mergeAgentCueFiles,
	parseSubtitleText,
	playRangeFrames,
	renderSceneLocally,
	resolveAgentRenderPlan,
	validateAgentCueFile
} from '../dist/agent/index.js';
import { SceneShape } from '../dist/schemas/scene/index.js';

const packageRequire = createRequire(import.meta.url);
const { version: VERSION } = packageRequire('../package.json');
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PACKAGE_ROOT = path.resolve(__dirname, '..');

function help() {
	console.log(`visualfries ${VERSION}

Usage:
  visualfries validate <scene.json> [--strict-runtime-support] [--json]
  visualfries inspect <scene.json> [--strict-runtime-support] [--json] [--screenshots --output <dir>]
  visualfries explain <scene.json> --component <id> [--frame <n>] [--json]
  visualfries parity <scene.json> --output <dir> [--frames 0,12,30] [--strict] [--json]
  visualfries init <dir> [--video <video> --transcript <file>] [options]
  visualfries caption-scene --video <video> --transcript <file> --output <scene.json> [options]
  visualfries preset-cues --duration <seconds> --output <cues.json> [options]
  visualfries validate-cues <cues.json> [--duration <seconds>] [--json]
  visualfries apply-cues <scene.json> --cues <cues.json> --output <scene.json> [options]
  visualfries compose --video <video> --transcript <file> --output <out.mp4|frames-dir> [options]
  visualfries produce <production-plan.json> --output <out.mp4> [options]
  visualfries qa <scene.json> --output <dir> [options]
  visualfries render <scene.json> --output <out.mp4|frames-dir> [options] (scene only, see .vf.json projects below)
  visualfries catalog [--component <TYPE>] [--capabilities] [--json]
  visualfries doctor [--json]

Motion projects (<project>.vf.json: Svelte blocks timed by transcript cues):
  visualfries clips <project.vf.json> [--clip <id>] [--json]
  visualfries check <project.vf.json> [--clip <id>]... [--format <WxH>] [--determinism] [--export inserts] [--excerpt <id>] [--json]
                    with "cuts" or "shots", --format checks the program in another frame size
                    (as render --format draws it) and warns about text outside its safe zone too
  visualfries program <project.vf.json> [--format <WxH>] [--excerpt <id>] [--json]
                    resolve the whole program (cuts, shots, clips, transitions, audio,
                    segments) and save it as .visualfries/program/<format>.json; --excerpt
                    resolves the whole program, then slices one of its "excerpts" (a teaser:
                    from, until, format, end card) and saves <excerpt>.<format>.json
  visualfries still <project.vf.json> --clip <id> [--at <moment>]... --output <png>
                    with "cuts" or "shots" the still shows the whole program (footage and
                    every clip on screen); --clip is then optional and --at takes program
                    moments ("2.5s", "f120", "end") and --format <WxH> draws another frame
                    size; check runs per segment of the program; --excerpt <id> on check and
                    still works on that excerpt (its frames; --format overrides its format)
  visualfries live <program.vf.json> --output <dir> [--format <WxH>]
                    a folder a page plays the program from in real time, nothing extracted:
                    player.js (the blocks and createPlayer), manifest.json, a proxy per footage
                    (picture|matte side by side with a matte, 960 px, cached in
                    .visualfries/live/) and the program's mix; every path is relative
  visualfries render <project.vf.json> --output <dir|clip.mp4> [--clip <id>]... [--jobs <n>]
                    with "cuts" or "shots" renders the whole program as one video
                    (--export video, the default there) or, with --export inserts
                    [--handles <frames>], each clip as the program draws it, alone: frame
                    size, transparent, 10 frames of handle each side, "layer": "behind" as a
                    holdout, manifest.json with the cut list under each insert; check
                    --export inserts lists what inserts leave to the program render.
                    Video: [--format <WxH>] [--excerpt <id>] [--no-cache] [--stems]
                    [--chunk-seconds <s>] [--capture png|raw|yuv|jpeg]; --capture raw hands
                    frames to the encoder uncompressed (the same video as png, faster), yuv in the
                    video's own pixel format (fastest; the same to the eye), jpeg as JPEG
                    (near-lossless; png by default); --excerpt renders one of the project's "excerpts" as
                    <name>.<id>.mp4; the program is drawn and encoded in even chunks of about 15 s
                    (at most 15 s before a boundary moves to a shot start; up to 1.3 times that after)
                    (--chunk-seconds or "chunkSeconds" in the project), cached in
                    .visualfries/segments/; only changed chunks are drawn again, only changed sound is mixed again, and the video is
                    the chunks joined without encoding again; <name>.program.json is saved beside the video. The sound is speech, sfx
                    and music mixed and normalised (-14 LUFS, -1 dBTP; "mix" in the project);
                    --stems also writes <name>.speech|sfx|music.wav
                    --progress prints "progress: 312/2072 frames" on stderr while frames are
                    drawn, at most once a second (also with --chunks)
                    --chunks <a-b> (0-based chunk indices, or one index; no --output or --stems) draws
                    only those chunks into .visualfries/segments/, with no sound and no join,
                    and prints their files and the program's chunkCount: several machines
                    draw one program at once, and a render with every file in its cache only
                    mixes and joins; --dry-run prints the same and draws nothing
                    --sound (no --output, --stems or --chunks) mixes only the sound into
                    .visualfries/segments/, for example while chunks are drawn elsewhere; the
                    render that joins the video then finds it there
  visualfries cache <project.vf.json> [--clear]
                    size of the project's .visualfries/ cache; --clear drops extracted footage
                    frames and rendered program segments
  visualfries probe <project.vf.json> [--write]
                    frames, rate and length of every footage video and matte (reads each once,
                    kept in .visualfries/probe/); --write saves them as <project>.probe.json:
                    send it with the project when its footage "src" is a URL, and the render
                    reads only the byte ranges it draws
  visualfries matte <video> --output <matte.mp4> [--provider rvm|fal|command] [options]
                    subject matte (white = subject) for "footage". Default provider: rvm
                    [--threads n] (RobustVideoMatting, local on the CPU, no key; needs uv and
                    ffmpeg, downloads torch and the model once). Cleaner edges on hair and
                    microphones, paid: --provider fal (BiRefNet v2 on fal.ai, FAL_KEY;
                    --model Matting, --resolution 1024x1024; either flag alone means fal).
                    Any local tool:
                    --command "tool --in {input} --out {output}" [--command-output luma|alpha]
                    [--command-ext .webm] [--max-frames n]. Long videos are split, checked
                    and joined frame-exact. --ranges 12.5-20,31-40 mattes only those seconds
                    (black elsewhere).
  visualfries matte <project.vf.json> [--format <WxH>]... [--handles <frames>] [--force]
                    [--json] [provider options]
                    mattes each footage's "matte" only where the program reads it (behind and
                    cutout shots, clips behind the speaker, subject layers, transitions,
                    framing that follows the head), with margins out of words; black elsewhere,
                    cached in 4 s blocks, keeping what earlier runs covered. Run it after
                    writing the program and again after edits; check and render stop when the
                    program reads the matte where it was not made. A full matte made before
                    (matte <video>) is kept; --force mattes only what the program reads (a
                    matte the program does not read stays as it is).
  visualfries beats <music> [--output <music.beats.json>] [--model final0|small0] [--threads 4]
                    beats, downbeats, tempo and energy per bar of a music file, analysed once;
                    beat anchors, check and render read only this file. Default analyzer:
                    beat_this (optional install; VISUALFRIES_BEAT_THIS = its executable). Any
                    tool: --command "tool {input} {output}" [--analyzer-name n]
                    [--analyzer-version v]; {input} is a mono 44.1 kHz WAV, the tool writes
                    "time [position-in-bar]" lines or JSON to {output}.

  --transcript <file>  resolve cues against another transcript (new voiceover)

  <moment>: cue name ("extra"), cue edge/offset ("extra.end+0.3"), seconds ("2.5s" or 2.5),
            frame ("f120"), "mid" or "end"; with music beats also "bar 5", "beat 17",
            "downbeat > extra", "extra.end - 1b". Several --at (or none: every cue) produce
            one labelled contact sheet.

caption-scene options:
  --preset <name>       reels-center | reels-lower | podcast-clean | hidden-engine-center
  --language <code>     Default: en
  --asset-id <id>       Default: main-video
  --duration <seconds>  Defaults to transcript end time
  --width <px>          Default: 1080
  --height <px>         Default: 1920
  --fps <number>        Default: 30

init options:
  --video <video>       Optional input video path or URL
  --transcript <file>   Optional transcript JSON, SRT, or VTT path
  --preset <name>       Caption preset when video+transcript are provided
  --cue-preset <name>   Cue preset for generated cues.json. Default: hidden-engine-dynamic
  --width <px>          Default: 1080
  --height <px>         Default: 1920
  --fps <number>        Default: 30

apply-cues options:
  --cues <json>         Cue file with overlays, broll, and/or transitions arrays
  --output <path>       Output scene JSON path
  --in-place            Write back to the input scene path

preset-cues options:
  --preset <name>       hidden-engine-dynamic | captioned-clean
  --duration <seconds>  Required
  --output <path>       Output cue JSON path

compose options:
  --video <video>       Input video path or URL
  --transcript <file>   Transcript JSON, SRT, or VTT path
  --output <path>       MP4 output path, or frames directory with --frames-only
  --scene-output <path> Optional scene JSON output path
  --cues <json>         Optional cue file to apply
  --cue-preset <name>   Optional starter cue preset to apply before --cues
  --qa-output <dir>     Optional sampled screenshot QA directory
  --skip-duplicates     Reuse identical deterministic frames on the final render

produce options:
  --output <path>       Final MP4 output path
  --scene-output <path> Compiled editable scene JSON (default: <plan>.scene.json)
  --qa-output <dir>     Exact QA frames and acceptance.json output directory
  --generated-assets <dir>
                       Generated freeze-frame assets (default: beside the plan)

render options:
  --output <path>       MP4 output path, or frames directory with --frames-only
  --render-mode <mode>  final | preview. Default: final
  --engine <engine>     auto | browser-preview | deterministic-local. Default: auto
  --allow-browser-media-final
                       Force legacy browser media output for VIDEO/GIF final renders.
                       Use only for local experiments; it is not deterministic.
  --frames-only         Render PNG frame sequence without ffmpeg encode
  --from-frame <n>      Default: the frame of settings.startAt (0)
  --to-frame <n>        Default: the frame after settings.endAt (ceil(duration * fps))
  --skip-duplicates     Reuse identical deterministic frames when VisualFries marks them clean
  --stream-encode       Pipe frames directly into ffmpeg instead of writing a temporary sequence
  --crf <number>        H.264 CRF for MP4 output. Default: 18
  --preset <name>       ffmpeg x264 preset for MP4 output. Default: veryfast
  --fps <number>        Defaults to scene settings fps
  --image-format <fmt>  png | jpg. Default: png
  --quality <number>    Image quality for jpg. Default: 0.92
  --keep-frames         Keep temporary frames after MP4 encode
  --audio <path|none>   Override audio input. Defaults to local scene audio mix.

qa options:
  --output <dir>        QA directory. Writes inspect.json and frames/
  --samples <n>         Number of sampled frames. Default: 3
  --image-format <fmt>  png | jpg. Default: png

inspect screenshot options:
  --screenshots         Render sampled QA frames into --output
  --output <dir>        Screenshot directory. Default: <scene>.qa
  --samples <n>         Number of sampled frames. Default: 3
  --image-format <fmt>  png | jpg. Default: png

doctor checks:
  ffmpeg, Vite, Svelte Vite plugin, Playwright, Chromium executable, temp dir

Notes:
  This CLI is the agent-facing scene contract. It creates and validates VisualFries
  scene JSON. Browser rendering is preview/QA for VIDEO/GIF scenes. Final VIDEO/GIF
  output must go through the local deterministic renderer.
`);
}

function readFlag(args, name, fallback = undefined) {
	const index = args.indexOf(name);
	if (index === -1) return fallback;
	return args[index + 1] ?? fallback;
}

/** Flags of the program video that inserts and clip renders do not take. */
function refuseVideoFlags(args, programMode) {
	if (hasFlag(args, '--capture'))
		throw new Error(
			'--capture picks how the program video hands frames to the encoder; inserts and clips are always captured as PNG (they may keep alpha).'
		);
	if (hasFlag(args, '--progress'))
		throw new Error('--progress counts the frames of the program video (--export video).');
	if (programMode && readFlag(args, '--format') !== undefined)
		throw new Error(
			'--format renders the program video in another frame size; inserts take the project size.'
		);
}

/** `--chunks <a-b>`; a bare `--chunks` is refused rather than read as every chunk. */
function chunksFlag(args) {
	const value = readFlag(args, '--chunks');
	if (hasFlag(args, '--chunks') && (value === undefined || value.startsWith('--')))
		throw new Error('--chunks takes a range of chunk indices like 4-7 or 5.');
	return value;
}

/** `--capture png|raw|yuv|jpeg`; a bare `--capture` is refused rather than read as the default. */
function captureFlag(args) {
	if (!hasFlag(args, '--capture')) return undefined;
	const value = readFlag(args, '--capture');
	if (value === undefined || value.startsWith('--'))
		throw new Error('--capture needs a value: png, raw, yuv or jpeg.');
	return value;
}

function hasFlag(args, name) {
	return args.includes(name);
}

function numberFlag(args, name, fallback = undefined) {
	const raw = readFlag(args, name);
	if (raw === undefined) return fallback;
	const value = Number(raw);
	if (!Number.isFinite(value)) {
		throw new Error(`${name} must be a number.`);
	}
	return value;
}

function intFlag(args, name, fallback = undefined) {
	const value = numberFlag(args, name, fallback);
	if (value === undefined) return value;
	return Math.trunc(value);
}

async function readJson(filePath) {
	return JSON.parse(await fs.readFile(filePath, 'utf8'));
}

async function readTranscript(filePath) {
	const ext = path.extname(filePath).toLowerCase();
	if (ext === '.srt' || ext === '.vtt') {
		return parseSubtitleText(await fs.readFile(filePath, 'utf8'), ext === '.vtt' ? 'vtt' : 'srt');
	}
	return readJson(filePath);
}

function normalizeMediaUrl(value) {
	if (/^[a-z]+:\/\//i.test(value) || value.startsWith('file://')) return value;
	return pathToFileURL(path.resolve(value)).toString();
}

async function writeJson(filePath, data) {
	await fs.mkdir(path.dirname(filePath), { recursive: true });
	await fs.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

async function importFromOptionalPaths(moduleName, envName) {
	try {
		return await import(moduleName);
	} catch (initialError) {
		const extraPaths = [process.env[envName], process.env.VISUALFRIES_NODE_MODULES].filter(Boolean);
		for (const moduleDir of extraPaths) {
			try {
				const require = createRequire(import.meta.url);
				const resolved = require.resolve(moduleName, { paths: [moduleDir] });
				return await import(pathToFileURL(resolved).toString());
			} catch {
				// Try the next configured module path.
			}
		}

		const hint =
			moduleName === 'playwright'
				? 'Install playwright or set VISUALFRIES_PLAYWRIGHT_MODULES to a node_modules directory that contains it.'
				: `Install ${moduleName} or set ${envName} to a node_modules directory that contains it.`;
		throw new Error(`${moduleName} is required for rendering. ${hint}\n${initialError.message}`);
	}
}

async function probeCommand(command, args = ['-version']) {
	return await new Promise((resolve) => {
		let stdout = '';
		let stderr = '';
		const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
		child.stdout.on('data', (chunk) => {
			stdout += String(chunk);
		});
		child.stderr.on('data', (chunk) => {
			stderr += String(chunk);
		});
		child.on('error', (error) => {
			resolve({ ok: false, error: error.message });
		});
		child.on('close', (code) => {
			resolve({
				ok: code === 0,
				code,
				version: `${stdout}\n${stderr}`.split(/\r?\n/).find(Boolean)
			});
		});
	});
}

function findBrowserExecutable() {
	// Keep in sync with findChromium() in src/lib/motion/node.ts.
	const candidates = [
		process.env.VISUALFRIES_CHROMIUM_PATH,
		process.env.VISUALFRIES_CHROMIUM, // legacy name
		process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
		'/usr/bin/chromium',
		'/usr/bin/chromium-browser',
		'/usr/bin/google-chrome',
		'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
	].filter(Boolean);
	const found = candidates.find((candidate) => existsSync(candidate));
	if (found) return found;
	// Playwright's own build (npx playwright install chromium).
	try {
		const { chromium } = packageRequire('playwright');
		const bundled = chromium.executablePath();
		if (bundled && existsSync(bundled)) return bundled;
	} catch {
		// playwright not installed: reported by its own doctor check
	}
	return undefined;
}

function normalizeImageFormat(value) {
	if (!['png', 'jpg', 'jpeg'].includes(value)) {
		throw new Error('--image-format must be png, jpg, or jpeg.');
	}
	return value === 'jpeg' ? 'jpg' : value;
}

function frameRange(fromFrame, toFrame) {
	const frames = [];
	for (let frame = fromFrame; frame < toFrame; frame += 1) frames.push(frame);
	return frames;
}

function sampledFrames({ duration, fps, samples }) {
	const totalFrames = Math.max(1, Math.ceil(duration * fps));
	const count = Math.max(1, Math.trunc(samples));
	if (count === 1) return [0];
	const lastFrame = Math.max(0, totalFrames - 1);
	return Array.from({ length: count }, (_, index) =>
		Math.round((lastFrame * index) / Math.max(1, count - 1))
	);
}

function renderEncodingOptionsFromArgs(args, scene) {
	return {
		fps: numberFlag(args, '--fps', scene.settings.fps ?? 30),
		imageFormat: normalizeImageFormat(readFlag(args, '--image-format', 'png')),
		imageQuality: numberFlag(args, '--quality', 0.92)
	};
}

function renderPlanOptionsFromArgs(args) {
	const mode = readFlag(args, '--render-mode', 'final');
	const engine = readFlag(args, '--engine', 'auto');
	if (!['final', 'preview'].includes(mode)) {
		throw new Error('--render-mode must be final or preview.');
	}
	if (!['auto', 'browser-preview', 'deterministic-local'].includes(engine)) {
		throw new Error('--engine must be auto, browser-preview, or deterministic-local.');
	}
	return {
		mode,
		engine,
		allowBrowserMediaFinal: hasFlag(args, '--allow-browser-media-final')
	};
}

function assertBrowserRenderAllowed(scene, args) {
	const plan = resolveAgentRenderPlan(scene, renderPlanOptionsFromArgs(args));
	if (plan.blockers.length > 0) {
		throw new Error(
			[
				'VisualFries render blocked by render plan.',
				`mode=${plan.mode}`,
				`engine=${plan.engine}`,
				`requiresDeterministicMedia=${plan.requiresDeterministicMedia}`,
				...plan.media.map(
					(item) =>
						`media ${item.type} ${item.componentId ?? 'unknown'}${item.source ? ` -> ${item.source}` : ''}: ${item.reason}`
				),
				...plan.blockers.map((blocker) => `blocker: ${blocker}`),
				'For quick QA, rerun with --render-mode preview. For a one-off legacy output, add --allow-browser-media-final.'
			].join('\n')
		);
	}

	for (const warning of plan.warnings) {
		console.warn(`WARN ${warning}`);
	}

	return plan;
}

function fullRenderOptionsFromArgs(args, scene, output) {
	const { fps, imageFormat, imageQuality } = renderEncodingOptionsFromArgs(args, scene);
	const renderPlan = resolveAgentRenderPlan(scene, renderPlanOptionsFromArgs(args));
	const playRange = playRangeFrames(scene, fps);
	const fromFrame = intFlag(args, '--from-frame', playRange.fromFrame);
	const toFrame = intFlag(args, '--to-frame', playRange.toFrame);
	const framesOnly = hasFlag(args, '--frames-only');

	return {
		fromFrame,
		toFrame,
		renderOptions: {
			scene,
			output,
			framesOnly,
			frameIndices: frameRange(fromFrame, toFrame),
			fps,
			imageFormat,
			imageQuality,
			audioOverride: readFlag(args, '--audio'),
			keepFrames: hasFlag(args, '--keep-frames') || framesOnly,
			skipDuplicates: hasFlag(args, '--skip-duplicates'),
			streamEncode: hasFlag(args, '--stream-encode'),
			crf: intFlag(args, '--crf', 18),
			preset: readFlag(args, '--preset', 'veryfast'),
			renderPlan
		}
	};
}

async function renderSampledSceneFrames({ args, scene, output }) {
	const { fps, imageFormat, imageQuality } = renderEncodingOptionsFromArgs(args, scene);
	return await renderSceneWithBrowser({
		scene,
		output,
		framesOnly: true,
		frameIndices: sampledFrames({
			duration: scene.settings.duration,
			fps,
			samples: intFlag(args, '--samples', 3)
		}),
		fps,
		imageFormat,
		imageQuality,
		audioOverride: 'none',
		keepFrames: true,
		skipDuplicates: false
	});
}

async function renderSceneWithBrowser({
	scene,
	output,
	framesOnly,
	frameIndices,
	fps,
	imageFormat,
	imageQuality,
	audioOverride,
	keepFrames,
	skipDuplicates = false,
	streamEncode = false,
	crf = 18,
	preset = 'veryfast',
	renderPlan
}) {
	return await renderSceneLocally({
		scene,
		output,
		framesOnly,
		frameIndices,
		fps,
		imageFormat,
		imageQuality,
		audioOverride,
		keepFrames,
		skipDuplicates,
		streamEncode,
		crf,
		preset,
		renderPlan,
		packageRoot: PACKAGE_ROOT,
		modulePaths: {
			vite: process.env.VISUALFRIES_VITE_MODULES,
			svelteVitePlugin: process.env.VISUALFRIES_SVELTE_VITE_MODULES,
			playwright: process.env.VISUALFRIES_PLAYWRIGHT_MODULES,
			nodeModules: process.env.VISUALFRIES_NODE_MODULES
		}
	});
}

async function validateCommand(args) {
	const filePath = args[0];
	if (!filePath) throw new Error('Usage: visualfries validate <scene.json>');
	const scene = await readJson(filePath);
	const report = inspectScene(scene, {
		strictRuntimeSupport: hasFlag(args, '--strict-runtime-support')
	});
	const output = {
		ok: report.valid,
		file: filePath,
		schemaValid: report.schemaValid,
		runtimeSupported: report.runtimeSupported,
		issues: report.issues,
		summary: report.summary
	};
	if (hasFlag(args, '--json')) {
		console.log(JSON.stringify(output, null, 2));
	} else if (report.valid) {
		console.log(`OK ${filePath}`);
		for (const issue of report.issues) {
			console.log(`${issue.level.toUpperCase()} ${issue.type}: ${issue.message}`);
		}
	} else {
		for (const issue of report.issues) {
			console.error(`${issue.level.toUpperCase()} ${issue.type}: ${issue.message}`);
		}
	}
	if (!report.valid) process.exitCode = 1;
}

async function initCommand(args) {
	const targetDir = args[0];
	if (!targetDir)
		throw new Error('Usage: visualfries init <dir> [--video <video> --transcript <file>]');
	const root = path.resolve(targetDir);
	const assetsDir = path.join(root, 'assets');
	const qaFramesDir = path.join(root, 'qa', 'frames');
	await fs.mkdir(assetsDir, { recursive: true });
	await fs.mkdir(qaFramesDir, { recursive: true });

	const video = readFlag(args, '--video');
	const transcriptPath = readFlag(args, '--transcript');
	let scene;
	if (video && transcriptPath) {
		scene = createCaptionScene({
			id: readFlag(args, '--id', 'agent-video-scene'),
			video: {
				url: normalizeMediaUrl(video),
				assetId: readFlag(args, '--asset-id', 'main-video'),
				duration: numberFlag(args, '--duration')
			},
			transcript: await readTranscript(transcriptPath),
			preset: readFlag(args, '--preset', 'hidden-engine-center'),
			language: readFlag(args, '--language', 'en'),
			width: numberFlag(args, '--width', 1080),
			height: numberFlag(args, '--height', 1920),
			fps: numberFlag(args, '--fps', 30),
			duration: numberFlag(args, '--duration')
		});
	} else {
		scene = SceneShape.parse({
			id: readFlag(args, '--id', 'agent-video-scene'),
			name: 'Agent Video Scene',
			settings: {
				width: numberFlag(args, '--width', 1080),
				height: numberFlag(args, '--height', 1920),
				duration: numberFlag(args, '--duration', 5),
				fps: numberFlag(args, '--fps', 30),
				backgroundColor: '#000000'
			},
			assets: [],
			layers: []
		});
	}

	const scenePath = path.join(root, 'scene.json');
	const cuesPath = path.join(root, 'cues.json');
	const cuePreset = readFlag(args, '--cue-preset', 'hidden-engine-dynamic');
	const cues = createAgentCuePreset({
		preset: cuePreset,
		duration: scene.settings.duration
	});
	await writeJson(scenePath, scene);
	await writeJson(cuesPath, cues);
	await writeJson(path.join(root, 'qa', 'inspect.json'), inspectScene(scene));
	await writeJson(path.join(root, 'transcript.example.json'), {
		segments: [
			{
				text: 'Replace this transcript with timed words or segments.',
				start: 0,
				end: 2,
				words: [
					{ text: 'Replace', start: 0, end: 0.3 },
					{ text: 'this', start: 0.3, end: 0.5 },
					{ text: 'transcript', start: 0.5, end: 1.1 }
				]
			}
		]
	});
	await fs.writeFile(
		path.join(root, 'notes.md'),
		`# VisualFries Agent Video

## Commands

\`\`\`bash
visualfries doctor --json
visualfries compose --video ./input.mp4 --transcript ./captions.srt --cue-preset hidden-engine-dynamic --cues ./cues.json --scene-output ./scene.json --qa-output ./qa/frames --output ./out.mp4
\`\`\`

## Debug Commands

\`\`\`bash
visualfries validate ./scene.json
visualfries qa ./scene.json --output ./qa
visualfries apply-cues ./scene.json --cues ./cues.json --output ./scene.with-cues.json
visualfries render ./scene.with-cues.json --output ./out.mp4
\`\`\`

## Agent Notes

- Keep source assets in ./assets.
- Put sampled QA frames in ./qa/frames.
- Keep scene.json as the source of truth.
- Keep cues.json as the visual timeline map.
- Use visualfries apply-cues or visualfries/agent helpers for captions, b-roll, overlays, and transitions.
`,
		'utf8'
	);

	console.log(
		JSON.stringify(
			{
				ok: true,
				dir: root,
				scene: scenePath,
				cues: cuesPath,
				assets: assetsDir,
				qaFrames: qaFramesDir
			},
			null,
			2
		)
	);
}

async function inspectCommand(args) {
	const filePath = args[0];
	if (!filePath) throw new Error('Usage: visualfries inspect <scene.json>');
	const rawScene = await readJson(filePath);
	const report = inspectScene(rawScene, {
		strictRuntimeSupport: hasFlag(args, '--strict-runtime-support')
	});
	if (!report.schemaValid) {
		if (hasFlag(args, '--json')) console.log(JSON.stringify(report, null, 2));
		else console.error(report.issues.map((issue) => issue.message).join('\n'));
		process.exitCode = 1;
		return;
	}
	const scene = SceneShape.parse(rawScene);
	let screenshots;
	if (hasFlag(args, '--screenshots')) {
		const output =
			readFlag(args, '--output') ??
			path.resolve(`${path.basename(filePath, path.extname(filePath))}.qa`);
		screenshots = await renderSampledSceneFrames({
			args,
			output,
			scene
		});
	}
	const output = screenshots ? { ...report, screenshots } : report;
	if (hasFlag(args, '--json')) {
		console.log(JSON.stringify(output, null, 2));
		return;
	}

	console.log(`${report.valid ? 'OK' : 'FAIL'} ${filePath}`);
	console.log(
		`${report.summary.width}x${report.summary.height}, ${report.summary.duration}s, ${report.summary.layers} layers, ${report.summary.components} components`
	);
	for (const issue of report.issues) {
		console.log(`${issue.level.toUpperCase()} ${issue.type}: ${issue.message}`);
	}
	if (screenshots) {
		console.log(`SCREENSHOTS ${screenshots.frames.count} frames -> ${screenshots.frames.dir}`);
	}
	if (!report.valid) process.exitCode = 1;
}

async function qaCommand(args) {
	const scenePath = args[0];
	const outputDir = readFlag(args, '--output');
	if (!scenePath || !outputDir) {
		throw new Error('Usage: visualfries qa <scene.json> --output <dir> [--samples <n>]');
	}

	const scene = SceneShape.parse(await readJson(scenePath));
	const report = inspectScene(scene);
	const root = path.resolve(outputDir);
	const framesDir = path.join(root, 'frames');
	await fs.mkdir(framesDir, { recursive: true });
	await writeJson(path.join(root, 'inspect.json'), report);

	let screenshots;
	if (report.valid) {
		screenshots = await renderSampledSceneFrames({
			args,
			output: framesDir,
			scene
		});
		await writeJson(path.join(root, 'screenshots.json'), screenshots);
	}

	const result = {
		ok: report.valid,
		output: root,
		inspect: path.join(root, 'inspect.json'),
		frames: screenshots?.frames,
		issues: report.issues
	};
	console.log(JSON.stringify(result, null, 2));
	if (!report.valid) process.exitCode = 1;
}

async function captionSceneCommand(args) {
	const video = readFlag(args, '--video');
	const transcriptPath = readFlag(args, '--transcript');
	const output = readFlag(args, '--output');
	if (!video || !transcriptPath || !output) {
		throw new Error(
			'Usage: visualfries caption-scene --video <video> --transcript <file> --output <scene.json>'
		);
	}

	const scene = createCaptionScene({
		id: readFlag(args, '--id', 'agent-caption-scene'),
		video: {
			url: normalizeMediaUrl(video),
			assetId: readFlag(args, '--asset-id', 'main-video'),
			duration: numberFlag(args, '--duration')
		},
		transcript: await readTranscript(transcriptPath),
		preset: readFlag(args, '--preset', 'reels-center'),
		language: readFlag(args, '--language', 'en'),
		width: numberFlag(args, '--width', 1080),
		height: numberFlag(args, '--height', 1920),
		fps: numberFlag(args, '--fps', 30),
		duration: numberFlag(args, '--duration')
	});

	await writeJson(output, scene);
	const report = inspectScene(scene);
	console.log(
		JSON.stringify(
			{
				ok: report.valid,
				output,
				scene: {
					id: scene.id,
					duration: scene.settings.duration,
					width: scene.settings.width,
					height: scene.settings.height
				},
				issues: report.issues
			},
			null,
			2
		)
	);
	if (!report.valid) process.exitCode = 1;
}

async function applyCuesCommand(args) {
	const scenePath = args[0];
	const cuesPath = readFlag(args, '--cues');
	const output = hasFlag(args, '--in-place') ? scenePath : readFlag(args, '--output');
	if (!scenePath || !cuesPath || !output) {
		throw new Error(
			'Usage: visualfries apply-cues <scene.json> --cues <cues.json> --output <scene.json> [--in-place]'
		);
	}

	const result = applyAgentCueFile({
		scene: SceneShape.parse(await readJson(scenePath)),
		cues: await readJson(cuesPath),
		cueFilePath: cuesPath
	});
	const parsed = SceneShape.parse(result.scene);
	await writeJson(output, parsed);
	const report = inspectScene(parsed);
	console.log(
		JSON.stringify(
			{
				ok: report.valid,
				output: path.resolve(output),
				applied: result.applied,
				summary: report.summary,
				issues: report.issues
			},
			null,
			2
		)
	);
	if (!report.valid) process.exitCode = 1;
}

async function validateCuesCommand(args) {
	const cuesPath = args[0];
	if (!cuesPath) {
		throw new Error('Usage: visualfries validate-cues <cues.json> [--duration <seconds>] [--json]');
	}

	const report = validateAgentCueFile({
		cues: await readJson(cuesPath),
		cueFilePath: cuesPath,
		duration: numberFlag(args, '--duration')
	});

	if (hasFlag(args, '--json')) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		console.log(`${report.valid ? 'OK' : 'FAIL'} ${cuesPath}`);
		console.log(
			`${report.summary.broll} b-roll, ${report.summary.overlays} overlays, ${report.summary.transitions} transitions`
		);
		for (const issue of report.issues) {
			console.log(`${issue.level.toUpperCase()} ${issue.path}: ${issue.message}`);
		}
	}
	if (!report.valid) process.exitCode = 1;
}

async function presetCuesCommand(args) {
	const output = readFlag(args, '--output');
	const duration = numberFlag(args, '--duration');
	if (!output || duration === undefined) {
		throw new Error(
			'Usage: visualfries preset-cues --duration <seconds> --output <cues.json> [--preset <name>]'
		);
	}

	const cues = createAgentCuePreset({
		preset: readFlag(args, '--preset', 'hidden-engine-dynamic'),
		duration
	});
	await writeJson(output, cues);
	console.log(
		JSON.stringify(
			{
				ok: true,
				output: path.resolve(output),
				preset: readFlag(args, '--preset', 'hidden-engine-dynamic'),
				duration,
				counts: {
					broll: cues.broll?.length ?? 0,
					overlays: cues.overlays?.length ?? 0,
					transitions: cues.transitions?.length ?? 0
				}
			},
			null,
			2
		)
	);
}

function captionSceneInputFromArgs(args) {
	const video = readFlag(args, '--video');
	const transcriptPath = readFlag(args, '--transcript');
	if (!video || !transcriptPath) {
		throw new Error('--video and --transcript are required.');
	}

	return {
		video,
		transcriptPath,
		options: {
			id: readFlag(args, '--id', 'agent-caption-scene'),
			video: {
				url: normalizeMediaUrl(video),
				assetId: readFlag(args, '--asset-id', 'main-video'),
				duration: numberFlag(args, '--duration')
			},
			preset: readFlag(args, '--preset', 'reels-center'),
			language: readFlag(args, '--language', 'en'),
			width: numberFlag(args, '--width', 1080),
			height: numberFlag(args, '--height', 1920),
			fps: numberFlag(args, '--fps', 30),
			duration: numberFlag(args, '--duration')
		}
	};
}

async function composeSceneFromArgs(args) {
	const { transcriptPath, options } = captionSceneInputFromArgs(args);
	let scene = createCaptionScene({
		...options,
		transcript: await readTranscript(transcriptPath)
	});

	const cueFiles = [];
	const cuePreset = readFlag(args, '--cue-preset');
	if (cuePreset) {
		cueFiles.push(createAgentCuePreset({ preset: cuePreset, duration: scene.settings.duration }));
	}

	const cuesPath = readFlag(args, '--cues');
	if (cuesPath) {
		cueFiles.push(await readJson(cuesPath));
	}

	if (cueFiles.length > 0) {
		scene = applyAgentCueFile({
			scene,
			cues: mergeAgentCueFiles(...cueFiles),
			cueFilePath: cuesPath
		}).scene;
	}

	return SceneShape.parse(scene);
}

async function composeCommand(args) {
	const output = readFlag(args, '--output');
	if (!output) {
		throw new Error(
			'Usage: visualfries compose --video <video> --transcript <file> --output <out.mp4|frames-dir> [options]'
		);
	}

	const scene = await composeSceneFromArgs(args);
	const sceneOutput = readFlag(args, '--scene-output');
	if (sceneOutput) {
		await writeJson(sceneOutput, scene);
	}

	const report = inspectScene(scene);
	if (!report.valid) {
		throw new Error(`Scene is not renderable: ${JSON.stringify(report.issues, null, 2)}`);
	}

	const renderPlan = assertBrowserRenderAllowed(scene, args);

	let qa;
	const qaOutput = readFlag(args, '--qa-output');
	if (qaOutput) {
		qa = await renderSampledSceneFrames({
			args,
			output: qaOutput,
			scene
		});
	}

	const { fromFrame, toFrame, renderOptions } = fullRenderOptionsFromArgs(args, scene, output);
	const result = await renderSceneWithBrowser(renderOptions);

	console.log(
		JSON.stringify(
			{
				ok: true,
				scene: {
					id: scene.id,
					duration: scene.settings.duration,
					width: scene.settings.width,
					height: scene.settings.height
				},
				sceneOutput: sceneOutput ? path.resolve(sceneOutput) : undefined,
				renderPlan,
				qa,
				render: {
					...result,
					frames: {
						...result.frames,
						fromFrame,
						toFrame
					}
				}
			},
			null,
			2
		)
	);
}

async function detectLeadingSilence(filePath) {
	return await new Promise((resolve, reject) => {
		const child = spawn(
			process.env.FFMPEG_PATH || 'ffmpeg',
			[
				'-hide_banner',
				'-i',
				filePath,
				'-af',
				'silencedetect=noise=-45dB:d=0.01',
				'-f',
				'null',
				'-'
			],
			{ stdio: ['ignore', 'ignore', 'pipe'] }
		);
		let stderr = '';
		child.stderr.on('data', (chunk) => {
			stderr += String(chunk);
		});
		child.on('error', reject);
		child.on('close', (code) => {
			if (code !== 0) return reject(new Error(`Audio QA failed for ${filePath}.`));
			const startsAtZero = /silence_start:\s*-?0(?:\.0+)?\b/.test(stderr);
			const match = stderr.match(/silence_end:\s*([0-9.]+)/);
			resolve(startsAtZero && match ? Number(match[1]) : 0);
		});
	});
}

async function extractQaFrames(filePath, times, outputDir) {
	await fs.mkdir(outputDir, { recursive: true });
	const items = [];
	for (const [index, time] of times.entries()) {
		const output = path.join(
			outputDir,
			`qa-${String(index + 1).padStart(2, '0')}-${time.toFixed(2).replace('.', '_')}s.png`
		);
		await new Promise((resolve, reject) => {
			const child = spawn(
				process.env.FFMPEG_PATH || 'ffmpeg',
				['-y', '-i', filePath, '-ss', time.toFixed(3), '-frames:v', '1', '-c:v', 'png', output],
				{ stdio: ['ignore', 'ignore', 'pipe'] }
			);
			let stderr = '';
			child.stderr.on('data', (chunk) => {
				stderr = (stderr + String(chunk)).slice(-2000);
			});
			child.on('error', reject);
			child.on('close', (code) =>
				code === 0
					? resolve()
					: reject(new Error(`QA frame extraction failed (${code}): ${stderr}`))
			);
		});
		items.push({ time, output });
	}
	return items;
}

function productionFrameBoundaries(plan) {
	const fps = plan.settings.fps;
	const times = [0, plan.settings.duration];
	for (const beat of plan.beats) {
		times.push(beat.start, beat.end);
		for (const media of beat.media) {
			times.push(media.start, media.end);
			if (media.freezeAt !== undefined) {
				times.push(media.start + (media.freezeAt - (media.sourceStart ?? 0)));
			}
		}
		for (const overlay of beat.overlays) times.push(overlay.start, overlay.end);
	}
	for (const transition of plan.transitions) {
		const duration = transition.duration ?? 0.26;
		times.push(transition.time - duration / 2, transition.time + duration / 2);
	}
	return [
		...new Set(
			times.map((time) =>
				Math.max(0, Math.min(Math.ceil(plan.settings.duration * fps), Math.round(time * fps)))
			)
		)
	]
		.sort((a, b) => a - b)
		.filter((frame, index, frames) => index === 0 || frame > frames[index - 1]);
}

async function concatMp4Segments(segments, output) {
	const listPath = path.join(path.dirname(segments[0]), 'concat.txt');
	await fs.writeFile(
		listPath,
		`${segments.map((segment) => `file '${segment.replaceAll("'", "'\\''")}'`).join('\n')}\n`,
		'utf8'
	);
	await new Promise((resolve, reject) => {
		const child = spawn(
			process.env.FFMPEG_PATH || 'ffmpeg',
			[
				'-y',
				'-f',
				'concat',
				'-safe',
				'0',
				'-i',
				listPath,
				'-c:v',
				'libx264',
				'-crf',
				'18',
				'-preset',
				'veryfast',
				'-pix_fmt',
				'yuv420p',
				'-c:a',
				'aac',
				'-b:a',
				'192k',
				'-movflags',
				'+faststart',
				output
			],
			{ stdio: ['ignore', 'ignore', 'pipe'] }
		);
		let stderr = '';
		child.stderr.on('data', (chunk) => {
			stderr = (stderr + String(chunk)).slice(-4000);
		});
		child.on('error', reject);
		child.on('close', (code) =>
			code === 0
				? resolve()
				: reject(new Error(`Production segment concat failed (${code}): ${stderr}`))
		);
	});
}

async function produceCommand(args) {
	const planPath = args[0];
	const output = readFlag(args, '--output');
	if (!planPath || !output) {
		throw new Error(
			'Usage: visualfries produce <production-plan.json> --output <out.mp4> [options]'
		);
	}
	const compiled = await compileProductionPlan({
		plan: await readJson(planPath),
		planPath,
		generatedAssetsDir: readFlag(args, '--generated-assets')
	});
	const sceneOutput = readFlag(
		args,
		'--scene-output',
		path.resolve(
			path.dirname(planPath),
			`${path.basename(planPath, path.extname(planPath))}.scene.json`
		)
	);
	await writeJson(sceneOutput, compiled.scene);
	const inspection = inspectScene(compiled.scene);
	if (!inspection.valid)
		throw new Error(`Compiled scene is not renderable: ${JSON.stringify(inspection.issues)}`);

	const qaRoot = readFlag(args, '--qa-output');
	const renderPlan = assertBrowserRenderAllowed(compiled.scene, args);
	const { renderOptions } = fullRenderOptionsFromArgs(args, compiled.scene, output);
	const segmentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'visualfries-production-'));
	let render;
	try {
		const boundaries = productionFrameBoundaries(compiled.plan);
		const segments = [];
		const results = [];
		for (let index = 0; index < boundaries.length - 1; index += 1) {
			const fromFrame = boundaries[index];
			const toFrame = boundaries[index + 1];
			if (toFrame <= fromFrame) continue;
			const segment = path.join(segmentRoot, `segment-${String(index + 1).padStart(3, '0')}.mp4`);
			results.push(
				await renderSceneWithBrowser({
					...renderOptions,
					output: segment,
					frameIndices: frameRange(fromFrame, toFrame),
					streamEncode: true
				})
			);
			segments.push(segment);
		}
		await concatMp4Segments(segments, path.resolve(output));
		render = {
			ok: true,
			mode: 'timeline-segmented',
			segments: segments.length,
			boundaries,
			frames: results.reduce((sum, result) => sum + result.frames.count, 0),
			audioSources: Math.max(...results.map((result) => result.audio.selectedSources), 0)
		};
	} finally {
		await fs.rm(segmentRoot, { recursive: true, force: true });
	}
	const qa = qaRoot
		? await extractQaFrames(
				path.resolve(output),
				compiled.plan.qa.framesAt,
				path.join(path.resolve(qaRoot), 'frames')
			)
		: undefined;
	const leadingSilence = await detectLeadingSilence(path.resolve(output));
	const limit = compiled.plan.qa.maxLeadingSilence;
	const acceptance = {
		ok: limit === undefined || leadingSilence <= limit,
		leadingSilence,
		maxLeadingSilence: limit,
		requiredText: compiled.plan.qa.requiredText,
		qaFramesAt: compiled.plan.qa.framesAt,
		generatedAssets: compiled.generatedAssets,
		inspection
	};
	if (qaRoot) await writeJson(path.join(path.resolve(qaRoot), 'acceptance.json'), acceptance);
	if (!acceptance.ok) {
		throw new Error(
			`Production QA failed: leading silence ${leadingSilence.toFixed(3)}s exceeds ${limit}s.`
		);
	}
	console.log(
		JSON.stringify(
			{
				ok: true,
				output: path.resolve(output),
				sceneOutput: path.resolve(sceneOutput),
				renderPlan,
				render,
				qa,
				acceptance
			},
			null,
			2
		)
	);
}

async function checkOptionalModule(moduleName, envName) {
	try {
		await importFromOptionalPaths(moduleName, envName);
		return { ok: true };
	} catch (error) {
		return { ok: false, error: error?.message || String(error) };
	}
}

async function doctorCommand(args) {
	const tmpParent =
		process.env.VISUALFRIES_TMPDIR || (existsSync('/private/tmp') ? '/private/tmp' : os.tmpdir());
	const checks = {
		node: {
			ok: Number(process.versions.node.split('.')[0]) >= 20,
			version: process.version,
			required: '>=20'
		},
		ffmpeg: await probeCommand(process.env.FFMPEG_PATH || 'ffmpeg', ['-version']),
		// Needed only to render scene JSON; motion projects bundle blocks with esbuild.
		vite: {
			...(await checkOptionalModule('vite', 'VISUALFRIES_VITE_MODULES')),
			scope: 'scenes'
		},
		svelteVitePlugin: {
			...(await checkOptionalModule(
				'@sveltejs/vite-plugin-svelte',
				'VISUALFRIES_SVELTE_VITE_MODULES'
			)),
			scope: 'scenes'
		},
		playwright: await checkOptionalModule('playwright', 'VISUALFRIES_PLAYWRIGHT_MODULES'),
		chromiumExecutable: (() => {
			const executablePath = findBrowserExecutable();
			return executablePath
				? { ok: true, path: executablePath }
				: {
						ok: false,
						error:
							'No Chromium executable found. Run `npx playwright install chromium`, or set VISUALFRIES_CHROMIUM_PATH.'
					};
		})(),
		tempDir: (() => {
			// Renders write frames here, so check that it is writable, not only that it exists.
			try {
				const probe = mkdtempSync(path.join(tmpParent, 'visualfries-doctor-'));
				rmSync(probe, { recursive: true, force: true });
				return { ok: true, path: tmpParent };
			} catch (error) {
				return { ok: false, path: tmpParent, message: `Not writable: ${error.message}` };
			}
		})()
	};
	// Scene-only checks warn instead of failing: motion projects render without them.
	const ok = Object.values(checks).every((check) => check.ok || check.scope === 'scenes');
	const sceneRenders = Object.values(checks).every((check) => check.ok);
	const report = {
		ok,
		sceneRenders,
		version: VERSION,
		packageRoot: PACKAGE_ROOT,
		env: {
			VISUALFRIES_NODE_MODULES: process.env.VISUALFRIES_NODE_MODULES,
			VISUALFRIES_TMPDIR: process.env.VISUALFRIES_TMPDIR,
			VISUALFRIES_CHROMIUM_PATH: process.env.VISUALFRIES_CHROMIUM_PATH,
			PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
		},
		checks
	};

	if (hasFlag(args, '--json')) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		console.log(`${ok ? 'OK' : 'FAIL'} visualfries doctor`);
		for (const [name, check] of Object.entries(checks)) {
			const detail = check.path ?? check.version ?? check.error ?? '';
			const status = check.ok ? 'OK' : check.scope === 'scenes' ? 'WARN' : 'FAIL';
			const note =
				!check.ok && check.scope === 'scenes' ? ' (needed only to render scene JSON)' : '';
			console.log(`${status} ${name}${note}${detail ? ` - ${detail.split('\n')[0]}` : ''}`);
		}
	}
	if (!ok) process.exitCode = 1;
}

async function catalogCommand(args) {
	const requestedComponent = readFlag(args, '--component');
	const catalog = getAgentCatalog(
		requestedComponent ? { component: requestedComponent.toUpperCase() } : undefined
	);
	if (hasFlag(args, '--json')) {
		console.log(JSON.stringify(catalog, null, 2));
		return;
	}

	console.log('VisualFries Agent Catalog');
	for (const [key, value] of Object.entries(catalog)) {
		if (Array.isArray(value)) {
			const printable = value.map((item) =>
				typeof item === 'object' && item && 'type' in item ? item.type : String(item)
			);
			console.log(`${key}: ${printable.join(', ')}`);
		}
	}
	console.log(`routine: ${catalog.recommendedWorkflow.routine}`);
}

async function explainCommand(args) {
	const scenePath = args[0];
	const componentId = readFlag(args, '--component');
	if (!scenePath || !componentId) {
		throw new Error('Usage: visualfries explain <scene.json> --component <id> [--frame <n>]');
	}
	const scene = SceneShape.parse(await readJson(scenePath));
	const fps = scene.settings.fps ?? 30;
	const frame = numberFlag(args, '--frame', 0);
	const componentReport = inspectScene(scene).components.find((item) => item.id === componentId);
	if (!componentReport) throw new Error(`Component not found: ${componentId}`);
	const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'visualfries-explain-'));
	try {
		const result = await renderSceneLocally({
			scene,
			output: outputDir,
			framesOnly: true,
			frameIndices: [frame],
			fps,
			keepFrames: false,
			explain: [{ componentId, frame }],
			packageRoot: PACKAGE_ROOT,
			modulePaths: {
				vite: process.env.VISUALFRIES_VITE_MODULES,
				svelteVitePlugin: process.env.VISUALFRIES_SVELTE_VITE_MODULES,
				playwright: process.env.VISUALFRIES_PLAYWRIGHT_MODULES,
				nodeModules: process.env.VISUALFRIES_NODE_MODULES
			}
		});
		const output = {
			frame,
			fps,
			capability: componentReport.capability,
			state: result.explanations?.[0] ?? null
		};
		console.log(JSON.stringify(output, null, 2));
	} finally {
		await fs.rm(outputDir, { recursive: true, force: true });
	}
}

async function compareFrameSsim(previewPath, finalPath, { semantic = false, crop } = {}) {
	return await new Promise((resolve, reject) => {
		let stderr = '';
		const semanticSigma = crop?.semanticSigma ?? 1;
		const filter = crop
			? `[0:v]crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}${semantic ? `,gblur=sigma=${semanticSigma}` : ''}[a];[1:v]crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}${semantic ? `,gblur=sigma=${semanticSigma}` : ''}[b];[a][b]ssim`
			: semantic
				? '[0:v]gblur=sigma=1[a];[1:v]gblur=sigma=1[b];[a][b]ssim'
				: 'ssim';
		const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [
			'-i',
			previewPath,
			'-i',
			finalPath,
			'-lavfi',
			filter,
			'-f',
			'null',
			'-'
		]);
		child.stderr.on('data', (chunk) => (stderr += String(chunk)));
		child.on('error', reject);
		child.on('close', (code) => {
			if (code !== 0) return reject(new Error(`ffmpeg SSIM exited with code ${code}`));
			const match = stderr.match(/All:([0-9.]+)/);
			if (!match) return reject(new Error('ffmpeg did not report an SSIM All value'));
			resolve(Number(match[1]));
		});
	});
}

async function sha256(filePath) {
	return createHash('sha256')
		.update(await fs.readFile(filePath))
		.digest('hex');
}

async function writeParityDiffRow(previewPath, finalPath, outputPath) {
	await fs.mkdir(path.dirname(outputPath), { recursive: true });
	await new Promise((resolve, reject) => {
		const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [
			'-y',
			'-i',
			previewPath,
			'-i',
			finalPath,
			'-filter_complex',
			'[0:v][1:v]blend=all_mode=difference,lutrgb=r=val*4:g=val*4:b=val*4[diff];[0:v][1:v][diff]hstack=inputs=3[out]',
			'-map',
			'[out]',
			outputPath
		]);
		let stderr = '';
		child.stderr.on('data', (chunk) => (stderr += String(chunk)));
		child.on('error', reject);
		child.on('close', (code) =>
			code === 0 ? resolve() : reject(new Error(`ffmpeg parity diff exited ${code}: ${stderr}`))
		);
	});
}

async function writeParityContactSheet(rows, outputPath) {
	if (!rows.length) return;
	await new Promise((resolve, reject) => {
		const args = ['-y'];
		for (const row of rows) args.push('-i', row);
		args.push('-filter_complex', `vstack=inputs=${rows.length}[out]`, '-map', '[out]', outputPath);
		const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', args);
		let stderr = '';
		child.stderr.on('data', (chunk) => (stderr += String(chunk)));
		child.on('error', reject);
		child.on('close', (code) =>
			code === 0
				? resolve()
				: reject(new Error(`ffmpeg parity contact sheet exited ${code}: ${stderr}`))
		);
	});
}

async function parityCommand(args) {
	const scenePath = args[0];
	const output = readFlag(args, '--output');
	if (!scenePath || !output) {
		throw new Error('Usage: visualfries parity <scene.json> --output <dir> [--frames 0,12,30]');
	}
	const scene = SceneShape.parse(await readJson(scenePath));
	const roiConfigPath = readFlag(args, '--rois');
	const roiConfig = roiConfigPath ? await readJson(roiConfigPath) : null;
	const regions = Array.isArray(roiConfig?.regions) ? roiConfig.regions : [];
	const fps = scene.settings.fps ?? 30;
	const defaultFrames = [
		0,
		Math.floor((scene.settings.duration * fps) / 2),
		Math.max(0, Math.ceil(scene.settings.duration * fps) - 1)
	];
	const frames = [
		...new Set(
			(readFlag(args, '--frames')
				? readFlag(args, '--frames').split(',').map(Number)
				: defaultFrames
			).filter((frame) => Number.isInteger(frame) && frame >= 0)
		)
	];
	if (!frames.length) throw new Error('--frames must contain at least one non-negative integer');
	const requestedFrames = [...frames, ...[...frames].reverse()];
	const root = path.resolve(output);
	const previewDir = path.join(root, 'preview');
	const finalDir = path.join(root, 'final');
	const common = {
		scene,
		framesOnly: true,
		frameIndices: requestedFrames,
		fps,
		keepFrames: false,
		packageRoot: PACKAGE_ROOT,
		modulePaths: {
			vite: process.env.VISUALFRIES_VITE_MODULES,
			svelteVitePlugin: process.env.VISUALFRIES_SVELTE_VITE_MODULES,
			playwright: process.env.VISUALFRIES_PLAYWRIGHT_MODULES,
			nodeModules: process.env.VISUALFRIES_NODE_MODULES
		}
	};
	const previewResult = await renderSceneLocally({
		...common,
		output: previewDir,
		environment: 'client',
		serverRendererMode: 'webgl',
		renderPlan: resolveAgentRenderPlan(scene, { mode: 'preview' })
	});
	const finalResult = await renderSceneLocally({
		...common,
		output: finalDir,
		environment: 'server',
		renderPlan: resolveAgentRenderPlan(scene, { mode: 'final' })
	});

	const comparisons = [];
	const diffRows = [];
	for (let index = 0; index < frames.length; index += 1) {
		const name = `frame-${String(index + 1).padStart(6, '0')}.png`;
		const previewPath = path.join(previewDir, name);
		const finalPath = path.join(finalDir, name);
		const diffPath = path.join(root, 'diff', `frame-${String(frames[index]).padStart(6, '0')}.png`);
		await writeParityDiffRow(previewPath, finalPath, diffPath);
		diffRows.push(diffPath);
		const regionComparisons = await Promise.all(
			regions.map(async (region) => ({
				name: region.name,
				class: region.class,
				rawFloor: region.rawFloor,
				semanticFloor: region.semanticFloor,
				semanticSigma: region.semanticSigma ?? 1,
				ssim: await compareFrameSsim(previewPath, finalPath, { crop: region }),
				semanticSsim: await compareFrameSsim(previewPath, finalPath, {
					semantic: true,
					crop: region
				})
			}))
		);
		comparisons.push({
			frame: frames[index],
			preview: { path: previewPath, sha256: await sha256(previewPath) },
			final: { path: finalPath, sha256: await sha256(finalPath) },
			ssim: await compareFrameSsim(previewPath, finalPath),
			semanticSsim: await compareFrameSsim(previewPath, finalPath, { semantic: true }),
			diff: diffPath,
			...(regionComparisons.length ? { regions: regionComparisons } : {})
		});
	}
	const contactSheetPath = path.join(root, 'contact-sheet.png');
	await writeParityContactSheet(diffRows, contactSheetPath);
	const reseekItems = [];
	const reseekSsimFloor = 0.999;
	for (let index = 0; index < frames.length; index += 1) {
		const firstName = `frame-${String(index + 1).padStart(6, '0')}.png`;
		const reverseIndex = frames.length + (frames.length - 1 - index) + 1;
		const repeatName = `frame-${String(reverseIndex).padStart(6, '0')}.png`;
		const previewFirstPath = path.join(previewDir, firstName);
		const previewRepeatPath = path.join(previewDir, repeatName);
		const finalFirstPath = path.join(finalDir, firstName);
		const finalRepeatPath = path.join(finalDir, repeatName);
		const previewExact = (await sha256(previewFirstPath)) === (await sha256(previewRepeatPath));
		const finalExact = (await sha256(finalFirstPath)) === (await sha256(finalRepeatPath));
		const previewSsim = previewExact
			? 1
			: await compareFrameSsim(previewFirstPath, previewRepeatPath);
		const finalSsim = finalExact ? 1 : await compareFrameSsim(finalFirstPath, finalRepeatPath);
		reseekItems.push({
			frame: frames[index],
			previewExact,
			finalExact,
			previewSsim,
			finalSsim,
			stable: previewSsim >= reseekSsimFloor && finalSsim >= reseekSsimFloor
		});
	}
	const reseek = {
		order: requestedFrames,
		items: reseekItems,
		allExact: reseekItems.every((item) => item.previewExact && item.finalExact),
		ssimFloor: reseekSsimFloor,
		allStable: reseekItems.every((item) => item.stable)
	};
	const rawReviewFloor = 0.9;
	const semanticThreshold = 0.95;
	const manifest = {
		scene: scene.id,
		fps,
		frames,
		thresholds: {
			rawWholeFrameSsimReviewFloor: rawReviewFloor,
			semanticWholeFrameSsim: semanticThreshold,
			semanticBlurSigma: 1,
			deterministicReseekExactPreferred: true,
			deterministicReseekSsimFloor: reseekSsimFloor,
			...(roiConfig?.classes ? { classes: roiConfig.classes } : {})
		},
		comparisons,
		contactSheet: contactSheetPath,
		reseek,
		runtimeErrors: {
			preview: previewResult.runtimeErrors ?? [],
			final: finalResult.runtimeErrors ?? []
		},
		passed:
			comparisons.every(
				(item) =>
					item.ssim >= rawReviewFloor &&
					item.semanticSsim >= semanticThreshold &&
					(item.regions ?? []).every(
						(region) =>
							region.ssim >= region.rawFloor && region.semanticSsim >= region.semanticFloor
					)
			) &&
			reseek.allStable &&
			(previewResult.runtimeErrors?.length ?? 0) === 0 &&
			(finalResult.runtimeErrors?.length ?? 0) === 0,
		caveat:
			'Raw SSIM remains visible for dither/antialias review. Semantic SSIM applies a 1px Gaussian blur to separate renderer pixel noise from missing or misplaced visuals.'
	};
	await fs.mkdir(root, { recursive: true });
	await fs.writeFile(path.join(root, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
	console.log(JSON.stringify(manifest, null, 2));
	if (!manifest.passed && hasFlag(args, '--strict')) process.exitCode = 1;
}

// ---------------------------------------------------------------- motion projects

async function motionModule() {
	return import('../dist/motion/node.js');
}

/** Program mode (a cut list or shots): pages that draw segments of the whole program. */
async function programModule() {
	return import('../dist/motion/program-node.js');
}

async function isMotionProjectFile(file) {
	if (file.endsWith('.vf.json')) return true;
	try {
		const data = await readJson(file);
		// Clips (inserts), or a whole program described by a cut list or a shots track.
		return (
			['clips', 'cuts', 'shots'].some((key) => Array.isArray(data?.[key])) && !('layers' in data)
		);
	} catch {
		return false;
	}
}

function readAllFlags(args, name) {
	const values = [];
	args.forEach((arg, i) => {
		if (arg === name && args[i + 1] !== undefined) values.push(args[i + 1]);
	});
	return values;
}

function formatCue(cue) {
	const words = cue.words.map((w) => w.text).join(' ');
	return `${cue.start.toFixed(2)}s${words ? ` "${words}"` : ''}`;
}

async function motionClipsCommand(args) {
	const file = args[0];
	if (!file) throw new Error('Usage: visualfries clips <project.vf.json> [--clip <id>] [--json]');
	const { loadMotionProject } = await motionModule();
	const loaded = await loadMotionProject(file, { transcript: readFlag(args, '--transcript') });
	const only = readAllFlags(args, '--clip');
	const unknown = only.filter((id) => !loaded.project.clips.some((c) => c.id === id));
	if (unknown.length) {
		throw new Error(
			`Unknown clip ${unknown.map((id) => `"${id}"`).join(', ')}. Clips: ${loaded.project.clips.map((c) => c.id).join(', ')}`
		);
	}
	const clips = loaded.resolved.clips.filter((c) => !only.length || only.includes(c.id));
	const diagnostics = loaded.resolved.diagnostics.filter(
		(d) => !only.length || !d.clip || only.includes(d.clip)
	);
	if (hasFlag(args, '--json')) {
		console.log(JSON.stringify({ clips, diagnostics }, null, 2));
	} else {
		for (const c of clips) {
			console.log(
				`${c.id}  ${c.start.toFixed(3)}–${c.end.toFixed(3)}s  frame ${c.startFrame}  ${c.frames} frames  ${c.block}${c.alpha ? '  alpha' : ''}`
			);
			for (const [name, cue] of Object.entries(c.cues))
				console.log(`  cue ${name.padEnd(14)} ${formatCue(cue)}`);
			for (const [name, words] of Object.entries(c.words))
				console.log(
					`  words ${name.padEnd(12)} ${words.length} words: ${words
						.map((w) => w.text)
						.slice(0, 12)
						.join(' ')}${words.length > 12 ? ' …' : ''}`
				);
		}
		for (const d of diagnostics)
			console.log(`${d.level.toUpperCase()} ${d.clip ?? '-'} ${d.field}: ${d.message}`);
	}
	if (diagnostics.some((d) => d.level === 'error')) process.exitCode = 1;
}

/** `--format WxH` of a program command; an error when the flag has no value. */
function formatFlag(args) {
	if (!args.includes('--format')) return undefined;
	const value = readFlag(args, '--format');
	if (value === undefined || value.startsWith('--'))
		throw new Error('--format needs a frame size, e.g. --format 1080x1920.');
	return value;
}

/** Project-wide warnings (no clip) come once, before the clips; stdout stays JSON with --json. */
function printProjectWarnings(loaded, json) {
	for (const d of loaded.resolved.diagnostics.filter((d) => !d.clip && d.level === 'warning'))
		(json ? console.error : console.log)(`warning: ${d.field}: ${d.message}`);
}

/** The frame size and safe zone `check --format` draws the program in. */
function printCheckFormat(program) {
	console.log(
		`format ${program.format.name} (${program.format.class}), safe zone "${program.format.zone}": top ${program.format.safe.top}, right ${program.format.safe.right}, bottom ${program.format.safe.bottom}, left ${program.format.safe.left} px\n`
	);
}

/** Program diagnostics the clip checks below do not repeat. */
function newProgramDiagnostics(loaded, program, programMode) {
	const key = (d) => JSON.stringify([d.clip, d.field, d.message]);
	// Printed above (project-wide) or, in inserts mode, with each clip; program mode checks segments.
	// The clip checks list errors and warnings only, so a clip's notes (info) come here.
	const shown = new Set(
		loaded.resolved.diagnostics
			.filter((d) => (d.clip ? !programMode && d.level !== 'info' : d.level === 'warning'))
			.map(key)
	);
	return program.diagnostics.filter((d) => !shown.has(key(d)));
}

function printProgramDiagnostics(program, diagnostics, excerpt) {
	console.log(
		`${excerpt ? `excerpt ${excerpt}` : 'program'} (${program.frames} frames, ${program.segments.length} segments)`
	);
	for (const d of diagnostics)
		console.log(`  ${d.level}: ${d.item ?? d.clip ?? '-'} ${d.field}: ${d.message}`);
}

function printMix(mix) {
	if (mix.error) {
		console.log(`mix\n  error: ${mix.error}`);
		return;
	}
	console.log(
		`mix: speech ${mix.speech ?? '–'} LUFS, ${mix.lufs} LUFS and ${mix.truePeak} dBTP before encoding (${mix.gain} dB${mix.limiter ? `, limiter ${mix.limiter} dB` : ''})`
	);
	for (const w of mix.warnings) console.log(`  warning: ${w}`);
}

/** The program's sound: every sound file decodes, and the mix reaches its loudness. */
async function checkProgramMix(program, loaded, json) {
	const { mixProgram } = await import('../dist/motion/audio.js');
	let mix;
	try {
		mix = (await mixProgram(program, { dir: loaded.dir }))?.report ?? null;
	} catch (error) {
		mix = { error: error.message };
		process.exitCode = 1;
	}
	if (!json && mix) printMix(mix);
	return mix;
}

function printCheckJson(program, programMode, format, diagnostics, mix, results) {
	// With --format, the frame size and safe zone checked; without it the output is unchanged.
	const checked =
		format === undefined
			? {}
			: {
					format: {
						name: program.format.name,
						class: program.format.class,
						zone: program.format.zone,
						safe: program.format.safe
					}
				};
	console.log(
		JSON.stringify(
			programMode ? { ...checked, program: diagnostics, mix, clips: results } : results,
			null,
			2
		)
	);
}

async function motionCheckCommand(args) {
	const file = args[0];
	if (!file)
		throw new Error(
			'Usage: visualfries check <project.vf.json> [--clip <id>]... [--format <WxH>] [--determinism] [--export inserts] [--json]'
		);
	const { loadMotionProject, checkMotionProject, describeMusicGrid, motionProgram } =
		await motionModule();
	const { checkExport, checkResultLines, consoleDiagnostics } = await import(
		'../dist/motion/check-report.js'
	);
	const loaded = await loadMotionProject(file, {
		transcript: readFlag(args, '--transcript'),
		editPoints: true
	});
	const json = hasFlag(args, '--json');
	const grid = describeMusicGrid(loaded);
	if (grid && !json) console.log(`${grid}\n`);
	printProjectWarnings(loaded, json);
	// Program diagnostics: cuts, shots, transitions, audio, and clip fields only the program
	// reads (keys, layer, transition); the clip checks below report the rest.
	// --format checks the program in another frame size, as render --format draws it.
	const format = formatFlag(args);
	const excerpt = readFlag(args, '--excerpt');
	if (format !== undefined && loaded.cutList.mode !== 'program')
		throw new Error(
			'--format checks a program (a project with "cuts" or "shots") in another frame size; this project renders its clips at the project size.'
		);
	const { program } = await motionProgram(loaded, { format, excerpt });
	const programMode = program.mode === 'program';
	if (format !== undefined && !json) printCheckFormat(program);
	const diagnostics = newProgramDiagnostics(loaded, program, programMode);
	// What the inserts export of a program leaves to the program render.
	const exportAs = checkExport(readFlag(args, '--export'), excerpt);
	if (exportAs === 'inserts' && programMode) {
		const { insertNotes } = await import('../dist/motion/inserts.js');
		diagnostics.push(...insertNotes(program, loaded.project));
	}
	if (!json && diagnostics.length)
		printProgramDiagnostics(program, consoleDiagnostics(diagnostics), excerpt);
	const mix =
		programMode && !diagnostics.some((d) => d.level === 'error')
			? await checkProgramMix(program, loaded, json)
			: null;
	const checkOptions = {
		clips: readAllFlags(args, '--clip'),
		determinism: hasFlag(args, '--determinism'),
		format,
		excerpt
	};
	const results = programMode
		? await (await programModule()).checkProgram(loaded, checkOptions)
		: await checkMotionProject(loaded, checkOptions);
	if (json) printCheckJson(program, programMode, format, diagnostics, mix, results);
	else console.log(checkResultLines(program, programMode, results).join('\n'));
	if (results.some((r) => !r.ok) || diagnostics.some((d) => d.level === 'error'))
		process.exitCode = 1;
}

async function loadedProgram(loaded, excerpt) {
	const { motionProgram } = await motionModule();
	return motionProgram(loaded, { excerpt });
}

const frameTime = (frame, fps) => `${(frame / fps).toFixed(2)}s`;

async function motionProgramCommand(args) {
	const file = args[0];
	if (!file)
		throw new Error(
			'Usage: visualfries program <project.vf.json> [--format <WxH>] [--excerpt <id>] [--json]'
		);
	const { loadMotionProject, motionProgram, cleanPlateWarnings } = await motionModule();
	const loaded = await loadMotionProject(file, {
		transcript: readFlag(args, '--transcript'),
		editPoints: true
	});
	const { program, file: saved } = await motionProgram(loaded, {
		format: readFlag(args, '--format'),
		excerpt: readFlag(args, '--excerpt'),
		write: true
	});
	if (hasFlag(args, '--json')) {
		console.log(JSON.stringify(program, null, 2));
	} else {
		const { fps } = program;
		console.log(
			`${program.mode} mode  ${program.format.name} (${program.format.class})  ${program.frames} frames  ${frameTime(program.frames, fps)}  ${fps} fps`
		);
		const range = (e) =>
			`frames ${e.startFrame}–${e.startFrame + e.frames - 1} of the program (${frameTime(e.startFrame, fps)}–${frameTime(e.startFrame + e.frames, fps)})  ${e.format}${e.end ? `  end card ${frameTime(e.end.frames, fps)} (${e.end.clip})` : ''}`;
		if (program.excerpt) console.log(`excerpt ${program.excerpt.id}  ${range(program.excerpt)}`);
		for (const e of program.excerpts ?? []) console.log(`excerpt ${e.id.padEnd(9)}  ${range(e)}`);
		for (const c of program.cuts)
			console.log(
				`cut ${c.id.padEnd(10)} ${frameTime(c.startFrame, fps)}  ${c.frames} frames  ${c.source} ${frameTime(c.srcIn, fps)}–${frameTime(c.srcOut, fps)}${c.hold ? `  hold ${frameTime(c.hold, fps)}` : ''}${c.audio.split ? `  split ${c.audio.split}s` : ''}${c.transition ? `  ← ${c.transition}` : ''}`
			);
		for (const s of program.shots.filter((x) => !x.implicit))
			console.log(
				`shot ${s.id.padEnd(9)} ${frameTime(s.startFrame, fps)}  ${s.frames} frames  ${s.shot}${s.morphFrames ? `  morph ${s.morphFrames} frames ${s.morphEase}` : ''}${s.keys.length ? `  ${s.keys.length} keys` : ''}${(
					s.away ?? []
				)
					.map(
						(r) =>
							`  away ${frameTime(r.from, fps)}–${r.until === null ? 'end' : frameTime(r.until, fps)}${r.side ? ` ${r.side}` : ''}`
					)
					.join('')}`
			);
		for (const c of program.clips)
			console.log(
				`clip ${c.id.padEnd(9)} ${frameTime(c.startFrame, fps)}  ${c.frames} frames  ${c.block}${c.layer === 'behind' ? '  behind' : ''}${c.slot ? `  slot ${c.slot}` : ''}`
			);
		for (const t of program.transitions)
			console.log(
				`transition ${t.type} into ${t.owner}  frames ${t.startFrame}–${t.startFrame + t.frames - 1} (cut ${t.cutFrame})${t.held.in || t.held.out ? `  held in ${t.held.in}, out ${t.held.out}` : ''}`
			);
		for (const m of program.audio.music)
			console.log(
				`music ${m.owner.padEnd(8)} ${m.at.toFixed(2)}s–${(m.at + (m.dur ?? 0)).toFixed(2)}s  ${m.file} from ${m.srcIn.toFixed(2)}s${m.snap ? `  ends on bar ${m.snap.bar} (unsnapped ${m.snap.target.toFixed(2)}s)` : ''}`
			);
		for (const seg of program.segments)
			console.log(
				`segment ${seg.id}  frames ${seg.startFrame}–${seg.startFrame + seg.frames - 1}  ${seg.hash.slice(0, 12)}  ${seg.items.join(', ')}${seg.parts.length > 1 ? `  (${seg.parts.length} parts)` : ''}`
			);
		const { consoleDiagnostics } = await import('../dist/motion/check-report.js');
		for (const d of consoleDiagnostics(program.diagnostics))
			console.log(`${d.level.toUpperCase()} ${d.item ?? d.clip ?? '-'} ${d.field}: ${d.message}`);
		// Clean plates already built (check and render build them and say the same).
		for (const message of await cleanPlateWarnings(loaded))
			console.log(`WARNING footage clean: ${message}`);
		console.log(`Saved ${path.relative(process.cwd(), saved)}`);
	}
	if (program.diagnostics.some((d) => d.level === 'error')) process.exitCode = 1;
}

async function motionStillCommand(args) {
	const file = args[0];
	const clip = readFlag(args, '--clip');
	const output = readFlag(args, '--output');
	const { loadMotionProject, renderStills, composeSheet, defaultMoments } = await motionModule();
	const loaded = file
		? await loadMotionProject(file, { transcript: readFlag(args, '--transcript') })
		: null;
	// Program mode draws the whole program (footage and every clip); --clip only times moments.
	const programMode = loaded?.cutList.mode === 'program';
	if (!loaded || !output || (!clip && !programMode)) {
		throw new Error(
			'Usage: visualfries still <project.vf.json> --clip <id> [--at <moment>]... --output <png>\n' +
				'       (with "cuts" or "shots", --clip is optional: moments are program moments, and\n' +
				'       --format <WxH> draws them in another frame size)'
		);
	}
	const resolved = clip ? loaded.resolved.clips.find((c) => c.id === clip) : null;
	const excerpt = readFlag(args, '--excerpt');
	if (excerpt !== undefined && !programMode)
		throw new Error('--excerpt is a range of a program; this project has no "cuts" or "shots".');
	let moments = readAllFlags(args, '--at');
	let stills;
	if (programMode) {
		const program = await programModule();
		if (!moments.length) {
			moments = resolved
				? defaultMoments(resolved)
				: program.defaultProgramMoments((await loadedProgram(loaded, excerpt)).program);
		}
		stills = await program.renderProgramStills(
			loaded,
			moments.map((at) => ({ clip: clip ?? undefined, at })),
			{ invalidate: readFlag(args, '--invalidate'), format: formatFlag(args), excerpt }
		);
	} else {
		if (formatFlag(args) !== undefined)
			throw new Error(
				'--format draws the program (a project with "cuts" or "shots") in another frame size; clip stills take the project size.'
			);
		if (!moments.length && resolved) moments = defaultMoments(resolved);
		stills = await renderStills(
			loaded,
			moments.map((at) => ({ clip, at })),
			{ invalidate: readFlag(args, '--invalidate') }
		);
	}
	const png =
		stills.length === 1
			? stills[0].png
			: await composeSheet(
					stills.map((s) => ({
						label: `${s.at}  ·  f${s.frame}  ·  ${(s.frame / loaded.project.fps).toFixed(2)}s`,
						png: s.png
					})),
					{ columns: numberFlag(args, '--columns') }
				);
	await fs.mkdir(path.dirname(path.resolve(output)), { recursive: true });
	await fs.writeFile(output, png);
	console.log(
		JSON.stringify({
			output,
			...(clip ? { clip } : {}),
			mode: stills[0]?.mode,
			stills: stills.map((s) => ({ at: s.at, frame: s.frame }))
		})
	);
}

/**
 * Size of a project's `.visualfries/` cache (footage frames, program segments), and `--clear` to
 * drop them.
 */
async function cacheCommand(args) {
	const file = args[0];
	if (!file) throw new Error('Usage: visualfries cache <project.vf.json> [--clear]');
	const stat = await fs.stat(file).catch(() => null);
	if (!stat?.isFile()) throw new Error(`${file} is not a project file.`);
	const dir = path.join(path.dirname(path.resolve(file)), '.visualfries');
	const size = async (p) => {
		let total = 0;
		let entries = [];
		try {
			entries = await fs.readdir(p, { withFileTypes: true });
		} catch {
			return 0;
		}
		for (const e of entries) {
			const q = path.join(p, e.name);
			total += e.isDirectory() ? await size(q) : ((await fs.stat(q).catch(() => null))?.size ?? 0);
		}
		return total;
	};
	const gb = (n) => `${(n / 1e9).toFixed(2)} GB`;
	const footage = path.join(dir, 'footage');
	const segmentsDir = path.join(dir, 'segments');
	const list = async (p) => fs.readdir(p).catch(() => []);
	const folders = await list(footage);
	const segments = (await list(segmentsDir)).filter((n) => /\.(?:mkv|mp4)$/.test(n));
	const before = await size(dir);
	if (hasFlag(args, '--clear')) {
		await fs.rm(footage, { recursive: true, force: true });
		await fs.rm(segmentsDir, { recursive: true, force: true });
		console.log(
			JSON.stringify(
				{
					cache: dir,
					before: gb(before),
					after: gb(await size(dir)),
					removedFootageExtractions: folders.length,
					removedSegments: segments.length
				},
				null,
				2
			)
		);
	} else {
		console.log(
			JSON.stringify(
				{
					cache: dir,
					size: gb(before),
					footageExtractions: folders.length,
					footageSize: gb(await size(footage)),
					segments: segments.length,
					segmentsSize: gb(await size(segmentsDir)),
					hint: 'visualfries cache <project> --clear removes the footage frames and program segments; the next render extracts and draws what it needs again.'
				},
				null,
				2
			)
		);
	}
}

/** The probes of a project's footage; `--write` saves them beside it for its URL sources. */
async function probeFootageCommand(args) {
	const file = args[0];
	if (!file) throw new Error('Usage: visualfries probe <project.vf.json> [--write]');
	const { probeProject } = await motionModule();
	console.log(JSON.stringify(await probeProject(file, hasFlag(args, '--write')), null, 2));
}

const MATTE_USAGE =
	'Usage: visualfries matte <project.vf.json> [--format <WxH>]... [--handles <frames>] [--force] [--json] [provider options]\n       visualfries matte <video> --output <matte.mp4> [--ranges 12.5-20,31-40] [provider options]\nProvider options: [--provider rvm|fal|command] [--threads n] [--command "tool {input} {output}"] [--command-output luma|alpha] [--command-ext .webm] [--model Matting] [--resolution 1024x1024] [--chunk-frames 480] [--jobs n]';

/** The matte provider and piece settings the flags of `visualfries matte` ask for. */
async function matteSettings(args) {
	const { matteProviderFromFlags } = await import('../dist/motion/matte.js');
	const provider = matteProviderFromFlags({
		provider: readFlag(args, '--provider'),
		command: readFlag(args, '--command'),
		commandOutput: readFlag(args, '--command-output'),
		commandExt: readFlag(args, '--command-ext'),
		model: readFlag(args, '--model'),
		resolution: readFlag(args, '--resolution'),
		threads: numberFlag(args, '--threads'),
		maxFrames: numberFlag(args, '--max-frames'),
		jobs: numberFlag(args, '--jobs')
	});
	return {
		provider,
		chunkFrames: numberFlag(args, '--chunk-frames'),
		jobs: numberFlag(args, '--jobs'),
		onProgress: (msg) => console.error(msg)
	};
}

async function matteCommand(args) {
	const input = args[0];
	if (input && /\.json$/i.test(input)) return matteProjectCommand(input, args);
	const output = readFlag(args, '--output');
	if (!input || !output) throw new Error(MATTE_USAGE);
	const settings = await matteSettings(args);
	const ranges = readFlag(args, '--ranges');
	if (ranges === undefined) {
		const { createSubjectMatte } = await import('../dist/motion/matte.js');
		console.log(JSON.stringify(await createSubjectMatte(input, { output, ...settings }), null, 2));
		return;
	}
	const { createRangeMatte } = await import('../dist/motion/matte.js');
	const { parseRangesFlag } = await import('../dist/motion/matte-project.js');
	const { probeVideo } = await motionModule();
	const info = await probeVideo(input);
	const result = await createRangeMatte(input, {
		output,
		...settings,
		ranges: parseRangesFlag(ranges, info.fps, info.frames),
		cacheDir: path.join(path.dirname(path.resolve(output)), '.visualfries', 'matte')
	});
	console.log(JSON.stringify(result, null, 2));
}

/** `visualfries matte <project>`: mattes only the frames the program reads each matte at. */
async function matteProjectCommand(file, args) {
	const { loadMotionProject } = await motionModule();
	const { matteProject, matteReportLines } = await import('../dist/motion/matte-project.js');
	const loaded = await loadMotionProject(file, { transcript: readFlag(args, '--transcript') });
	const reports = await matteProject(loaded, {
		...(await matteSettings(args)),
		formats: readAllFlags(args, '--format'),
		handles: numberFlag(args, '--handles'),
		force: hasFlag(args, '--force')
	});
	console.log(
		hasFlag(args, '--json')
			? JSON.stringify(reports, null, 2)
			: matteReportLines(reports).join('\n')
	);
}

async function beatsCommand(args) {
	const input = args[0];
	if (!input || input.startsWith('--'))
		throw new Error(
			'Usage: visualfries beats <music> [--output <music.beats.json>] [--model final0|small0] [--threads 4] [--command "tool {input} {output}"] [--analyzer-name n] [--analyzer-version v]'
		);
	const { analyzeBeats, beatThis, commandBeats } = await import('../dist/motion/beats.js');
	const command = readFlag(args, '--command');
	const analyzer = command
		? commandBeats(command, {
				name: readFlag(args, '--analyzer-name'),
				version: readFlag(args, '--analyzer-version')
			})
		: beatThis({ model: readFlag(args, '--model'), threads: numberFlag(args, '--threads') });
	const result = await analyzeBeats(input, {
		output: readFlag(args, '--output'),
		analyzer,
		onProgress: (msg) => console.error(msg)
	});
	console.log(JSON.stringify(result, null, 2));
}

async function motionLiveCommand(args) {
	const file = args[0];
	const output = readFlag(args, '--output');
	if (!file || !output)
		throw new Error('Usage: visualfries live <program.vf.json> --output <dir> [--format <WxH>]');
	const { loadMotionProject } = await motionModule();
	const loaded = await loadMotionProject(file, {
		transcript: readFlag(args, '--transcript'),
		editPoints: true
	});
	const { writeLivePreview } = await import('../dist/motion/live-node.js');
	const result = await writeLivePreview(loaded, {
		output,
		format: readFlag(args, '--format'),
		onProgress: (msg) => console.error(msg)
	});
	console.log(JSON.stringify(result, null, 2));
}

/** `render` of a whole program as one video, or of its sound or some of its chunks into the cache. */
async function programVideoCommand(args, loaded, { programMode, output, excerpt, part }) {
	if (!programMode)
		throw new Error(
			'--export video renders a whole program; this project has no "cuts" or "shots". Render its clips (the default), or add a cut list.'
		);
	if (readAllFlags(args, '--clip').length)
		throw new Error('--clip picks clips to render one by one; add --export inserts.');
	const { renderProgramVideo, renderProgramChunks, renderProgramSound } = await import(
		'../dist/motion/program-render.js'
	);
	const { progressLines } = await import('../dist/motion/render-progress.js');
	const options = {
		format: readFlag(args, '--format'),
		excerpt,
		jobs: numberFlag(args, '--jobs'),
		chunkSeconds: numberFlag(args, '--chunk-seconds'),
		invalidate: readFlag(args, '--invalidate'),
		capture: captureFlag(args),
		fresh: hasFlag(args, '--no-cache'),
		onProgress: (msg) => console.error(msg),
		onFrames: hasFlag(args, '--progress') ? progressLines((line) => console.error(line)) : undefined
	};
	const render = {
		video: () =>
			renderProgramVideo(loaded, { ...options, output, stems: hasFlag(args, '--stems') }),
		chunks: () =>
			renderProgramChunks(loaded, {
				...options,
				chunks: chunksFlag(args),
				dryRun: hasFlag(args, '--dry-run')
			}),
		sound: () => renderProgramSound(loaded, options)
	};
	const result = await render[part]();
	console.log(JSON.stringify(result, null, 2));
}

async function motionRenderCommand(args) {
	const file = args[0];
	const output = readFlag(args, '--output');
	// Chunks and sound go to the project's cache: no output to name.
	const { renderPart } = await import('../dist/motion/render-parts.js');
	const part = renderPart(args);
	if (!output && part === 'video')
		throw new Error(
			'Usage: visualfries render <project.vf.json> --output <dir|clip.mp4> [--clip <id>]... [--jobs <n>]\n' +
				'       visualfries render <program.vf.json> --output <dir|video.mp4> [--export video] [--format <WxH>] [--excerpt <id>] [--jobs <n>] [--chunk-seconds <s>] [--no-cache] [--stems] [--progress]\n' +
				'       visualfries render <program.vf.json> --chunks <a-b> [--dry-run] [--format <WxH>] [--excerpt <id>] [--jobs <n>] [--chunk-seconds <s>] [--no-cache] [--progress]\n' +
				'       visualfries render <program.vf.json> --sound [--format <WxH>] [--excerpt <id>] [--no-cache]\n' +
				'       visualfries render <program.vf.json> --export inserts --output <dir|clip.mov> [--handles <frames>] [--clip <id>]... [--jobs <n>]'
		);
	const { loadMotionProject, renderMotionClips } = await motionModule();
	const loaded = await loadMotionProject(file, {
		transcript: readFlag(args, '--transcript'),
		editPoints: true
	});
	const programMode = loaded.cutList.mode === 'program';
	const exportAs = readFlag(args, '--export', programMode ? 'video' : 'inserts');
	if (!['video', 'inserts'].includes(exportAs))
		throw new Error(`--export must be video or inserts, got "${exportAs}".`);
	const excerpt = readFlag(args, '--excerpt');
	if (excerpt !== undefined && exportAs !== 'video')
		throw new Error(
			'--excerpt renders a video (--export video); inserts come from the whole program.'
		);
	if (exportAs === 'video')
		return programVideoCommand(args, loaded, { programMode, output, excerpt, part });
	if (part !== 'video')
		throw new Error(
			'--chunks, --dry-run and --sound make parts of the program video (a project with "cuts" or "shots", --export video).'
		);
	const clipOptions = {
		output,
		clips: readAllFlags(args, '--clip'),
		jobs: numberFlag(args, '--jobs'),
		invalidate: readFlag(args, '--invalidate'),
		keepFrames: hasFlag(args, '--keep-frames'),
		onProgress: (msg) => console.error(msg)
	};
	refuseVideoFlags(args, programMode);
	if (!programMode && readFlag(args, '--handles') !== undefined)
		throw new Error(
			'--handles adds frames around the inserts of a program (a project with "cuts" or "shots"); here a clip\'s handles are its own "from" and "tail".'
		);
	const results = programMode
		? await (
				await import('../dist/motion/inserts-node.js')
			).renderProgramInserts(loaded, { ...clipOptions, handles: numberFlag(args, '--handles') })
		: await renderMotionClips(loaded, clipOptions);
	console.log(JSON.stringify({ output: path.resolve(output), clips: results }, null, 2));
}

async function renderCommand(args) {
	const scenePath = args[0];
	const output = readFlag(args, '--output');
	if (!scenePath || !output) {
		throw new Error(
			'Usage: visualfries render <scene.json> --output <out.mp4|frames-dir> [--frames-only]'
		);
	}

	const parsed = SceneShape.parse(await readJson(scenePath));
	const report = inspectScene(parsed);
	if (!report.valid) {
		throw new Error(`Scene is not renderable: ${JSON.stringify(report.issues, null, 2)}`);
	}

	const renderPlan = assertBrowserRenderAllowed(parsed, args);
	const { fromFrame, toFrame, renderOptions } = fullRenderOptionsFromArgs(args, parsed, output);
	const result = await renderSceneWithBrowser(renderOptions);

	console.log(
		JSON.stringify(
			{
				...result,
				renderPlan,
				frames: {
					...result.frames,
					fromFrame,
					toFrame
				}
			},
			null,
			2
		)
	);
}

// A motion project renders with the motion renderer; anything else is a caption scene.
async function renderAnyCommand(args) {
	if (args[0] && (await isMotionProjectFile(args[0]))) return motionRenderCommand(args);
	return renderCommand(args);
}

const COMMANDS = {
	validate: validateCommand,
	init: initCommand,
	inspect: inspectCommand,
	qa: qaCommand,
	'caption-scene': captionSceneCommand,
	'preset-cues': presetCuesCommand,
	'validate-cues': validateCuesCommand,
	'apply-cues': applyCuesCommand,
	compose: composeCommand,
	produce: produceCommand,
	clips: motionClipsCommand,
	still: motionStillCommand,
	live: motionLiveCommand,
	check: motionCheckCommand,
	program: motionProgramCommand,
	matte: matteCommand,
	cache: cacheCommand,
	probe: probeFootageCommand,
	beats: beatsCommand,
	render: renderAnyCommand,
	catalog: catalogCommand,
	explain: explainCommand,
	parity: parityCommand,
	doctor: doctorCommand
};

const HELP = new Set([undefined, '', 'help', '--help', '-h']);

async function main() {
	const [command, ...args] = process.argv.slice(2);
	if (HELP.has(command)) return help();
	if (!Object.hasOwn(COMMANDS, command)) throw new Error(`Unknown command: ${command}`);
	return COMMANDS[command](args);
}

main().catch((error) => {
	console.error(error?.message || String(error));
	process.exitCode = 1;
});
