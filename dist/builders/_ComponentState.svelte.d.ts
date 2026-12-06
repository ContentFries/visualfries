import type { ComponentData, ComponentProps } from '../index.js';
import type { Appearance, AppearanceInput } from '../index.js';
import { EventManager } from '../managers/EventManager.js';
import { StateManager } from '../managers/StateManager.svelte.js';
export declare class ComponentState implements ComponentProps {
    #private;
    private eventManager;
    private sceneState;
    private refreshCallback?;
    constructor(cradle: {
        componentData: ComponentData;
        eventManager: EventManager;
        stateManager: StateManager;
    });
    setRefreshCallback(callback: () => Promise<void>): void;
    private maybeAutoRefresh;
    get id(): string;
    get type(): "VIDEO" | "GIF" | "IMAGE" | "TEXT" | "SHAPE" | "AUDIO" | "COLOR" | "GRADIENT" | "SUBTITLES";
    get name(): string;
    get start_at(): number;
    get end_at(): number;
    set start_at(time: number);
    set end_at(time: number);
    set name(name: string);
    get order(): number;
    get visible(): boolean;
    get duration(): number;
    get asset_id(): string;
    get timeline(): {
        startAt: number;
        endAt: number;
    };
    get appearance(): Appearance;
    get animations(): {
        enabled: boolean;
        list: {
            id: string;
            name: string;
            animation: string | {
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
            } | {
                tween: {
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
                };
                id?: string | undefined;
                target?: string | undefined;
            };
            startAt?: number | undefined;
            enabled?: boolean | undefined;
        }[];
        subtitlesSeed?: number | undefined;
    };
    get effects(): {
        enabled: boolean;
        map: Record<string, {
            intensity: number;
            blendMode: "color" | "normal" | "multiply" | "screen" | "overlay" | "darken" | "lighten" | "color-dodge" | "color-burn" | "hard-light" | "soft-light" | "difference" | "exclusion" | "hue" | "saturation" | "luminosity";
            type: "blur";
            radius: number;
            enabled?: boolean | undefined;
        } | {
            intensity: number;
            blendMode: "color" | "normal" | "multiply" | "screen" | "overlay" | "darken" | "lighten" | "color-dodge" | "color-burn" | "hard-light" | "soft-light" | "difference" | "exclusion" | "hue" | "saturation" | "luminosity";
            type: "colorAdjustment";
            brightness: number;
            contrast: number;
            saturation: number;
            hue: number;
            enabled?: boolean | undefined;
        } | {
            intensity: number;
            blendMode: "color" | "normal" | "multiply" | "screen" | "overlay" | "darken" | "lighten" | "color-dodge" | "color-burn" | "hard-light" | "soft-light" | "difference" | "exclusion" | "hue" | "saturation" | "luminosity";
            type: "layoutSplit";
            enabled?: boolean | undefined;
            pieces?: number | undefined;
            sceneWidth?: number | undefined;
            sceneHeight?: number | undefined;
            chunks?: Record<string, any>[] | undefined;
        } | {
            intensity: number;
            blendMode: "color" | "normal" | "multiply" | "screen" | "overlay" | "darken" | "lighten" | "color-dodge" | "color-burn" | "hard-light" | "soft-light" | "difference" | "exclusion" | "hue" | "saturation" | "luminosity";
            type: "rotationRandomizer";
            maxRotation: number;
            animate: boolean;
            enabled?: boolean | undefined;
            seed?: number | undefined;
        } | {
            type: "fillBackgroundBlur";
            enabled: boolean;
            blurAmount: number;
        } | {
            intensity: number;
            blendMode: "color" | "normal" | "multiply" | "screen" | "overlay" | "darken" | "lighten" | "color-dodge" | "color-burn" | "hard-light" | "soft-light" | "difference" | "exclusion" | "hue" | "saturation" | "luminosity";
            type: "textShadow";
            enabled?: boolean | undefined;
            preset?: string | undefined;
            color?: string | undefined;
            blur?: number | undefined;
            size?: number | undefined;
            offsetX?: number | undefined;
            offsetY?: number | undefined;
            opacity?: number | undefined;
        } | {
            intensity: number;
            blendMode: "color" | "normal" | "multiply" | "screen" | "overlay" | "darken" | "lighten" | "color-dodge" | "color-burn" | "hard-light" | "soft-light" | "difference" | "exclusion" | "hue" | "saturation" | "luminosity";
            color: string;
            type: "textOutline";
            enabled?: boolean | undefined;
            preset?: string | undefined;
            size?: number | undefined;
            opacity?: number | undefined;
            style?: "solid" | "dashed" | "dotted" | undefined;
            dashArray?: number[] | undefined;
        }>;
    };
    get sourceUrl(): string | undefined;
    get sourceStartAt(): number | undefined;
    get checksum(): string;
    getData(): ComponentData;
    setData(data: ComponentData): void;
    setStart(start: number): void;
    setEnd(end: number): void;
    setStreamPath(path: string): void;
    updateText(text: string): void;
    update(data: Partial<AppearanceInput>): void;
    updateAppearance(appearance: Partial<AppearanceInput>): void;
    setVisible(visible: boolean): void;
    setOrder(order: number): void;
}
