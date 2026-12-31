import { type MixReport, type MixedProgram } from './audio.js';
import type { ResolvedProgram } from './program.js';
export declare const isSoundFile: (name: string) => boolean;
export declare const isSoundPartial: (name: string) => boolean;
export type ProgramSound = {
    /** The encoded sound (AAC in an .m4a). */
    file: string;
    mix: MixReport;
    /** Only when asked for: the stems of the mix (see `mixProgram`). */
    stems: MixedProgram['stems'];
    /** True when an earlier run mixed it. */
    cached: boolean;
    /** Seconds spent mixing and encoding (0 when cached). */
    seconds: number;
};
export type ProgramSoundOptions = {
    /** The project's folder. */
    dir: string;
    /** `.visualfries/segments/` of the project. */
    cacheDir: string;
    /** What the sound depends on besides the program: the VisualFries and ffmpeg that make it. */
    engine: string;
    /** Mix again, replacing what the cache holds. */
    fresh?: boolean;
    /** Give the stems too: they are not kept, so the sound is mixed again. */
    stems?: boolean;
};
/** The program's sound, from the cache or mixed into it. Null when the program has none. */
export declare function programSound(program: ResolvedProgram, opts: ProgramSoundOptions): Promise<ProgramSound | null>;
/** The sound as a render reports it: the levels, then what misses its target. */
export declare function soundLines({ mix, cached, seconds }: ProgramSound): string[];
