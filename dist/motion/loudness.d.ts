/**
 * Loudness of interleaved stereo float samples at 48 kHz, as ITU-R BS.1770-4 measures it:
 * K-weighting, gated integrated loudness, short-window loudness and true peak (4× oversampled),
 * plus a true-peak limiter and the normalisation of a finished mix. Pure and deterministic: the
 * same samples give the same numbers and the same output bytes on every run.
 *
 * An hour of sound is 1.4 GB, so everything here reads it block by block: normalising a mix holds
 * the mix once and nothing else of its length.
 */
/** Sample rate of every mix. The K-weighting coefficients below are for this rate. */
export declare const RATE = 48000;
/** Loudness of silence. */
export declare const SILENT: number;
/** Sample frames worked on at a time. */
export declare const BLOCK: number;
/** Integrated loudness in LUFS; shorter than 400 ms, or silent: -Infinity. */
export declare function integratedLoudness(samples: Float32Array): number;
/**
 * The loudest `window` seconds (default 100 ms, a whole number of 10 ms hops) in LUFS, windows
 * every 10 ms; a sound shorter than the window counts over the whole window. The measure of
 * short sounds (effects).
 */
export declare function maxShortLoudness(samples: Float32Array, window?: number): number;
/** True peak in dBTP (sample peak included). */
export declare function truePeak(samples: Float32Array): number;
/** Measures sound that comes in blocks: integrated loudness and true peak. */
export declare function soundMeter(): {
    push(samples: Float32Array): void;
    /** At the end of the sound. */
    result: () => {
        lufs: number;
        truePeak: number;
    };
};
/** The limiter's gain for every frame. Null when nothing needs limiting. */
export declare function limiterGain(samples: Float32Array, ceiling: number, scale?: number): Float32Array | null;
export type Normalized = {
    /** Loudness before, LUFS. */
    input: number;
    /** dB applied to the whole mix. */
    gain: number;
    /** Largest gain reduction of the limiter, dB (0: it did not act). */
    reduction: number;
    /** Loudness and true peak after. */
    lufs: number;
    truePeak: number;
    /** Gain per sample frame on top of `gain`, where the limiter acted; null: it did not. */
    limiter: () => Float32Array | null;
    /** The result in blocks, computed again on every call. Each block is read before the next. */
    blocks: () => Iterable<Float32Array>;
};
/** Sound left as it is. */
export declare function unchanged(samples: Float32Array): Normalized;
/**
 * Brings a mix to `target` LUFS integrated with its true peak at or under `ceiling` dBTP: one
 * gain for the whole mix, then the limiter where peaks would pass the ceiling, then the gain
 * corrected for what the limiter took. The first correction adds the shortfall; later ones step
 * along the secant of the last two rounds (limiting makes loudness grow slower than the gain),
 * at most 12 dB a round and 30 dB over the plain gain, until within 0.05 LU or after eight
 * rounds. A silent mix stays silent.
 */
export declare function normalizeLoudness(samples: Float32Array, target: number, ceiling: number): Normalized;
/** Multiplies interleaved stereo samples by a per-frame gain, in place. */
export declare function applyGain(samples: Float32Array, gain: Float32Array): void;
