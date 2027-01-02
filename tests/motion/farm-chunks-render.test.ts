// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findChromium, loadMotionProject } from '../../src/lib/motion/node.js';
import { renderProgramChunks, renderProgramVideo } from '../../src/lib/motion/program-render.js';

const hasChromium = !!findChromium();
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

function run(args: string[]): Buffer {
	const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { maxBuffer: 1 << 30 });
	if (r.status !== 0) throw new Error(String(r.stderr));
	return r.stdout;
}
const rgb = (file: string) => run(['-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);

function meanDiff(a: Buffer, b: Buffer): number {
	if (a.length !== b.length) return Infinity;
	let sum = 0;
	for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
	return sum / a.length;
}
/** Zero, but for a busy Mac's GPU, which draws a chunk a shade apart now and then. */
const SAME = process.platform === 'darwin' ? 4 : 1e-9;

/** The picture at the clip's first frame, as a freeze frame holds it. */
const FROZEN = `<script>
	import { useClip } from 'visualfries/motion';
	const clip = useClip();
</script>
<img src={clip.picture('plate', { frame: 0 }).url} alt="" style="position:absolute;inset:0;width:50%" />
`;
/** The picture of five seconds ago: further back than the footage's margin (2 s). */
const DELAYED = `<script>
	import { Footage } from 'visualfries/motion';
</script>
<div style="position:absolute;left:0;top:0;width:80px;height:45px">
	<Footage name="talk" offset={-5} />
</div>
`;
/** A mark at the speaker, smoothed over more seconds than the margin: also read at setup. */
const SMOOTHED = `<script>
	import { useClip } from 'visualfries/motion';
	const clip = useClip();
	const box = $derived(clip.subject('talk', clip.frame, 6));
</script>
<div style="position:absolute;top:0;width:12px;height:90px;background:#f0f" style:left="{(box?.x ?? 0) * 160}px"></div>
`;
/** The same mark, still, from what the block waits for before its first frame. */
const WAITING = `<script>
	import { useClip, useReady } from 'visualfries/motion';
	const clip = useClip();
	let x = $state(0);
	useReady((async () => { x = clip.subject('talk', 0, 6).x; })());
</script>
<div style="position:absolute;top:0;width:12px;height:90px;background:#f0f" style:left="{x * 160}px"></div>
`;
/** The speaker of ten seconds later, cut out: of another cut, which is shown without its matte. */
const AHEAD = `<script>
	import { Footage } from 'visualfries/motion';
</script>
<div style="position:absolute;left:0;top:0;width:80px;height:45px">
	<Footage name="talk" layer="subject" offset={10} />
</div>
`;
/** Red when the footage is extracted from its first frame on, blue otherwise. */
const FIRST = `<script>
	import { useClip } from 'visualfries/motion';
	const { talk } = useClip().footage;
	const { first } = talk;
</script>
<div style="position:absolute;inset:0" style:background={first === 0 ? '#f00' : '#00f'}></div>
`;
/** The same question, asked only while the frame is painted. */
const PAINTED = `<script>
	import { useClip, useFrame } from 'visualfries/motion';
	const clip = useClip();
	let el;
	useFrame(() => {
		requestAnimationFrame(() => {
			el.style.background = clip.footage.talk.first === 0 ? '#f00' : '#00f';
		});
	});
</script>
<div bind:this={el} style="position:absolute;inset:0"></div>
`;
/** The same in a browser without HTML-in-Canvas, where a screenshot takes the frame. */
const PAINTED_DOM = `<script module>
	delete CanvasRenderingContext2D.prototype.drawElementImage;
</script>
${PAINTED}`;
/** The picture of ten seconds later, or magenta when it cannot be had. */
const CAUGHT = `<script>
	import { useClip, useFrame } from 'visualfries/motion';
	const clip = useClip();
	let canvas;
	useFrame(async () => {
		const ctx = canvas.getContext('2d');
		try {
			const { image } = await clip.picture('plate', { offset: 10 });
			ctx.drawImage(image, 0, 0, 80, 45);
		} catch {
			ctx.fillStyle = '#f0f';
			ctx.fillRect(0, 0, 80, 45);
		}
	});
</script>
<canvas bind:this={canvas} width="80" height="45" style="position:absolute;left:0;top:0"></canvas>
`;

/**
 * A farm draws each chunk on a machine of its own, from footage files it extracts only in part:
 * every such chunk must be the one a render of the whole program draws.
 */
describe.skipIf(!hasChromium || !hasFfmpeg)('render --chunks of footage files', () => {
	let root: string;

	beforeAll(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-farm-'));
		run([
			...['-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=26'],
			...['-g', '10', '-pix_fmt', 'yuv420p', path.join(root, 'talk.mp4')]
		]);
		// The speaker stands right of the centre: a portrait format crops there.
		run([
			...['-f', 'lavfi', '-i', 'color=black:s=160x90:r=10:d=26'],
			...['-vf', 'drawbox=x=110:y=20:w=36:h=70:color=white:t=fill'],
			...['-g', '10', '-pix_fmt', 'yuv420p', path.join(root, 'talk.matte.mp4')]
		]);
		// The speaker walks across the frame.
		run([
			...['-f', 'lavfi', '-i', 'color=black:s=160x90:r=10:d=26'],
			...['-f', 'lavfi', '-i', 'color=white:s=30x70:r=10:d=26'],
			...['-filter_complex', "overlay=x='t*5':y=20"],
			...['-g', '10', '-pix_fmt', 'yuv420p', path.join(root, 'walk.matte.mp4')]
		]);
	});

	afterAll(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	/** A machine: the project in a folder of its own, with files of the same time. */
	async function machine(name: string, clips: object[] = [], over: object = {}) {
		const dir = path.join(root, name);
		await fs.mkdir(dir);
		for (const f of ['talk.mp4', 'talk.matte.mp4', 'walk.matte.mp4'])
			await fs.cp(path.join(root, f), path.join(dir, f), { preserveTimestamps: true });
		await fs.writeFile(path.join(dir, 'Frozen.svelte'), FROZEN);
		await fs.writeFile(path.join(dir, 'Delayed.svelte'), DELAYED);
		await fs.writeFile(path.join(dir, 'Smoothed.svelte'), SMOOTHED);
		await fs.writeFile(
			path.join(dir, 'Unguarded.svelte'),
			SMOOTHED.replace('box?.x ?? 0', 'box.x')
		);
		await fs.writeFile(path.join(dir, 'Waiting.svelte'), WAITING);
		await fs.writeFile(path.join(dir, 'Ahead.svelte'), AHEAD);
		await fs.writeFile(path.join(dir, 'First.svelte'), FIRST);
		await fs.writeFile(path.join(dir, 'Painted.svelte'), PAINTED);
		await fs.writeFile(path.join(dir, 'PaintedDom.svelte'), PAINTED_DOM);
		await fs.writeFile(path.join(dir, 'Caught.svelte'), CAUGHT);
		await fs.writeFile(
			path.join(dir, 'p.vf.json'),
			JSON.stringify({
				size: [160, 90],
				fps: 10,
				chunkSeconds: 4,
				background: '#000000',
				formats: { tall: { size: [90, 160] } },
				footage: { talk: { src: 'talk.mp4', matte: 'talk.matte.mp4', audio: false } },
				cuts: [{ source: 'talk', in: 2, out: 26 }],
				shots: [{ id: 'wide', shot: 'full', from: 0, until: 'end' }],
				clips,
				...over
			})
		);
		return loadMotionProject(path.join(dir, 'p.vf.json'));
	}
	const extracted = async (name: string) =>
		(await fs.readdir(path.join(root, name, '.visualfries', 'footage'))).sort();

	it('crops another format on the speaker, as a render of the whole does', async () => {
		const format = '90x160';
		const all = await renderProgramChunks(await machine('tall-all'), { format });
		const one = await renderProgramChunks(await machine('tall-one'), { format, chunks: '3' });
		expect(one.chunks[0].hash).toBe(all.chunks[3].hash);
		expect(meanDiff(rgb(one.chunks[0].file), rgb(all.chunks[3].file))).toBeLessThan(SAME);
	}, 120_000);

	it.each([
		['a frame of the clip long gone', 'Frozen.svelte'],
		['an offset beyond the margin', 'Delayed.svelte']
	])(
		'draws %s, from the whole footage when it must',
		async (_, block) => {
			const clips = [{ id: 'held', block, from: 5, until: 23 }];
			const name = path.basename(block, '.svelte');
			const all = await renderProgramChunks(await machine(`${name}-all`, clips), {});
			const told: string[] = [];
			const some = await renderProgramChunks(await machine(`${name}-some`, clips), {
				chunks: '0-4',
				jobs: 1,
				capture: 'raw',
				onProgress: (m) => told.push(m)
			});
			for (const c of some.chunks) {
				expect(c.hash).toBe(all.chunks[c.index].hash);
				expect(meanDiff(rgb(c.file), rgb(all.chunks[c.index].file))).toBeLessThan(SAME);
			}
			const last = await renderProgramChunks(await machine(`${name}-last`, clips), {
				chunks: '4',
				onProgress: (m) => told.push(m)
			});
			expect(meanDiff(rgb(last.chunks[0].file), rgb(all.chunks[4].file))).toBeLessThan(SAME);
			expect(told.filter((m) => /was not extracted.*Extracting all/.test(m))).toHaveLength(1);
		},
		120_000
	);

	const walk = { talk: { src: 'talk.mp4', matte: 'walk.matte.mp4', audio: false } };

	it.each([
		{
			what: 'a subject smoothed over more than the margin',
			clip: { id: 'mark', block: 'Smoothed.svelte', from: 5, until: 23 },
			over: { footage: walk },
			chunks: '1',
			told: /Footage frame \d+ was not extracted for these chunks/
		},
		{
			what: 'a cut-out of a cut shown without its matte',
			clip: { id: 'ahead', block: 'Ahead.svelte', from: 0, until: 4 },
			over: {
				footage: walk,
				cuts: [
					{ id: 'a', source: 'talk', in: 2, out: 6 },
					{ id: 'b', source: 'talk', in: 12, out: 16 }
				]
			},
			chunks: '0-1',
			told: /was not extracted with its matte for these chunks/
		},
		{
			what: 'a block that asks what was extracted',
			clip: { id: 'first', block: 'First.svelte', from: 0, until: 24 },
			over: { cuts: [{ source: 'talk', in: 0, out: 24 }] },
			chunks: '2',
			told: /Footage field "first" does not tell the whole program's for these chunks/
		},
		{
			// On screen for the chunk's last frame alone: no later frame can report the read.
			what: 'a block that asks it while the last frame is painted',
			clip: { id: 'painted', block: 'Painted.svelte', from: 11.9, until: 12 },
			over: { cuts: [{ source: 'talk', in: 0, out: 24 }] },
			chunks: '2',
			told: /Footage field "first" does not tell the whole program's for these chunks/
		},
		{
			what: 'the same in a browser that takes screenshots',
			clip: { id: 'painted-dom', block: 'PaintedDom.svelte', from: 11.9, until: 12 },
			over: { cuts: [{ source: 'talk', in: 0, out: 24 }] },
			chunks: '2',
			told: /Footage field "first" does not tell the whole program's for these chunks/
		},
		{
			what: 'a block that catches the error of a picture',
			clip: { id: 'caught', block: 'Caught.svelte', from: 0, until: 12 },
			over: {},
			chunks: '0',
			told: /Footage frame \d+ was not extracted for these chunks/
		}
	])(
		'draws $what as a render of the whole does',
		async ({ clip, over, chunks, told }) => {
			const all = await renderProgramChunks(await machine(`${clip.id}-all`, [clip], over), {});
			const logs: string[] = [];
			const some = await renderProgramChunks(await machine(`${clip.id}-some`, [clip], over), {
				chunks,
				onProgress: (m) => logs.push(m)
			});
			for (const c of some.chunks) {
				expect(c.hash).toBe(all.chunks[c.index].hash);
				expect(meanDiff(rgb(c.file), rgb(all.chunks[c.index].file))).toBeLessThan(SAME);
			}
			expect(logs.filter((m) => /Extracting all/.test(m))).toEqual([expect.stringMatching(told)]);
		},
		120_000
	);

	it.each([
		['extracts nothing more for a clip not on screen that reads the subject', 'Smoothed.svelte', 0],
		['extracts nothing more for a clip not on screen that asks what was', 'First.svelte', 0],
		['extracts all for a clip not on screen that fails without the subject', 'Unguarded.svelte', 1],
		['extracts all for a clip not on screen that waits for the subject', 'Waiting.svelte', 1]
	])(
		'%s',
		async (_, block, retries) => {
			const clips = [{ id: 'later', block, from: 20, until: 23 }];
			const logs: string[] = [];
			const name = `later-${path.basename(block, '.svelte')}`;
			await renderProgramChunks(await machine(name, clips, { footage: walk }), {
				chunks: '0',
				onProgress: (m) => logs.push(m)
			});
			expect(logs.filter((m) => /Extracting all/.test(m))).toHaveLength(retries);
			// The whole program shows 240 frames in one range.
			const folder = path.join(root, name, '.visualfries', 'footage');
			const plates = (await extracted(name)).map((dir) => path.join(folder, dir, 'plate'));
			const counts = await Promise.all(plates.map(async (dir) => (await fs.readdir(dir)).length));
			expect(Math.max(...counts) >= 240).toBe(retries > 0);
		},
		120_000
	);

	it('uses the footage a whole render extracted instead of extracting its part again', async () => {
		const loaded = await machine('mac');
		await renderProgramChunks(loaded, {});
		const before = await extracted('mac');
		await renderProgramChunks(loaded, { chunks: '2', fresh: true });
		expect(await extracted('mac')).toEqual(before);
	}, 120_000);

	it('plans, draws and joins chunks captured as yuv when each step names it', async () => {
		const loaded = await machine('yuv');
		const capture = 'yuv';
		const plan = await renderProgramChunks(loaded, { capture, dryRun: true });
		const drawn = await renderProgramChunks(loaded, { capture, chunks: '0-1' });
		expect(drawn.chunks.map((c) => c.file)).toEqual(plan.chunks.slice(0, 2).map((c) => c.file));
		const output = path.join(loaded.dir, 'yuv.mp4');
		const joined = await renderProgramVideo(loaded, { capture, output });
		expect(joined.chunks.map((c) => c.cached)).toEqual(plan.chunks.map((_, i) => i < 2));
		expect(joined.frames).toBe(plan.frames);
		// A step that does not name it looks for other chunks.
		const png = await renderProgramChunks(loaded, { dryRun: true });
		expect(png.chunks.some((c) => c.cached)).toBe(false);
	}, 120_000);

	it.each(['raw', 'yuv'] as const)(
		'refuses to capture as %s where the browser takes screenshots',
		async (capture) => {
			const clips = [{ id: 'dom', block: 'PaintedDom.svelte', from: 0, until: 4 }];
			await expect(
				renderProgramChunks(await machine(`dom-${capture}`, clips), { capture, chunks: '0' })
			).rejects.toThrow(`${capture} capture needs html-in-canvas; use --capture png.`);
		},
		120_000
	);
});
