import type { AnimationPreset } from '../../index.js';
import type { AnimationPresetsRegister } from '../AnimationPresetsRegister.js';
export declare class ComponentAnimationTransformer {
    private animationPresetsRegister;
    constructor(cradle: {
        animationPresetsRegister: AnimationPresetsRegister;
    });
    handle(input: unknown): AnimationPreset | null;
    /** The normalized preset, or null with the reasons it was rejected. */
    normalize(input: unknown): {
        preset: AnimationPreset;
        issues: null;
    } | {
        preset: null;
        issues: string;
    };
}
