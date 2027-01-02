import { findBadValues } from './badvalues.js';
import { DRAWABLE_CANVAS, optInCanvas, optInDrawing } from './drawable.js';
import { nested3dMessage, type CoverSample } from './flash-frames.js';
import { flushSync, mount, unmount, type Component } from 'svelte';
import {
	Clip,
	MOTION_CONTEXT_KEY,
	registerClipPart,
	registerClipRoot,
	type ClipController
} from './runtime.svelte.js';
import type { ResolvedClip } from './resolve.js';
import { seekTimeline } from './seek.js';
import { brandTokens, NEUTRAL_BRAND } from './brand.js';
import { NO_SLOT_TOKENS, formatTokens, resolveFormat } from './format.js';
import { createProgramScene, type ProgramScene } from './program-stage.js';
import type { StageSegment } from './segments.js';
import type { Animatable } from './keys.js';
import { frameBytes, rgbaToI420, type PixelFormat } from './yuv.js';

export type StageFont = { family: string; url: string; weight?: string | number; style?: string };
export type StageOptions = {
	blocks: Record<string, Component<Record<string, unknown>>>;
	/** What each block exports as `animatable` (program mode: keyed props). */
	animatable?: Record<string, Animatable | undefined>;
	fonts?: StageFont[];
	css?: string;
	/** Paint wait in ms before a frame fails. */
	paintTimeout?: number;
	/** How each seek forces a fresh raster (see frame()). */
	invalidate?: 'filters' | 'reattach' | 'none';
};

type CanvasWithElements = HTMLCanvasElement & { requestPaint?: () => void };
type Ctx2DWithElements = CanvasRenderingContext2D & {
	drawElementImage?: (el: Element, x: number, y: number) => unknown;
};

/** A capture that is posted to `raw` and not returned: RGBA bytes or I420. */
export type PostedFrame = { raw: string; as: PixelFormat };

export type FrameResult = {
	frame: number;
	t: number;
	image?: string;
	paintMs: number;
	/** Drawing the stage into the capture canvas (html-in-canvas mode). */
	drawMs?: number;
	/** Encoding the capture canvas into the data URL. */
	encodeMs?: number;
	mode: CaptureMode;
};
export type CaptureMode = 'html-in-canvas' | 'dom';
export type CheckIssue = { frame: number; message: string };

/**
 * Browser side of motion rendering. Everything that decides pixels lives here so
 * preview, local export and server export run the same code.
 */
export function createMotionStage(options: StageOptions) {
	const probe = document.createElement('canvas').getContext('2d') as Ctx2DWithElements | null;
	const mode: CaptureMode =
		typeof probe?.drawElementImage === 'function' ? 'html-in-canvas' : 'dom';
	const paintTimeout = options.paintTimeout ?? 2000;

	const style = document.createElement('style');
	style.textContent =
		(options.fonts ?? [])
			.map(
				(f) =>
					`@font-face{font-family:${JSON.stringify(f.family)};src:url(${JSON.stringify(f.url)});` +
					`font-weight:${f.weight ?? 'normal'};font-style:${f.style ?? 'normal'};font-display:block}`
			)
			.join('\n') +
		'\nhtml,body{margin:0;background:transparent}\n#vf-stage{position:relative;overflow:hidden}\n' +
		(options.css ?? '');
	document.head.appendChild(style);

	let canvas: CanvasWithElements | null = null;
	let ctx: Ctx2DWithElements | null = null;
	let stage: HTMLDivElement | null = null;
	let active: {
		controller: ClipController;
		instance: ReturnType<typeof mount>;
		data: ResolvedClip;
	} | null = null;
	/** Program mode: the segment on the stage (see `loadSegment`). */
	let segment: ProgramScene | null = null;
	let seeks = 0;
	/** Drawable canvases the block nests in the stage, as of the last seek. */
	let nested: HTMLCanvasElement[] = [];

	async function load(data: ResolvedClip) {
		try {
			return await mountClip(data);
		} catch (error) {
			// A font or useReady failure must not leave a half-loaded clip on the page.
			unload();
			throw error;
		}
	}

	/**
	 * Program mode: a range of the program (or all of it) on one stage, with the footage the cut
	 * list shows and every clip on screen in it. `frame(n)` then takes program frames.
	 */
	async function loadSegment(data: StageSegment) {
		try {
			return await mountSegment(data);
		} catch (error) {
			unload();
			throw error;
		}
	}

	async function mountSegment(data: StageSegment) {
		unload();
		if (data.insert?.holdout && mode === 'dom')
			throw new Error(
				'A holdout insert (a clip with "layer": "behind") needs HTML-in-Canvas capture (Chromium with the CanvasDrawElement flag).'
			);
		createStage(data.size, data.background);
		await loadFonts();
		segment = createProgramScene(stage!, data, options.blocks, options.animatable);
		findNestedCanvases();
		assertNoEffectOverNestedCanvas();
		await Promise.all(segment.ready);
		await document.fonts.ready;
		return { mode, frames: data.frames, fps: data.fps, startFrame: data.startFrame };
	}

	function createStage([width, height]: [number, number], background: string | null) {
		stage = document.createElement('div');
		stage.id = 'vf-stage';
		stage.style.width = `${width}px`;
		stage.style.height = `${height}px`;
		stage.style.background = background ?? 'transparent';
		if (mode === 'html-in-canvas') {
			canvas = document.createElement('canvas') as CanvasWithElements;
			canvas.width = width;
			canvas.height = height;
			canvas.style.width = `${width}px`;
			canvas.style.height = `${height}px`;
			canvas.appendChild(stage);
			// Both opt-in attributes and `drawable` on the stage: older Chromium reads
			// `layoutsubtree`, current Chromium `content="drawable"` (see drawable.ts).
			optInDrawing(canvas, stage);
			document.body.appendChild(canvas);
			// Said outright: Chromium otherwise moves a canvas whose pixels are read often off the GPU,
			// and raw frames would then be drawn a little differently from PNG ones.
			ctx = canvas.getContext('2d', { willReadFrequently: false }) as Ctx2DWithElements;
		} else {
			document.body.appendChild(stage);
		}
	}

	/** Fonts first: blocks and engines measure text when they mount. */
	async function loadFonts() {
		const query = (f: StageFont) =>
			`${f.style ?? 'normal'} ${String(f.weight ?? 400).split(/\s+/)[0]} 32px ${JSON.stringify(f.family)}`;
		await Promise.all((options.fonts ?? []).map((f) => document.fonts.load(query(f))));
		const missing = (options.fonts ?? []).filter((f) => !document.fonts.check(query(f)));
		if (missing.length)
			throw new Error(`Fonts failed to load: ${missing.map((f) => f.family).join(', ')}`);
	}

	async function mountClip(data: ResolvedClip) {
		unload();
		createStage(data.size, data.background);
		await loadFonts();
		const Block = options.blocks[data.block];
		if (!Block) throw new Error(`Block "${data.block}" is not in the bundle.`);
		const root = document.createElement('div');
		root.className = 'vf-clip';
		root.style.cssText = 'position:absolute;inset:0';
		// Brand tokens and safe insets for every block; custom properties alone change no pixels.
		const format = data.format ?? resolveFormat(data.size);
		root.dataset.format = format.class;
		for (const [name, value] of Object.entries({
			...brandTokens(data.brand ?? NEUTRAL_BRAND),
			...formatTokens(format),
			...NO_SLOT_TOKENS
		}))
			root.style.setProperty(name, value);
		stage!.appendChild(root);
		/** The clip's front part (see `<Front>`): over the rest of the block, made on first use. */
		let part: HTMLDivElement | null = null;
		const controller: ClipController = {
			clip: new Clip(data),
			root,
			timelines: [],
			frameFns: [],
			ready: [],
			front() {
				if (part) return part;
				part = document.createElement('div');
				part.className = 'vf-clip';
				part.dataset.part = 'front';
				part.dataset.format = root.dataset.format;
				part.style.cssText = root.style.cssText;
				// The root forms no stacking context (that would change how its blend modes and
				// negative z-indexes draw), so a `z-index` in it competes with the front part:
				// the part stacks above every one.
				part.style.zIndex = String(2 ** 31 - 1);
				root.after(part);
				registerClipPart(controller, part);
				return part;
			}
		};
		registerClipRoot(controller);
		const instance = mount(Block, {
			target: root,
			props: { ...data.props },
			context: new Map([[MOTION_CONTEXT_KEY, controller]])
		});
		flushSync();
		active = { controller, instance, data };
		findNestedCanvases();
		assertNoEffectOverNestedCanvas();
		await Promise.all(controller.ready);
		await document.fonts.ready;
		return { mode, frames: data.frames, fps: data.fps };
	}

	/** Sets clip time and runs the clip's logic; resolves once every `useFrame` promise settles. */
	async function applyTime(frame: number) {
		if (segment) {
			segment.seek(frame);
			findNestedCanvases();
			assertNoEffectOverNestedCanvas();
			await segment.draw(frame);
			return frame / segment.fps;
		}
		if (!active) throw new Error('No clip loaded.');
		const { controller, data } = active;
		const t = frame / data.fps;
		controller.clip.t = t;
		controller.clip.frame = frame;
		flushSync();
		for (const tl of controller.timelines) seekTimeline(tl, t);
		// Before `useFrame`: a block that awaits its own canvas's paint would crash there.
		findNestedCanvases();
		assertNoEffectOverNestedCanvas();
		const pending: Promise<unknown>[] = [];
		for (const fn of controller.frameFns) {
			const { clip } = controller;
			const result = fn({
				t,
				frame,
				programTime: clip.programTime,
				programFrame: clip.programFrame,
				clip
			});
			if (result && typeof (result as Promise<unknown>).then === 'function')
				pending.push(result as Promise<unknown>);
		}
		await Promise.all(pending);
		return t;
	}

	function nextPaint(): Promise<void> {
		return new Promise((resolve, reject) => {
			if (!canvas) {
				// DOM mode: two animation frames, with the same timeout guarantee.
				const timer = setTimeout(
					() => reject(new Error(`Paint did not happen within ${paintTimeout} ms.`)),
					paintTimeout
				);
				requestAnimationFrame(() =>
					requestAnimationFrame(() => {
						clearTimeout(timer);
						resolve();
					})
				);
				return;
			}
			const c = canvas;
			const timer = setTimeout(() => {
				c.removeEventListener('paint', done);
				reject(new Error(`Paint did not happen within ${paintTimeout} ms.`));
			}, paintTimeout);
			function done() {
				clearTimeout(timer);
				resolve();
			}
			c.addEventListener('paint', done, { once: true });
			c.requestPaint?.();
		});
	}

	/**
	 * Refreshes `nested`: the drawable canvases inside the stage's own canvas. Each gets whichever
	 * of `layoutsubtree` and `content="drawable"` it lacks; nothing else. Marking the uploaded
	 * child `drawable` and the WebGL upload call stay the block's job (docs/MOTION.md).
	 */
	function findNestedCanvases() {
		nested = canvas && stage ? [...stage.querySelectorAll<HTMLCanvasElement>(DRAWABLE_CANVAS)] : [];
		nested.forEach(optInCanvas);
	}

	/**
	 * Chromium's renderer (156 and older) crashes when a nested drawable canvas, or anything
	 * between it and the stage's canvas, has a CSS filter or mask. Name the element instead, and unload the
	 * clip first so the browser's next paint does not crash the page anyway.
	 */
	function assertNoEffectOverNestedCanvas() {
		for (const inner of nested) {
			for (let el: Element | null = inner; el && el !== canvas; el = el.parentElement) {
				const style = getComputedStyle(el);
				const effect =
					style.filter !== 'none' ? 'filter' : style.maskImage !== 'none' ? 'mask' : null;
				if (!effect) continue;
				const where = describe(el);
				unload();
				throw new Error(
					`${where} has a CSS ${effect} and holds a drawable <canvas>; Chromium 156 and older crash on that. Move the ${effect} inside the canvas, onto its children, or into the canvas drawing.`
				);
			}
		}
	}

	let opaque: HTMLCanvasElement | null = null;
	/**
	 * The canvas as JPEG, with the same pixels the PNG capture gives the encoder. A JPEG has no
	 * alpha and the canvas would flatten translucent pixels onto black, while the encoder keeps
	 * the colour of a PNG pixel and drops its alpha. So the colours are read back unpremultiplied,
	 * made opaque, and encoded from a second canvas.
	 */
	function jpegOf(source: HTMLCanvasElement, from: CanvasRenderingContext2D, quality: number) {
		const pixels = from.getImageData(0, 0, source.width, source.height);
		const data = pixels.data;
		for (let i = 3; i < data.length; i += 4) data[i] = 255;
		opaque ??= document.createElement('canvas');
		if (opaque.width !== source.width) opaque.width = source.width;
		if (opaque.height !== source.height) opaque.height = source.height;
		opaque.getContext('2d')!.putImageData(pixels, 0, 0);
		return opaque.toDataURL('image/jpeg', quality);
	}

	/** The bytes of the last I420 frame, written over by the next one. */
	let i420 = new Uint8Array(0);

	/** The canvas' pixels: the ones `toDataURL('image/png')` holds, or those as I420. */
	function pixelsOf(source: HTMLCanvasElement, from: CanvasRenderingContext2D, as: PixelFormat) {
		const { width, height } = source;
		const { data } = from.getImageData(0, 0, width, height);
		if (as === 'rgba') return data;
		const bytes = frameBytes(as, [width, height]);
		if (i420.length !== bytes) i420 = new Uint8Array(bytes);
		rgbaToI420(data, width, height, i420);
		return i420;
	}

	/**
	 * Posts the canvas' pixels. As a Blob, whose bytes the DevTools protocol leaves out of its
	 * request events (it repeats other bodies).
	 */
	async function postPixels(
		source: HTMLCanvasElement,
		from: CanvasRenderingContext2D,
		{ raw: url, as }: PostedFrame
	) {
		const answer = await fetch(url, {
			method: 'POST',
			body: new Blob([pixelsOf(source, from, as)])
		});
		if (!answer.ok) throw new Error(`the frame could not be handed over (HTTP ${answer.status})`);
	}

	/**
	 * The drawn canvas as a data URL: PNG, or JPEG with `{ jpeg: quality }`. With `{ raw: url, as }`
	 * its pixels are posted there and there is no image.
	 */
	async function imageOf(
		source: HTMLCanvasElement,
		from: CanvasRenderingContext2D,
		capture: true | { jpeg: number } | PostedFrame
	): Promise<string | undefined> {
		if (capture === true) return source.toDataURL('image/png');
		if ('jpeg' in capture) return jpegOf(source, from, capture.jpeg);
		await postPixels(source, from, capture);
	}

	/**
	 * Seek, repaint, draw. With `capture`, returns a data URL of the frame (html-in-canvas mode
	 * only): PNG, or JPEG with `capture: { jpeg: quality }` (0–1). With `{ raw: url, as }` it
	 * posts the pixels there instead.
	 */
	async function frame(
		n: number,
		capture: boolean | { jpeg: number } | PostedFrame = false
	): Promise<FrameResult> {
		const t0 = performance.now();
		// Force a fresh raster of the whole subtree: Chromium otherwise reuses cached raster for
		// transform-animated layers and the pixels depend on seek history.
		const how = options.invalidate ?? 'filters';
		// A filter on the stage would crash Chromium once a block nests a drawable canvas
		// (a WebGL canvas sampling its children), so such a stage is re-inserted instead. The
		// re-insert comes before the seek: a nested canvas re-inserted after its own paint is left
		// out of the next paint of the stage's canvas, and the frame would come out without it.
		const reattach = how === 'reattach' || (how === 'filters' && nested.length > 0);
		if (reattach && canvas) canvas.appendChild(stage!);
		// The seek may mount a nested canvas under the previous frame's filter, so the filter is
		// off during the seek and toggled after it. Nothing paints in between.
		if (how === 'filters') stage!.style.filter = '';
		const t = await applyTime(n);
		if (how === 'filters' && nested.length === 0)
			stage!.style.filter = ++seeks % 2 ? 'saturate(1)' : 'contrast(1)';
		await nextPaint();
		const paintMs = performance.now() - t0;
		let image: string | undefined;
		let drawMs: number | undefined;
		let encodeMs: number | undefined;
		if (ctx && canvas) {
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			ctx.drawElementImage!(stage!, 0, 0);
			await holdoutPass(ctx);
			await frontPass(ctx);
			segment?.painted();
			const t1 = performance.now();
			drawMs = t1 - t0 - paintMs;
			if (capture) {
				image = await imageOf(canvas, ctx, capture);
				encodeMs = performance.now() - t1;
			}
		} else segment?.painted();
		return { frame: n, t, image, paintMs, drawMs, encodeMs, mode };
	}

	/**
	 * A holdout insert (`layer: "behind"` in the inserts export): the subject, drawn alone where
	 * the program draws it over the clip, is erased from the captured clip, so the clip's alpha
	 * becomes alpha × (1 − subject alpha) and its colours stay.
	 */
	async function holdoutPass(c: Ctx2DWithElements) {
		const scene = segment;
		if (!scene?.holdout(true)) return;
		try {
			if ((options.invalidate ?? 'filters') === 'filters' && nested.length === 0)
				stage!.style.filter = ++seeks % 2 ? 'saturate(1)' : 'contrast(1)';
			await nextPaint();
			c.globalCompositeOperation = 'destination-out';
			c.drawElementImage!(stage!, 0, 0);
		} finally {
			c.globalCompositeOperation = 'source-over';
			scene.holdout(false);
		}
	}

	/**
	 * A holdout insert whose clip has a front part (see `<Front>`): the front part, left out of
	 * the first two passes, is drawn alone over what they left, so the holdout never cuts it.
	 */
	async function frontPass(c: Ctx2DWithElements) {
		const scene = segment;
		if (!scene?.frontPass(true)) return;
		try {
			if ((options.invalidate ?? 'filters') === 'filters' && nested.length === 0)
				stage!.style.filter = ++seeks % 2 ? 'saturate(1)' : 'contrast(1)';
			await nextPaint();
			c.drawElementImage!(stage!, 0, 0);
		} finally {
			scene.frontPass(false);
		}
	}

	function unload() {
		segment?.destroy();
		segment = null;
		if (active) {
			unmount(active.instance);
			active = null;
		}
		canvas?.remove();
		stage?.remove();
		canvas = null;
		ctx = null;
		stage = null;
		nested = [];
	}

	/**
	 * Run the clip's logic at the given frames without painting: collects exceptions (unknown
	 * cues, bad eases, maps going back in time) and wall-clock CSS animations.
	 */
	async function check(
		frames: number[]
	): Promise<{ errors: CheckIssue[]; warnings: CheckIssue[]; covers: CoverSample[] }> {
		const errors: CheckIssue[] = [];
		const warnings: CheckIssue[] = [];
		const covers: CoverSample[] = [];
		const seen = new Set<string>();
		if (stage) stage.style.filter = ''; // a frame's filter would fail a canvas mounted mid-clip
		for (const n of frames) {
			try {
				await applyTime(n);
			} catch (error) {
				const message = (error as Error).message;
				if (!errors.some((e) => e.message === message)) errors.push({ frame: n, message });
				if (!active && !segment) break; // unloaded to keep the page alive
				continue;
			}
			let measured: string[] = [];
			try {
				measured = (await segment?.measure(n)) ?? [];
			} catch (error) {
				const message = (error as Error).message;
				if (!errors.some((e) => e.message === message)) errors.push({ frame: n, message });
			}
			covers.push(...coverSample(n));
			for (const message of [...(segment?.warnings(n) ?? []), ...measured, ...flat3d(n)])
				if (!warnings.some((w) => w.message === message)) warnings.push({ frame: n, message });
			// broken math renders nothing and throws nothing: NaN/undefined in styles and SVG geometry
			if (stage && seen.size < 5) {
				for (const bad of findBadValues(stage)) {
					const key = `${bad.path}|${bad.attr}`;
					if (seen.has(key)) continue;
					seen.add(key);
					if (seen.size > 5) break;
					const token = (
						bad.attr === 'd'
							? /NaN|undefined|-?Infinity/
							: /(?<![A-Za-z])(NaN|undefined|-?Infinity)/
					).exec(bad.value);
					errors.push({
						frame: n,
						message: `${token?.[1] ?? token?.[0]} in <${bad.path.split(' > ').pop()} ${bad.attr}> (${bad.path}): ${bad.attr}="${bad.value}"`
					});
				}
			}
		}
		const running = document.getAnimations();
		if (running.length) {
			const where = running
				.slice(0, 3)
				.map((a) => {
					const el = (a.effect as KeyframeEffect | null)?.target as Element | null;
					return el ? describe(el) : 'element';
				})
				.join(', ');
			warnings.push({
				frame: frames[frames.length - 1] ?? 0,
				message: `${running.length} CSS animation(s)/transition(s) run on wall-clock time (${where}); they will not follow seeks. Drive them from clip time instead.`
			});
		}
		return { errors, warnings, covers };
	}

	/** Program mode: how much of the footage each clip hides at frame `n` (see `covers`). */
	function coverSample(n: number): CoverSample[] {
		return segment ? [{ frame: n, clips: segment.covers() }] : [];
	}

	/** Nested CSS 3D in clips on screen, which HTML-in-Canvas capture can draw flat. */
	function flat3d(n: number): string[] {
		if (mode !== 'html-in-canvas' || !segment) return [];
		return segment.nested3d(n).map(nested3dMessage);
	}

	/** Events the loaded clip's blocks recorded (`clip.event`, `use:motion`), in time order. */
	function events() {
		return active?.controller.clip.events() ?? [];
	}

	return { mode, load, loadSegment, frame, check, unload, events };
}

function describe(el: Element): string {
	// `className` of an SVG element is an SVGAnimatedString, not the class text.
	const cls = el.getAttribute('class');
	return `<${el.tagName.toLowerCase()}${el.id ? ` id="${el.id}"` : ''}${cls ? ` class="${cls}"` : ''}>`;
}
