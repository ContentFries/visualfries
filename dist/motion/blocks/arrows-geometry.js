const list = (value, length) => Array.isArray(value) && value.length === length && value.every((v) => Number.isFinite(v));
/** Reads fractions from a prop, or throws naming it: pixels are the usual mistake. */
export function fractions(value, length, prop) {
    if (list(value, length) && value.every((v) => Math.abs(v) <= 2))
        return value;
    throw new Error(`arrows: "${prop}" must be ${length === 2 ? '[x, y]' : '[x, y, width, height]'} in fractions (0–1), not pixels (got ${JSON.stringify(value) ?? 'nothing'}).`);
}
/** A point of `plane` in clip pixels. */
export function onPlane([fx, fy], plane) {
    const x = plane.x + fx * plane.width;
    const y = plane.y + fy * plane.height;
    if (!plane.rotation || !plane.pivot)
        return [x, y];
    const a = (plane.rotation * Math.PI) / 180;
    const [dx, dy] = [x - plane.pivot.x, y - plane.pivot.y];
    return [
        plane.pivot.x + dx * Math.cos(a) - dy * Math.sin(a),
        plane.pivot.y + dx * Math.sin(a) + dy * Math.cos(a)
    ];
}
/** A rect of `plane` in clip pixels, before the plane's rotation. */
export const rectOn = ([x, y, w, h], plane) => ({
    x: plane.x + x * plane.width,
    y: plane.y + y * plane.height,
    width: w * plane.width,
    height: h * plane.height
});
const mix = (a, b, u) => [
    a[0] + (b[0] - a[0]) * u,
    a[1] + (b[1] - a[1]) * u
];
/**
 * The first part (0–1) of an arrow from `a` to `b`: its path, where its tip is and which way
 * the tip points (degrees). `bend` pushes the curve sideways by that fraction of its length
 * (positive: to the left of the way it points).
 */
export function arrowAt(a, b, bend, part) {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const control = [(a[0] + b[0]) / 2 + dy * bend, (a[1] + b[1]) / 2 - dx * bend];
    // Cutting a quadratic curve at `part` leaves another one (de Casteljau).
    const near = mix(a, control, part);
    const far = mix(control, b, part);
    const tip = mix(near, far, part);
    const at = (p) => p.map((v) => v.toFixed(2)).join(' ');
    return {
        d: `M ${at(a)} Q ${at(near)} ${at(tip)}`,
        tip,
        angle: (Math.atan2(far[1] - near[1], far[0] - near[0]) * 180) / Math.PI
    };
}
/** The middle of a `width` × `height` label, moved as little as needed to keep it in `area`. */
export function keepIn([x, y], size, area) {
    const clamp = (v, from, length, own) => own >= length
        ? from + length / 2
        : Math.min(from + length - own / 2, Math.max(from + own / 2, v));
    return [clamp(x, area.x, area.width, size.width), clamp(y, area.y, area.height, size.height)];
}
