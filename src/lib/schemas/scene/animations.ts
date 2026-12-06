import { z } from 'zod';
import {
	coerceValidNumber,
	coerceNumber,
	coercePositiveNumber,
	coerceNormalizedNumber,
	coerceNonNegativeNumber,
	coerceInteger
} from './utils.js';
import {
	byIndexExpressionError,
	MAX_BY_INDEX_EXPRESSION_LENGTH
} from '../../animations/byIndexExpression.js';
import {
	blockedTweenVarKey,
	easeProblem,
	TWEEN_VALUE_PROBLEM
} from '../../animations/tweenVarsGuard.js';

// A lookup's fallbackValue reaches GSAP as it is, so it may only be a primitive.
const TweenPrimitiveShape = z.union([z.string(), z.number(), z.boolean(), z.null()], {
	error:
		'An object fallbackValue is not allowed in tween vars: use a number, string, boolean or null.'
});

// Utility for numbers that might be strings (e.g., "50%") or actual numbers
const numberOrStringPercentage = z.union([z.number(), z.string().regex(/^(\d+(\.\d+)?%?)$/)]);

const PropertyFromDataShape = z.object({
	// Only 'fromData' may tag a data lookup, so a value tagged byIndex is checked as byIndex.
	type: z.literal('fromData').optional(),
	fromData: z.string(),
	mode: z.enum(['cycle', 'useFallback', 'clamp']).optional().prefault('cycle'),
	fallbackValue: TweenPrimitiveShape.optional()
});

const DynamicByIndexValueShape = z.object({
	/**
	 * Specifies that the value should be determined dynamically, typically based on an element's index.
	 */
	type: z.literal('byIndex'),

	/**
	 * An expression evaluated for each target element. It is not JavaScript code: it is a safe
	 * subset of JavaScript expressions (see `byIndexExpression.ts`) that can use 'index' (the
	 * current element's index in the target list), 'data' (the animation preset's resolved data
	 * context, read-only), literals, arithmetic, comparisons, `&&`, `||`, `? :` and pure `Math`
	 * functions. Anything else is rejected.
	 * Example: "index % 2 === 0 ? 100 : 50"
	 * Example: "data.baseValue + index * 10"
	 */
	expression: z
		.string()
		.max(MAX_BY_INDEX_EXPRESSION_LENGTH)
		.superRefine((expression, ctx) => {
			const problem = byIndexExpressionError(expression);
			if (problem)
				ctx.addIssue({ code: 'custom', message: `Unsupported byIndex expression: ${problem}` });
		}),

	/**
	 * An optional fallback value to be used if the expression evaluation fails
	 * or if the expression itself is invalid.
	 */
	fallbackValue: TweenPrimitiveShape.optional()
});

function isByIndexLike(value: unknown): boolean {
	return (
		typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'byIndex'
	);
}

const PropertyValueShape = z.union([
	z.string(),
	z.number(),
	z.boolean(),
	z.null(), // Direct primitive values
	PropertyFromDataShape, // For { fromData: "key", mode?, fallbackValue? }
	DynamicByIndexValueShape // For { type: "byIndex", expression: "..." }
]);

// An ease name, or a config ease with small numbers: GSAP builds it when the tween is created, and
// a huge one (`rough({points: 2147483647})`) would freeze the editor and the render worker.
const EASE_TYPE_PROBLEM =
	'A data lookup or other non-string ease is not allowed in tween vars: use an ease name such as power2.out.';
const EaseShape = z.string({ error: EASE_TYPE_PROBLEM }).superRefine((ease, ctx) => {
	const problem = easeProblem(ease);
	if (problem) ctx.addIssue({ code: 'custom', message: problem });
});
// `true` makes GSAP play the ease backwards on the yoyo.
const YoyoEaseShape = z.union([z.boolean(), EaseShape], { error: EASE_TYPE_PROBLEM });

// === Stagger Definition ===
const StaggerObjectShape = z
	.object({
		type: z.literal('fromData').optional(), // Only "fromData" has a special type currently
		dataKey: z.string().optional(), // Required if type is "fromData"
		referencePoint: z.literal('tweenStart').optional(), // Mostly for "fromData"
		each: coerceValidNumber().optional(),
		from: z.union([z.string(), coerceValidNumber()]).optional(), // "start", "center", "end", "edges", "random", index
		grid: z
			.tuple([
				z.union([z.literal('auto'), coerceValidNumber()]),
				z.union([z.literal('auto'), coerceValidNumber()])
			])
			.optional(),
		axis: z.enum(['x', 'y']).optional(),
		ease: EaseShape.optional(), // Easing function string
		amount: coerceValidNumber().optional()
	})
	.refine((data) => !(data.type === 'fromData' && !data.dataKey), {
		path: ['dataKey'],
		error: "dataKey is required when stagger type is 'fromData'"
	});

const StaggerShape = z.union([
	z.number(), // Shorthand for { each: <number> }
	StaggerObjectShape
]);

// GSAP would write these keys into the live element as markup, handlers or URLs. Checked on the
// raw vars: zod turns a JSON `__proto__` key into the prototype of its output, out of sight of a
// later check.
function refusingBlockedTweenVarKeys<T extends z.ZodType>(shape: T) {
	return z.preprocess<unknown, T, z.input<T>>((vars, ctx) => {
		if (typeof vars !== 'object' || vars === null) return vars;
		for (const key of Object.keys(vars)) {
			const problem = blockedTweenVarKey(key);
			if (problem) ctx.addIssue({ code: 'custom', message: problem, path: [key], input: vars });
		}
		return vars;
	}, shape);
}

// A tween var's value: a primitive or a data lookup, never an object GSAP would apply as vars of
// its own (css, keyframes, startAt).
const TweenVarValueShape = z.unknown().transform((value, ctx) => {
	if (isByIndexLike(value)) return forwardIssues(DynamicByIndexValueShape.safeParse(value), ctx);
	const result = PropertyValueShape.safeParse(value);
	if (result.success) return result.data;
	ctx.addIssue({ code: 'custom', message: `This value ${TWEEN_VALUE_PROBLEM}`, input: value });
	return z.NEVER;
});

function forwardIssues<T>(result: z.ZodSafeParseResult<T>, ctx: z.RefinementCtx): T {
	if (result.success) return result.data;
	for (const issue of result.error.issues) {
		ctx.addIssue({ code: 'custom', message: issue.message, path: issue.path, input: issue.input });
	}
	return z.NEVER;
}

// GSAP's callbacks need a function, which only code can pass; a scene's string would stop playback.
const TweenCallbackShape = z
	.custom<(...args: any[]) => unknown>((value) => typeof value === 'function', {
		error:
			'A GSAP callback is not allowed in tween vars unless code passes it as a function: a scene cannot hold one, and GSAP would throw on its value and stop playback.'
	})
	.optional();
const TweenCallbackParamsShape = z.array(z.unknown()).optional();
// Explicit in both `vars` and `vars.from`, so a scene's string callback fails in either.
const TweenCallbackFields = {
	onStart: TweenCallbackShape,
	onStartParams: TweenCallbackParamsShape,
	onUpdate: TweenCallbackShape,
	onUpdateParams: TweenCallbackParamsShape,
	onComplete: TweenCallbackShape,
	onCompleteParams: TweenCallbackParamsShape,
	onRepeat: TweenCallbackShape,
	onRepeatParams: TweenCallbackParamsShape,
	onReverseComplete: TweenCallbackShape,
	onReverseCompleteParams: TweenCallbackParamsShape,
	onInterrupt: TweenCallbackShape,
	onInterruptParams: TweenCallbackParamsShape
};

const BaseAnimatablePropertiesObject = z
	.object({
		opacity: PropertyValueShape.optional(),
		x: PropertyValueShape.optional(),
		y: PropertyValueShape.optional(),
		scale: PropertyValueShape.optional(),
		scaleX: PropertyValueShape.optional(),
		scaleY: PropertyValueShape.optional(),
		rotation: PropertyValueShape.optional(),
		width: PropertyValueShape.optional(),
		height: PropertyValueShape.optional(),
		color: PropertyValueShape.optional(),
		ease: EaseShape.optional(),
		yoyoEase: YoyoEaseShape.optional(),
		...TweenCallbackFields
		// ... add more common animatable properties explicitly
	})
	.catchall(TweenVarValueShape); // ANY other property must also be a primitive or a lookup
const BaseAnimatableProperties = refusingBlockedTweenVarKeys(BaseAnimatablePropertiesObject);

// TweenVarsShape defines the structure of the 'vars' object for a tween
const TweenVarsObjectShape = z
	.object({
		// Explicitly define 'from' as an object whose values are animatable properties
		from: BaseAnimatableProperties.optional(),

		// Tween control properties (not animatable states themselves, but control the tween)
		duration: PropertyValueShape.optional(), // Can be a number, or fromData for dynamic duration
		ease: EaseShape.optional(),
		yoyoEase: YoyoEaseShape.optional(),
		delay: PropertyValueShape.optional(), // Can be a number, or fromData
		stagger: StaggerShape.optional(),
		...TweenCallbackFields
		// Add other GSAP control params like repeat, yoyo, overwrite etc. explicitly if needed
		// repeat: z.number().optional(),
		// yoyo: z.boolean().optional(),

		// For all other properties at this level (the "to" state or direct state for "set"/"from"),
		// they should conform to BaseAnimatableProperties. We use .merge() or handle them with a catchall
		// A simpler way is to use .catchall() here and ensure 'from', 'duration', etc. are NOT PropertyValueShape.
		// Let's try with making the "to" state properties part of the catchall.
	})
	// This catchall is for the 'to' properties like opacity, x, y etc. It checks every value at run
	// time; its static type stays open so the explicit `from` and `stagger` fit the index signature.
	.catchall(TweenVarValueShape as z.ZodType<any>);
const TweenVarsShape = refusingBlockedTweenVarKeys(TweenVarsObjectShape);

// Refinement to ensure the catchall doesn't incorrectly try to validate our specific control properties
// or 'from' as if they were simple PropertyValueShapes.
const FinalTweenVarsShape = TweenVarsShape.refine((vars) => {
	const knownControlKeys = [
		'from',
		'duration',
		'ease',
		'delay',
		'stagger' /* add other known controls like repeat, yoyo */
	];
	for (const key in vars) {
		if (knownControlKeys.includes(key)) {
			// Validation for these known keys is handled by their explicit Shape definitions
			// (e.g., 'from' is BaseAnimatableProperties, 'stagger' is StaggerShape)
			continue;
		}
		// For any other key (which should be an animatable "to" property),
		// it must conform to PropertyValueShape (which is handled by the .catchall).
		// This refine is more about being explicit; the catchall *should* work,
		// but the previous error indicates a conflict in how Zod resolves the index signature.
		// The key is that 'from' itself is NOT a PropertyValueShape, its *contents* are.
	}
	return true;
}).refine((vars) => {
	// This is the original refine for 'from' being required with 'fromTo'
	// This refine should be on TweenDefinitionShape, as it needs 'method'
	return true;
});

// === Position Definition ===
const PositionObjectShape = z.object({
	anchor: z.string(), // "componentStart", "componentEnd", "componentCenter", or a timeline item ID
	anchorPoint: z.enum(['start', 'end']).optional(), // Only if anchor is another timeline item id
	alignTween: z.enum(['start', 'end', 'center']).optional().prefault('start'),
	offset: z
		.string()
		.regex(/^[+\-]?\d+(\.\d+)?s?$/)
		.optional()
		.prefault('0s') // e.g., "0s", "+=0.5s", "-1s"
});

const AnimationTimelinePositionShape = z.union([
	z.string(), // Time value, label, relative position, "in", "out"
	coerceValidNumber(), // Time value, label, relative position, "in", "out"
	PositionObjectShape
]);

const TweenDefinitionShape = z
	.object({
		method: z.enum(['to', 'from', 'fromTo', 'set']),
		position: AnimationTimelinePositionShape.optional(),
		vars: FinalTweenVarsShape // Use the refined Shape
	})
	.refine(
		(data) => {
			if (data.method === 'fromTo' && !data.vars.from) {
				return false;
			}
			if (data.method !== 'fromTo' && data.vars.from !== undefined) {
				// Optionally make this an error:
				// console.warn(`'vars.from' is only applicable when method is 'fromTo'. Found with method '${data.method}'.`);
				// return false;
			}
			return true;
		},
		{
			path: ['vars', 'from'], // More specific path
			error: "'vars.from' is required when method is 'fromTo' (and only then)."
		}
	);

export const KeyframeAnimationShape = z.object({
	/** Identifier for this keyframe-like animation definition */
	id: z.string().optional(), // Optional if it's an inline anonymous definition
	/** The single tween definition that constitutes this animation */
	tween: TweenDefinitionShape, // Using your existing TweenDefinitionShape
	/**
	 * Optional target for this single tween.
	 * Defaults to "container" if not specified.
	 */
	target: z.string().prefault('container').optional()

	// revertAfterComplete: z.boolean().optional().default(false), // this probably does not make sense here
});

// === Timeline Item Definition ===
const AnimationSequenceItemShape = z.object({
	id: z.string().optional(),
	target: z.string().optional(), // "container", "words", "lines", "chars", or CSS selector
	position: AnimationTimelinePositionShape.optional(),
	tweens: z.array(TweenDefinitionShape).min(1)
});

// === Setup Step Definition ===
const SetupStylePropertiesShape = z.object({}).catchall(PropertyValueShape);

const SetupStepBaseShape = z.object({
	type: z.string()
	// target: z.string().optional(), // If you add specific targeting for setup steps
});

const SetupStyleStepShape = SetupStepBaseShape.extend({
	type: z.literal('style'),
	properties: SetupStylePropertiesShape
});

const SetupSplitTextStepShape = SetupStepBaseShape.extend({
	type: z.literal('splitText'),
	by: z.enum(['words', 'lines', 'chars'])
});

const SetupStepShape = z.discriminatedUnion('type', [
	SetupStyleStepShape,
	SetupSplitTextStepShape
	// ... add other setup step types here
]);

// === Root Animation Preset Shape ===
export const AnimationPresetShape = z.object({
	id: z.string(),
	presetId: z.string().optional(),
	version: z.string().optional(),
	description: z.string().optional(),
	duration: coercePositiveNumber().optional(),
	data: z.record(z.string(), z.any()).prefault({}).optional(),
	setup: z.array(SetupStepShape).prefault([]).optional(),
	revertAfterComplete: z.boolean().prefault(false).optional(),
	timeline: z.array(AnimationSequenceItemShape) // .min(1) - cancelled as we can have system presets that predefine the timeline so we can use this in component animations list as well
});

export const AnimationReferenceShape = z.union([
	z.string(), // 1. Preset name (string ID)
	AnimationPresetShape, // 2. Full AnimationPresetShape object
	KeyframeAnimationShape // 3. Simplified KeyframeAnimationShape object
]);

export interface AnimationReferenceTransformer {
	canHandle(input: unknown): boolean;
	normalize(input: unknown, registry: Map<string, AnimationPreset>): AnimationPreset | null;
	setNext(handler: AnimationReferenceTransformer): AnimationReferenceTransformer; // For chaining
	handle(input: unknown, registry: Map<string, AnimationPreset>): AnimationPreset | null; // Chain execution
}

export type AnimationReference = z.infer<typeof AnimationReferenceShape>;
export type AnimationPresetInput = z.input<typeof AnimationPresetShape>;
export type AnimationPreset = z.infer<typeof AnimationPresetShape>;
export type AnimationSequenceItem = z.infer<typeof AnimationSequenceItemShape>;
export type TweenDefinition = z.infer<typeof TweenDefinitionShape>;
export type TweenVars = z.infer<typeof FinalTweenVarsShape>; // Use refined vars
export type SetupStep = z.infer<typeof SetupStepShape>;
export type AnimationTimelinePosition = z.infer<typeof AnimationTimelinePositionShape>;
export type AnimationStagger = z.infer<typeof StaggerShape>;
export type BaseAnimatableProperties = z.infer<typeof BaseAnimatableProperties>;
export type KeyframeAnimation = z.infer<typeof KeyframeAnimationShape>;
