/** Why a scene may not set this tween vars key, or null when it may. Case does not matter. */
export declare function blockedTweenVarKey(key: string): string | null;
/**
 * Why the builder drops this key for these targets, or null when it keeps it: a blocked key, or a
 * key that names a method on any target (GSAP would call it with the scene's value).
 */
export declare function droppedTweenVarKey(key: string, targets?: unknown): string | null;
/** The only values a scene's data lookup or byIndex expression may hand to GSAP. */
export declare function isTweenPrimitive(value: unknown): value is string | number | boolean | null;
