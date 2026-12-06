/**
 * Tween vars come from scene JSON, and a scene may come from someone else. GSAP applies a vars key
 * it has no plugin for as a CSS property, or else straight onto the target: a markup property
 * becomes live DOM, its attr plugin sets attributes (inline `on*` handlers included), and a key that
 * names one of the target's methods gets called with the scene's value (`setHTMLUnsafe`). Some keys
 * hold whole vars objects GSAP applies the same way (`css`, `keyframes`, `startAt`), so a value may
 * only be a primitive or a data lookup (`fromData`, `byIndex`), never an object; `from` and
 * `stagger` are the two exceptions and get their own rules. An ease is a name or a config ease with
 * small numbers, since GSAP builds it as the tween is created and a huge one freezes playback. The
 * scene schema refuses all of this so an author gets a clear error, and the AnimationBuilder drops
 * it again, at every level, because not every path parses the scene first.
 */
const BLOCKED_TWEEN_VAR_KEYS = new Set([
	'innerhtml',
	'outerhtml',
	'attr', // GSAP AttrPlugin: setAttribute with any name, so on* handlers, src, href
	'text', // GSAP TextPlugin, should it ever be registered
	'sethtmlunsafe',
	'insertadjacenthtml',
	'srcdoc',
	'src',
	'href',
	// Nested vars objects GSAP applies like vars. The value rule below refuses any object anyway.
	'css',
	'keyframes',
	'startat',
	'modifiers',
	// GSAP's MotionPathPlugin looks a string up with querySelector and throws in its ticker.
	'motionpath',
	// A JSON `__proto__` key becomes the prototype of an object built from it.
	'__proto__',
	'constructor',
	'prototype'
]);

// GSAP's own callbacks. Only code can pass the function they need: a scene's JSON can only hold a
// string, which GSAP never runs but throws on when it calls it, stopping playback. Any other `on*`
// key is refused.
const GSAP_CALLBACKS = [
	'onStart',
	'onUpdate',
	'onComplete',
	'onRepeat',
	'onReverseComplete',
	'onInterrupt'
];
const GSAP_CALLBACK_KEYS = new Set(GSAP_CALLBACKS);
const GSAP_CALLBACK_PARAMS_KEYS = new Set(GSAP_CALLBACKS.map((name) => `${name}Params`));

/** Why a scene may not set this tween vars key, or null when it may. Case does not matter. */
export function blockedTweenVarKey(key: string): string | null {
	if (GSAP_CALLBACK_KEYS.has(key) || GSAP_CALLBACK_PARAMS_KEYS.has(key)) return null;
	const lower = key.toLowerCase();
	if (!BLOCKED_TWEEN_VAR_KEYS.has(lower) && !lower.startsWith('on')) return null;
	return `"${key}" is not allowed in tween vars: it would write markup, an event handler or a URL into the element. Animate CSS or transform properties instead.`;
}

/**
 * Why this GSAP callback (or its params) cannot be kept, or null when it can: a callback must be a
 * function and its params an array. Null for any other key.
 */
export function badTweenCallback(key: string, value: unknown): string | null {
	if (GSAP_CALLBACK_KEYS.has(key) && typeof value !== 'function')
		return `"${key}" is a GSAP callback: only code can pass one, as a function. A scene's value is never run and would stop playback.`;
	if (GSAP_CALLBACK_PARAMS_KEYS.has(key) && !Array.isArray(value))
		return `"${key}" holds the params of a GSAP callback and must be an array.`;
	return null;
}

export function isTweenCallbackKey(key: string): boolean {
	return GSAP_CALLBACK_KEYS.has(key) || GSAP_CALLBACK_PARAMS_KEYS.has(key);
}

// GSAP builds a config ease (`rough({ points: 50 })`, `back.out(1.7)`) when the tween is created,
// and RoughEase's cost grows with its points: 2^31-1 of them would freeze the editor and the render
// worker. So a scene's ease is a name, optionally with a config of small numbers and plain words
// (`none.out`, `false`), and nothing else GSAP would parse.
const EASE_PATTERN = /^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z]+)?(?:\(([^(){}]*|\{[^(){}]*\})\))?$/;
const EASE_WORD = /^[A-Za-z][A-Za-z0-9.]*$/;
const EASE_CONFIG_KEY = /^[A-Za-z]+$/;
const MAX_EASE_LENGTH = 200;
const MAX_EASE_NUMBER = 1000;
const EASE_KEYS = new Set(['ease', 'yoyoEase']);

export function isTweenEaseKey(key: string): boolean {
	return EASE_KEYS.has(key);
}

function isEaseConfigValue(raw: string): boolean {
	const value = raw.trim();
	if (value === '') return false;
	const number = Number(value);
	if (!Number.isNaN(number)) return Math.abs(number) <= MAX_EASE_NUMBER;
	return EASE_WORD.test(value);
}

function isEaseConfigEntry(entry: string): boolean {
	const colon = entry.indexOf(':');
	return (
		colon > 0 &&
		EASE_CONFIG_KEY.test(entry.slice(0, colon).trim()) &&
		isEaseConfigValue(entry.slice(colon + 1))
	);
}

function isEaseConfig(config: string): boolean {
	if (config.trim() === '') return true;
	if (!config.startsWith('{')) return config.split(',').every(isEaseConfigValue);
	return config.slice(1, -1).split(',').every(isEaseConfigEntry);
}

/** Why a scene may not use this ease, or null when it may. `""` leaves GSAP's default. */
export function easeProblem(ease: string): string | null {
	const match = ease.length <= MAX_EASE_LENGTH ? EASE_PATTERN.exec(ease) : null;
	if (ease === '' || (match && (match[1] === undefined || isEaseConfig(match[1])))) return null;
	return `The ease "${ease.slice(0, 60)}" is not allowed in tween vars: use an ease name such as power2.out, or a config of numbers up to ${MAX_EASE_NUMBER} such as back.out(1.7).`;
}

/** Why the value of `ease` or `yoyoEase` cannot reach GSAP, or null when it can. */
export function badTweenEase(key: string, value: unknown): string | null {
	if (key === 'yoyoEase' && typeof value === 'boolean') return null;
	if (typeof value === 'string') return easeProblem(value);
	return `"${key}" is not allowed in tween vars as anything but an ease name string.`;
}

export const TWEEN_VALUE_PROBLEM =
	'is not allowed in tween vars: a value must be a number, string, boolean, null, a fromData lookup or a byIndex expression. Nested objects such as css, keyframes or startAt are not supported.';

/** The kind of a scene's tween var value, or null when it is none GSAP may get. */
export function tweenVarValueKind(value: unknown): 'primitive' | 'fromData' | 'byIndex' | null {
	if (isTweenPrimitive(value)) return 'primitive';
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
	const lookup = value as { fromData?: unknown; type?: unknown; expression?: unknown };
	if (lookup.type === 'byIndex') return typeof lookup.expression === 'string' ? 'byIndex' : null;
	return typeof lookup.fromData === 'string' ? 'fromData' : null;
}

/** A lookup's fallbackValue when it is a primitive, else undefined. */
export function primitiveFallback(lookup: { fallbackValue?: unknown }): unknown {
	return isTweenPrimitive(lookup.fallbackValue) ? lookup.fallbackValue : undefined;
}

// GSAP takes `'auto'` (measure the grid from the targets' layout) or `[rows, columns]`.
function isStaggerGrid(value: unknown): boolean {
	if (value === 'auto') return true;
	return (
		Array.isArray(value) &&
		value.length === 2 &&
		value.every((cell) => cell === 'auto' || typeof cell === 'number')
	);
}

// The stagger keys GSAP and the engine adaptor read, each with the values it may hold.
const STAGGER_KEYS: Record<string, (value: unknown) => boolean> = {
	each: (value) => typeof value === 'number',
	amount: (value) => typeof value === 'number',
	from: (value) => typeof value === 'number' || typeof value === 'string',
	grid: isStaggerGrid,
	axis: (value) => value === 'x' || value === 'y',
	ease: (value) => typeof value === 'string' && easeProblem(value) === null,
	type: (value) => value === 'fromData',
	dataKey: (value) => typeof value === 'string',
	referencePoint: (value) => typeof value === 'string'
};

/**
 * A stagger with only the keys and values in STAGGER_KEYS, a number as it is, or undefined for
 * anything else. Returns the keys it dropped.
 */
export function sanitizeStagger(stagger: unknown): { value: unknown; dropped: string[] } {
	if (typeof stagger === 'number') return { value: stagger, dropped: [] };
	if (typeof stagger !== 'object' || stagger === null || Array.isArray(stagger))
		return { value: undefined, dropped: ['stagger'] };
	const value: Record<string, unknown> = {};
	const dropped: string[] = [];
	for (const [key, entry] of Object.entries(stagger)) {
		if (Object.hasOwn(STAGGER_KEYS, key) && STAGGER_KEYS[key](entry)) value[key] = entry;
		else dropped.push(key);
	}
	return { value, dropped };
}

function targetList(targets: unknown): unknown[] {
	if (Array.isArray(targets)) return targets;
	// HTMLCollection, NodeList; an element itself (a <select> or <form> is iterable) is one target.
	const isCollection =
		typeof targets === 'object' &&
		targets !== null &&
		!('nodeType' in targets) &&
		typeof (targets as Iterable<unknown>)[Symbol.iterator] === 'function';
	return isCollection ? Array.from(targets as Iterable<unknown>) : [targets];
}

/**
 * Why the builder drops this key for these targets, or null when it keeps it: a blocked key, or a
 * key that names a method on any target (GSAP would call it with the scene's value).
 */
export function droppedTweenVarKey(key: string, targets?: unknown): string | null {
	const blocked = blockedTweenVarKey(key);
	if (blocked) return blocked;
	const namesMethod = targetList(targets).some(
		(target) =>
			typeof target === 'object' &&
			target !== null &&
			typeof (target as Record<string, unknown>)[key] === 'function'
	);
	return namesMethod ? `"${key}" names a method of the animation target.` : null;
}

/** The only values a scene's data lookup or byIndex expression may hand to GSAP. */
export function isTweenPrimitive(value: unknown): value is string | number | boolean | null {
	return (
		value === null ||
		typeof value === 'string' ||
		typeof value === 'number' ||
		typeof value === 'boolean'
	);
}
