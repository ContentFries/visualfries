// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findChromium, loadMotionProject } from '../../src/lib/motion/node.js';
import { captureProgramFrames } from '../../src/lib/motion/program-node.js';
import { renderProgramVideo, type RenderedProgram } from '../../src/lib/motion/program-render.js';
import { isSoundPartial } from '../../src/lib/motion/program-sound.js';
import { mixProgram, writeWav } from '../../src/lib/motion/audio.js';
import { integratedLoudness, truePeak } from '../../src/lib/motion/loudness.js';
import { motionProgram } from '../../src/lib/motion/node.js';

const hasChromium = !!findChromium();
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

const W = 320;
const H = 180;
const FPS = 30;
/** Frame number bits: one 24 px column each along the top, white = 1. */
const BIT = 24;

function ffmpeg(args: string[], input?: Buffer): Buffer {
	const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], {
		input,
		maxBuffer: 1 << 30
	});
	if (r.status !== 0) throw new Error(String(r.stderr));
	return r.stdout;
}

/** Every frame of a video (or the one frame of a PNG) as packed RGB. */
const rgb = (input: string | Buffer) =>
	ffmpeg(
		[
			'-i',
			typeof input === 'string' ? input : 'pipe:0',
			'-f',
			'rawvideo',
			'-pix_fmt',
			'rgb24',
			'pipe:1'
		],
		typeof input === 'string' ? undefined : input
	);
const FRAME = W * H * 3;
const frameOf = (raw: Buffer, i: number) => raw.subarray(i * FRAME, (i + 1) * FRAME);
const sha1 = (b: Buffer) => createHash('sha1').update(b).digest('hex');
/** Mean absolute difference of two frames, per channel value. */
function meanDiff(a: Buffer, b: Buffer) {
	let sum = 0;
	for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
	return sum / a.length;
}
/** The frame number bits a frame shows: the centre of each 24 px column along the top. */
const bitsOf = (frame: Buffer) =>
	Array.from({ length: Math.floor(W / BIT) }, (_, k) =>
		frame[((BIT >> 1) * W + k * BIT + (BIT >> 1)) * 3] > 128 ? 1 : 0
	).join('');
/** The hash of every video packet of a file, in order, as stored (no decoding). */
const packets = (file: string) =>
	String(ffmpeg(['-i', file, '-map', '0:v', '-c', 'copy', '-f', 'framemd5', 'pipe:1']))
		.split('\n')
		.filter((l) => l && !l.startsWith('#'))
		.map((l) => l.split(',').pop()!.trim());

/** Loudness and true peak of a video's audio, as the program mixer measures them. */
function deliveredOf(file: string) {
	const raw = ffmpeg([
		'-i',
		file,
		'-map',
		'0:a',
		'-ac',
		'2',
		'-ar',
		'48000',
		'-f',
		'f32le',
		'pipe:1'
	]);
	const samples = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
	const r = (x: number) => Math.round(x * 100) / 100;
	return { lufs: r(integratedLoudness(samples)), truePeak: r(truePeak(samples)) };
}

/** Hash of the encoded audio packets. */
const audioHash = (file: string) =>
	String(ffmpeg(['-i', file, '-map', '0:a', '-c', 'copy', '-f', 'md5', 'pipe:1']));

function probe(file: string, entries: string, stream = 'v') {
	const out = spawnSync('ffprobe', [
		'-v',
		'error',
		'-count_frames',
		'-select_streams',
		stream,
		'-show_entries',
		entries,
		'-of',
		'json',
		file
	]);
	return JSON.parse(String(out.stdout));
}

/** A word on screen while the clip runs. */
const LABEL = `<script>
	import { useClip } from 'visualfries/motion';
	const clip = useClip();
</script>

<div class="label">{clip.props.text}</div>

<style>
	.label { position: absolute; left: 20px; top: 110px; font: 900 40px sans-serif; color: #ffee00; }
</style>
`;

/**
 * A CSS filter landing on a nested canvas right before the paint: Chromium's renderer dies (156
 * and older). Chromium 158 draws it, and the stage's check names the filter on the next frame.
 */
const CRASH = `<script>
	import { useFrame } from 'visualfries/motion';
	let wrap = $state();
	useFrame(() => requestAnimationFrame(() => (wrap.style.filter = 'blur(1px)')));
</script>

<div bind:this={wrap}><canvas layoutsubtree width="320" height="180"><p>x</p></canvas></div>
`;

/**
 * Program frames 0–29, 30–59, 60–89 and 90–119 show source frames 15–44, 90–119, 150–179 and
 * 210–239. The first three cuts are hard (segments at 30 and 60); the last pushes in, so cuts
 * three and four share a segment. The label is on screen in the second segment only.
 */
function programJson(label: string, extra: object[] = []) {
	return JSON.stringify({
		size: [W, H],
		fps: FPS,
		// Chunks of 30 frames: 0–29, 30–59, 60–89 and 90–119.
		chunkSeconds: 1,
		background: '#000000',
		footage: { num: { src: 'num.mp4' } },
		cuts: [
			{ id: 'a', source: 'num', in: 0.5, out: 1.5 },
			{ id: 'b', source: 'num', in: 3, out: 4 },
			{ id: 'c', source: 'num', in: 5, out: 6 },
			{ id: 'd', source: 'num', in: 7, out: 8, transition: 'push' }
		],
		clips: [
			{ id: 'label', block: 'Label.svelte', from: 1.2, until: 1.8, props: { text: label } },
			...extra
		]
	});
}

describe.skipIf(!hasChromium || !hasFfmpeg)('program video render', () => {
	let dir: string;
	let file: string;
	let first: RenderedProgram;
	const out = (name: string) => path.join(dir, 'out', name);

	beforeAll(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-program-render-'));
		file = path.join(dir, 'program.vf.json');
		// 300 frames with the frame number in binary along the top, and a tone as the speech.
		ffmpeg([
			'-f',
			'lavfi',
			'-i',
			`color=black:s=${W}x${H}:r=${FPS}:d=10`,
			'-f',
			'lavfi',
			'-i',
			'sine=frequency=440:sample_rate=48000:duration=10',
			'-vf',
			`geq=lum='if(lt(Y,${BIT}),mod(floor(N/pow(2,floor(X/${BIT}))),2)*255,96)':cb=128:cr=128`,
			'-g',
			'30',
			'-pix_fmt',
			'yuv420p',
			'-c:a',
			'aac',
			'-shortest',
			path.join(dir, 'num.mp4')
		]);
		await fs.writeFile(path.join(dir, 'Label.svelte'), LABEL);
		await fs.writeFile(path.join(dir, 'Crash.svelte'), CRASH);
		await fs.writeFile(file, programJson('ONE'));
		first = await renderProgramVideo(await loadMotionProject(file), {
			output: out('a.mp4'),
			jobs: 6,
			stems: true
		});
	}, 150_000);
	afterAll(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	it('renders every program frame once, with the speech and the program beside it', async () => {
		expect(first.frames).toBe(120);
		expect(first.chunks.map((s) => [s.startFrame, s.frames, s.cached])).toEqual([
			[0, 30, false],
			[30, 30, false],
			[60, 30, false],
			[90, 30, false]
		]);
		const video = probe(first.file, 'stream=nb_read_frames,width,height,r_frame_rate');
		expect(video.streams[0]).toMatchObject({
			nb_read_frames: '120',
			width: W,
			height: H,
			r_frame_rate: '30/1'
		});
		expect(first.audio).toBe('mixed');
		const sound = probe(first.file, 'stream=codec_name,sample_rate,duration', 'a');
		expect(sound.streams[0]).toMatchObject({ codec_name: 'aac', sample_rate: '48000' });
		expect(Number(sound.streams[0].duration)).toBeCloseTo(4, 1);
		// Normalised: the video's own audio measures −14 LUFS and a true peak under −1 dBTP, as the
		// report says (it measures the encoded audio, not the mix before encoding).
		expect(first.mix!.speech).toEqual(expect.any(Number));
		expect(deliveredOf(first.file)).toEqual(first.mix!.delivered);
		expect(Math.abs(first.mix!.delivered!.lufs + 14)).toBeLessThanOrEqual(0.5);
		expect(first.mix!.delivered!.truePeak).toBeLessThanOrEqual(-1);
		const meter = String(
			spawnSync('ffmpeg', [
				'-hide_banner',
				'-nostats',
				'-i',
				first.file,
				'-map',
				'0:a',
				'-af',
				'ebur128',
				'-f',
				'null',
				'-'
			]).stderr
		);
		const lufs = Number(/I:\s+(-?[\d.]+) LUFS/.exec(meter.slice(meter.lastIndexOf('Summary')))![1]);
		expect(Math.abs(lufs + 14)).toBeLessThanOrEqual(0.5);
		// The stems beside the video: 48 kHz float WAV, as long as the program.
		for (const stem of ['speech', 'sfx', 'music'] as const) {
			expect(first.stems![stem]).toBe(out(`a.${stem}.wav`));
			const wav = probe(first.stems![stem], 'stream=codec_name,sample_rate,channels,duration', 'a');
			expect(wav.streams[0]).toMatchObject({
				codec_name: 'pcm_f32le',
				sample_rate: '48000',
				channels: 2
			});
			expect(Number(wav.streams[0].duration)).toBeCloseTo(4, 6);
		}
		const saved = JSON.parse(await fs.readFile(out('a.program.json'), 'utf8'));
		expect(saved.frames).toBe(120);
		// The program as resolved, the same as `visualfries program` saves (no extracted footage).
		const resolvedFile = path.join(dir, '.visualfries', 'program', `${W}x${H}.json`);
		expect(saved).toEqual(JSON.parse(await fs.readFile(resolvedFile, 'utf8')));
		expect(saved.clips[0].footage).toBeUndefined();
		expect(saved.chunks.map((c: { hash: string }) => c.hash)).toEqual(
			first.chunks.map((s) => s.hash)
		);
	});

	it('encodes every frame once: the video is its chunks joined as they are', async () => {
		for (const c of first.chunks) {
			expect(path.extname(c.file)).toBe('.mp4');
			const stream = probe(c.file, 'stream=codec_name,pix_fmt,nb_read_frames').streams[0];
			expect(stream).toMatchObject({
				codec_name: 'h264',
				pix_fmt: 'yuv420p',
				nb_read_frames: String(c.frames)
			});
		}
		// The same pictures, bit for bit, and the same encoded frames: a second encode would
		// change both (the join may only add parameter sets to a chunk's first packet).
		expect(sha1(rgb(first.file))).toBe(sha1(Buffer.concat(first.chunks.map((c) => rgb(c.file)))));
		const joined = packets(first.file);
		const own = first.chunks.flatMap((c) => packets(c.file).map((p, i) => (i ? p : null)));
		expect(joined.map((p, i) => (own[i] === null ? null : p))).toEqual(own);
		// Frames keep their place: one timestamp per frame, 1/30 s apart from 0.
		const times = probe(first.file, 'frame=pts_time').frames.map((f: { pts_time: string }) =>
			Number(f.pts_time)
		);
		expect(times).toHaveLength(120);
		times.forEach((t: number, i: number) => expect(t).toBeCloseTo(i / FPS, 6));
	});

	it('stores chunks whose frames show stills of the same program frames, also across segments', async () => {
		const sample = [0, 15, 29, 30, 36, 44, 45, 54, 59, 60, 84, 89, 90, 96, 119];
		const stills = await captureProgramFrames(await loadMotionProject(file), sample);
		// On a 1.5 s grid, chunks hold parts of two segments: 0–29 and 30–44, 45–59 and 60–89.
		// Another chunk length is another set of chunks: rendered in a copy, so the first render's chunks
		// stay in this cache.
		const acrossDir = path.join(dir, 'across');
		await fs.mkdir(acrossDir);
		for (const name of ['num.mp4', 'Label.svelte', 'program.vf.json'])
			await fs.copyFile(path.join(dir, name), path.join(acrossDir, name));
		const across = await renderProgramVideo(
			await loadMotionProject(path.join(acrossDir, 'program.vf.json')),
			{ output: path.join(acrossDir, 'across.mp4'), chunkSeconds: 1.5 }
		);
		expect(across.chunks.map((c) => [c.startFrame, c.frames, c.parts.length])).toEqual([
			[0, 40, 2],
			[40, 40, 2],
			[80, 40, 1]
		]);
		for (const r of [first, across]) {
			for (const c of r.chunks) {
				const raw = rgb(c.file);
				expect(raw.length).toBe(c.frames * FRAME);
				for (const f of sample.filter((f) => f >= c.startFrame && f < c.startFrame + c.frames)) {
					const still = rgb(stills.get(f)!);
					const frame = frameOf(raw, f - c.startFrame);
					expect(bitsOf(frame), `program frame ${f}`).toBe(bitsOf(still));
					expect(meanDiff(frame, still), `program frame ${f}`).toBeLessThan(1.5);
				}
			}
		}
	}, 150_000);

	it('gives the same frames whether pages take whole segments or share one', async () => {
		const loaded = await loadMotionProject(file);
		const decoded = (r: RenderedProgram) => ({
			chunks: r.chunks.map((s) => sha1(rgb(s.file))),
			video: sha1(rgb(r.file))
		});
		const want = decoded(first);
		// Four chunks: one page for all (1), two pages (2), pages sharing a chunk's frames (6, the
		// first render), and three pages sharing frames on purpose.
		const runs = [{ jobs: 1 }, { jobs: 2 }, { jobs: 3, schedule: 'frames' as const }];
		for (const run of runs) {
			const { jobs } = run;
			const again = await renderProgramVideo(loaded, {
				output: out(`jobs${jobs}.mp4`),
				fresh: true,
				...run
			});
			expect(again.chunks.every((s) => !s.cached)).toBe(true);
			expect(decoded(again), `--jobs ${jobs}`).toEqual(want);
		}
	}, 150_000);

	it('draws again only the chunk of an edited clip', async () => {
		// The baseline is drawn here, not taken from the first render: the segment files carry
		// the engine hash (the VisualFries sources), and an edit to them while the suite runs
		// would make every earlier intermediate stale and prune it (seen as a missing file).
		const base = await renderProgramVideo(await loadMotionProject(file), {
			output: out('base.mp4')
		});
		const before = await Promise.all(base.chunks.map((s) => fs.stat(s.file)));
		await fs.writeFile(file, programJson('TWO'));
		const edited = await renderProgramVideo(await loadMotionProject(file), {
			output: out('edited.mp4')
		});
		expect(edited.chunks.map((s) => s.cached)).toEqual([true, false, true, true]);
		expect(edited.chunks[1].hash).not.toBe(base.chunks[1].hash);
		for (const i of [0, 2, 3]) {
			expect(edited.chunks[i].file).toBe(base.chunks[i].file);
			expect((await fs.stat(edited.chunks[i].file)).mtimeMs).toBe(before[i].mtimeMs);
		}
		// The picture changed only where the label is.
		const a = rgb(base.file);
		const b = rgb(edited.file);
		const differ = [...Array(120).keys()].filter((f) => !frameOf(a, f).equals(frameOf(b, f)));
		expect(differ.length).toBeGreaterThan(0);
		expect(differ.every((f) => f >= 30 && f < 60)).toBe(true);
		// The sound does not depend on segments or the cache: the same encoded audio.
		expect(audioHash(edited.file)).toBe(audioHash(base.file));
		// The chunk it replaced is gone; the cache keeps what the render used.
		expect(existsSync(base.chunks[1].file)).toBe(false);
		const kept = (await fs.readdir(path.join(dir, '.visualfries', 'segments'))).filter((f) =>
			f.endsWith('.mp4')
		);
		expect(kept.sort()).toEqual(edited.chunks.map((s) => path.basename(s.file)).sort());
		await fs.writeFile(file, programJson('ONE'));
	}, 150_000);

	it('draws again only the chunk of a long segment that an edit changes', async () => {
		const longDir = path.join(dir, 'long');
		await fs.mkdir(longDir);
		for (const name of ['num.mp4', 'Label.svelte'])
			await fs.copyFile(path.join(dir, name), path.join(longDir, name));
		const project = path.join(longDir, 'long.vf.json');
		// One cut, one segment of 300 frames: in 4 s chunks, 0–99, 100–199 and 200–299. The label is on
		// screen in the second, but its page mounts it for every chunk; the shot's keys move the
		// picture in the third.
		const json = (label: string, at: number) =>
			JSON.stringify({
				size: [W, H],
				fps: FPS,
				chunkSeconds: 4,
				background: '#000000',
				footage: { num: { src: 'num.mp4' } },
				cuts: [{ id: 'a', source: 'num', in: 0, out: 10 }],
				shots: [
					{
						id: 'cam',
						shot: 'full',
						from: 0,
						until: 'end',
						keys: [
							{ at: 0, x: 0 },
							{ at, x: 0 },
							{ at: at + 0.5, x: 120, ease: 'power2.in' }
						]
					}
				],
				clips: [{ id: 'label', block: 'Label.svelte', from: 5, until: 6, props: { text: label } }]
			});
		const render = async (name: string, fresh = false) =>
			renderProgramVideo(await loadMotionProject(project), {
				output: path.join(longDir, name),
				jobs: 2,
				fresh
			});
		await fs.writeFile(project, json('ONE', 8.5));
		const base = await render('base.mp4');
		expect(
			base.chunks.map((s) => [s.id, s.parts.map((p) => p.segment), s.startFrame, s.frames])
		).toEqual([
			['chunk1', ['seg1'], 0, 100],
			['chunk2', ['seg1'], 100, 100],
			['chunk3', ['seg1'], 200, 100]
		]);
		// New props of a clip draw every chunk of its segment: a block runs on its segment's page
		// in chunks it is not on screen in too.
		await fs.writeFile(project, json('TWO', 8.5));
		const label = await render('label.mp4');
		expect(label.chunks.map((s) => s.cached)).toEqual([false, false, false]);
		await fs.writeFile(project, json('TWO', 9));
		const moved = await render('moved.mp4');
		expect(moved.chunks.map((s) => s.cached)).toEqual([true, true, false]);
		// Drawn from the cache, the video is the one a render from scratch gives.
		const fresh = await render('fresh.mp4', true);
		expect(fresh.chunks.every((s) => !s.cached)).toBe(true);
		expect(packets(moved.file)).toEqual(packets(fresh.file));
	}, 300_000);

	it('keeps an unused chunk written as a render starts, as file times lag the clock', async () => {
		const cacheDir = path.join(dir, '.visualfries', 'segments');
		const name = (c: string) => path.join(cacheDir, `${c.repeat(40)}-${c.repeat(12)}.mp4`);
		// Another render's fresh intermediate (its record not written yet), stamped by the coarse
		// kernel clock a few milliseconds before this render's start; and a stale one.
		await fs.writeFile(name('a'), 'x');
		await fs.writeFile(name('b'), 'x');
		await fs.utimes(name('b'), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
		const loaded = await loadMotionProject(file);
		// The render takes its start time synchronously, right after this.
		await fs.utimes(name('a'), new Date(Date.now() - 4), new Date(Date.now() - 4));
		await renderProgramVideo(loaded, { output: out('again.mp4') });
		expect(existsSync(name('a'))).toBe(true);
		expect(existsSync(name('b'))).toBe(false);
		await fs.rm(name('a'));
	}, 150_000);

	it('draws again the segment of a block whose imported helper changed', async () => {
		const tinted = `<script>
	import { useClip } from 'visualfries/motion';
	import { tint } from './color.js';
	useClip();
</script>

<div class="box" style="background: {tint}"></div>

<style>
	.box { position: absolute; left: 200px; top: 60px; width: 80px; height: 80px; }
</style>
`;
		await fs.writeFile(path.join(dir, 'Tinted.svelte'), tinted);
		await fs.writeFile(path.join(dir, 'color.js'), "export const tint = '#ff0000';\n");
		const json = programJson('ONE', [
			{ id: 'tint', block: 'Tinted.svelte', from: 2.2, until: 2.8 }
		]);
		await fs.writeFile(file, json);
		const red = await renderProgramVideo(await loadMotionProject(file), { output: out('red.mp4') });
		await fs.writeFile(path.join(dir, 'color.js'), "export const tint = '#0000ff';\n");
		const blue = await renderProgramVideo(await loadMotionProject(file), {
			output: out('blue.mp4')
		});
		// Only the third segment (frames 60–119, chunks 3 and 4) mounts the block.
		expect(blue.chunks.map((s) => s.cached)).toEqual([true, true, false, false]);
		expect(blue.chunks[2].hash).not.toBe(red.chunks[2].hash);
		const a = rgb(red.file);
		const b = rgb(blue.file);
		const px = (raw: Buffer, f: number) => [
			...frameOf(raw, f).subarray((100 * W + 240) * 3, (100 * W + 240) * 3 + 3)
		];
		expect(px(a, 70)[0]).toBeGreaterThan(200);
		expect(px(b, 70)[2]).toBeGreaterThan(200);
		await fs.writeFile(file, programJson('ONE'));
	}, 150_000);

	it('renders another format from the same project', async () => {
		const r = await renderProgramVideo(await loadMotionProject(file), {
			output: path.join(dir, 'out'),
			format: `${H}x${W}`
		});
		expect(path.basename(r.file)).toBe(`program.${H}x${W}.mp4`);
		expect(probe(r.file, 'stream=nb_read_frames,width,height').streams[0]).toMatchObject({
			nb_read_frames: '120',
			width: H,
			height: W
		});
	}, 150_000);

	it('fails at once when a page crashes, leaving no partial files', async () => {
		const crashDir = path.join(dir, 'crash');
		await fs.mkdir(crashDir);
		for (const name of ['num.mp4', 'Label.svelte', 'Crash.svelte'])
			await fs.copyFile(path.join(dir, name), path.join(crashDir, name));
		const crashFile = path.join(crashDir, 'program.vf.json');
		await fs.writeFile(
			crashFile,
			programJson('ONE', [{ id: 'crash', block: 'Crash.svelte', from: 0.2, until: 0.6 }])
		);
		const t0 = Date.now();
		const render = renderProgramVideo(await loadMotionProject(crashFile), {
			output: path.join(crashDir, 'out.mp4'),
			jobs: 2
		});
		await expect(render).rejects.toThrow(
			/Segment "seg1": the browser page crashed during frame|Segment "seg1", frame \d+: <div> has a CSS filter and holds a drawable <canvas>/
		);
		expect(Date.now() - t0).toBeLessThan(30_000);
		const left = await fs.readdir(path.join(crashDir, '.visualfries', 'segments'));
		expect(left.filter((f) => f.includes('.partial-'))).toEqual([]);
		expect(await fs.readdir(crashDir)).not.toContain('out.mp4');
	}, 150_000);

	it('removes partial files when interrupted, and those of a killed render on the next run', async () => {
		const runDir = path.join(dir, 'interrupt');
		await fs.mkdir(runDir);
		await fs.copyFile(path.join(dir, 'num.mp4'), path.join(runDir, 'num.mp4'));
		await fs.copyFile(path.join(dir, 'Label.svelte'), path.join(runDir, 'Label.svelte'));
		const project = path.join(runDir, 'program.vf.json');
		await fs.writeFile(project, programJson('ONE'));
		const segmentsDir = path.join(runDir, '.visualfries', 'segments');
		// A render killed outright (no chance to clean up) leaves its partial files behind.
		const dead = spawnSync('node', ['-e', 'process.stdout.write(String(process.pid))']);
		const deadPid = Number(String(dead.stdout));
		await fs.mkdir(segmentsDir, { recursive: true });
		const orphans = [
			path.join(segmentsDir, `${'0'.repeat(40)}-${'0'.repeat(12)}.partial-${deadPid}-seg1.mkv`),
			path.join(segmentsDir, `${'0'.repeat(40)}-${'0'.repeat(12)}.partial-${deadPid}-chunk1.mp4`),
			path.join(segmentsDir, `.concat-${deadPid}-1.txt`),
			path.join(runDir, `.out.partial-${deadPid}.mp4`)
		];
		for (const f of orphans) await fs.writeFile(f, 'x');
		// Interrupt the CLI while it draws the first segment.
		const cli = spawn(
			'node',
			[
				path.resolve('bin/visualfries.js'),
				'render',
				project,
				'--output',
				path.join(runDir, 'out.mp4')
			],
			{ stdio: 'ignore' }
		);
		const exited = new Promise<void>((resolve) => cli.on('exit', () => resolve()));
		const started = Date.now();
		const live = () =>
			fs
				.readdir(segmentsDir)
				.then((names) => names.filter((n) => n.includes(`.partial-${cli.pid}-`)));
		// What the loop saw: read again, a short segment may already be done and renamed.
		let seen: string[] = [];
		// The sound is mixed first: only a segment says that drawing began.
		const drawing = async () => (await live()).filter((n) => !isSoundPartial(n));
		while (!(seen = await drawing()).length && Date.now() - started < 60_000)
			await new Promise((r) => setTimeout(r, 50));
		expect(seen.length).toBeGreaterThan(0);
		for (const f of orphans) expect(existsSync(f), f).toBe(false);
		cli.kill('SIGINT');
		await exited;
		expect(await live()).toEqual([]);
		expect((await fs.readdir(runDir)).filter((n) => n.includes('.partial-'))).toEqual([]);
		expect(existsSync(path.join(runDir, 'out.mp4'))).toBe(false);
	}, 150_000);

	it('holds the true-peak ceiling in the delivered video, also where the encoder adds peaks', async () => {
		const loud = path.join(dir, 'loud');
		await fs.mkdir(loud, { recursive: true });
		let seed = 1;
		const frames = 3 * 48000;
		const bursts = new Float32Array(frames * 2);
		for (let n = 0; n < frames; n++) {
			seed = (seed * 1103515245 + 12345) >>> 0;
			bursts[2 * n] = bursts[2 * n + 1] =
				(seed / 2 ** 32 - 0.5) * 0.05 * (n % 48000 < 2000 ? 12 : 1);
		}
		await writeWav(path.join(loud, 'bursts.wav'), bursts);
		await fs.copyFile(path.join(dir, 'num.mp4'), path.join(loud, 'num.mp4'));
		const project = path.join(loud, 'loud.vf.json');
		await fs.writeFile(
			project,
			JSON.stringify({
				size: [W, H],
				fps: FPS,
				footage: { num: { src: 'num.mp4', audio: false } },
				cuts: [{ source: 'num', in: 0, out: 3 }],
				music: [{ src: 'bursts.wav' }]
			})
		);
		const r = await renderProgramVideo(await loadMotionProject(project), {
			output: path.join(loud, 'loud.mp4')
		});
		const measured = deliveredOf(r.file);
		expect(measured).toEqual(r.mix!.delivered);
		expect(measured.truePeak).toBeLessThanOrEqual(-1);
		expect(Math.abs(measured.lufs + 14)).toBeLessThanOrEqual(0.5);
		// The mix before encoding was limited further down to make room for the encoder.
		expect(r.mix!.ceiling).toBeLessThan(-1);
		expect(r.mix!.warnings).toEqual([]);
	}, 150_000);

	it('mixes before drawing: an unreadable sound fails the render with no picture drawn', async () => {
		const bad = path.join(dir, 'bad');
		await fs.mkdir(bad, { recursive: true });
		await fs.copyFile(path.join(dir, 'num.mp4'), path.join(bad, 'num.mp4'));
		// The footage's sound file is missing: decoding it fails, before any picture is drawn.
		await fs.writeFile(path.join(bad, 'Label.svelte'), LABEL);
		const project = path.join(bad, 'bad.vf.json');
		await fs.writeFile(
			project,
			JSON.stringify({
				size: [W, H],
				fps: FPS,
				footage: { num: { src: 'num.mp4', audio: 'gone.wav' } },
				cuts: [{ source: 'num', in: 0, out: 1 }],
				clips: [{ id: 'label', block: 'Label.svelte', from: 0, until: 1, props: { text: 'X' } }]
			})
		);
		await expect(
			renderProgramVideo(await loadMotionProject(project), { output: path.join(bad, 'bad.mp4') })
		).rejects.toThrow(/gone\.wav/);
		const segments = await fs.readdir(path.join(bad, '.visualfries', 'segments')).catch(() => []);
		expect(segments.filter((f) => f.endsWith('.mp4'))).toEqual([]);
		expect((await fs.readdir(bad)).filter((f) => f.includes('partial'))).toEqual([]);
	}, 150_000);

	it('removes stems of an earlier render when rendering again without them', async () => {
		expect(existsSync(out('a.speech.wav'))).toBe(true);
		const again = await renderProgramVideo(await loadMotionProject(file), { output: out('a.mp4') });
		expect(again.stems).toBeNull();
		for (const stem of ['speech', 'sfx', 'music'])
			expect(existsSync(out(`a.${stem}.wav`))).toBe(false);
	}, 150_000);

	it.each([
		['jpeg', 2],
		['yuv', 1]
	] as const)(
		'captures as %s on request: near the PNG frames, cached apart from them',
		async (capture, near) => {
			const project = await loadMotionProject(file);
			const png = await renderProgramVideo(project, { output: out('png.mp4') });
			const other = await renderProgramVideo(project, { output: out(`${capture}.mp4`), capture });
			// The capture format is part of the engine hash: nothing drawn as PNG is reused.
			expect(other.chunks.every((c) => !c.cached)).toBe(true);
			expect(other.frames).toBe(png.frames);
			const a = rgb(png.file);
			const b = rgb(other.file);
			expect(b.length).toBe(a.length);
			for (let i = 0; i < png.frames; i++) {
				expect(bitsOf(frameOf(b, i)), `frame ${i}`).toEqual(bitsOf(frameOf(a, i)));
				expect(meanDiff(frameOf(a, i), frameOf(b, i)), `frame ${i}`).toBeLessThan(near);
			}
			// The same kind of video as from PNG: limited-range BT.709, whatever the frames came as.
			const tags = (f: string) => {
				const { pix_fmt, color_range, color_space } = probe(
					f,
					'stream=pix_fmt,color_range,color_space'
				).streams[0];
				return { pix_fmt, color_range, color_space };
			};
			expect(tags(other.file)).toEqual(tags(png.file));
			expect(tags(other.file).pix_fmt).toBe('yuv420p');
			const again = await renderProgramVideo(project, { output: out(`${capture}.mp4`), capture });
			expect(again.chunks.every((c) => c.cached)).toBe(true);
			// Each format keeps its own record: this render left the PNG chunks in the cache.
			const back = await renderProgramVideo(project, { output: out('png.mp4') });
			expect(back.chunks.every((c) => c.cached)).toBe(true);
			await expect(
				renderProgramVideo(project, { output: out('webp.mp4'), capture: 'webp' as never })
			).rejects.toThrow(/--capture must be png, jpeg, raw or yuv/);
		},
		150_000
	);

	it('captures raw pixels on request: byte for byte the video PNG frames give', async () => {
		const project = await loadMotionProject(file);
		const png = await renderProgramVideo(project, { output: out('png.mp4'), fresh: true });
		const raw = await renderProgramVideo(project, {
			output: out('raw.mp4'),
			capture: 'raw',
			fresh: true
		});
		expect(raw.chunks.map((c) => c.hash)).toEqual(png.chunks.map((c) => c.hash));
		expect((await fs.readFile(raw.file)).equals(await fs.readFile(png.file))).toBe(true);
	}, 150_000);

	it('counts the program segments in `visualfries cache` and --clear drops them', async () => {
		const cache = (...args: string[]) =>
			JSON.parse(
				String(
					spawnSync('node', [path.resolve('bin/visualfries.js'), 'cache', file, ...args]).stdout
				)
			);
		const before = cache();
		expect(before.segments).toBeGreaterThan(0);
		expect(before.segmentsSize).toMatch(/GB$/);
		const cleared = cache('--clear');
		expect(cleared.removedSegments).toBe(before.segments);
		expect(existsSync(path.join(dir, '.visualfries', 'segments'))).toBe(false);
	});
});

describe.skipIf(!hasFfmpeg)('program speech placement', () => {
	let dir: string;
	beforeAll(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-program-speech-'));
	});
	afterAll(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	it('places every sample of the speech where the cut list puts it, also from source 0', async () => {
		// Clicks: one-sample impulses in a 48 kHz file, at known source samples.
		const RATE = 48000;
		const clicks = [4800, 33600, 52800, 91200, 120000];
		const pcm = Buffer.alloc(3 * RATE * 2);
		for (const c of clicks) pcm.writeInt16LE(20000, c * 2);
		ffmpeg(
			[
				'-f',
				's16le',
				'-ar',
				String(RATE),
				'-ac',
				'1',
				'-i',
				'pipe:0',
				path.join(dir, 'clicks.wav')
			],
			pcm
		);
		ffmpeg([
			'-f',
			'lavfi',
			'-i',
			`color=black:s=${W}x${H}:r=${FPS}:d=3`,
			'-pix_fmt',
			'yuv420p',
			path.join(dir, 'v.mp4')
		]);
		const file = path.join(dir, 'speech.vf.json');
		await fs.writeFile(
			file,
			JSON.stringify({
				size: [W, H],
				fps: FPS,
				footage: { v: { src: 'v.mp4', audio: 'clicks.wav' } },
				// Program 0–1 s: source 1–2 s; 1–2 s: source 0–1 s (starts at the very first sample).
				cuts: [
					{ source: 'v', in: 1, out: 2 },
					{ source: 'v', in: 0, out: 1 }
				]
			})
		);
		const { program } = await motionProgram(await loadMotionProject(file));
		expect(program.audio.speech[1]).toMatchObject({ at: 1, srcIn: 0, fadeIn: 0.005 });
		const left = async (p: typeof program) => {
			const mixed = await mixProgram(p, { dir, normalize: false });
			return mixed!.samples.filter((_, i) => i % 2 === 0);
		};
		const samples = await left(program);
		const peaks = [...samples.keys()].filter((i) => Math.abs(samples[i]) > 0.3);
		// Source 1.1 s and 1.9 s land at program 0.1 s and 0.9 s; source 0.1 s and 0.7 s at 1.1 s
		// and 1.7 s; the click at 2.5 s is outside both cuts.
		expect(peaks).toEqual([4800, 43200, 52800, 81600]);
		// A piece written before its file starts (older program files) keeps its samples in place.
		const early = {
			...program,
			audio: {
				...program.audio,
				speech: program.audio.speech.map((p, i) =>
					i === 1 ? { ...p, srcIn: -0.005, at: 0.995, dur: 1.005, fadeIn: 0.01 } : p
				)
			}
		};
		const s2 = await left(early);
		expect([...s2.keys()].filter((i) => Math.abs(s2[i]) > 0.3)).toEqual(peaks);
	});
});
