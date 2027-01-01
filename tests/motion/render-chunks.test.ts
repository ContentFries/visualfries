// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findChromium, loadMotionProject } from '../../src/lib/motion/node.js';
import {
	renderProgramChunks,
	renderProgramSound,
	renderProgramVideo
} from '../../src/lib/motion/program-render.js';

const hasChromium = !!findChromium();
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

const FILES = ['num.mp4', 'Label.svelte', 'program.vf.json'];

const LABEL = `<script>
	import { useClip } from 'visualfries/motion';
	const clip = useClip();
</script>

<div style="position: absolute; left: 20px; top: 110px; font: 900 40px sans-serif; color: #ffee00">
	{clip.props.text}
</div>
`;

/** Every frame of a video as packed RGB. */
function rgb(file: string): Buffer {
	const r = spawnSync(
		'ffmpeg',
		['-loglevel', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
		{ maxBuffer: 1 << 30 }
	);
	if (r.status !== 0) throw new Error(String(r.stderr));
	return r.stdout;
}

const names = (chunks: { file: string }[]) => chunks.map((c) => path.basename(c.file));

describe.skipIf(!hasChromium || !hasFfmpeg)('render --chunks', () => {
	let root: string;
	/** The project as one machine has it: a folder of its own, files with the same times. */
	const machine = (name: string) => path.join(root, name);
	const project = async (name: string) =>
		loadMotionProject(path.join(machine(name), 'program.vf.json'));
	const cache = (name: string) => path.join(machine(name), '.visualfries', 'segments');
	const cached = async (name: string) =>
		(await fs.readdir(cache(name).replace(/\/$/, ''))).filter((n) => n.endsWith('.mp4')).sort();

	beforeAll(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-render-chunks-'));
		await fs.mkdir(machine('plan'));
		const made = spawnSync('ffmpeg', [
			'-loglevel',
			'error',
			'-f',
			'lavfi',
			'-i',
			'testsrc2=s=320x180:r=30:d=5',
			'-f',
			'lavfi',
			'-i',
			'sine=frequency=440:sample_rate=48000:duration=5',
			'-g',
			'30',
			'-pix_fmt',
			'yuv420p',
			'-c:a',
			'aac',
			'-shortest',
			path.join(machine('plan'), 'num.mp4')
		]);
		if (made.status !== 0) throw new Error(String(made.stderr));
		await fs.writeFile(path.join(machine('plan'), 'Label.svelte'), LABEL);
		// Four chunks of 30 frames; a hard cut at 60 and the label across chunks two and three.
		await fs.writeFile(
			path.join(machine('plan'), 'program.vf.json'),
			JSON.stringify({
				size: [320, 180],
				fps: 30,
				chunkSeconds: 1,
				background: '#000000',
				footage: { num: { src: 'num.mp4' } },
				cuts: [
					{ id: 'a', source: 'num', in: 0.5, out: 2.5 },
					{ id: 'b', source: 'num', in: 3, out: 5 }
				],
				clips: [
					{ id: 'label', block: 'Label.svelte', from: 1.2, until: 2.8, props: { text: 'ONE' } }
				]
			})
		);
		// Footage is hashed by size and modification time: every machine gets the same files with
		// the same time, set in whole seconds (a copy may drop the fraction a file system keeps).
		const time = new Date('2026-01-01T00:00:00Z');
		for (const name of ['plan', 'one', 'two', 'join']) {
			await fs.mkdir(machine(name), { recursive: true });
			for (const f of FILES) {
				if (name !== 'plan')
					await fs.copyFile(path.join(machine('plan'), f), path.join(machine(name), f));
				await fs.utimes(path.join(machine(name), f), time, time);
			}
		}
	}, 60_000);
	afterAll(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	it('--dry-run names every chunk and its file, and draws nothing', async () => {
		const plan = await renderProgramChunks(await project('plan'), { dryRun: true });
		expect(plan).toMatchObject({
			format: '320x180',
			fps: 30,
			frames: 120,
			chunkCount: 4,
			segments: cache('plan'),
			mode: 'dry-run'
		});
		expect(plan.chunks.map((c) => [c.index, c.id, c.startFrame, c.frames, c.cached])).toEqual([
			[0, 'chunk1', 0, 30, false],
			[1, 'chunk2', 30, 30, false],
			[2, 'chunk3', 60, 30, false],
			[3, 'chunk4', 90, 30, false]
		]);
		for (const c of plan.chunks) expect(path.dirname(c.file)).toBe(cache('plan'));
		const part = await renderProgramChunks(await project('plan'), { dryRun: true, chunks: '2' });
		expect(part.chunkCount).toBe(4);
		expect(names(part.chunks)).toEqual([names(plan.chunks)[2]]);
		// No chunk, no resolved program: only what loading the project keeps (the footage's probe).
		expect(await fs.readdir(path.join(machine('plan'), '.visualfries'))).toEqual(['probe']);
	}, 60_000);

	it('refuses the flags of the joined video', () => {
		const cli = (...args: string[]) =>
			spawnSync('node', [
				path.resolve('bin/visualfries.js'),
				'render',
				path.join(machine('plan'), 'program.vf.json'),
				...args
			]);
		for (const args of [
			['--chunks', '0', '--output', 'out'],
			['--dry-run', '--stems']
		]) {
			const run = cli(...args);
			expect(run.status).not.toBe(0);
			expect(String(run.stderr)).toMatch(/belongs to the render that joins the video/);
		}
		const inserts = cli('--export', 'inserts', '--output', 'out', '--progress');
		expect(inserts.status).not.toBe(0);
		expect(String(inserts.stderr)).toMatch(/--progress counts the frames of the program video/);
	});

	it('refuses chunks the program does not have', async () => {
		await expect(renderProgramChunks(await project('plan'), { chunks: '2-4' })).rejects.toThrow(
			/--chunks 2-4: the program has 4 chunks \(0–3\)/
		);
		expect(await cached('plan')).toEqual([]);
	}, 60_000);

	it('draws only the chunks asked for, under the names every machine gives them', async () => {
		const plan = await renderProgramChunks(await project('plan'), { dryRun: true });
		const seen: string[] = [];
		const onFrames = (drawn: number, total: number) => seen.push(`${drawn}/${total}`);
		const one = await renderProgramChunks(await project('one'), { chunks: '0-1', onFrames });
		const two = await renderProgramChunks(await project('two'), { chunks: '2-3', jobs: 1 });

		expect(one.chunkCount).toBe(4);
		expect(one.chunks.map((c) => [c.index, c.cached])).toEqual([
			[0, false],
			[1, false]
		]);
		expect(two.chunks.map((c) => c.index)).toEqual([2, 3]);
		// The same names in another folder: nothing of the machine or the run is in a key.
		expect([...names(one.chunks), ...names(two.chunks)]).toEqual(names(plan.chunks));
		expect(await cached('one')).toEqual(names(one.chunks).sort());
		expect(await cached('two')).toEqual(names(two.chunks).sort());
		// No sound, no join, no record of a render: only the chunk files.
		expect(await fs.readdir(cache('one'))).toEqual(await cached('one'));
		expect((await fs.readdir(machine('one'))).sort()).toEqual([...FILES, '.visualfries'].sort());

		// Every frame is told as it is drawn, out of the frames asked for.
		expect(seen).toEqual(Array.from({ length: 61 }, (_, i) => `${i}/60`));

		// Asked again, a chunk in the cache is not drawn again.
		const before = await fs.stat(one.chunks[1].file);
		seen.length = 0;
		const again = await renderProgramChunks(await project('one'), { chunks: '1', onFrames });
		expect(seen).toEqual(['30/30']);
		expect(again).toMatchObject({ mode: 'cached', chunks: [{ index: 1, cached: true }] });
		expect((await fs.stat(one.chunks[1].file)).mtimeMs).toBe(before.mtimeMs);
	}, 150_000);

	it('a plain render with every chunk file only mixes the sound and joins', async () => {
		await fs.mkdir(cache('join'), { recursive: true });
		for (const name of ['one', 'two'])
			for (const f of await cached(name))
				await fs.copyFile(path.join(cache(name), f), path.join(cache('join'), f));
		// Mixed ahead, as this machine can while the others draw.
		const sound = await renderProgramSound(await project('join'));
		const before = await fs.stat(sound.file!);
		// The sound of an earlier version of the program: the render removes it.
		const old = path.join(cache('join'), `sound-${'0'.repeat(40)}-${'0'.repeat(12)}.m4a`);
		await fs.writeFile(old, '');
		await fs.utimes(old, new Date(0), new Date(0));
		const lines: string[] = [];
		const joined = await renderProgramVideo(await project('join'), {
			output: path.join(machine('join'), 'out'),
			onProgress: (line) => lines.push(line)
		});
		expect(lines[0]).toMatch(/^mix cached: /);
		expect(joined.mix).toEqual(sound.mix);
		expect((await fs.stat(sound.file!)).mtimeMs).toBe(before.mtimeMs);
		expect(existsSync(old)).toBe(false);
		expect(joined.mode).toBe('cached');
		expect(joined.chunks.map((c) => c.cached)).toEqual([true, true, true, true]);
		expect(joined.audio).toBe('mixed');
		expect(existsSync(joined.file)).toBe(true);

		// The video one machine renders alone shows the same frames.
		const alone = await renderProgramVideo(await project('plan'), {
			output: path.join(machine('plan'), 'out')
		});
		expect(alone.chunks.every((c) => !c.cached)).toBe(true);
		expect(names(alone.chunks)).toEqual(names(joined.chunks));
		const frames = rgb(joined.file);
		expect(frames.length).toBe(120 * 320 * 180 * 3);
		expect(frames.equals(rgb(alone.file))).toBe(true);
	}, 150_000);

	it('keeps its sound when another render in the folder prunes it meanwhile', async () => {
		const { file } = await renderProgramSound(await project('join'));
		// A mix killed while it wrote its levels is no record of a render: pruning goes on.
		const torn = path.join(
			cache('join'),
			`sound-${'0'.repeat(40)}-${'0'.repeat(12)}.partial-${process.pid}-${'0'.repeat(36)}.json`
		);
		await fs.writeFile(torn, '{');
		const old = path.join(cache('join'), `sound-${'1'.repeat(40)}-${'0'.repeat(12)}.m4a`);
		await fs.writeFile(old, '');
		await fs.utimes(old, new Date(0), new Date(0));
		const out = path.join(machine('join'), 'pruned');
		const lines: string[] = [];
		const joined = await renderProgramVideo(await project('join'), {
			output: out,
			// Once before the sound is copied, so it is mixed again, and once while the chunks are
			// reported, before anything is joined.
			onProgress: (line) => {
				lines.push(line);
				if (line.startsWith('mix cached') || line.includes('frames'))
					rmSync(file!, { force: true });
			}
		});
		expect(lines.filter((l) => l.startsWith('mix ')).map((l) => l.slice(0, 6))).toEqual([
			'mix ca',
			'mix in'
		]);
		expect(existsSync(file!)).toBe(false);
		expect(joined.audio).toBe('mixed');
		const heard = spawnSync('ffprobe', [
			...['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name'],
			...['-of', 'csv=p=0', joined.file]
		]);
		expect(String(heard.stdout).trim()).toBe('aac');
		expect(existsSync(old)).toBe(false);
		// Nothing of the render's own is left beside the video.
		expect((await fs.readdir(out)).filter((n) => n.includes('partial'))).toEqual([]);
	}, 150_000);
});
