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
export class ByIndexExpressionError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ByIndexExpressionError';
    }
}
export const MAX_BY_INDEX_EXPRESSION_LENGTH = 500;
const MAX_DEPTH = 40;
const MATH_FUNCTIONS = new Set([
    'abs',
    'ceil',
    'floor',
    'round',
    'trunc',
    'sign',
    'min',
    'max',
    'pow',
    'sqrt',
    'sin',
    'cos',
    'tan',
    'atan2',
    'log',
    'exp'
]);
const MATH_CONSTANTS = new Map([
    ['PI', Math.PI],
    ['E', Math.E]
]);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const LITERALS = new Map([
    ['true', true],
    ['false', false],
    ['null', null]
]);
const BINARY_LEVELS = [
    {
        '===': (a, b) => a === b,
        '!==': (a, b) => a !== b,
        '==': (a, b) => a == b,
        '!=': (a, b) => a != b
    },
    {
        '<': (a, b) => a < b,
        '<=': (a, b) => a <= b,
        '>': (a, b) => a > b,
        '>=': (a, b) => a >= b
    },
    { '+': (a, b) => a + b, '-': (a, b) => a - b },
    { '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b }
];
const UNARY = {
    '-': (a) => -a,
    '+': (a) => +a,
    '!': (a) => !a
};
// No leading zeros in numbers (JavaScript reads `010` as octal), and `++`/`--` are their own
// tokens so they are rejected instead of being read as two signs.
const TOKEN_PATTERN = /\s*(?:((?:0(?!\d)|[1-9]\d*)(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|([A-Za-z_$][\w$]*)|(===|!==|==|!=|<=|>=|&&|\|\||\+\+|--|[-+*/%!<>?:.[\](),]))/y;
const ESCAPES = {
    n: '\n',
    t: '\t',
    r: '\r',
    '\\': '\\',
    "'": "'",
    '"': '"'
};
function hasOwn(target, key) {
    return Object.prototype.hasOwnProperty.call(target, key);
}
function unquote(literal) {
    return literal.slice(1, -1).replace(/\\(.)/g, (_, char) => {
        if (!hasOwn(ESCAPES, char))
            throw new ByIndexExpressionError(`Unsupported escape \\${char}`);
        return ESCAPES[char];
    });
}
function tokenize(expression) {
    const source = expression.trimEnd();
    const tokens = [];
    TOKEN_PATTERN.lastIndex = 0;
    while (TOKEN_PATTERN.lastIndex < source.length) {
        const start = TOKEN_PATTERN.lastIndex;
        const match = TOKEN_PATTERN.exec(source);
        if (!match)
            throw new ByIndexExpressionError(`Unexpected character at ${start}`);
        const [, number, string, name, punct] = match;
        if (number !== undefined)
            tokens.push({ kind: 'number', text: number, value: Number(number) });
        else if (string !== undefined)
            tokens.push({ kind: 'string', text: string, value: unquote(string) });
        else if (name !== undefined)
            tokens.push({ kind: 'name', text: name });
        else
            tokens.push({ kind: 'punct', text: punct });
    }
    return tokens;
}
function readMember(target, key) {
    if (target === null || typeof target !== 'object') {
        throw new ByIndexExpressionError(`Cannot read "${String(key)}" of ${String(target)}`);
    }
    const name = String(key);
    if (FORBIDDEN_KEYS.has(name) || !hasOwn(target, name)) {
        return undefined;
    }
    return target[name];
}
class Parser {
    tokens;
    position = 0;
    depth = 0;
    constructor(tokens) {
        this.tokens = tokens;
    }
    parse() {
        const evaluate = this.expression();
        if (this.peek())
            throw this.unexpected();
        return evaluate;
    }
    peek() {
        return this.tokens[this.position];
    }
    unexpected() {
        const token = this.peek();
        return new ByIndexExpressionError(token ? `Unexpected "${token.text}"` : 'Unexpected end of expression');
    }
    accept(text) {
        const token = this.peek();
        if (token?.kind !== 'punct' || token.text !== text)
            return false;
        this.position++;
        return true;
    }
    expect(text) {
        if (!this.accept(text))
            throw this.unexpected();
    }
    expression() {
        if (++this.depth > MAX_DEPTH)
            throw new ByIndexExpressionError('Expression nests too deeply');
        const evaluate = this.conditional();
        this.depth--;
        return evaluate;
    }
    conditional() {
        const test = this.logicalOr();
        if (!this.accept('?'))
            return test;
        const whenTrue = this.expression();
        this.expect(':');
        const whenFalse = this.expression();
        return (i, d) => (test(i, d) ? whenTrue(i, d) : whenFalse(i, d));
    }
    logicalOr() {
        let left = this.logicalAnd();
        while (this.accept('||')) {
            const [l, r] = [left, this.logicalAnd()];
            left = (i, d) => l(i, d) || r(i, d);
        }
        return left;
    }
    logicalAnd() {
        let left = this.binary(0);
        while (this.accept('&&')) {
            const [l, r] = [left, this.binary(0)];
            left = (i, d) => l(i, d) && r(i, d);
        }
        return left;
    }
    binary(level) {
        if (level >= BINARY_LEVELS.length)
            return this.unary();
        const operators = BINARY_LEVELS[level];
        let left = this.binary(level + 1);
        for (let token = this.peek(); token?.kind === 'punct' && hasOwn(operators, token.text); token = this.peek()) {
            this.position++;
            const [l, r, apply] = [left, this.binary(level + 1), operators[token.text]];
            left = (i, d) => apply(l(i, d), r(i, d));
        }
        return left;
    }
    unary() {
        const token = this.peek();
        if (token?.kind === 'punct' && hasOwn(UNARY, token.text)) {
            this.position++;
            if (++this.depth > MAX_DEPTH)
                throw new ByIndexExpressionError('Expression nests too deeply');
            const [argument, apply] = [this.unary(), UNARY[token.text]];
            this.depth--;
            return (i, d) => apply(argument(i, d));
        }
        return this.primary();
    }
    primary() {
        const token = this.peek();
        if (!token)
            throw this.unexpected();
        this.position++;
        if (token.kind === 'number' || token.kind === 'string') {
            const value = token.value;
            return () => value;
        }
        if (token.kind === 'punct' && token.text === '(') {
            const inner = this.expression();
            this.expect(')');
            return inner;
        }
        if (token.kind === 'name')
            return this.name(token.text);
        this.position--;
        throw this.unexpected();
    }
    name(name) {
        if (LITERALS.has(name)) {
            const value = LITERALS.get(name);
            return () => value;
        }
        if (name === 'index')
            return (i) => i;
        if (name === 'data')
            return this.dataPath((_, d) => d);
        if (name === 'Math')
            return this.math();
        throw new ByIndexExpressionError(`Unknown name "${name}"; use index, data or Math`);
    }
    dataPath(base) {
        let target = base;
        for (;;) {
            const key = this.memberKey();
            if (!key)
                return target;
            const [object, property] = [target, key];
            target = (i, d) => readMember(object(i, d), property(i, d));
        }
    }
    memberKey() {
        if (this.accept('.')) {
            const name = this.propertyName();
            if (FORBIDDEN_KEYS.has(name))
                throw new ByIndexExpressionError(`"${name}" is not allowed`);
            return () => name;
        }
        if (this.accept('[')) {
            const key = this.expression();
            this.expect(']');
            return key;
        }
        return null;
    }
    propertyName() {
        const token = this.peek();
        if (token?.kind !== 'name')
            throw this.unexpected();
        this.position++;
        return token.text;
    }
    math() {
        this.expect('.');
        const name = this.propertyName();
        if (MATH_CONSTANTS.has(name)) {
            const value = MATH_CONSTANTS.get(name);
            return () => value;
        }
        if (!MATH_FUNCTIONS.has(name))
            throw new ByIndexExpressionError(`Math.${name} is not allowed`);
        const fn = Math[name];
        const args = this.callArguments();
        return (i, d) => fn(...args.map((arg) => arg(i, d)));
    }
    callArguments() {
        this.expect('(');
        const args = [];
        if (this.accept(')'))
            return args;
        do
            args.push(this.expression());
        while (this.accept(','));
        this.expect(')');
        return args;
    }
}
/**
 * Compiles a `byIndex` expression into a function of `(index, data)`.
 * Throws {@link ByIndexExpressionError} for anything outside the supported subset.
 */
export function compileByIndexExpression(source) {
    if (typeof source !== 'string')
        throw new ByIndexExpressionError('Expression must be a string');
    if (source.length > MAX_BY_INDEX_EXPRESSION_LENGTH) {
        throw new ByIndexExpressionError(`Expression is longer than ${MAX_BY_INDEX_EXPRESSION_LENGTH} characters`);
    }
    return new Parser(tokenize(source)).parse();
}
export function byIndexExpressionError(source) {
    try {
        compileByIndexExpression(source);
        return null;
    }
    catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
}
