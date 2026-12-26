import type { Component } from 'svelte';
import { createProgramScene, type ProgramScene } from './program-stage.js';
import { createLiveFootage, type LiveFootage } from './live-footage.js';
import {
	liveSegment,
	resolveLiveManifest,
	type LiveManifest,
	type LiveProgram,
	type LiveRange,
	type LiveSource
} from './live-manifest.js';
import {
	createLiveClock,
	createStarts,
	fitStage,
	frameAt,
	isSuperseded,
	RESYNC,
	skippedFrames,
	SOUND_RETRY_MS,
	soundsAt,
	soundStep
} from './live-sync.js';
import { createGrace, footageStretches, sameStretches } from './live-supply.js';
import type { ResolvedBrand } from './brand.js';
import type { StageSegment } from './segments.js';
import type { StageFont } from './stage.js';
import type { Animatable } from './keys.js';
import type { FootageLayer } from './footage.js';

export type { LiveManifest, LiveSource, LiveRange, LiveProgram };

export type ProgramPlayerOptions = {
	/** A proxy video per footage source (see `LiveSource`). */
	footage: Record<string, LiveSource>;
	/** Source ranges and subject boxes per footage, as extraction cuts them (see `LiveRange`). */
	boxes?: Record<string, LiveRange[]>;
	/** The program's mixed sound; the clock follows it while it plays. */
	audio?: string | null;
	fonts?: StageFont[];
	/** The project's CSS, scoped to the player's host. */
	css?: string;
	/** Brand tokens, when `createProgramPlayer` gets a program rather than a segment. */
	brand?: ResolvedBrand;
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

export type PlayerStats = LiveFootage['stats'] & {
	audioCorrections: number;
	/** The clock minus the sound's own time, sampled about four times a second while playing. */
	audio: { at: number; offset: number }[];
};

export type ProgramPlayer = {
	readonly fps: number;
	readonly frames: number;
	readonly duration: number;
	readonly size: [number, number];
	/** Program seconds now. */
	readonly time: number;
	/** Someone pressed play: also while it waits (see `waiting`). */
	readonly playing: boolean;
	/**
	 * Playback stands still, the sound too, until footage or sound it needs has loaded; it goes on
	 * by itself. A video that failed to load keeps it waiting. False once paused.
	 */
	readonly waiting: boolean;
	play(): Promise<void>;
	pause(): void;
	/**
	 * Seeks to program second `t`; resolves with the milliseconds until the picture shows it (at
	 * once after `destroy`), rejects when a proxy fails to load or does not show the frame within
	 * 15 s. The player stays usable either way: play, pause and seek again as before.
	 */
	seek(t: number): Promise<number>;
	/** Calls `fn` for every frame drawn, and once more when playback stops at the end. */
	onFrame(fn: (f: PlayerFrame) => void): () => void;
	/** Calls `fn` whenever `waiting` changes. */
	onWaiting(fn: (waiting: boolean) => void): () => void;
	/** Draws another revision of the same program on the same proxies, at the same time. */
	update(program: StageSegment | LiveProgram): Promise<void>;
	stats: PlayerStats;
	destroy(): void;
};

type Blocks = Record<string, Component<Record<string, unknown>>>;
type AnimatableMap = Record<string, Animatable | undefined>;

const fontQuery = (f: StageFont) =>
	`${f.style ?? 'normal'} ${String(f.weight ?? 400).split(/\s+/)[0]} 32px ${JSON.stringify(f.family)}`;

/** The fonts on `document.fonts` (shadow roots ignore `@font-face`); removes them on `drop`. */
async function loadFonts(fonts: StageFont[]) {
	const faces = fonts.map(
		(f) =>
			new FontFace(f.family, `url(${JSON.stringify(f.url)})`, {
				weight: String(f.weight ?? 'normal'),
				style: f.style ?? 'normal',
				display: 'block'
			})
	);
	for (const face of faces) document.fonts.add(face);
	await Promise.all(faces.map((face) => face.load().catch(() => {})));
	await Promise.all(fonts.map((f) => document.fonts.load(fontQuery(f)).catch(() => {})));
	return () => faces.forEach((face) => document.fonts.delete(face));
}

/** The host's box: a stage scaled to fit it whole, centred, with the project's CSS. */
function mountStage(host: HTMLElement, seg: StageSegment, css: string) {
	const style = document.createElement('style');
	style.textContent = `#vf-stage{position:relative;overflow:hidden}\n${css}`;
	const frame = document.createElement('div');
	frame.style.cssText = 'position:relative;overflow:hidden;width:100%;height:100%';
	const stage = document.createElement('div');
	stage.id = 'vf-stage';
	const [w, h] = seg.size;
	stage.style.cssText = `position:absolute;left:0;top:0;overflow:hidden;width:${w}px;height:${h}px;transform-origin:0 0;background:${seg.background ?? 'transparent'}`;
	frame.appendChild(stage);
	host.append(style, frame);
	const fit = () => {
		const box = fitStage(host.clientWidth, host.clientHeight, w, h);
		stage.style.transform = `translate(${box.x}px,${box.y}px) scale(${box.scale})`;
		if (!host.clientHeight) frame.style.height = `${box.height}px`;
	};
	fit();
	const resize = new ResizeObserver(fit);
	resize.observe(host);
	return {
		stage,
		remove() {
			resize.disconnect();
			style.remove();
			frame.remove();
		}
	};
}

/** Real milliseconds: a host that plays faster scales `performance.now`, not this. */
const wall = () => Date.now();

/**
 * Plays a resolved program in real time in the page: the same scene `render` draws (shots,
 * clips, behind layer, transitions), with time set once per animation frame from one clock and
 * the footage from proxy videos. `program` is a stage segment, or a resolved program the player
 * makes one of with `opts.brand`. The stage keeps the program's size, scaled to fit `host`.
 */
export async function createProgramPlayer(
	host: HTMLElement,
	program: StageSegment | LiveProgram,
	blocks: Blocks,
	animatable: AnimatableMap,
	opts: ProgramPlayerOptions
): Promise<ProgramPlayer> {
	// Blocks take their footage frames from the proxies too (`<Footage>`, `<Subject>`).
	const pictures = (source: string, frame: number, layer: FootageLayer) =>
		footage.picture(source, frame, layer);
	let seg = liveSegment(program, opts.footage, opts.boxes, opts.brand, pictures);
	const fps = seg.fps;
	const frames = seg.startFrame + seg.frames;
	const duration = frames / fps;
	const dropFonts = await loadFonts(opts.fonts ?? []);

	const clock = createLiveClock();
	const audio = opts.audio ? new Audio() : null;
	if (audio) {
		audio.crossOrigin = 'anonymous';
		audio.preload = 'auto';
		audio.src = opts.audio!;
	}
	const mounted = mountStage(host, seg, opts.css ?? '');
	let stretches = footageStretches(seg, frames);
	const footage = createLiveFootage(opts.footage, fps, clock.at, stretches, host);
	const stats: PlayerStats = Object.assign(footage.stats, {
		audioCorrections: 0,
		audio: [] as PlayerStats['audio']
	});

	let scene: ProgramScene = createProgramScene(mounted.stage, seg, blocks, animatable, footage);
	await Promise.all(scene.ready);
	await document.fonts.ready;

	const listeners = new Set<(f: PlayerFrame) => void>();
	let shown = -1;
	let sampled = 0;
	let raf = 0;
	let drawing: Promise<void> = Promise.resolve();
	const starts = createStarts();
	let destroyed = false;

	/** Playback waits for the footage of `frame`: the clock and the sound stand still. */
	let hold: { frame: number } | null = null;
	const footageGrace = createGrace();
	const soundGrace = createGrace();
	/** When the browser last refused to play the sound (`wall`), null when it did not. */
	let refusedAt: number | null = null;
	/** Where the sound was put last, null once it runs from there (see `soundStep`). */
	let placed: number | null = null;
	let waiting = false;
	const waitingListeners = new Set<(waiting: boolean) => void>();
	const going = () => clock.playing || waiting;

	/** Tells the host when the player starts or stops waiting (`soundLate`: for the sound). */
	function report(soundLate: boolean) {
		const now = soundGrace.exceeded(soundLate ? 'late' : 'there', wall()) || !!hold;
		if (now === waiting) return;
		waiting = now;
		for (const fn of waitingListeners) fn(now);
	}

	/**
	 * While the sound plays, the clock follows it; while it buffers, the clock waits for it (see
	 * `soundStep`). True while it waits, so the footage stands still too.
	 */
	function followSound(perf: number) {
		const t = clock.at(perf);
		const step = soundStep(clock.playing, audio, t, placed);
		if (step.kind === 'hold') clock.set(step.time, perf);
		if (step.kind !== 'follow') return step.kind === 'hold';
		placed = null;
		if (perf - sampled > 250) {
			sampled = perf;
			stats.audio.push({ at: t, offset: t - step.sound });
		}
		if (step.jump === null) return false;
		clock.set(step.jump, perf);
		stats.audioCorrections++;
		return false;
	}

	/** At the end the player stops itself on the last frame. */
	function stopAtEnd(perf: number) {
		if (!clock.playing || clock.at(perf) < duration) return false;
		pause();
		clock.set(duration - 1 / fps, perf);
		return true;
	}

	/** `jump`: the frame does not follow from the one before (a seek, another revision). */
	function drawFrame(f: number, t: number, perf: number, jump = false) {
		const start = performance.now();
		footage.drawing(jump);
		scene.seek(f);
		drawing = scene.draw(f).catch((e) => {
			if (!destroyed && !isSuperseded(e)) console.error(e);
		});
		const work = performance.now() - start;
		const skipped = skippedFrames(clock.playing, shown, f);
		shown = f;
		for (const fn of listeners) fn({ frame: f, time: t, work, skipped, perf });
	}

	/** Whether the clock left the picture behind: nothing drawn yet, or no frames for a while. */
	const leftBehind = (f: number) => f < shown || shown < 0 || f - shown > RESYNC * fps;

	/**
	 * Whether playback must wait for footage before it draws frame `f`. A cut to footage that is
	 * not there is not drawn: the last good picture stays, at its time.
	 */
	function mustWait(f: number, t: number, perf: number) {
		if (leftBehind(f)) drawFrame(f, t, perf, true);
		if (!footageGrace.exceeded(footage.supply(f), wall())) return false;
		startHold(sameStretches(stretches, shown, f) ? shown : f);
		clock.set(Math.min(t, (shown + 1) / fps - 0.001), perf);
		return true;
	}

	function startHold(frame: number) {
		hold = { frame };
		starts.cancel();
		footageGrace.reset();
		clock.pause(performance.now());
		audio?.pause();
	}

	/** While playback waits: gets the footage of its frame ready and goes on once it is. */
	function standBy(frame: number, perf: number) {
		if (frame === shown) footage.tick(clock.at(perf), frame, false, true);
		else footage.stand(frame);
		if (!starts.pending && footage.ready(frame)) {
			// On from the frame it waited for: from before the cut, the old source would show again.
			if (frame !== shown) clock.set(frame / fps + 0.001, perf);
			void start();
		}
		footage.ahead(frame);
	}

	/** Draws the frame the clock is on and plays the footage; false when it must wait for it. */
	function playOn(perf: number) {
		const soundLate = followSound(perf);
		// Listeners hear the end once more, so they see the player stopped.
		const ended = stopAtEnd(perf);
		const t = clock.at(perf);
		const f = frameAt(t, fps, frames);
		const runs = clock.playing && !soundLate;
		if (runs && mustWait(f, t, perf)) return standBy(hold!.frame, perf);
		if (f !== shown || ended) drawFrame(f, t, perf);
		footage.tick(t, f, runs);
		footage.ahead(f);
		if (runs) retrySound(t);
	}

	function render(perf: number) {
		if (hold) standBy(hold.frame, perf);
		else playOn(perf);
		report(starts.pending || soundStep(clock.playing, audio, 0, placed).kind === 'hold');
	}

	function loop(perf: number) {
		raf = requestAnimationFrame(loop);
		render(perf);
	}
	raf = requestAnimationFrame(loop);

	function placeSound(to: HTMLAudioElement, t: number) {
		to.currentTime = t;
		placed = t;
	}

	/** Starts the sound at `t`; resolves with where it plays, or null when it does not. */
	async function startSound(t: number) {
		refusedAt = null;
		if (!audio || !soundsAt(audio.duration, t)) return null;
		placeSound(audio, t);
		await audio.play().catch(() => {});
		return audio.paused ? null : audio.currentTime;
	}

	/** Asks again now and then for a sound the browser refused; the clock then follows it. */
	function retrySound(t: number) {
		if (refusedAt === null || wall() - refusedAt < SOUND_RETRY_MS) return;
		refusedAt = wall();
		if (!audio || audio.error || !soundsAt(audio.duration, t)) return;
		placeSound(audio, t);
		audio.play().then(
			() => (refusedAt = null),
			() => {}
		);
	}

	/**
	 * Runs the clock once the sound plays (or without it when it cannot). A pause or destroy while
	 * the sound starts cancels it; a seek meanwhile moves where it starts.
	 */
	async function start() {
		const token = starts.begin();
		const sound = await startSound(clock.at(performance.now()));
		if (!starts.finish(token)) return;
		// A seek since then may have moved to footage that is not there.
		if (hold && !footage.ready(hold.frame)) return audio?.pause();
		hold = null;
		if (audio && sound === null) refusedAt = wall();
		const now = performance.now();
		clock.set(sound ?? clock.at(now), now);
		clock.play(now);
	}

	async function play() {
		if (going() || destroyed) return;
		const perf = performance.now();
		// From the start again once at the end.
		if (clock.at(perf) >= duration - 1 / fps) clock.set(0, perf);
		redraw(perf);
		if (footage.supply(shown) !== 'missing') return start();
		// Asked for while the click still counts, so the browser lets it start after the wait.
		audio?.play().catch(() => {});
		startHold(shown);
		report(false);
	}

	function pause() {
		starts.cancel();
		hold = null;
		refusedAt = null;
		clock.pause(performance.now());
		audio?.pause();
		report(false);
	}

	/** Draws the frame the clock was set to; a playback that waits now waits for that one. */
	function redraw(perf: number) {
		const t = clock.at(perf);
		const f = frameAt(t, fps, frames);
		if (f !== shown) drawFrame(f, t, perf, true);
		if (hold) hold = { frame: f };
		footageGrace.reset();
		render(perf);
	}

	async function seek(t: number) {
		const start = performance.now();
		clock.set(Math.max(0, Math.min(duration - 1 / fps, t)), start);
		if (audio) placeSound(audio, clock.at(start));
		redraw(start);
		// The videos jump too, playing as well: `tick` alone would only let them catch up.
		footage.align(clock.at(start));
		await Promise.all([footage.settled(), drawing]);
		// What the videos now show is painted into the pictures on the next tick, shown after it.
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		return performance.now() - start;
	}

	async function update(next: StageSegment | LiveProgram) {
		const fresh = liveSegment(next, opts.footage, opts.boxes, opts.brand, pictures);
		if (fresh.fps !== fps || fresh.startFrame + fresh.frames !== frames)
			throw new Error('update() takes the same program at the same length; mount a new player.');
		const old = scene;
		stretches = footageStretches(fresh, frames);
		footage.reset(stretches);
		const made = createProgramScene(mounted.stage, fresh, blocks, animatable, footage);
		old.destroy();
		seg = fresh;
		scene = made;
		await Promise.all(made.ready);
		shown = -1;
		redraw(performance.now());
	}

	return {
		fps,
		frames,
		duration,
		size: seg.size,
		get time() {
			return clock.at(performance.now());
		},
		get playing() {
			return going();
		},
		get waiting() {
			return waiting;
		},
		play,
		pause,
		seek,
		onFrame(fn) {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
		onWaiting(fn) {
			waitingListeners.add(fn);
			return () => waitingListeners.delete(fn);
		},
		update,
		stats,
		destroy() {
			destroyed = true;
			waitingListeners.clear();
			cancelAnimationFrame(raf);
			listeners.clear();
			pause();
			audio?.removeAttribute('src');
			scene.destroy();
			footage.destroy();
			mounted.remove();
			dropFonts();
		}
	};
}

/**
 * A live preview folder's player (see `LiveManifest`): `base` is the manifest's URL, so the
 * files it names resolve against it. What a preview bundle's `createPlayer` calls.
 */
export function mountLivePreview(
	host: HTMLElement,
	manifest: LiveManifest,
	base: string,
	blocks: Blocks,
	animatable: AnimatableMap
): Promise<ProgramPlayer> {
	const m = resolveLiveManifest(manifest, base);
	return createProgramPlayer(host, m.segment, blocks, animatable, {
		footage: m.footage,
		boxes: m.boxes,
		audio: m.audio,
		fonts: m.fonts,
		css: m.css
	});
}
