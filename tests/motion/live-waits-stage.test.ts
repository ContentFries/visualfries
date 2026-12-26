// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Browser, Page } from 'playwright';
import type { ProgramPlayer } from '../../src/lib/motion/live-player.js';
import { findChromium, loadMotionProject } from '../../src/lib/motion/node.js';
import { writeLivePreview } from '../../src/lib/motion/live-node.js';

// The live player in a browser, its proxies from a server as slow as a bad link: playback waits
// for footage that is not there, never shows the source before it, and a fast link never waits.

// Chrome where it is installed: the plain Chromium beside it on CI plays no H.264 and AAC.
const CHROME = '/usr/bin/google-chrome';
const chrome = existsSync(CHROME) ? CHROME : findChromium();
const hasChromium = !!chrome;
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

const W = 320;
const H = 180;
/** Each source is one colour, under noise that gives the proxy a bitrate to throttle. */
const SOURCES = { talk: '0xc01010', broll: '0x10a010', city: '0x1010c0' };
type Source = keyof typeof SOURCES;

type Cut = { source: Source; in: number; out: number; transition?: object };

/** Program seconds a source is on screen; talk has a jump cut at 1.6. */
const CUTS: Cut[] = [
	{ source: 'talk', in: 1, out: 2.6 },
	{ source: 'talk', in: 4, out: 5.4 },
	{ source: 'broll', in: 8, out: 9.6 },
	{ source: 'city', in: 6, out: 7.6, transition: { type: 'wipe', duration: 0.4 } },
	{ source: 'talk', in: 14, out: 15.6 }
];
const JUMP = 1.6;
const DURATION = 7.8;
/** A long shot, with the next two sources to load meanwhile. */
const LONG_SHOT = 5;
const LONG_CUTS: Cut[] = [
	{ source: 'talk', in: 1, out: 1 + LONG_SHOT },
	{ source: 'broll', in: 8, out: 9.6 },
	{ source: 'city', in: 6, out: 7.6 }
];

type Link = { bytesPerSecond: number; latency: number };
/** Slower than the proxies play (about 4 Mb/s): it has to stop for them. */
const SLOW: Link = { bytesPerSecond: 350_000, latency: 250 };
/** Fast enough for the picture, but not for a block that needs videos of its own as well. */
const FAIR: Link = { bytesPerSecond: 1_250_000, latency: 250 };
/** Twice what one proxy needs, so not enough for the next two to load beside it at will. */
const DOUBLE: Link = { bytesPerSecond: 1_000_000, latency: 100 };
const FAST: Link = { bytesPerSecond: Infinity, latency: 2 };

/** The page: the preview's bundle, as a host imports it. */
const PAGE =
	'<!doctype html><script type="module">import { createPlayer } from "./player.js"; window.createPlayer = createPlayer;</script>';

/**
 * Serves `dir` with byte ranges; what all requests send together keeps to `link`. Refuses the
 * files that are `down`.
 */
function serve(dir: string, link: () => Link, down: (file: string) => boolean) {
	const types: Record<string, string> = {
		'.js': 'text/javascript',
		'.json': 'application/json',
		'.mp4': 'video/mp4',
		'.m4a': 'audio/mp4'
	};
	let free = 0;
	const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
	async function send(req: http.IncomingMessage, res: http.ServerResponse) {
		const url = new URL(req.url!, 'http://x').pathname;
		if (url.endsWith('/')) return res.setHeader('content-type', 'text/html').end(PAGE);
		const file = path.join(dir, url);
		const size = (await fs.stat(file).catch(() => null))?.size;
		if (size === undefined) return res.writeHead(404).end();
		if (down(file)) return res.writeHead(503).end();
		await wait(link().latency);
		const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
		const start = range ? Number(range[1]) : 0;
		const end = range?.[2] ? Number(range[2]) : size - 1;
		res.writeHead(range ? 206 : 200, {
			'content-type': types[path.extname(file)] ?? 'application/octet-stream',
			'content-length': end - start + 1,
			'accept-ranges': 'bytes',
			'cache-control': 'no-store',
			...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {})
		});
		for await (const chunk of createReadStream(file, { start, end, highWaterMark: 8192 })) {
			free = Math.max(free, Date.now()) + (chunk.length / link().bytesPerSecond) * 1000;
			await wait(free - Date.now());
			if (res.destroyed) return;
			if (!res.write(chunk))
				await new Promise((r) => {
					res.once('drain', r);
					res.once('close', r);
				});
		}
		res.end();
	}
	const server = http.createServer((req, res) => void send(req, res).catch(() => res.destroy()));
	return new Promise<http.Server>((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

/** What the page shows at one animation frame. */
type Sample = {
	wall: number;
	time: number;
	waiting: boolean;
	playing: boolean;
	sound: number;
	soundPaused: boolean;
	/** The source the picture shows, by its colour; null while it is hidden or not drawn. */
	picture: string | null;
	/** The same for the block that draws the footage itself (`<Footage program>`). */
	block: string | null;
	/** The sources of the videos in the page. */
	videos: string[];
};

type CreatePlayer = (host: HTMLElement, manifest: object, base: string) => Promise<ProgramPlayer>;

type Lab = {
	player: ProgramPlayer;
	audio: HTMLAudioElement;
	samples: Sample[];
	waits: boolean[];
};

/** In the page: the preview's player, sampled on every animation frame into `window.lab`. */
async function openPlayer() {
	const audios: HTMLAudioElement[] = [];
	const Native = window.Audio;
	window.Audio = function () {
		const el = new Native();
		audios.push(el);
		return el;
	} as unknown as typeof Audio;
	const host = document.createElement('div');
	host.style.width = '320px';
	document.body.appendChild(host);
	const base = new URL('manifest.json', location.href).href;
	const manifest = await (await fetch(base)).json();
	const { createPlayer } = window as unknown as { createPlayer: CreatePlayer };
	const player: ProgramPlayer = await createPlayer(host, manifest, base);
	const probe = document.createElement('canvas');
	[probe.width, probe.height] = [4, 4];
	const ctx = probe.getContext('2d', { willReadFrequently: true })!;
	const colour = (el: HTMLCanvasElement | null) => {
		if (!el || !el.checkVisibility({ visibilityProperty: true }) || el.width <= 2) return null;
		ctx.clearRect(0, 0, 4, 4);
		ctx.drawImage(el, 0, 0, 4, 4);
		const [r, g, b, a] = ctx.getImageData(1, 1, 1, 1).data;
		if (!a) return null;
		return r > g && r > b ? 'talk' : g > b ? 'broll' : 'city';
	};
	const samples: Sample[] = [];
	const waits: boolean[] = [];
	player.onWaiting?.((w) => waits.push(w));
	const sample = () => {
		requestAnimationFrame(sample);
		samples.push({
			wall: performance.now(),
			time: player.time,
			waiting: player.waiting,
			playing: player.playing,
			sound: audios[0].currentTime,
			soundPaused: audios[0].paused,
			picture: colour(host.querySelector('[data-side=a] .vf-plate canvas:not(.vf-backdrop)')),
			block: colour(host.querySelector('.pip canvas')),
			videos: Array.from(host.querySelectorAll('video'), (v) => /talk|broll|city/.exec(v.src)![0])
		});
	};
	requestAnimationFrame(sample);
	Object.assign(window, { lab: { player, audio: audios[0], samples, waits } });
}

/** The sources on screen at program second `t`: two while the wipe runs. */
function sourcesAt(t: number): string[] {
	let at = 0;
	const on: string[] = [];
	for (const cut of CUTS) {
		const until = at + cut.out - cut.in;
		const lead = cut.transition ? 0.24 : 0;
		if (t >= at - lead - 0.001 && t < until + 0.24 * +!!CUTS[CUTS.indexOf(cut) + 1]?.transition)
			on.push(cut.source);
		at = until;
	}
	return on;
}

/** Whether a sample shows another source than the program does. */
const wrong = (shown: 'picture' | 'block') => (s: Sample) =>
	s[shown] !== null && !sourcesAt(s.time).includes(s[shown]!);

/** The longest stretch of samples (ms) for which `bad` holds. */
function longest(samples: Sample[], bad: (s: Sample) => boolean): number {
	let since: number | null = null;
	let most = 0;
	for (const s of samples) {
		if (!bad(s)) since = null;
		else most = Math.max(most, s.wall - (since ??= s.wall));
	}
	return most;
}

/** The waits in `samples`, each without its first frames (the change may show a frame later). */
function waitsIn(samples: Sample[]): Sample[][] {
	const runs: Sample[][] = [];
	samples.forEach((s, i) => {
		if (!s.waiting) return;
		if (!samples[i - 1]?.waiting) runs.push([]);
		runs.at(-1)!.push(s);
	});
	return runs.map((run) => run.slice(2)).filter((run) => run.length > 0);
}

const spread = (values: number[]) => Math.max(...values) - Math.min(...values);

describe.skipIf(!hasChromium || !hasFfmpeg)('live player on a slow and a fast link', () => {
	let dir: string;
	let server: http.Server;
	let browser: Browser;
	let page: Page;
	let link = FAST;
	/** The source whose proxy the server refuses, and how often it did. */
	let outage: { source: Source | null; refused: number } = { source: null, refused: 0 };

	beforeAll(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-waits-'));
		for (const [name, colour] of Object.entries(SOURCES)) {
			const args = ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i'];
			args.push(`color=${colour}:s=${W}x${H}:r=25:d=20,noise=alls=36:allf=t`);
			args.push('-f', 'lavfi', '-i', 'sine=frequency=330:duration=20', '-g', '12');
			args.push('-pix_fmt', 'yuv420p', '-shortest', path.join(dir, `${name}.mp4`));
			const made = spawnSync('ffmpeg', args);
			if (made.status !== 0) throw new Error(String(made.stderr));
		}
		await writePreview('live', '');
		// 0.8 s behind the picture: frames the picture's own video does not show.
		await writePreview('echo', 'offset={-0.8}');
		// 0.9 s ahead of the picture, past the end of a proxy that ends before its source.
		await writePreview('early', 'offset={0.9}');
		await shorten('early', 'talk', 15.7);
		await writePreview('long', '', LONG_CUTS);
		server = await serve(
			dir,
			() => link,
			(file) => {
				const down = !!outage.source && path.basename(file).startsWith(outage.source);
				outage.refused += +down;
				return down;
			}
		);
		const { chromium } = await import('playwright');
		browser = await chromium.launch({
			executablePath: chrome,
			args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio']
		});
	}, 120_000);

	afterAll(async () => {
		await browser?.close();
		server?.closeAllConnections();
		server?.close();
		await fs.rm(dir, { recursive: true, force: true });
	}, 60_000);

	beforeEach(async () => {
		page = await browser.newPage();
		page.on('pageerror', (e) => console.error(e));
	});
	afterEach(async () => {
		await page.close();
		outage = { source: null, refused: 0 };
	});

	/** Writes a program's live preview with the block's `<Footage program>` drawn with `props`. */
	async function writePreview(name: string, props: string, cuts = CUTS) {
		await fs.writeFile(
			path.join(dir, `${name}.svelte`),
			`<script>import { Footage } from 'visualfries/motion';</script>
<div class="pip" style="position:absolute;right:0;bottom:0;width:80px;height:45px"><Footage program ${props} style="width:100%" /></div>`
		);
		const project = {
			size: [W, H],
			fps: 25,
			footage: Object.fromEntries(
				Object.keys(SOURCES).map((source) => [source, { src: `${source}.mp4` }])
			),
			cuts,
			clips: [{ id: 'pip', block: `${name}.svelte`, from: 0.4, until: 7.6 }]
		};
		const file = path.join(dir, `${name}.vf.json`);
		await fs.writeFile(file, JSON.stringify(project));
		await writeLivePreview(await loadMotionProject(file), { output: path.join(dir, name) });
	}

	/** Cuts the proxy of `source` in a preview to `seconds`. */
	async function shorten(preview: string, source: Source, seconds: number) {
		const files = await fs.readdir(path.join(dir, preview), { recursive: true });
		const proxy = path.join(
			dir,
			preview,
			files.find((f) => f.endsWith('.mp4') && path.basename(f).startsWith(source))!
		);
		const short = path.join(dir, `short-${source}.mp4`);
		const args = ['-y', '-loglevel', 'error', '-i', proxy, '-t', String(seconds), '-c', 'copy'];
		const made = spawnSync('ffmpeg', [...args, '-movflags', '+faststart', short]);
		if (made.status !== 0) throw new Error(String(made.stderr));
		// Not written over: the preview's file may be a hard link to the cached proxy.
		await fs.rm(proxy);
		await fs.rename(short, proxy);
	}

	/** Opens the player of `preview` over `on`, stands it on its first frame and presses play. */
	async function start(on: Link, preview = 'live') {
		link = on;
		await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${preview}/`);
		await page.evaluate(openPlayer);
		await page.evaluate(async () => {
			const { player, samples } = (window as unknown as { lab: Lab }).lab;
			await player.seek(0);
			samples.length = 0;
			await player.play();
		});
	}

	/** Resolves with the samples and waits so far once `until` is true in the page. */
	async function when(until: 'ended' | 'waiting', timeout: number) {
		await page.waitForFunction(
			(what) => {
				const { player } = (window as unknown as { lab: Lab }).lab;
				if (what === 'waiting') return player.waiting;
				return !player.playing && player.time > player.duration - 0.1;
			},
			until,
			{ timeout }
		);
		return seen();
	}
	const seen = () =>
		page.evaluate(() => {
			const { samples, waits, player } = (window as unknown as { lab: Lab }).lab;
			return { samples, waits, drift: player.stats.audio, resyncs: player.stats.resyncs };
		});

	it('waits for footage on a slow link, never shows the source before it, and gets to the end', async () => {
		await start(SLOW);
		const { samples, waits } = await when('ended', 90_000);
		expect(waits.length).toBeGreaterThanOrEqual(2);
		expect(waits).toEqual(waits.map((_, i) => i % 2 === 0));
		expect(longest(samples, wrong('picture'))).toBeLessThan(300);
		expect(longest(samples, wrong('block'))).toBeLessThan(300);
		const held = waitsIn(samples);
		expect(held.length).toBeGreaterThan(0);
		for (const run of held) {
			expect(run.every((s) => s.playing)).toBe(true);
			expect(spread(run.map((s) => s.time))).toBeLessThan(0.1);
			expect(spread(run.map((s) => s.sound))).toBeLessThan(0.1);
		}
		// Everything the program shows was shown.
		expect(new Set(samples.map((s) => s.picture))).toEqual(
			new Set([...samples.filter((s) => !s.picture).map(() => null), 'talk', 'broll', 'city'])
		);
	}, 120_000);

	it('never waits on a fast link, nor pauses at a jump cut', async () => {
		await start(FAST);
		const { samples, waits } = await when('ended', 30_000);
		expect(waits).toEqual([]);
		const played = samples.filter((s) => s.playing);
		expect(played.every((s) => !s.soundPaused)).toBe(true);
		// Nothing added to the program's length, and no stop at the jump cut.
		const took = (played.at(-1)!.wall - played[0].wall) / 1000;
		expect(Math.abs(took - DURATION)).toBeLessThan(0.4);
		const around = played.filter((s) => Math.abs(s.time - JUMP) < 0.3);
		const lag = around.map((s) => s.time - s.wall / 1000);
		expect(spread(lag)).toBeLessThan(0.1);
		expect(longest(played, wrong('picture'))).toBeLessThan(150);
		// One video per source on screen and at most two ahead; none kept for the side of the
		// transition that is over.
		expect(Math.max(...samples.map((s) => s.videos.length))).toBeLessThanOrEqual(4);
		const wiped = samples.filter((s) => s.time > 5 && s.time < 6);
		expect(wiped.length).toBeGreaterThan(0);
		expect(wiped.every((s) => s.videos.filter((v) => v === 'city').length === 1)).toBe(true);
	}, 60_000);

	it('does not let the next videos drain the one that plays', async () => {
		await start(DOUBLE, 'long');
		const { samples } = await when('ended', 60_000);
		const inShot = samples.filter((s) => s.waiting && s.time > 0.1 && s.time < LONG_SHOT - 0.1);
		expect(inShot.map((s) => s.time)).toEqual([]);
		expect(new Set(samples.map((s) => s.videos.length)).size).toBeGreaterThan(1);
	}, 90_000);

	it('never waits on a fast link for a block ahead of the picture, past a proxy’s end too', async () => {
		await start(FAST, 'early');
		const { waits } = await when('ended', 30_000);
		expect(waits).toEqual([]);
	}, 60_000);

	it('tries a video that failed while it loaded ahead again at its cut', async () => {
		outage = { source: 'city', refused: 0 };
		await start(FAST);
		await expect.poll(() => outage.refused, { timeout: 20_000 }).toBeGreaterThan(0);
		outage.source = null;
		const { samples } = await when('ended', 30_000);
		expect(samples.some((s) => s.picture === 'city')).toBe(true);
	}, 60_000);

	it('waits for a block that needs a video of its own, and gets to the end', async () => {
		await start(FAIR, 'echo');
		const { waits } = await when('ended', 60_000);
		expect(waits.length).toBeGreaterThan(0);
		expect(waits.at(-1)).toBe(false);
	}, 90_000);

	it('stays paused after a pause while it waits, and plays on when asked', async () => {
		await start(SLOW);
		await when('waiting', 60_000);
		const paused = await page.evaluate(async () => {
			const { player, audio, waits } = (window as unknown as { lab: Lab }).lab;
			player.pause();
			const at = player.time;
			// Long enough for the footage it waited for to arrive.
			await new Promise((r) => setTimeout(r, 5000));
			return {
				moved: player.time - at,
				playing: player.playing,
				sound: !audio.paused,
				waiting: waits.at(-1)
			};
		});
		expect(paused).toEqual({ moved: 0, playing: false, sound: false, waiting: false });
		const before = await page.evaluate(() => {
			const { player } = (window as unknown as { lab: Lab }).lab;
			void player.play();
			return player.time;
		});
		await page.waitForFunction(
			(t) => (window as unknown as { lab: Lab }).lab.player.time > t + 0.5,
			before,
			{ timeout: 30_000 }
		);
	}, 120_000);
});
