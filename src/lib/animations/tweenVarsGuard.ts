/**
 * Tween vars come from scene JSON, and a scene may come from someone else. GSAP applies a vars key
 * it has no plugin for as a CSS property, or else straight onto the target: a markup property
 * becomes live DOM, its attr plugin sets attributes (inline `on*` handlers included), and a key that
 * names one of the target's methods gets called with the scene's value (`setHTMLUnsafe`). The scene
 * schema refuses these keys so an author gets a clear error, and the AnimationBuilder drops them
 * again, because not every path parses the scene first.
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
	'href'
]);

// GSAP's own callbacks (and their params). Code that builds a scene may pass functions here; a
// string from JSON is never run. Any other `on*` key is refused.
const GSAP_CALLBACK_KEYS = new Set(
	['onStart', 'onUpdate', 'onComplete', 'onRepeat', 'onReverseComplete', 'onInterrupt'].flatMap(
		(name) => [name, `${name}Params`]
	)
);

/** Why a scene may not set this tween vars key, or null when it may. Case does not matter. */
export function blockedTweenVarKey(key: string): string | null {
	if (GSAP_CALLBACK_KEYS.has(key)) return null;
	const lower = key.toLowerCase();
	if (!BLOCKED_TWEEN_VAR_KEYS.has(lower) && !lower.startsWith('on')) return null;
	return `"${key}" is not allowed in tween vars: it would write markup, an event handler or a URL into the element. Animate CSS or transform properties instead.`;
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
