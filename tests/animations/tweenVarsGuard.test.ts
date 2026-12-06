import { afterEach, describe, expect, it, vi } from 'vitest';
import { gsap } from 'gsap';
import { ExpoScaleEase, RoughEase, SlowMo } from 'gsap/EasePack';
import { MotionPathPlugin } from 'gsap/MotionPathPlugin';

import { AnimationPresetShape, SceneShape } from '$lib';
import { AnimationBuilder } from '$lib/animations/animationBuilder.ts';
import { AnimationContext } from '$lib/animations/AnimationContext.ts';
import { GsapEngineAdaptor } from '$lib/animations/engines/GSAPEngineAdaptor.ts';
import { SplitTextCache } from '$lib/animations/SplitTextCache.ts';
import { AnimationHook } from '../../src/lib/components/hooks/AnimationHook.js';
import { easeProblem, sanitizeStagger } from '$lib/animations/tweenVarsGuard.ts';
import { ComponentAnimationTransformer } from '$lib/animations/transformers/AnimationReferenceTransformer.ts';
import * as systemPresets from '$lib/animations/presets/index.ts';

// The eases and plugins registerGsapPlugins() registers in the app.
gsap.registerPlugin(ExpoScaleEase, RoughEase, SlowMo, MotionPathPlugin);

// Markup a foreign scene could try to write into the live element.
const IMG = '<img src=x onerror=globalThis.__tweenPwned=1>';

type Tween = { method: 'to' | 'from' | 'fromTo' | 'set'; vars: Record<string, unknown> };

// A preset that skips schema parsing: the builder must hold even when the scene check is off
// (SceneBuilder.svelte.ts leaves SceneShape.parse commented out).
function unparsedPreset(tweens: Tween[]) {
	const timeline = [{ tweens }];
	return {
		preset: { id: 'p', timeline },
		duration: 1,
		getTimelineItems: () => timeline
	};
}

function mountTarget() {
	const target = document.createElement('div');
	target.textContent = 'hi';
	document.body.appendChild(target);
	return target;
}

function buildAndPlay(target: HTMLElement, tweens: Tween[], data: Record<string, unknown> = {}) {
	const context = new AnimationContext(
		target,
		unparsedPreset(tweens) as any,
		new SplitTextCache(),
		data
	);
	const timeline = new AnimationBuilder(context, new GsapEngineAdaptor()).build();
	timeline?.progress(0).progress(0.5).progress(1);
	return timeline;
}

function handlerAttributes(root: Element) {
	return [root, ...root.querySelectorAll('*')].flatMap((el) =>
		[...el.attributes].map((a) => a.name).filter((name) => name.toLowerCase().startsWith('on'))
	);
}

// Every way a scene could get markup, an inline handler or a method call onto the element.
const XSS_TWEENS: Array<[string, Tween]> = [
	['set innerHTML', { method: 'set', vars: { innerHTML: IMG } }],
	['set outerHTML', { method: 'set', vars: { outerHTML: IMG } }],
	['to innerHTML', { method: 'to', vars: { innerHTML: IMG, duration: 1 } }],
	[
		'fromTo with from.innerHTML',
		{ method: 'fromTo', vars: { from: { innerHTML: IMG }, opacity: 1, duration: 1 } }
	],
	[
		'byIndex expression returning markup',
		{ method: 'set', vars: { innerHTML: { type: 'byIndex', expression: `"${IMG}"` } } }
	],
	[
		'byIndex fallbackValue',
		{
			method: 'set',
			vars: { innerHTML: { type: 'byIndex', expression: 'Math.random()', fallbackValue: IMG } }
		}
	],
	[
		'fromData fallbackValue',
		{ method: 'set', vars: { innerHTML: { fromData: 'missing', fallbackValue: IMG } } }
	],
	['attr inline handler', { method: 'set', vars: { attr: { onmouseover: 'globalThis.__x=1' } } }],
	['attr src + onerror', { method: 'set', vars: { attr: { src: 'x', onerror: 'alert(1)' } } }],
	['mixed-case key', { method: 'set', vars: { InnerHTML: IMG, OUTERHTML: IMG } }],
	// Review of #154: GSAP applies the nested vars objects css, keyframes and startAt like vars.
	['css.innerHTML', { method: 'set', vars: { css: { innerHTML: IMG } } }],
	['css.attr handler', { method: 'set', vars: { css: { attr: { onmouseover: 'x()' } } } }],
	['keyframes array innerHTML', { method: 'to', vars: { keyframes: [{ innerHTML: IMG }] } }],
	[
		'keyframes array attr handler',
		{ method: 'to', vars: { keyframes: [{ attr: { onclick: 'x()' } }] } }
	],
	['keyframes object form', { method: 'to', vars: { keyframes: { innerHTML: [IMG, IMG] } } }],
	['startAt.innerHTML', { method: 'to', vars: { startAt: { innerHTML: IMG }, duration: 1 } }],
	[
		'startAt.attr handler',
		{ method: 'to', vars: { startAt: { attr: { onclick: 'x()' } }, duration: 1 } }
	],
	[
		'object fallbackValue in from',
		{
			method: 'fromTo',
			vars: {
				from: { css: { fromData: 'nope', fallbackValue: { innerHTML: IMG } } },
				opacity: 1,
				duration: 1
			}
		}
	],
	[
		'object fallbackValue of a top-level fromData',
		{ method: 'set', vars: { css: { fromData: 'nope', fallbackValue: { innerHTML: IMG } } } }
	],
	[
		'object fallbackValue of byIndex',
		{
			method: 'set',
			vars: { css: { type: 'byIndex', expression: 'data.x.y', fallbackValue: { innerHTML: IMG } } }
		}
	],
	[
		'__proto__ in from (JSON)',
		{
			method: 'fromTo',
			vars: JSON.parse(
				`{"from": {"__proto__": {"innerHTML": ${JSON.stringify(IMG)}}}, "opacity": 1}`
			)
		}
	],
	[
		'__proto__ lookup in from (JSON)',
		{
			method: 'fromTo',
			vars: JSON.parse(
				`{"from": {"__proto__": {"fromData": "nope", "fallbackValue": {"innerHTML": ${JSON.stringify(IMG)}}}}, "opacity": 1}`
			)
		}
	]
];

describe('tween vars cannot write markup into the element', () => {
	afterEach(() => {
		document.body.innerHTML = '';
		delete (globalThis as any).__tweenPwned;
		vi.restoreAllMocks();
	});

	it.each(XSS_TWEENS)('builder drops it: %s', (_name, tween) => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const target = mountTarget();
		buildAndPlay(target, [tween]);

		expect(target.isConnected).toBe(true);
		expect(target.innerHTML).toBe('hi');
		expect(document.querySelector('img')).toBeNull();
		expect(handlerAttributes(document.body)).toEqual([]);
	});

	it('builder never calls an element method named by a vars key', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const target = mountTarget();
		// Chrome's setHTMLUnsafe parses markup; GSAP calls a function-valued key with the value.
		const setHTMLUnsafe = vi.fn((html: string) => (target.innerHTML = html));
		const anyMethod = vi.fn();
		Object.assign(target, { setHTMLUnsafe, anyMethod });

		buildAndPlay(target, [
			{ method: 'set', vars: { setHTMLUnsafe: IMG, anyMethod: 'x' } },
			{ method: 'fromTo', vars: { from: { anyMethod: 'x' }, opacity: 1, duration: 1 } }
		]);

		expect(setHTMLUnsafe).not.toHaveBeenCalled();
		expect(anyMethod).not.toHaveBeenCalled();
		expect(document.querySelector('img')).toBeNull();
	});

	it('builder never calls an element method through css or keyframes', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const target = mountTarget();
		const click = vi.fn();
		target.addEventListener('click', click);

		buildAndPlay(target, [
			{ method: 'set', vars: { css: { remove: 1 } } },
			{ method: 'to', vars: { keyframes: [{ click: 1 }], duration: 1 } }
		]);

		expect(target.isConnected).toBe(true);
		expect(click).not.toHaveBeenCalled();
	});

	it.each([
		['onComplete', { onComplete: 'globalThis.__tweenPwned=1' }],
		['onUpdate', { onUpdate: 'x' }],
		['onStart with params', { onStart: 'x', onStartParams: [1] }]
	])('a string %s from a scene neither runs nor stops playback', (_name, callbacks) => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const target = mountTarget();
		expect(() =>
			buildAndPlay(target, [{ method: 'to', vars: { opacity: 0.5, duration: 1, ...callbacks } }])
		).not.toThrow();
		expect((globalThis as any).__tweenPwned).toBeUndefined();
		expect(target.style.opacity).toBe('0.5');
		expect(warn.mock.calls.some((call) => String(call[0]).includes('callback'))).toBe(true);
	});

	it('still runs a GSAP callback that code passes as a function', () => {
		const target = mountTarget();
		const onComplete = vi.fn();
		buildAndPlay(target, [
			{ method: 'to', vars: { opacity: 0.5, duration: 1, onComplete, onCompleteParams: [7] } }
		]);
		expect(onComplete).toHaveBeenCalledWith(7);
	});

	it('keeps the safe keys of a tween and says which key it dropped', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const target = mountTarget();
		const timeline = buildAndPlay(target, [
			{ method: 'set', vars: { innerHTML: IMG, opacity: 0.25 } }
		]);
		timeline?.progress(1);

		expect(target.style.opacity).toBe('0.25');
		expect(target.innerHTML).toBe('hi');
		expect(warn.mock.calls.some((call) => String(call[0]).includes('"innerHTML"'))).toBe(true);
	});
});

const BLOCKED_VARS: Array<[string, Record<string, unknown>]> = [
	['innerHTML', { innerHTML: IMG }],
	['outerHTML', { outerHTML: IMG }],
	['from.innerHTML', { from: { innerHTML: IMG }, opacity: 1 }],
	['byIndex innerHTML', { innerHTML: { type: 'byIndex', expression: '"<b>"' } }],
	['fromData innerHTML', { innerHTML: { fromData: 'missing', fallbackValue: IMG } }],
	['attr', { attr: { onmouseover: 'alert(1)' } }],
	['setHTMLUnsafe', { setHTMLUnsafe: IMG }],
	['srcdoc', { srcdoc: IMG }],
	['inline handler key', { onclick: 'alert(1)' }],
	['handler key spelled like a GSAP callback', { OnComplete: 'alert(1)' }],
	['mixed case', { InnerHtml: IMG }],
	['css.innerHTML', { css: { innerHTML: IMG } }],
	['css.attr', { css: { attr: { onmouseover: 'x()' } } }],
	['keyframes array', { keyframes: [{ innerHTML: IMG }] }],
	['keyframes array attr', { keyframes: [{ attr: { onclick: 'x()' } }] }],
	['keyframes object form', { keyframes: { innerHTML: [IMG, IMG] } }],
	['startAt.innerHTML', { startAt: { innerHTML: IMG } }],
	['startAt.attr', { startAt: { attr: { onclick: 'x()' } } }],
	['css.remove', { css: { remove: 1 } }],
	['keyframes click', { keyframes: [{ click: 1 }] }],
	['an unknown nested object', { motionPath: { path: '#p' } }],
	// Re-check of #154: GSAP looks a motionPath string up as a selector and throws in its ticker.
	['motionPath string', { motionPath: IMG }],
	['motionPath byIndex', { motionPath: { type: 'byIndex', expression: '"a b <"' } }],
	// Re-check of #154: a config ease with a huge number freezes the editor and render worker.
	['rough ease with 2^31-1 points', { ease: 'rough({ points: 2147483647 })' }],
	['positional rough ease', { ease: 'rough(2147483647)' }],
	['rough stagger ease', { stagger: { each: 0.1, ease: 'rough({ points: 2147483647 })' } }],
	['rough yoyoEase', { yoyoEase: 'rough({ points: 2147483647 })', repeat: 1, yoyo: true }],
	['rough ease in from', { from: { ease: 'rough({ points: 2147483647 })' }, opacity: 1 }],
	['ease from a data lookup', { ease: { fromData: 'myEase' } }],
	['yoyoEase from a data lookup', { yoyoEase: { fromData: 'myEase' } }],
	['nested config ease', { ease: 'rough({ template: rough({ points: 2147483647 }) })' }],
	['an array value', { x: [1, 2] }],
	[
		'object fallbackValue in from',
		{ from: { css: { fromData: 'nope', fallbackValue: { innerHTML: IMG } } }, opacity: 1 }
	],
	['object fallbackValue of fromData', { opacity: { fromData: 'nope', fallbackValue: { a: 1 } } }],
	[
		'object fallbackValue of byIndex',
		{ opacity: { type: 'byIndex', expression: 'index', fallbackValue: { a: 1 } } }
	],
	['string onComplete', { onComplete: 'globalThis.__p=1' }],
	['string onUpdate', { onUpdate: 'x' }],
	['constructor key', { constructor: 1 }],
	// zod would assign a JSON __proto__ key as the prototype of its output.
	[
		'__proto__ in from (JSON)',
		JSON.parse('{"from": {"__proto__": {"fromData": "nope", "fallbackValue": "x"}}, "opacity": 1}')
	],
	['top-level __proto__ (JSON)', JSON.parse('{"__proto__": {"innerHTML": "<b>"}, "opacity": 1}')]
];

function presetWith(vars: Record<string, unknown>) {
	return { id: 'p', timeline: [{ tweens: [{ method: 'set', vars }] }] };
}

function sceneWithVars(vars: Record<string, unknown>) {
	return {
		id: 's',
		settings: { width: 100, height: 100, duration: 2, fps: 30 },
		assets: [],
		layers: [
			{
				id: 'l',
				components: [
					{
						id: 't',
						type: 'TEXT',
						text: 'hi',
						timeline: { startAt: 0, endAt: 2 },
						appearance: {
							x: 0,
							y: 0,
							width: 100,
							height: 100,
							text: {
								fontFamily: 'Arial',
								fontSize: { value: 20, unit: 'px' },
								color: '#fff',
								textAlign: 'center'
							}
						},
						animations: {
							list: [{ id: 'a', name: 'a', startAt: 0, animation: presetWith(vars) }]
						}
					}
				]
			}
		]
	};
}

describe('tween vars in the animation schema', () => {
	it.each(BLOCKED_VARS)('the preset schema rejects %s with a clear error', (_name, vars) => {
		const result = AnimationPresetShape.safeParse(presetWith(vars));
		expect(result.success).toBe(false);
		const messages = result.error!.issues.map((issue) => issue.message).join('\n');
		expect(messages).toMatch(/not allowed in tween vars/);
	});

	it.each(BLOCKED_VARS)('the scene schema rejects %s', (_name, vars) => {
		expect(SceneShape.safeParse(sceneWithVars(vars)).success).toBe(false);
	});

	it('still accepts ordinary tween vars', () => {
		const vars = {
			from: { opacity: 0, y: 20, color: '#fff' },
			opacity: 1,
			x: { type: 'byIndex', expression: 'index * 10' },
			color: { fromData: 'highlightColors', mode: 'cycle', fallbackValue: '#f00' },
			textShadow: '0 0 4px #000',
			duration: 1,
			ease: 'power2.out',
			yoyoEase: true,
			stagger: { each: 0.1, ease: 'back.out(1.7)' },
			onComplete: () => undefined,
			onCompleteParams: [1]
		};
		expect(AnimationPresetShape.safeParse(presetWith(vars)).success).toBe(true);
		expect(SceneShape.safeParse(sceneWithVars(vars)).success).toBe(true);
	});
});

function builder(data: Record<string, unknown> = {}): any {
	const context = {
		preset: { preset: {} },
		getAllData: () => data,
		getData: (key: string) => (Object.hasOwn(data, key) ? data[key] : undefined)
	};
	return new AnimationBuilder(context as any, { createTimeline: () => ({}) } as any);
}

describe('resolveTweenVars keeps its other rules', () => {
	it.each([
		['1px 1px red', '0 0 2px blue', '1px 1px red, 0 0 2px blue'],
		['1px 1px red', 'none', 'none'],
		['1px 1px red', '', ''],
		['none', '0 0 2px blue', '0 0 2px blue'],
		['', '0 0 2px blue', '0 0 2px blue']
	])('merges the component shadow %j with the animation shadow %j', (own, animated, expected) => {
		const vars = builder({ textShadow: own }).resolveTweenVars({ textShadow: animated });
		expect(vars.textShadow).toBe(expected);
	});

	it('resolves stagger with the duration resolved before it', () => {
		const resolveStagger = vi.fn(() => 'stagger');
		const context = { preset: { preset: {} }, getAllData: () => ({}), getData: () => undefined };
		const engine = { createTimeline: () => ({}), resolveStagger };
		const vars = (new AnimationBuilder(context as any, engine as any) as any).resolveTweenVars({
			duration: 2,
			stagger: { each: 0.1 },
			from: { opacity: 0 }
		});
		expect(vars).toEqual({ duration: 2, stagger: 'stagger', from: { opacity: 0 } });
		expect(resolveStagger).toHaveBeenCalledWith({ each: 0.1 }, context, 2);
	});

	it('keeps only the known stagger keys', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const resolveStagger = vi.fn((stagger) => stagger);
		const context = { preset: { preset: {} }, getAllData: () => ({}), getData: () => undefined };
		const engine = { createTimeline: () => ({}), resolveStagger };
		const vars = (new AnimationBuilder(context as any, engine as any) as any).resolveTweenVars({
			stagger: {
				each: 0.1,
				amount: 1,
				from: 'center',
				grid: ['auto', 3],
				axis: 'x',
				ease: 'power1.in',
				innerHTML: IMG,
				onComplete: 'x',
				attr: { onclick: 'x()' }
			}
		});
		expect(vars.stagger).toEqual({
			each: 0.1,
			amount: 1,
			from: 'center',
			grid: ['auto', 3],
			axis: 'x',
			ease: 'power1.in'
		});
	});

	it('builds from without a scene-set prototype', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const vars = builder().resolveTweenVars(
			JSON.parse('{"from": {"__proto__": {"innerHTML": "<b>"}, "opacity": 0}}')
		);
		expect(Object.getPrototypeOf(vars.from)).toBe(Object.prototype);
		expect('innerHTML' in vars.from).toBe(false);
		expect(vars.from).toEqual({ opacity: 0 });
	});

	it('passes a non-object from and a zero stagger through unchanged', () => {
		const vars = builder().resolveTweenVars({ from: 'start', stagger: 0, opacity: 1 });
		expect(vars).toEqual({ from: 'start', stagger: 0, opacity: 1 });
	});
});

describe('values handed to GSAP are primitives', () => {
	afterEach(() => vi.restoreAllMocks());

	const data = {
		fn: () => 'called',
		obj: { a: 1 },
		list: [1, 2],
		mixed: [1, { a: 1 }, () => 'called', 'two', null, true],
		text: 'hello'
	};

	it.each([
		['data.fn', 0.5],
		['data.obj', 0.5],
		['data.list', 0.5],
		['data.list[1]', 2],
		['data.text', 'hello'],
		['index > 5', false],
		['null', null]
	])('byIndex %s resolves to %s', (expression, expected) => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const vars = builder(data).resolveTweenVars({
			opacity: { type: 'byIndex', expression, fallbackValue: 0.5 }
		});
		expect(vars.opacity(0)).toBe(expected);
	});

	it.each([
		['fn', 0.5],
		['obj', 0.5]
	])('fromData %s uses the fallback', (key, expected) => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const vars = builder(data).resolveTweenVars({
			opacity: { fromData: key, fallbackValue: 0.5 }
		});
		expect(vars.opacity).toBe(expected);
	});

	it('fromData arrays hand only primitive entries to GSAP', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const vars = builder(data).resolveTweenVars({
			opacity: { fromData: 'mixed', fallbackValue: 0.5 }
		});
		expect([0, 1, 2, 3, 4, 5, 6].map((i) => vars.opacity(i))).toEqual([
			1,
			0.5,
			0.5,
			'two',
			null,
			true,
			1
		]);
	});
});

describe('AnimationContext.getData', () => {
	it('reads only the data it was given, never the prototype', () => {
		const target = mountTarget();
		const context = new AnimationContext(target, unparsedPreset([]) as any, new SplitTextCache(), {
			answer: 42
		});
		expect(context.getData('answer')).toBe(42);
		expect(context.getData('textShadow')).toBe('');
		for (const key of [
			'constructor',
			'toString',
			'__proto__',
			'__defineGetter__',
			'hasOwnProperty'
		]) {
			expect(context.getData(key)).toBeUndefined();
		}
		target.remove();
	});

	it('a fromData lookup of a prototype key uses the fallback', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const target = mountTarget();
		const context = new AnimationContext(target, unparsedPreset([]) as any, new SplitTextCache());
		const resolved = (
			new AnimationBuilder(context, new GsapEngineAdaptor()) as any
		).resolveTweenVars({ opacity: { fromData: 'constructor', fallbackValue: 0.5 } });
		expect(resolved.opacity).toBe(0.5);
		target.remove();
		vi.restoreAllMocks();
	});
});

function hookHarness(vars: Record<string, unknown>) {
	const main = gsap.timeline({ paused: true });
	const target = mountTarget();
	const context = {
		data: { animations: { enabled: true } },
		contextData: {
			id: 'text-card',
			type: 'TEXT',
			timeline: { startAt: 0, endAt: 4 },
			animations: {
				enabled: true,
				list: [
					{
						id: 'bad-anim',
						name: 'Bad',
						startAt: 0,
						animation: { id: 'bad-preset', timeline: [{ tweens: [{ method: 'set', vars }] }] }
					}
				]
			},
			appearance: {}
		},
		resources: new Map<string, unknown>([['animationTarget', target]]),
		duration: 4,
		isActive: true,
		disabled: false
	} as any;
	const hook = new AnimationHook({
		timelineManager: {
			addLabel: (label: string, position: number) => main.addLabel(label, position),
			add: (timeline: gsap.core.Timeline, position: gsap.Position) => main.add(timeline, position)
		} as any,
		componentAnimationTransformer: {
			normalize: (value: unknown) => ({ preset: value, issues: null })
		} as any,
		splitTextCache: { clearCache: vi.fn(), getSplitText: vi.fn() } as any
	});
	return { hook, context, main, target };
}

describe('AnimationHook skipping an invalid animation', () => {
	afterEach(() => {
		document.body.innerHTML = '';
		vi.restoreAllMocks();
	});

	it.each([
		[
			'an unsupported byIndex expression',
			{ opacity: { type: 'byIndex', expression: 'Math.random()' } }
		],
		['markup in tween vars', { innerHTML: IMG }],
		['css.innerHTML', { css: { innerHTML: IMG } }],
		['css.attr handler', { css: { attr: { onmouseover: 'x()' } } }],
		['keyframes', { keyframes: [{ innerHTML: IMG }], duration: 1 }],
		['startAt', { startAt: { innerHTML: IMG }, duration: 1 }],
		['a string onComplete', { opacity: 0.5, duration: 1, onComplete: 'x' }]
	])('warns which animation it dropped for %s', async (_name, vars) => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { hook, context, main, target } = hookHarness(vars);
		await hook.handle('setup', context);
		main.seek(1, false);

		expect(target.innerHTML).toBe('hi');
		const messages = warn.mock.calls.map((call) => call.map(String).join(' ')).join('\n');
		expect(messages).toContain('bad-anim');
		main.kill();
	});

	// The review's end-to-end path: a scene that passed SceneShape, set up by the hook, then seeked.
	it.each([
		['css.innerHTML', { css: { innerHTML: IMG } }],
		['css.attr handler', { css: { attr: { onmouseover: 'x()' } } }],
		['keyframes', { keyframes: [{ innerHTML: IMG }], duration: 1 }],
		['startAt', { startAt: { innerHTML: IMG }, duration: 1 }],
		['a string onComplete', { opacity: 0.5, duration: 1, onComplete: 'x' }]
	])('a scene with %s fails SceneShape and plays clean', async (_name, vars) => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(SceneShape.safeParse(sceneWithVars(vars)).success).toBe(false);
		const { hook, context, main, target } = hookHarness(vars);
		await hook.handle('setup', context);
		expect(() => main.seek(1, false)).not.toThrow();

		expect(target.innerHTML).toBe('hi');
		expect(document.querySelector('img')).toBeNull();
		expect(handlerAttributes(document.body)).toEqual([]);
		main.kill();
	});
});

// Re-check of #154, R1: GSAP builds a config ease (`rough({ points })`) when the tween is created,
// so one string from a shared scene or an agent could freeze the editor and the render worker.
describe('config eases from a scene', () => {
	afterEach(() => vi.restoreAllMocks());

	// 5e6 points take seconds in GSAP; the full 2^31-1 would take over an hour. No space after `{`:
	// GSAP does not trim the first key of a config object.
	const SLOW = 'rough({points: 5000000})';

	it.each([
		['ease', { ease: SLOW, x: 10, duration: 1 }],
		['positional rough', { ease: 'rough(5000000)', x: 10, duration: 1 }],
		['stagger.ease', { x: 10, duration: 1, stagger: { each: 0.1, ease: SLOW } }],
		['yoyoEase', { x: 10, duration: 1, repeat: 1, yoyo: true, yoyoEase: SLOW }],
		['from.ease', { from: { x: 0, ease: SLOW }, x: 10, duration: 1 }]
	])('the builder drops a huge %s quickly', (_name, vars) => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const target = mountTarget();
		const method = 'from' in vars ? 'fromTo' : 'to';
		const started = performance.now();
		buildAndPlay(target, [{ method, vars }]);
		expect(performance.now() - started).toBeLessThan(500);
		expect(warn.mock.calls.some((call) => String(call[0]).includes('ease'))).toBe(true);
	});

	it.each([
		'none',
		'',
		'power2.out',
		'expo.inOut',
		'Power2.easeOut',
		'back.out',
		'back.out(1.7)',
		'elastic.out(1, 0.3)',
		'steps(12)',
		'slow(0.7, 0.7, false)',
		'expoScale(0.5, 7, none)',
		'rough({ strength: 2, points: 50, template: none.out, taper: none, randomize: true, clamp: false })'
	])('accepts the ease %j', (ease) => {
		expect(easeProblem(ease)).toBeNull();
	});

	it.each([
		'rough({ points: 2147483647 })',
		'rough({points:2147483647})',
		'rough(2147483647)',
		'rough({ points: 1e9 })',
		'rough({ points: 0x7fffffff })',
		'rough({ points: Infinity })',
		'steps(1001)',
		'rough({ template: rough({ points: 2147483647 }) })',
		'rough({ points: 50 }',
		'power2.out()()',
		'M0,0 C0.5,0 0.5,1 1,1',
		'power2.out; x',
		`rough({ strength: ${'1'.repeat(300)} })`
	])('refuses the ease %j', (ease) => {
		expect(easeProblem(ease)).toMatch(/not allowed in tween vars/);
	});

	// linesJiggle uses rough({ …, points: 50, … }).
	it.each(Object.entries(systemPresets))(
		'the system preset %s still passes the schema',
		(_name, preset) => {
			expect(AnimationPresetShape.safeParse(preset).success).toBe(true);
		}
	);

	it.each([
		['a fromData ease', { ease: { fromData: 'myEase' } }],
		['a number ease', { ease: 2 }],
		['a byIndex yoyoEase', { yoyoEase: { type: 'byIndex', expression: '"none"' } }],
		['a huge yoyoEase string', { yoyoEase: 'rough(2147483647)' }]
	])('the builder drops %s', (_name, vars) => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const resolved = builder({ myEase: 'rough(2147483647)' }).resolveTweenVars({
			...vars,
			opacity: 1
		});
		expect(resolved).toEqual({ opacity: 1 });
		expect(warn.mock.calls.some((call) => String(call[0]).includes('ease'))).toBe(true);
	});

	it('keeps an ordinary ease, a config ease and yoyoEase true', () => {
		const vars = builder().resolveTweenVars({
			ease: 'back.out(1.7)',
			yoyoEase: true,
			from: { ease: 'power2.in', opacity: 0 }
		});
		expect(vars).toEqual({
			ease: 'back.out(1.7)',
			yoyoEase: true,
			from: { ease: 'power2.in', opacity: 0 }
		});
	});
});

// Re-check of #154, R2: GSAP looks a motionPath string up with querySelector and throws in its ticker.
describe('motionPath from a scene', () => {
	afterEach(() => vi.restoreAllMocks());

	it.each([
		['a selector GSAP cannot parse', 'a b <'],
		['markup', IMG]
	])('the builder drops %s and playback does not throw', (_name, motionPath) => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const target = mountTarget();
		expect(() =>
			buildAndPlay(target, [{ method: 'to', vars: { motionPath, opacity: 0.5, duration: 1 } }])
		).not.toThrow();
		expect(target.style.opacity).toBe('0.5');
		expect(warn.mock.calls.some((call) => String(call[0]).includes('"motionPath"'))).toBe(true);
	});
});

// Re-check of #154, R3: a textShadow lookup is resolved before it is merged with the component's.
describe('textShadow lookups', () => {
	it.each([
		['the component has a shadow', '1px 1px red', '1px 1px red, 0 0 2px blue'],
		['the component has none', 'none', '0 0 2px blue']
	])('resolves a fromData textShadow when %s', (_name, own, expected) => {
		const vars = builder({ textShadow: own, glow: '0 0 2px blue' }).resolveTweenVars({
			textShadow: { fromData: 'glow' }
		});
		expect(vars.textShadow).toBe(expected);
	});

	it('resolves a missing lookup to its fallback', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const vars = builder({ textShadow: '1px 1px red' }).resolveTweenVars({
			textShadow: { fromData: 'nope', fallbackValue: '0 0 3px green' }
		});
		expect(vars.textShadow).toBe('1px 1px red, 0 0 3px green');
	});

	it('merges each value of a per-target lookup', () => {
		const vars = builder({
			textShadow: '1px 1px red',
			glows: ['0 0 1px a', '0 0 2px b']
		}).resolveTweenVars({ textShadow: { fromData: 'glows' } });
		expect(vars.textShadow(0)).toBe('1px 1px red, 0 0 1px a');
		expect(vars.textShadow(1)).toBe('1px 1px red, 0 0 2px b');
		const byIndex = builder({ textShadow: '1px 1px red' }).resolveTweenVars({
			textShadow: { type: 'byIndex', expression: 'index === 0 ? "0 0 4px c" : "none"' }
		});
		expect(byIndex.textShadow(0)).toBe('1px 1px red, 0 0 4px c');
		expect(byIndex.textShadow(1)).toBe('none');
	});

	it('never hands GSAP [object Object]', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const target = mountTarget();
		target.style.textShadow = '1px 1px red';
		buildAndPlay(target, [{ method: 'set', vars: { textShadow: { fromData: 'glow' } } }], {
			glow: '0 0 2px blue'
		});
		expect(target.style.textShadow).not.toContain('object');
		expect(target.style.textShadow).toContain('blue');
	});
});

// CodeRabbit on #154: callbacks in vars.from, a bare stagger grid, inline animations the
// transformer refuses.
describe('callbacks in vars.from', () => {
	it.each([
		['a string onComplete', { onComplete: 'done' }],
		['a string onStart', { onStart: 'x()' }],
		['onCompleteParams that are not an array', { onCompleteParams: 'x' }]
	])('the schema rejects %s in from', (_name, from) => {
		const vars = { from: { opacity: 0, ...from }, opacity: 1, duration: 1 };
		const fromTo = { id: 'p', timeline: [{ tweens: [{ method: 'fromTo', vars }] }] };
		const result = AnimationPresetShape.safeParse(fromTo);
		expect(result.success).toBe(false);
		expect(result.error!.issues.map((issue) => issue.path.join('.')).join('\n')).toMatch(
			/vars\.from\.on/
		);
	});

	it('still accepts a function code passes in from', () => {
		const vars = { from: { opacity: 0, onComplete: () => undefined }, opacity: 1, duration: 1 };
		const fromTo = { id: 'p', timeline: [{ tweens: [{ method: 'fromTo', vars }] }] };
		expect(AnimationPresetShape.safeParse(fromTo).success).toBe(true);
	});
});

describe('a bare stagger grid', () => {
	it("keeps grid: 'auto' for the direct builder", () => {
		expect(sanitizeStagger({ grid: 'auto', each: 0.1 })).toEqual({
			value: { grid: 'auto', each: 0.1 },
			dropped: []
		});
	});

	it('still drops any other grid string', () => {
		expect(sanitizeStagger({ grid: 'x', each: 0.1 })).toEqual({
			value: { each: 0.1 },
			dropped: ['grid']
		});
	});
});

describe('AnimationHook with an inline animation the transformer refuses', () => {
	afterEach(() => {
		document.body.innerHTML = '';
		vi.restoreAllMocks();
	});

	it('warns with both ids and keeps the sibling animations', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { hook, context, main, target } = hookHarness({});
		hook.animTransformer = new ComponentAnimationTransformer({
			animationPresetsRegister: { getPresets: () => new Map() } as any
		});
		context.contextData.animations.list = [
			{
				id: 'bad-keyframe',
				name: 'Bad',
				startAt: 0,
				animation: {
					tween: {
						method: 'set',
						vars: { x: { type: 'byIndex', expression: '1', fallbackValue: { innerHTML: IMG } } }
					}
				}
			},
			{ id: 'bad-inline', name: 'Bad', startAt: 0, animation: presetWith({ innerHTML: IMG }) },
			{ id: 'good', name: 'Good', startAt: 0, animation: presetWith({ opacity: 0.25 }) }
		];

		await hook.handle('setup', context);
		main.seek(1, false);

		expect(target.style.opacity).toBe('0.25');
		expect(target.innerHTML).toBe('hi');
		const messages = warn.mock.calls.map((call) => call.map(String).join(' ')).join('\n');
		expect(messages).toMatch(/"bad-keyframe" on component "text-card".*fallbackValue/);
		expect(messages).toMatch(/"bad-inline" on component "text-card".*not allowed in tween vars/);
		main.kill();
	});

	it('warns once while the component stays active, and again after a refresh', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { hook, context, main } = hookHarness({ innerHTML: IMG });

		await hook.handle('setup', context);
		await hook.handle('update', context);
		await hook.handle('update', context);
		expect(warn).toHaveBeenCalledTimes(1);

		await hook.handle('refresh', context);
		expect(warn).toHaveBeenCalledTimes(2);
		main.kill();
	});
});
