/** A saved animation the recovery step removed, and why the strict schema refused it. */
export type DroppedAnimation = {
    componentId: string;
    animationId: string;
    issues: string;
};
/**
 * The component without the saved animations the strict schema refuses (a legacy `innerHTML`
 * tween, an object `fallbackValue`), each reported on `dropped` and with a warning. Everything
 * else is kept, so one stale tween no longer rejects the whole component. The input is not changed.
 */
export declare function recoverComponentAnimations<T>(component: T, dropped?: DroppedAnimation[]): T;
/**
 * The scene with `recoverComponentAnimations` applied to every component of every layer. Run it on
 * a saved scene before `SceneShape.parse`. The input is not changed.
 */
export declare function recoverSceneAnimations<T>(scene: T, dropped?: DroppedAnimation[]): T;
