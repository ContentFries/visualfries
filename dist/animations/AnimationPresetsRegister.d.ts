import type { AnimationPreset } from "../index.js";
export declare class AnimationPresetsRegister {
    #private;
    private presets;
    constructor();
    register(preset: AnimationPreset): void;
    getPresets(): Map<string, {
        id: string;
        timeline: {
            tweens: {
                method: "set" | "to" | "from" | "fromTo";
                vars: {
                    [x: string]: any;
                    onStart?: ((...args: any[]) => unknown) | undefined;
                    onStartParams?: unknown[] | undefined;
                    onUpdate?: ((...args: any[]) => unknown) | undefined;
                    onUpdateParams?: unknown[] | undefined;
                    onComplete?: ((...args: any[]) => unknown) | undefined;
                    onCompleteParams?: unknown[] | undefined;
                    onRepeat?: ((...args: any[]) => unknown) | undefined;
                    onRepeatParams?: unknown[] | undefined;
                    onReverseComplete?: ((...args: any[]) => unknown) | undefined;
                    onReverseCompleteParams?: unknown[] | undefined;
                    onInterrupt?: ((...args: any[]) => unknown) | undefined;
                    onInterruptParams?: unknown[] | undefined;
                    from?: {
                        [x: string]: string | number | boolean | {
                            type: "byIndex";
                            expression: string;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | {
                            fromData: string;
                            mode: "cycle" | "useFallback" | "clamp";
                            type?: "fromData" | undefined;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | null;
                        onStart?: ((...args: any[]) => unknown) | undefined;
                        onStartParams?: unknown[] | undefined;
                        onUpdate?: ((...args: any[]) => unknown) | undefined;
                        onUpdateParams?: unknown[] | undefined;
                        onComplete?: ((...args: any[]) => unknown) | undefined;
                        onCompleteParams?: unknown[] | undefined;
                        onRepeat?: ((...args: any[]) => unknown) | undefined;
                        onRepeatParams?: unknown[] | undefined;
                        onReverseComplete?: ((...args: any[]) => unknown) | undefined;
                        onReverseCompleteParams?: unknown[] | undefined;
                        onInterrupt?: ((...args: any[]) => unknown) | undefined;
                        onInterruptParams?: unknown[] | undefined;
                        opacity?: string | number | boolean | {
                            type: "byIndex";
                            expression: string;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | {
                            fromData: string;
                            mode: "cycle" | "useFallback" | "clamp";
                            type?: "fromData" | undefined;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | null | undefined;
                        x?: string | number | boolean | {
                            type: "byIndex";
                            expression: string;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | {
                            fromData: string;
                            mode: "cycle" | "useFallback" | "clamp";
                            type?: "fromData" | undefined;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | null | undefined;
                        y?: string | number | boolean | {
                            type: "byIndex";
                            expression: string;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | {
                            fromData: string;
                            mode: "cycle" | "useFallback" | "clamp";
                            type?: "fromData" | undefined;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | null | undefined;
                        scale?: string | number | boolean | {
                            type: "byIndex";
                            expression: string;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | {
                            fromData: string;
                            mode: "cycle" | "useFallback" | "clamp";
                            type?: "fromData" | undefined;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | null | undefined;
                        scaleX?: string | number | boolean | {
                            type: "byIndex";
                            expression: string;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | {
                            fromData: string;
                            mode: "cycle" | "useFallback" | "clamp";
                            type?: "fromData" | undefined;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | null | undefined;
                        scaleY?: string | number | boolean | {
                            type: "byIndex";
                            expression: string;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | {
                            fromData: string;
                            mode: "cycle" | "useFallback" | "clamp";
                            type?: "fromData" | undefined;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | null | undefined;
                        rotation?: string | number | boolean | {
                            type: "byIndex";
                            expression: string;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | {
                            fromData: string;
                            mode: "cycle" | "useFallback" | "clamp";
                            type?: "fromData" | undefined;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | null | undefined;
                        width?: string | number | boolean | {
                            type: "byIndex";
                            expression: string;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | {
                            fromData: string;
                            mode: "cycle" | "useFallback" | "clamp";
                            type?: "fromData" | undefined;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | null | undefined;
                        height?: string | number | boolean | {
                            type: "byIndex";
                            expression: string;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | {
                            fromData: string;
                            mode: "cycle" | "useFallback" | "clamp";
                            type?: "fromData" | undefined;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | null | undefined;
                        color?: string | number | boolean | {
                            type: "byIndex";
                            expression: string;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | {
                            fromData: string;
                            mode: "cycle" | "useFallback" | "clamp";
                            type?: "fromData" | undefined;
                            fallbackValue?: string | number | boolean | null | undefined;
                        } | null | undefined;
                        ease?: string | undefined;
                        yoyoEase?: string | boolean | undefined;
                    } | undefined;
                    duration?: string | number | boolean | {
                        type: "byIndex";
                        expression: string;
                        fallbackValue?: string | number | boolean | null | undefined;
                    } | {
                        fromData: string;
                        mode: "cycle" | "useFallback" | "clamp";
                        type?: "fromData" | undefined;
                        fallbackValue?: string | number | boolean | null | undefined;
                    } | null | undefined;
                    ease?: string | undefined;
                    yoyoEase?: string | boolean | undefined;
                    delay?: string | number | boolean | {
                        type: "byIndex";
                        expression: string;
                        fallbackValue?: string | number | boolean | null | undefined;
                    } | {
                        fromData: string;
                        mode: "cycle" | "useFallback" | "clamp";
                        type?: "fromData" | undefined;
                        fallbackValue?: string | number | boolean | null | undefined;
                    } | null | undefined;
                    stagger?: number | {
                        type?: "fromData" | undefined;
                        dataKey?: string | undefined;
                        referencePoint?: "tweenStart" | undefined;
                        each?: number | undefined;
                        from?: string | number | undefined;
                        grid?: [number | "auto", number | "auto"] | undefined;
                        axis?: "x" | "y" | undefined;
                        ease?: string | undefined;
                        amount?: number | undefined;
                    } | undefined;
                };
                position?: string | number | {
                    anchor: string;
                    alignTween: "start" | "end" | "center";
                    offset: string;
                    anchorPoint?: "start" | "end" | undefined;
                } | undefined;
            }[];
            id?: string | undefined;
            target?: string | undefined;
            position?: string | number | {
                anchor: string;
                alignTween: "start" | "end" | "center";
                offset: string;
                anchorPoint?: "start" | "end" | undefined;
            } | undefined;
        }[];
        presetId?: string | undefined;
        version?: string | undefined;
        description?: string | undefined;
        duration?: number | undefined;
        data?: Record<string, any> | undefined;
        setup?: ({
            type: "style";
            properties: {
                [x: string]: string | number | boolean | {
                    type: "byIndex";
                    expression: string;
                    fallbackValue?: string | number | boolean | null | undefined;
                } | {
                    fromData: string;
                    mode: "cycle" | "useFallback" | "clamp";
                    type?: "fromData" | undefined;
                    fallbackValue?: string | number | boolean | null | undefined;
                } | null;
            };
        } | {
            type: "splitText";
            by: "words" | "lines" | "chars";
        })[] | undefined;
        revertAfterComplete?: boolean | undefined;
    }>;
}
