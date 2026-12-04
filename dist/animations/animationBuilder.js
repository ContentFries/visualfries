import { AnimationSetup } from './AnimationSetup.js';
import { compileByIndexExpression } from './byIndexExpression.js';
import { badTweenCallback, badTweenEase, droppedTweenVarKey, isTweenCallbackKey, isTweenEaseKey, isTweenPrimitive, primitiveFallback, sanitizeStagger, tweenVarValueKind, TWEEN_VALUE_PROBLEM } from './tweenVarsGuard.js';
import { get } from 'lodash-es';
import { v4 as uuidv4 } from 'uuid';
export class AnimationBuilder {
    animationContext;
    engineAdaptor;
    mainTimeline;
    labels = new Set();
    constructor(animationContext, engineAdaptor) {
        this.animationContext = animationContext;
        this.engineAdaptor = engineAdaptor;
        const revertAfterComplete = get(this.animationContext.preset.preset, 'revertAfterComplete', false);
        this.mainTimeline = this.engineAdaptor.createTimeline({
            // duration: this.animationContext.preset.duration,
            revertAfterComplete
        });
    }
    build() {
        this.processSetupSteps();
        const hasItems = this.buildTimelineItems();
        // No more repositionOutLabelsIfNeeded() since we position correctly from the start
        return hasItems ? this.mainTimeline : null;
    }
    processSetupSteps() {
        const setupProcessor = new AnimationSetup(this.animationContext, this.engineAdaptor);
        setupProcessor.process();
    }
    ensureItemHasId(item) {
        if (!item.id) {
            item.id = uuidv4();
        }
    }
    buildTimelineItems() {
        const timelineItems = this.animationContext.preset.getTimelineItems();
        let hasSequenceItems = false;
        for (let i = 0; i < timelineItems.length; i++) {
            const item = timelineItems[i];
            this.ensureItemHasId(item);
            const targets = this.resolveTargets(item.target);
            if (!this.isValidTargets(targets)) {
                console.warn(`AnimationBuilder: No targets found for query "${item.target}" in item ID "${item.id || 'untitled'}". Skipping.`);
                continue;
            }
            this.addSequenceItemToTimeline(item, i === 0, targets);
            hasSequenceItems = true;
        }
        return hasSequenceItems;
    }
    isValidTargets(targets) {
        return targets !== null && !(Array.isArray(targets) && targets.length === 0);
    }
    addSequenceItemToTimeline(item, isFirstItem, targets) {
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
    addItemLabelIfNeeded(item, resolvedPosition) {
        if (item.id && resolvedPosition.value !== undefined && !this.labels.has(item.id)) {
            this.engineAdaptor.addLabel(this.mainTimeline, item.id, resolvedPosition.value);
            this.labels.add(item.id);
        }
    }
    processTweens(item, targets) {
        const tweenTL = this.engineAdaptor.createTimeline();
        item.tweens.forEach((tweenDef, tweenIndex) => {
            const resolvedVars = this.resolveTweenVars(tweenDef.vars, targets);
            const tweenPosition = tweenIndex === 0 ? 0 : '>'; // Always start first tween at 0
            const tweenFinalPosition = tweenDef.position || tweenPosition;
            const resolvedPosition = this.calculatePosition(tweenFinalPosition, undefined, tweenIndex === 0, 0);
            this.engineAdaptor.addTween(tweenTL, targets, tweenDef.method, resolvedVars, resolvedPosition.value);
        });
        return tweenTL;
    }
    resolveTargets(targetQuery) {
        return targetQuery
            ? this.animationContext.getElement(targetQuery)
            : this.animationContext.rootElement;
    }
    // Builds vars GSAP gets from a scene's vars, dropping (with a warning) anything a scene may not
    // set. `from` is resolved one level deep only; inside it, every key follows the value rule.
    resolveTweenVars(vars, targets, inFrom = false) {
        const resolved = {};
        for (const [key, valueDefinition] of Object.entries(vars)) {
            const dropped = droppedTweenVarKey(key, targets) ?? this.droppedTweenVarValue(key, valueDefinition, inFrom);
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
    droppedTweenVarValue(key, value, inFrom) {
        if (!inFrom && (key === 'from' || key === 'stagger'))
            return null;
        if (isTweenCallbackKey(key))
            return badTweenCallback(key, value);
        if (isTweenEaseKey(key))
            return badTweenEase(key, value);
        return tweenVarValueKind(value) ? null : `"${key}" ${TWEEN_VALUE_PROBLEM}`;
    }
    resolveTweenVar(key, valueDefinition, resolvedSoFar, targets, inFrom) {
        if (!inFrom &&
            key === 'from' &&
            this.isObject(valueDefinition) &&
            !Array.isArray(valueDefinition)) {
            return this.resolveTweenVars(valueDefinition, targets, true);
        }
        if (!inFrom && key === 'stagger' && valueDefinition) {
            return this.resolveTweenStagger(valueDefinition, resolvedSoFar.duration);
        }
        if (key === 'textShadow') {
            return this.resolveTextShadow(valueDefinition);
        }
        // A function from code, or its params; droppedTweenVarValue let nothing else through.
        if (isTweenCallbackKey(key))
            return valueDefinition;
        return this.resolveValue(valueDefinition, key);
    }
    resolveTweenStagger(definition, duration) {
        const { value, dropped } = sanitizeStagger(definition);
        if (dropped.length > 0)
            console.warn(`AnimationBuilder: dropping stagger keys it does not know: ${dropped.join(', ')}.`);
        if (value === undefined)
            return undefined;
        return this.engineAdaptor.resolveStagger(value, this.animationContext, typeof duration === 'number' ? duration : undefined);
    }
    // Resolve the animation's shadow, then merge it with the component's own so both effects show.
    resolveTextShadow(definition) {
        const resolved = this.resolveValue(definition, 'textShadow');
        const originalShadow = this.animationContext.getData('textShadow');
        if (typeof resolved === 'function')
            return (i) => mergeTextShadows(originalShadow, resolved(i));
        return mergeTextShadows(originalShadow, resolved);
    }
    isObject(value) {
        return typeof value === 'object' && value !== null;
    }
    // A primitive as it is, a lookup resolved; anything else never reaches GSAP.
    resolveValue(valueDefinition, key) {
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
    resolveFromDataValue(dataDef, key) {
        const referencedData = this.animationContext.getData(dataDef.fromData);
        if (referencedData === undefined) {
            console.warn(`AnimationBuilder: dataKey "${dataDef.fromData}" for property "${key}" not found. Using fallbackValue if provided.`);
            return primitiveFallback(dataDef);
        }
        if (Array.isArray(referencedData)) {
            return this.createArrayAccessFunction(referencedData, dataDef);
        }
        if (!isTweenPrimitive(referencedData)) {
            console.warn(`AnimationBuilder: dataKey "${dataDef.fromData}" for property "${key}" is not a number, string, boolean or null. Using fallbackValue if provided.`);
            return primitiveFallback(dataDef);
        }
        return referencedData;
    }
    createArrayAccessFunction(valuesArray, dataDef) {
        const mode = dataDef.mode || 'cycle';
        const fallback = primitiveFallback(dataDef);
        const arrayClone = [...valuesArray];
        return (i) => {
            const value = this.pickArrayValue(arrayClone, i, mode, fallback);
            return isTweenPrimitive(value) ? value : fallback;
        };
    }
    pickArrayValue(values, i, mode, fallback) {
        if (values.length === 0)
            return fallback;
        if (i < values.length)
            return values[i];
        switch (mode) {
            case 'cycle':
                return values[i % values.length];
            case 'clamp':
                return values[values.length - 1];
            default:
                return fallback;
        }
    }
    resolveByIndexValue(dynamicValueDef, key) {
        const expr = dynamicValueDef.expression;
        const fallback = primitiveFallback(dynamicValueDef);
        const dataContext = this.animationContext.getAllData();
        try {
            const evaluate = compileByIndexExpression(expr);
            return (i) => {
                try {
                    const value = evaluate(i, dataContext);
                    if (isTweenPrimitive(value))
                        return value;
                    console.warn(`AnimationBuilder: byIndex expression for '${key}' did not return a number, string, boolean or null: ${expr}. Index: ${i}. Using fallback.`);
                    return fallback;
                }
                catch (e) {
                    console.warn(`AnimationBuilder: Error evaluating byIndex expression for '${key}': ${expr}. Index: ${i}. Using fallback.`, e);
                    return fallback;
                }
            };
        }
        catch (e) {
            console.warn(`AnimationBuilder: Unsupported byIndex expression '${expr}' for '${key}'. Using fallback.`, e);
            return () => fallback;
        }
    }
    calculatePosition(positionDef, itemId, isFirstItem, duration) {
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
    resolveStringPosition(positionDef, duration) {
        switch (positionDef) {
            case 'in':
                return { value: 0 };
            case 'out': {
                const componentDuration = this.animationContext.getAnimationTargetDuration();
                if (componentDuration !== undefined) {
                    const correctOutPosition = Math.max(0, componentDuration - duration);
                    return { value: correctOutPosition };
                }
                else {
                    console.warn('AnimationBuilder: Cannot position "out" animation - no component duration available');
                    return { value: '>' };
                }
            }
            default:
                return { value: positionDef };
        }
    }
    resolveObjectPosition(positionDef) {
        const { anchor, anchorPoint, alignTween = 'start', offset = '0s' } = positionDef;
        const baseTime = this.resolveAnchor(anchor, anchorPoint);
        if (baseTime === undefined) {
            console.warn(`AnimationBuilder: Could not resolve anchor "${anchor}" for position.`);
            return { value: 0 };
        }
        if (alignTween === 'end' || alignTween === 'center') {
            console.warn(`AnimationBuilder: alignTween "${alignTween}" requires knowing the duration of the current animation block. This is advanced and may not be fully supported.`);
        }
        return { value: this.buildPositionString(baseTime, offset) };
    }
    resolveAnchor(anchor, anchorPoint) {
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
    buildPositionString(baseTime, offset) {
        if (offset === '0s' || offset === '0') {
            return `${baseTime}`;
        }
        if (offset.startsWith('+') || offset.startsWith('-')) {
            return `${baseTime}${offset}`;
        }
        return `${baseTime}+=${offset}`;
    }
}
function isShadowSet(shadow) {
    return Boolean(shadow) && shadow !== 'none';
}
function mergeTextShadows(originalShadow, animationShadow) {
    return isShadowSet(originalShadow) && isShadowSet(animationShadow)
        ? `${originalShadow}, ${animationShadow}`
        : animationShadow;
}
