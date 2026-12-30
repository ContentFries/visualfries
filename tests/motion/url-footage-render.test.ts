// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { findChromium, loadMotionProject, probeProject } from '../../src/lib/motion/node.js';
import { renderProgramChunks, renderProgramVideo } from '../../src/lib/motion/program-render.js';

const hasChromium = !!findChromium();
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

const LABEL = `<script>
	// Words only: a clean-up checklist, the subject of this label. No block of that kind reads
	// the matte, so a chunk that shows it alone extracts none.
	import { useClip } from 'visualfries/motion';
	const clip = useClip();
</script>

<div style="position: absolute; left: 20px; top: 110px; font: 900 40px sans-serif; color: #ffee00">
	{clip.props.text}
</div>
`;

/** The first picture of its clip, held. */
const HELD = `<script>
	import { useClip } from 'visualfries/motion';
	const clip = useClip();
</script>
<img src={clip.picture('plate', { frame: 0 }).url} alt="" style="position:absolute;inset:0;width:50%" />
`;

/** Three minutes at about 3 Mbit/s: long and heavy enough that what a chunk reads is a small part. */
const SECONDS = 180;

function run(args: string[]): Buffer {
	const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { maxBuffer: 1 << 30 });
	if (r.status !== 0) throw new Error(String(r.stderr));
	return r.stdout;
}

/** Every frame of a video as packed RGB. */
const rgb = (file: string) => run(['-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);

/** Mean difference of two videos' values, 0–255; Infinity when they are not as long. */
function meanDiff(a: Buffer, b: Buffer): number {
	if (a.length !== b.length) return Infinity;
	let sum = 0;
	for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
	return sum / a.length;
}

/** Zero, but for a busy Mac's GPU, which draws a chunk a shade apart now and then. */
const SAME = process.platform === 'darwin' ? 4 : 1e-9;

describe.skipIf(!hasChromium || !hasFfmpeg)('footage from a URL', () => {
	let root: string;
	let server: http.Server;
	let base: string;
	/** Bytes the server sent since the last reset, and whether a request came without a range. */
	let sent = 0;
	let whole = false;
	/** The files asked for since the last reset. */
	const asked = new Set<string>();
	const local = () => path.join(root, 'local');

	/** The project; `sign` puts the footage behind URLs with that signature. */
	const project = (sign?: string) => {
		const at = (name: string) => (sign ? `${base}/${name}?signature=${sign}` : name);
		return JSON.stringify({
			size: [320, 180],
			fps: 30,
			chunkSeconds: 2,
			background: '#000000',
			footage: { talk: { src: at('talk.mp4'), matte: at('talk.matte.mp4'), audio: false } },
			// 18 s of three minutes: six from the fourth second, then twelve from the second minute.
			cuts: [
				{ id: 'a', source: 'talk', in: 4, out: 10 },
				{ id: 'b', source: 'talk', in: 120, out: 132, transition: { type: 'push', duration: 0.4 } }
			],
			shots: [
				{ id: 'wide', shot: 'full', from: 0, until: 7 },
				{ id: 'close', shot: 'punch', from: 7, until: 10, params: { headroom: 0.08 } },
				{ id: 'wide2', shot: 'full', from: 10, until: 13 },
				// The room dims behind the speaker: the matte is read frame by frame, not over the shot.
				{ id: 'room', shot: 'behind', from: 13, until: 15, params: { dim: 0.5 } },
				{ id: 'wide3', shot: 'full', from: 15, until: 'end' }
			],
			clips: [
				{ id: 'early', block: 'Label.svelte', from: 0.5, until: 1.5, props: { text: 'ZERO' } },
				{ id: 'label', block: 'Label.svelte', from: 6.5, until: 8.5, props: { text: 'ONE' } },
				// A piece of the speaker frozen at the clip's start, which the last chunk (16–18 s)
				// shows, more than the smoothing's two seconds from where it was taken.
				{
					id: 'piece',
					block: '@visualfries/subject',
					from: 12.5,
					until: 17.9,
					props: { region: { above: 0.4 }, hole: false },
					keys: [
						{ at: 12.5, x: 0 },
						{ at: 17.9, x: 120 }
					]
				}
			]
		});
	};

	beforeAll(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-url-'));
		await fs.mkdir(local());
		for (const name of ['worker', 'join']) await fs.mkdir(path.join(root, name));
		run([
			'-f',
			'lavfi',
			'-i',
			`testsrc2=s=320x180:r=30:d=${SECONDS}`,
			// Noise makes it weigh what a recording does, so byte counts mean something.
			'-vf',
			'noise=alls=25:allf=t',
			'-b:v',
			'3M',
			'-preset',
			'ultrafast',
			'-g',
			'30',
			'-pix_fmt',
			'yuv420p',
			path.join(local(), 'talk.mp4')
		]);
		// The matte: a head that drifts sideways.
		run([
			'-f',
			'lavfi',
			'-i',
			`color=black:s=320x180:r=30:d=${SECONDS}`,
			'-vf',
			"drawbox=x='110+20*sin(t)':y=40:w=80:h=140:color=white:t=fill",
			'-g',
			'30',
			'-pix_fmt',
			'yuv420p',
			path.join(local(), 'talk.matte.mp4')
		]);
		await fs.writeFile(path.join(local(), 'Label.svelte'), LABEL);
		await fs.writeFile(path.join(local(), 'program.vf.json'), project());

		// A file server that answers byte ranges, as a bucket does, and counts what it sends.
		server = http.createServer(async (req, res) => {
			const file = path.join(local(), new URL(req.url!, 'http://x').pathname);
			asked.add(path.basename(file));
			const { size } = await fs.stat(file);
			const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
			if (!range) whole = true;
			const start = range ? Number(range[1]) : 0;
			const end = range?.[2] ? Number(range[2]) : size - 1;
			res.writeHead(range ? 206 : 200, {
				'Accept-Ranges': 'bytes',
				'Content-Type': 'video/mp4',
				'Content-Length': end - start + 1,
				...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
			});
			if (req.method === 'HEAD') return res.end();
			// ffmpeg asks for "from here on" and hangs up when it has enough. Sent at the pace of a
			// network (8 MB/s): at full speed the system's socket buffers, tens of megabytes on
			// Linux, took far more than ffmpeg read.
			let n = 0;
			res.on('close', () => {
				if (process.env.VF_LOG) console.log('REQ', req.url, req.headers.range, n);
			});
			for await (const chunk of createReadStream(file, { start, end })) {
				if (res.destroyed) return;
				sent += chunk.length;
				n += chunk.length;
				res.write(chunk);
				await sleep(8);
			}
			res.end();
		});
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
		base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	}, 120_000);
	afterAll(async () => {
		server.closeAllConnections();
		server.close();
		await fs.rm(root, { recursive: true, force: true });
	});

	it('--chunks of footage files extracts only what its chunks show, and draws the same', async () => {
		/** The project in a folder of its own, with the footage as files. */
		const copy = async (name: string) => {
			const at = path.join(root, name);
			await fs.mkdir(at);
			// A chunk's hash holds the footage's modification time.
			for (const f of ['talk.mp4', 'talk.matte.mp4', 'Label.svelte'])
				await fs.cp(path.join(local(), f), path.join(at, f), { preserveTimestamps: true });
			await fs.writeFile(path.join(at, 'program.vf.json'), project());
			return loadMotionProject(path.join(at, 'program.vf.json'));
		};
		const plates = async (name: string) =>
			(await fs.readdir(path.join(root, name, '.visualfries'), { recursive: true })).filter((f) =>
				/\.jpe?g$/.test(f)
			).length;
		const all = await renderProgramChunks(await copy('files-all'), {});
		let most = 0;
		// Every chunk on a machine of its own, as a farm draws them.
		for (const { index } of all.chunks) {
			const name = `files-${index}`;
			const { chunks } = await renderProgramChunks(await copy(name), {
				chunks: String(index),
				capture: 'raw'
			});
			expect(chunks[0].hash).toBe(all.chunks[index].hash);
			// The same bytes, but for a busy Mac's GPU, which draws a chunk a shade apart now and then
			// (about 2 of 255 on average; a neighbouring frame of this footage is 9 apart).
			expect(
				meanDiff(rgb(chunks[0].file), rgb(all.chunks[index].file)),
				`chunk ${index}`
			).toBeLessThan(SAME);
			most = Math.max(most, await plates(name));
		}
		const whole = await plates('files-all');
		console.log(`one chunk of 9 extracted at most ${most} of ${whole} images`);
		expect(whole).toBeGreaterThan(0);
		expect(most).toBeLessThan(whole * 0.7);
	}, 300_000);

	it('--chunks asks the URL for the rest when a block reads beyond its chunks', async () => {
		const draw = async (name: string, chunks?: string) => {
			const at = path.join(root, name);
			await fs.mkdir(at);
			await fs.writeFile(path.join(at, 'Held.svelte'), HELD);
			const spec = JSON.parse(project('held'));
			spec.shots = [{ id: 'wide', shot: 'full', from: 0, until: 'end' }];
			spec.clips = [{ id: 'held', block: 'Held.svelte', from: 1, until: 17 }];
			await fs.writeFile(path.join(at, 'program.vf.json'), JSON.stringify(spec));
			const logs: string[] = [];
			const loaded = await loadMotionProject(path.join(at, 'program.vf.json'));
			const drawn = await renderProgramChunks(loaded, { chunks, onProgress: (m) => logs.push(m) });
			return { ...drawn, retries: logs.filter((m) => /Extracting all/.test(m)).length };
		};
		const all = await draw('held-all');
		const one = await draw('held-one', '6');
		expect([all.retries, one.retries]).toEqual([0, 1]);
		expect(one.chunks[0].hash).toBe(all.chunks[6].hash);
		expect(meanDiff(rgb(one.chunks[0].file), rgb(all.chunks[6].file))).toBeLessThan(SAME);
	}, 300_000);

	it('--chunks reads only what its chunks show, and the join draws the frames of the files', async () => {
		const files = await renderProgramVideo(
			await loadMotionProject(path.join(local(), 'program.vf.json')),
			{ output: path.join(local(), 'out') }
		);
		// The probes are made where the video is a file and sent with the project.
		const probes = await probeProject(path.join(local(), 'program.vf.json'), true);
		expect(probes.probes.talk.src).toMatchObject({ frames: SECONDS * 30, seekable: true });

		/** The project on a machine that has the footage only behind links signed for it. */
		const machine = async (name: string) => {
			await fs.writeFile(path.join(root, name, 'Label.svelte'), LABEL);
			await fs.copyFile(probes.file, path.join(root, name, 'program.probe.json'));
			await fs.writeFile(path.join(root, name, 'program.vf.json'), project(name));
			return loadMotionProject(path.join(root, name, 'program.vf.json'));
		};
		const segments = (name: string) => path.join(root, name, '.visualfries', 'segments');

		// With the probes such a machine probes nothing: it has no ffprobe.
		const ffprobe = process.env.FFPROBE_PATH;
		process.env.FFPROBE_PATH = path.join(root, 'no-ffprobe');
		try {
			// Two chunks of nine: the push between the cuts, the close shot and the label.
			const worker = await machine('worker');
			[sent, whole] = [0, false];
			const drawn = await renderProgramChunks(worker, { chunks: '3-4' });
			expect(drawn.chunks.map((c) => [c.index, c.cached])).toEqual([
				[3, false],
				[4, false]
			]);
			const size = async (name: string) => (await fs.stat(path.join(local(), name))).size;
			const total = (await size('talk.mp4')) + (await size('talk.matte.mp4'));
			console.log(`two chunks of 9 read ${sent} of ${total} bytes`);
			expect(whole).toBe(false);
			expect(sent).toBeLessThan(total * 0.25);

			// The first chunk shows the speaker full frame under a label: it reads no matte.
			asked.clear();
			const first = await renderProgramChunks(worker, { chunks: '0' });
			expect([...asked]).toEqual(['talk.mp4']);

			// The dimmed room, and the last chunk, which shows the piece frozen 3.5 s before it:
			// that frame is read too.
			const late = await renderProgramChunks(worker, { chunks: '6-8' });
			expect(late.chunks.map((c) => [c.index, c.cached])).toEqual([
				[6, false],
				[7, false],
				[8, false]
			]);
			expect(asked.has('talk.matte.mp4')).toBe(true);

			// The machine that joins has its own links: it finds the chunks under the same names,
			// draws the rest, and the video shows the frames a render of the files shows.
			const join = await machine('join');
			await fs.mkdir(segments('join'), { recursive: true });
			for (const c of [...first.chunks, ...drawn.chunks, ...late.chunks])
				await fs.copyFile(c.file, path.join(segments('join'), path.basename(c.file)));
			const joined = await renderProgramVideo(join, { output: path.join(root, 'join', 'out') });
			expect(joined.chunks.map((c) => c.cached)).toEqual(
				joined.chunks.map((_, i) => [0, 3, 4, 6, 7, 8].includes(i))
			);
			expect(meanDiff(rgb(joined.file), rgb(files.file))).toBeLessThan(SAME);
		} finally {
			if (ffprobe === undefined) delete process.env.FFPROBE_PATH;
			else process.env.FFPROBE_PATH = ffprobe;
		}
	}, 300_000);
});
