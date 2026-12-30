import { type ResolvedBrand } from '../brand.js';
/** Throws unless `value` is missing or one of `allowed`; `prop` names it, e.g. `arrows: "on"`. */
export declare function oneOf(prop: string, value: unknown, allowed: readonly string[]): void;
/** A number 0–1, or `fallback` when the prop is missing. */
export declare function share<T>(prop: string, value: unknown, fallback: T): number | T;
/** Throws unless `entry` says when it happens; `where` names it, e.g. `arrows: rings[0]`. */
export declare function needsAt(where: string, entry: unknown): void;
/**
 * The colour a prop names: a role of the brand (`accent`, `brand.accent` or
 * `var(--brand-accent)`; a gradient gives its first colour) or a CSS colour.
 */
export declare function colorOf(prop: string, value: unknown, brand: ResolvedBrand): string;
/** Readable text colour on `ink`, a colour of `colorOf`. */
export declare function textOn(ink: string, { colors }: ResolvedBrand): string;
/**
 * An element id no other block on the page has. The count is the page's, not the module's: two
 * live players on one page each bring their own copy of this module.
 */
export declare function pageId(prefix: string): string;
