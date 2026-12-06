import { AnimationShape } from './components.js';
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function idOf(value) {
    return isRecord(value) && (typeof value.id === 'string' || typeof value.id === 'number')
        ? String(value.id)
        : '(no id)';
}
function animationIssues(entry) {
    const result = AnimationShape.safeParse(entry);
    if (result.success)
        return null;
    return result.error.issues
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ');
}
/**
 * The component without the saved animations the strict schema refuses (a legacy `innerHTML`
 * tween, an object `fallbackValue`), each reported on `dropped` and with a warning. Everything
 * else is kept, so one stale tween no longer rejects the whole component. The input is not changed.
 */
export function recoverComponentAnimations(component, dropped = []) {
    if (!isRecord(component) || !isRecord(component.animations))
        return component;
    const list = component.animations.list;
    if (!Array.isArray(list))
        return component;
    const componentId = idOf(component);
    const kept = list.filter((entry) => {
        const issues = animationIssues(entry);
        if (issues === null)
            return true;
        const animationId = idOf(entry);
        dropped.push({ componentId, animationId, issues });
        console.warn(`VisualFries: dropping invalid animation "${animationId}" from component "${componentId}". ${issues}`);
        return false;
    });
    if (kept.length === list.length)
        return component;
    return { ...component, animations: { ...component.animations, list: kept } };
}
/**
 * The scene with `recoverComponentAnimations` applied to every component of every layer. Run it on
 * a saved scene before `SceneShape.parse`. The input is not changed.
 */
export function recoverSceneAnimations(scene, dropped = []) {
    if (!isRecord(scene) || !Array.isArray(scene.layers))
        return scene;
    let changed = false;
    const layers = scene.layers.map((layer) => {
        if (!isRecord(layer) || !Array.isArray(layer.components))
            return layer;
        const before = dropped.length;
        const components = layer.components.map((component) => recoverComponentAnimations(component, dropped));
        if (dropped.length === before)
            return layer;
        changed = true;
        return { ...layer, components };
    });
    return changed ? { ...scene, layers } : scene;
}
