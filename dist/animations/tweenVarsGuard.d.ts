/** Why a scene may not set this tween vars key, or null when it may. Case does not matter. */
export declare function blockedTweenVarKey(key: string): string | null;
/**
 * Why this GSAP callback (or its params) cannot be kept, or null when it can: a callback must be a
 * function and its params an array. Null for any other key.
 */
export declare function badTweenCallback(key: string, value: unknown): string | null;
export declare function isTweenCallbackKey(key: string): boolean;
export declare function isTweenEaseKey(key: string): boolean;
/** Why a scene may not use this ease, or null when it may. `""` leaves GSAP's default. */
export declare function easeProblem(ease: string): string | null;
/** Why the value of `ease` or `yoyoEase` cannot reach GSAP, or null when it can. */
export declare function badTweenEase(key: string, value: unknown): string | null;
export declare const TWEEN_VALUE_PROBLEM = "is not allowed in tween vars: a value must be a number, string, boolean, null, a fromData lookup or a byIndex expression. Nested objects such as css, keyframes or startAt are not supported.";
/** The kind of a scene's tween var value, or null when it is none GSAP may get. */
export declare function tweenVarValueKind(value: unknown): 'primitive' | 'fromData' | 'byIndex' | null;
/** A lookup's fallbackValue when it is a primitive, else undefined. */
export declare function primitiveFallback(lookup: {
    fallbackValue?: unknown;
}): unknown;
/**
 * A stagger with only the keys and values in STAGGER_KEYS, a number as it is, or undefined for
 * anything else. Returns the keys it dropped.
 */
export declare function sanitizeStagger(stagger: unknown): {
    value: unknown;
    dropped: string[];
};
/**
 * Why the builder drops this key for these targets, or null when it keeps it: a blocked key, or a
 * key that names a method on any target (GSAP would call it with the scene's value).
 */
export declare function droppedTweenVarKey(key: string, targets?: unknown): string | null;
/** The only values a scene's data lookup or byIndex expression may hand to GSAP. */
export declare function isTweenPrimitive(value: unknown): value is string | number | boolean | null;
