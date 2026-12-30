// Reading the props of the showcase blocks (wall, kinetic, arrows, screen), kept out of the
// components so it can be tested. A wrong value is an error that names the prop: a mark that is
// silently not drawn would pass `check`.
import { readableOn, solidColor } from '../brand.js';
import { formatColor, tryParseColor } from '../color.js';
import { substituteBrand } from '../keys.js';
const quoted = (value) => JSON.stringify(value) ?? 'nothing';
/** Throws unless `value` is missing or one of `allowed`; `prop` names it, e.g. `arrows: "on"`. */
export function oneOf(prop, value, allowed) {
    if (value === undefined || allowed.includes(value))
        return;
    throw new Error(`${prop} must be one of ${allowed.join(', ')} (got ${quoted(value)}).`);
}
/** A number 0–1, or `fallback` when the prop is missing. */
export function share(prop, value, fallback) {
    if (value === undefined)
        return fallback;
    if (typeof value === 'number' && value >= 0 && value <= 1)
        return value;
    throw new Error(`${prop} must be a number from 0 to 1 (got ${quoted(value)}).`);
}
/** Throws unless `entry` says when it happens; `where` names it, e.g. `arrows: rings[0]`. */
export function needsAt(where, entry) {
    const at = entry?.at;
    if (Number.isFinite(at) || (typeof at === 'string' && at.trim()))
        return;
    throw new Error(`${where} needs "at": a cue, "cue+0.2" or seconds of the clip (got ${quoted(at)}).`);
}
const ROLES = ['text', 'accent', 'primary', 'muted', 'surface', 'background'];
/** `brand.onAccent` for `accent`-like role names and for `var(--brand-on-accent)`. */
function brandToken(value) {
    if (ROLES.includes(value))
        return `brand.${value}`;
    const token = /^var\(\s*--brand-(extra-)?([\w-]+)\s*\)$/.exec(value);
    if (!token)
        return value;
    const [, extra, name] = token;
    return extra
        ? `brand.extra.${name}`
        : `brand.${name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())}`;
}
/**
 * The colour a prop names: a role of the brand (`accent`, `brand.accent` or
 * `var(--brand-accent)`; a gradient gives its first colour) or a CSS colour.
 */
export function colorOf(prop, value, brand) {
    const named = substituteBrand(brandToken(String(value).trim()), brand);
    const color = solidColor(String(named));
    if (tryParseColor(color))
        return color;
    throw new Error(`${prop} must be ${ROLES.join(', ')} or a CSS colour: a name, hex, rgb(), hsl(), oklab() or oklch() (got ${quoted(value)}).`);
}
/** Readable text colour on `ink`, a colour of `colorOf`. */
export function textOn(ink, { colors }) {
    if (ink === solidColor(colors.accent))
        return colors.onAccent;
    if (ink === solidColor(colors.primary))
        return colors.onPrimary;
    return readableOn(formatColor(tryParseColor(ink)), [colors.text, colors.background]);
}
const COUNT = Symbol.for('visualfries.pageIds');
/**
 * An element id no other block on the page has. The count is the page's, not the module's: two
 * live players on one page each bring their own copy of this module.
 */
export function pageId(prefix) {
    const page = globalThis;
    page[COUNT] = (page[COUNT] ?? 0) + 1;
    return `${prefix}-${page[COUNT]}`;
}
