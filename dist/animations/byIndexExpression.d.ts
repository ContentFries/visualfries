/**
 * A small, safe evaluator for `byIndex` animation values.
 *
 * Scenes are data and may come from other people (shared templates, imports, agents), so a
 * `byIndex` expression is parsed here instead of being run as JavaScript. The language is a
 * subset of JavaScript expressions, and everything it accepts evaluates exactly as JavaScript
 * would:
 *
 * - `index` (the target's index) and `data` (the preset's data context)
 * - reading data: `data.key`, `data["key"]`, `data.list[index % 2]` (own properties of
 *   objects and arrays only)
 * - number, string, `true`, `false` and `null` literals
 * - `+ - * / %`, unary `- + !`, `< <= > >= === !== == !=`, `&& ||`, `a ? b : c`, parentheses
 * - `Math.PI`, `Math.E` and the pure `Math` functions in {@link MATH_FUNCTIONS}
 *
 * There are no assignments, no other names or globals, and no calls besides `Math` functions,
 * so an expression cannot reach code. Which tween vars keys a value may land in, and which result
 * types reach GSAP, is decided in `tweenVarsGuard.ts` and the AnimationBuilder.
 */
type Evaluate = (index: number, data: unknown) => any;
export declare class ByIndexExpressionError extends Error {
    constructor(message: string);
}
export declare const MAX_BY_INDEX_EXPRESSION_LENGTH = 500;
/**
 * Compiles a `byIndex` expression into a function of `(index, data)`.
 * Throws {@link ByIndexExpressionError} for anything outside the supported subset.
 */
export declare function compileByIndexExpression(source: string): Evaluate;
export declare function byIndexExpressionError(source: string): string | null;
export {};
