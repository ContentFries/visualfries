import type { AnimationContext } from './AnimationContext.js';
import type {
	AnimationEngineAdaptor,
	EngineTimeline,
	EngineTarget
} from './engines/AnimationEngineAdaptor.js';
import type { AnimationSequenceItem, AnimationTimelinePosition } from '$lib/index.js';
import { AnimationSetup } from './AnimationSetup.js';
import { compileByIndexExpression } from './byIndexExpression.js';
import {
	badTweenCallback,
	badTweenEase,
	droppedTweenVarKey,
	isTweenCallbackKey,
	isTweenEaseKey,
	isTweenPrimitive,
	primitiveFallback,
	sanitizeStagger,
	tweenVarValueKind,
	TWEEN_VALUE_PROBLEM
} from './tweenVarsGuard.js';
import { get } from 'lodash-es';
import { v4 as uuidv4 } from 'uuid';

interface ResolvedPosition {
	value?: string | number; // Final value for the engine (time, label, relative offset)
	// Could add more metadata if needed, e.g., if it was an anchor type
}

interface OutLabelInfo {
	labelName: string;
	item: AnimationSequenceItem;
	targets: EngineTarget | EngineTarget[] | null;
	duration: number; // Store the actual calculated duration
}

export class AnimationBuilder {
	private animationContext: AnimationContext;
	private engineAdaptor: AnimationEngineAdaptor;
	private mainTimeline: EngineTimeline;
	private labels: Set<string> = new Set();

	constructor(animationContext: AnimationContext, engineAdaptor: AnimationEngineAdaptor) {
		this.animationContext = animationContext;
		this.engineAdaptor = engineAdaptor;

		const revertAfterComplete = get(
			this.animationContext.preset.preset,
			'revertAfterComplete',
			false
		);

		this.mainTimeline = this.engineAdaptor.createTimeline({
			// duration: this.animationContext.preset.duration,
			revertAfterComplete
		});
	}

	public build(): EngineTimeline {
		this.processSetupSteps();
		const hasItems = this.buildTimelineItems();
		// No more repositionOutLabelsIfNeeded() since we position correctly from the start
		return hasItems ? this.mainTimeline : null;
	}

	private processSetupSteps(): void {
		const setupProcessor = new AnimationSetup(this.animationContext, this.engineAdaptor);
		setupProcessor.process();
	}

	private ensureItemHasId(item: AnimationSequenceItem): void {
		if (!item.id) {
			item.id = uuidv4();
		}
	}

	private buildTimelineItems(): boolean {
		const timelineItems = this.animationContext.preset.getTimelineItems();
		let hasSequenceItems = false;

		for (let i = 0; i < timelineItems.length; i++) {
			const item = timelineItems[i];
			this.ensureItemHasId(item);

			const targets = this.resolveTargets(item.target);

			if (!this.isValidTargets(targets)) {
				console.warn(
					`AnimationBuilder: No targets found for query "${item.target}" in item ID "${item.id || 'untitled'}". Skipping.`
				);
				continue;
			}

			this.addSequenceItemToTimeline(item, i === 0, targets);
			hasSequenceItems = true;
		}

		return hasSequenceItems;
	}

	private isValidTargets(targets: EngineTarget | EngineTarget[] | null): boolean {
		return targets !== null && !(Array.isArray(targets) && targets.length === 0);
	}

	private addSequenceItemToTimeline(
		item: AnimationSequenceItem,
		isFirstItem: boolean,
		targets: EngineTarget | EngineTarget[] | null
	): void {
		// Always build the child timeline first to get real duration
		const childTimeline = this.processTweens(item, targets);
		const duration = this.engineAdaptor.totalDuration(childTimeline);

		// Now calculate position with duration information available
		const resolvedPosition = this.calculatePosition(item.position, item.id, isFirstItem, duration);

		// Add label if needed
		this.addItemLabelIfNeeded(item, resolvedPosition);

		// Add child timeline at calculated position
		this.mainTimeline.add(childTimeline, resolvedPosition.value);
	}

	private addItemLabelIfNeeded(
		item: AnimationSequenceItem,
		resolvedPosition: ResolvedPosition
	): void {
		if (item.id && resolvedPosition.value !== undefined && !this.labels.has(item.id)) {
			this.engineAdaptor.addLabel(this.mainTimeline, item.id, resolvedPosition.value);
			this.labels.add(item.id);
		}
	}

	private processTweens(
		item: AnimationSequenceItem,
		targets: EngineTarget | EngineTarget[] | null
	): EngineTimeline {
		const tweenTL = this.engineAdaptor.createTimeline();

		item.tweens.forEach((tweenDef, tweenIndex) => {
			const resolvedVars = this.resolveTweenVars(tweenDef.vars, targets);
			const tweenPosition = tweenIndex === 0 ? 0 : '>'; // Always start first tween at 0
			const tweenFinalPosition = tweenDef.position || tweenPosition;
			const resolvedPosition = this.calculatePosition(
				tweenFinalPosition,
				undefined,
				tweenIndex === 0,
				0
			);

			this.engineAdaptor.addTween(
				tweenTL,
				targets,
				tweenDef.method,
				resolvedVars,
				resolvedPosition.value
			);
		});

		return tweenTL;
	}

	private resolveTargets(targetQuery: string | undefined): EngineTarget | EngineTarget[] | null {
		return targetQuery
			? this.animationContext.getElement(targetQuery)
			: this.animationContext.rootElement;
	}

	// Builds vars GSAP gets from a scene's vars, dropping (with a warning) anything a scene may not
	// set. `from` is resolved one level deep only; inside it, every key follows the value rule.
	private resolveTweenVars(
		vars: Record<string, any>,
		targets?: unknown,
		inFrom = false
	): Record<string, any> {
		const resolved: Record<string, any> = {};

		for (const [key, valueDefinition] of Object.entries(vars)) {
			const dropped =
				droppedTweenVarKey(key, targets) ?? this.droppedTweenVarValue(key, valueDefinition, inFrom);
			if (dropped) {
				console.warn(`AnimationBuilder: dropping a tween var. ${dropped}`);
				continue;
			}
			resolved[key] = this.resolveTweenVar(key, valueDefinition, resolved, targets, inFrom);
		}

		return resolved;
	}

	// Why the value of this key cannot reach GSAP, or null. Top-level `from` and `stagger` are
	// checked where they are resolved.
	private droppedTweenVarValue(key: string, value: unknown, inFrom: boolean): string | null {
		if (!inFrom && (key === 'from' || key === 'stagger')) return null;
		if (isTweenCallbackKey(key)) return badTweenCallback(key, value);
		if (isTweenEaseKey(key)) return badTweenEase(key, value);
		return tweenVarValueKind(value) ? null : `"${key}" ${TWEEN_VALUE_PROBLEM}`;
	}

	private resolveTweenVar(
		key: string,
		valueDefinition: any,
		resolvedSoFar: Record<string, any>,
		targets: unknown,
		inFrom: boolean
	): any {
		if (
			!inFrom &&
			key === 'from' &&
			this.isObject(valueDefinition) &&
			!Array.isArray(valueDefinition)
		) {
			return this.resolveTweenVars(valueDefinition, targets, true);
		}

		if (!inFrom && key === 'stagger' && valueDefinition) {
			return this.resolveTweenStagger(valueDefinition, resolvedSoFar.duration);
		}

		if (key === 'textShadow') {
			return this.resolveTextShadow(valueDefinition);
		}

		// A function from code, or its params; droppedTweenVarValue let nothing else through.
		if (isTweenCallbackKey(key)) return valueDefinition;

		return this.resolveValue(valueDefinition, key);
	}

	private resolveTweenStagger(definition: unknown, duration: unknown): any {
		const { value, dropped } = sanitizeStagger(definition);
		if (dropped.length > 0)
			console.warn(
				`AnimationBuilder: dropping stagger keys it does not know: ${dropped.join(', ')}.`
			);
		if (value === undefined) return undefined;
		return this.engineAdaptor.resolveStagger(
			value as Record<string, any> | number,
			this.animationContext,
			typeof duration === 'number' ? duration : undefined
		);
	}

	// Resolve the animation's shadow, then merge it with the component's own so both effects show.
	private resolveTextShadow(definition: unknown): any {
		const resolved = this.resolveValue(definition, 'textShadow');
		const originalShadow = this.animationContext.getData('textShadow');
		if (typeof resolved === 'function')
			return (i: number) => mergeTextShadows(originalShadow, resolved(i));
		return mergeTextShadows(originalShadow, resolved);
	}

	private isObject(value: any): boolean {
		return typeof value === 'object' && value !== null;
	}

	// A primitive as it is, a lookup resolved; anything else never reaches GSAP.
	private resolveValue(valueDefinition: any, key: string): any {
		switch (tweenVarValueKind(valueDefinition)) {
			case 'primitive':
				return valueDefinition;
			case 'fromData':
				return this.resolveFromDataValue(valueDefinition, key);
			case 'byIndex':
				return this.resolveByIndexValue(valueDefinition, key);
			default:
				return undefined;
		}
	}

	private resolveFromDataValue(dataDef: any, key: string): any {
		const referencedData = this.animationContext.getData(dataDef.fromData);

		if (referencedData === undefined) {
			console.warn(
				`AnimationBuilder: dataKey "${dataDef.fromData}" for property "${key}" not found. Using fallbackValue if provided.`
			);
			return primitiveFallback(dataDef);
		}

		if (Array.isArray(referencedData)) {
			return this.createArrayAccessFunction(referencedData, dataDef);
		}

		if (!isTweenPrimitive(referencedData)) {
			console.warn(
				`AnimationBuilder: dataKey "${dataDef.fromData}" for property "${key}" is not a number, string, boolean or null. Using fallbackValue if provided.`
			);
			return primitiveFallback(dataDef);
		}

		return referencedData;
	}

	private createArrayAccessFunction(valuesArray: any[], dataDef: any): (i: number) => any {
		const mode = dataDef.mode || 'cycle';
		const fallback = primitiveFallback(dataDef);
		const arrayClone = [...valuesArray];

		return (i: number) => {
			const value = this.pickArrayValue(arrayClone, i, mode, fallback);
			return isTweenPrimitive(value) ? value : fallback;
		};
	}

	private pickArrayValue(values: any[], i: number, mode: string, fallback: any): any {
		if (values.length === 0) return fallback;
		if (i < values.length) return values[i];

		switch (mode) {
			case 'cycle':
				return values[i % values.length];
			case 'clamp':
				return values[values.length - 1];
			default:
				return fallback;
		}
	}

	private resolveByIndexValue(dynamicValueDef: any, key: string): (i: number) => any {
		const expr = dynamicValueDef.expression;
		const fallback = primitiveFallback(dynamicValueDef);
		const dataContext = this.animationContext.getAllData();

		try {
			const evaluate = compileByIndexExpression(expr);
			return (i: number) => {
				try {
					const value = evaluate(i, dataContext);
					if (isTweenPrimitive(value)) return value;
					console.warn(
						`AnimationBuilder: byIndex expression for '${key}' did not return a number, string, boolean or null: ${expr}. Index: ${i}. Using fallback.`
					);
					return fallback;
				} catch (e) {
					console.warn(
						`AnimationBuilder: Error evaluating byIndex expression for '${key}': ${expr}. Index: ${i}. Using fallback.`,
						e
					);
					return fallback;
				}
			};
		} catch (e) {
			console.warn(
				`AnimationBuilder: Unsupported byIndex expression '${expr}' for '${key}'. Using fallback.`,
				e
			);
			return () => fallback;
		}
	}

	private calculatePosition(
		positionDef: AnimationTimelinePosition | undefined,
		itemId: string | undefined,
		isFirstItem: boolean,
		duration: number
	): ResolvedPosition {
		if (positionDef === undefined) {
			return { value: isFirstItem ? 0 : '>' };
		}

		if (typeof positionDef === 'string') {
			return this.resolveStringPosition(positionDef, duration);
		}

		if (typeof positionDef === 'object') {
			return this.resolveObjectPosition(positionDef);
		}

		if (typeof positionDef === 'number') {
			return { value: positionDef };
		}

		return { value: 0 };
	}

	private resolveStringPosition(positionDef: string, duration: number): ResolvedPosition {
		switch (positionDef) {
			case 'in':
				return { value: 0 };
			case 'out': {
				const componentDuration = this.animationContext.getAnimationTargetDuration();
				if (componentDuration !== undefined) {
					const correctOutPosition = Math.max(0, componentDuration - duration);
					return { value: correctOutPosition };
				} else {
					console.warn(
						'AnimationBuilder: Cannot position "out" animation - no component duration available'
					);
					return { value: '>' };
				}
			}
			default:
				return { value: positionDef };
		}
	}

	private resolveObjectPosition(positionDef: any): ResolvedPosition {
		const { anchor, anchorPoint, alignTween = 'start', offset = '0s' } = positionDef;
		const baseTime = this.resolveAnchor(anchor, anchorPoint);

		if (baseTime === undefined) {
			console.warn(`AnimationBuilder: Could not resolve anchor "${anchor}" for position.`);
			return { value: 0 };
		}

		if (alignTween === 'end' || alignTween === 'center') {
			console.warn(
				`AnimationBuilder: alignTween "${alignTween}" requires knowing the duration of the current animation block. This is advanced and may not be fully supported.`
			);
		}

		return { value: this.buildPositionString(baseTime, offset) };
	}

	private resolveAnchor(anchor: string, anchorPoint?: string): number | string | undefined {
		switch (anchor) {
			case 'componentStart':
				return 0;
			case 'componentCenter': {
				const cd = this.animationContext.getDuration();
				return cd !== undefined ? cd / 2 : undefined;
			}
			case 'componentEnd':
				return this.animationContext.endAnchor;
			default:
				return anchorPoint === 'end' ? `${anchor}.end` : anchor;
		}
	}

	private buildPositionString(baseTime: number | string, offset: string): string {
		if (offset === '0s' || offset === '0') {
			return `${baseTime}`;
		}

		if (offset.startsWith('+') || offset.startsWith('-')) {
			return `${baseTime}${offset}`;
		}

		return `${baseTime}+=${offset}`;
	}
}

function isShadowSet(shadow: unknown): boolean {
	return Boolean(shadow) && shadow !== 'none';
}

function mergeTextShadows(originalShadow: unknown, animationShadow: unknown): unknown {
	return isShadowSet(originalShadow) && isShadowSet(animationShadow)
		? `${originalShadow}, ${animationShadow}`
		: animationShadow;
}
