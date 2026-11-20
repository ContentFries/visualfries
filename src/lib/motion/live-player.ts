import type { Component } from 'svelte';
import { createProgramScene } from './program-stage.js';
import { createLiveFootage, type LiveSource } from './live-footage.js';
import { programFootageAt } from './footage-map.js';
import type { StageSegment } from './segments.js';
import type { StageFont } from './stage.js';
import type { Animatable } from './keys.js';

export type { LiveSource };

export type ProgramPlayerOptions = {
	/** A proxy video per footage source (see `LiveSource`). */
	footage: Record<string, LiveSource>;
	/** Size of the proxies' picture (one half of a packed proxy). */
	proxySize: [number, number];
	/** The program's mixed sound: the clock when given, else `performance.now()`. */
	audio?: string;
	fonts?: StageFont[];
};

export type PlayerFrame = {
	frame: number;
	time: number;
	/** Main-thread milliseconds the scene's seek and draw took. */
	work: number;
	/** Program frames passed over since the frame drawn before (0 while it keeps up). */
	skipped: number;
	perf: number;
};

export type ProgramPlayer = {
	readonly fps: number;
	readonly frames: number;
	readonly duration: number;
	readonly time: number;
	readonly playing: boolean;
	play(): Promise<void>;
	pause(): void;
	/** Seeks to program second `t`; resolves with the milliseconds until the picture shows it. */
	seek(t: number): Promise<number>;
	onFrame(fn: (f: PlayerFrame) => void): () => void;
	stats: ReturnType<typeof createLiveFootage>['stats'] & {
		audioCorrections: number;
		audio: { at: number; offset: number }[];
	};
	destroy(): void;
};

/** How far ahead the player looks for the next source, to seek its video before the cut. */
const LOOKAHEAD = 25;

/**
 * Plays a resolved program in real time in the page: the same scene `render` draws (shots,
 * clips, behind layer, transitions), with time set once per animation frame from one clock and
 * the footage from proxy videos. The stage keeps the program's size and is scaled to `host`.
 */
export async function createProgramPlayer(
	host: HTMLElement,
	seg: StageSegment,
	blocks: Record<string, Component<Record<string, unknown>>>,
	animatable: Record<string, Animatable | undefined>,
	opts: ProgramPlayerOptions
): Promise<ProgramPlayer> {
	const fps = seg.fps;
	const frames = seg.startFrame + seg.frames;
	const duration = frames / fps;

	const query = (f: StageFont) =>
		`${f.style ?? 'normal'} ${String(f.weight ?? 400).split(/\s+/)[0]} 32px ${JSON.stringify(f.family)}`;
	await Promise.all((opts.fonts ?? []).map((f) => document.fonts.load(query(f))));

	// The clock: program seconds at a performance.now() time; the audio pulls it when it plays.
	let base = 0;
	let t0 = performance.now();
	let playing = false;
	const clockAt = (perf: number) => (playing ? base + (perf - t0) / 1000 : base);
	const audio = opts.audio ? new Audio(opts.audio) : null;
	if (audio) audio.preload = 'auto';

	const footage = createLiveFootage(opts.footage, fps, opts.proxySize, clockAt);
	const stats = Object.assign(footage.stats, {
		audioCorrections: 0,
		/** The clock minus the sound's own time, sampled while playing (A/V drift). */
		audio: [] as { at: number; offset: number }[]
	});
	let sampled = 0;

	const stage = document.createElement('div');
	stage.id = 'vf-stage';
	const [w, h] = seg.size;
	stage.style.cssText = `position:relative;overflow:hidden;width:${w}px;height:${h}px;transform-origin:0 0;background:${seg.background ?? 'transparent'}`;
	host.appendChild(stage);
	const fit = () => {
		const s = host.clientWidth / w;
		stage.style.transform = `scale(${s})`;
		host.style.height = `${h * s}px`;
	};
	fit();
	const resize = new ResizeObserver(fit);
	resize.observe(host);

	const scene = createProgramScene(stage, seg, blocks, animatable, footage);
	await Promise.all(scene.ready);
	await document.fonts.ready;

	const listeners = new Set<(f: PlayerFrame) => void>();
	let shown = -1;
	let raf = 0;

	const frameAt = (t: number) => Math.max(0, Math.min(frames - 1, Math.floor(t * fps + 1e-6)));

	function lookahead(f: number) {
		const map = seg.footageMap;
		const now = map ? programFootageAt(map, f) : null;
		if (!map || !now) return;
		for (let k = 1; k <= LOOKAHEAD && f + k < frames; k++) {
			const next = programFootageAt(map, f + k);
			if (next && next.source !== now.source) {
				footage.preroll('a', next.source, next.frame);
				return;
			}
		}
	}

	function render(perf: number) {
		let t = clockAt(perf);
		if (playing && audio && !audio.paused && audio.readyState >= 3) {
			// The sound is the master: re-anchor when the clock wanders off it.
			const d = t - audio.currentTime;
			if (perf - sampled > 250) {
				sampled = perf;
				stats.audio.push({ at: t, offset: d });
			}
			if (Math.abs(d) > 0.04) {
				base = audio.currentTime;
				t0 = perf;
				t = base;
				stats.audioCorrections++;
			}
		}
		if (playing && t >= duration) {
			pause();
			base = duration - 1 / fps;
			t = base;
		}
		const f = frameAt(t);
		if (f !== shown) {
			const start = performance.now();
			scene.seek(f);
			scene.draw(f).catch((e) => console.error(e));
			const work = performance.now() - start;
			const skipped = playing && shown >= 0 && f > shown ? f - shown - 1 : 0;
			shown = f;
			if (playing) lookahead(f);
			for (const fn of listeners) fn({ frame: f, time: t, work, skipped, perf });
		}
		footage.tick(t, f, playing);
	}

	function loop(perf: number) {
		raf = requestAnimationFrame(loop);
		render(perf);
	}
	raf = requestAnimationFrame(loop);

	async function play() {
		if (playing) return;
		if (base >= duration - 1 / fps) base = 0;
		if (audio) {
			audio.currentTime = base;
			await audio.play().catch(() => {});
		}
		t0 = performance.now();
		playing = true;
	}

	function pause() {
		if (!playing) return;
		base = clockAt(performance.now());
		playing = false;
		audio?.pause();
	}

	async function seek(t: number) {
		const start = performance.now();
		base = Math.max(0, Math.min(duration - 1 / fps, t));
		t0 = start;
		if (audio) audio.currentTime = base;
		render(start);
		await footage.settled();
		// The frame the videos now show is painted on the next frame.
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		return performance.now() - start;
	}

	return {
		fps,
		frames,
		duration,
		get time() {
			return clockAt(performance.now());
		},
		get playing() {
			return playing;
		},
		play,
		pause,
		seek,
		onFrame(fn) {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
		stats,
		destroy() {
			cancelAnimationFrame(raf);
			resize.disconnect();
			audio?.pause();
			scene.destroy();
			footage.destroy();
			stage.remove();
		}
	};
}
