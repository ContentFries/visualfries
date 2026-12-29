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
export const RATE = 48000;
/** Loudness of silence. */
export const SILENT = -Infinity;
/** Sample frames worked on at a time. */
export const BLOCK = 1 << 16;
// BS.1770-4 table 1 (high shelf) and table 2 (high pass) at 48 kHz.
const SHELF = {
    b: [1.53512485958697, -2.69169618940638, 1.19839281085285],
    a: [-1.69065929318241, 0.73248077421585]
};
const HIGHPASS = { b: [1, -2, 1], a: [-1.99004745483398, 0.99007225036621] };
/**
 * K-weighted power in consecutive hops of `hop` sample frames (a partial last hop is kept), of
 * sound that comes in blocks of any length.
 */
function powerMeter(hop) {
    // Per channel: the sums, and the state of two biquads in series (direct form I).
    const channels = [0, 1].map(() => ({ sums: [], state: [0, 0, 0, 0, 0, 0] }));
    let seen = 0;
    return {
        push(samples) {
            const frames = samples.length >> 1;
            channels.forEach(({ sums, state }, ch) => {
                let [x1, x2, y1, y2, z1, z2] = state;
                for (let n = 0; n < frames;) {
                    const k = Math.floor((seen + n) / hop);
                    const to = Math.min(frames, (k + 1) * hop - seen);
                    let sum = sums[k] ?? 0;
                    for (; n < to; n++) {
                        const x = samples[2 * n + ch];
                        const y = SHELF.b[0] * x +
                            SHELF.b[1] * x1 +
                            SHELF.b[2] * x2 -
                            SHELF.a[0] * y1 -
                            SHELF.a[1] * y2;
                        x2 = x1;
                        x1 = x;
                        const z = HIGHPASS.b[0] * y +
                            HIGHPASS.b[1] * y1 +
                            HIGHPASS.b[2] * y2 -
                            HIGHPASS.a[0] * z1 -
                            HIGHPASS.a[1] * z2;
                        y2 = y1;
                        y1 = y;
                        z2 = z1;
                        z1 = z;
                        sum += z * z;
                    }
                    sums[k] = sum;
                }
                state.splice(0, 6, x1, x2, y1, y2, z1, z2);
            });
            seen += frames;
        },
        frames: () => seen,
        /** Per hop, both channels together. */
        sums: () => channels[0].sums.map((sum, k) => sum + channels[1].sums[k])
    };
}
const loudnessOf = (meanPower) => meanPower > 0 ? -0.691 + 10 * Math.log10(meanPower) : SILENT;
/**
 * Integrated loudness in LUFS of sound that comes in blocks: 400 ms blocks every 100 ms, the
 * absolute gate at −70 LUFS and the relative gate 10 LU under the loudness of the blocks above
 * it. Shorter than one block, or silent: -Infinity.
 */
function loudnessMeter() {
    const step = RATE / 10;
    const power = powerMeter(step);
    return {
        push: power.push,
        lufs() {
            const sums = power.sums();
            // Whole 100 ms steps only.
            const steps = Math.floor(power.frames() / step);
            const blocks = [];
            for (let j = 0; j + 4 <= steps; j++)
                blocks.push((sums[j] + sums[j + 1] + sums[j + 2] + sums[j + 3]) / (4 * step));
            const absolute = blocks.filter((z) => loudnessOf(z) > -70);
            if (!absolute.length)
                return SILENT;
            const relative = loudnessOf(absolute.reduce((a, b) => a + b, 0) / absolute.length) - 10;
            const kept = absolute.filter((z) => loudnessOf(z) > relative);
            return loudnessOf(kept.reduce((a, b) => a + b, 0) / kept.length);
        }
    };
}
/** Integrated loudness in LUFS; shorter than 400 ms, or silent: -Infinity. */
export function integratedLoudness(samples) {
    const meter = loudnessMeter();
    meter.push(samples);
    return meter.lufs();
}
/**
 * The loudest `window` seconds (default 100 ms, a whole number of 10 ms hops) in LUFS, windows
 * every 10 ms; a sound shorter than the window counts over the whole window. The measure of
 * short sounds (effects).
 */
export function maxShortLoudness(samples, window = 0.1) {
    const hop = RATE / 100;
    const hops = Math.max(1, Math.round(window * 100));
    const power = powerMeter(hop);
    power.push(samples);
    const sums = power.sums();
    let best = 0;
    for (let start = 0; start === 0 || start + hops <= sums.length; start++) {
        let sum = 0;
        for (let k = start; k < Math.min(sums.length, start + hops); k++)
            sum += sums[k];
        best = Math.max(best, sum);
        if (start + hops >= sums.length)
            break;
    }
    return loudnessOf(best / (hops * hop));
}
// BS.1770-4 annex 2: the 48-tap, 4-phase interpolation filter of the true-peak meter.
const PHASES = [
    [
        0.001708984375, 0.010986328125, -0.0196533203125, 0.033203125, -0.0594482421875,
        0.1373291015625, 0.97216796875, -0.102294921875, 0.047607421875, -0.026611328125,
        0.014892578125, -0.00830078125
    ],
    [
        -0.0291748046875, 0.029296875, -0.0517578125, 0.089111328125, -0.16650390625, 0.465087890625,
        0.77978515625, -0.2003173828125, 0.1015625, -0.0582275390625, 0.0330810546875, -0.0189208984375
    ],
    [
        -0.0189208984375, 0.0330810546875, -0.0582275390625, 0.1015625, -0.2003173828125, 0.77978515625,
        0.465087890625, -0.16650390625, 0.089111328125, -0.0517578125, 0.029296875, -0.0291748046875
    ],
    [
        -0.00830078125, 0.014892578125, -0.026611328125, 0.047607421875, -0.102294921875, 0.97216796875,
        0.1373291015625, -0.0594482421875, 0.033203125, -0.0196533203125, 0.010986328125, 0.001708984375
    ]
];
const TAPS = 12;
/** The interpolated values at frame n lie around frame n − DELAY. */
const DELAY = 6;
/** How far over its loudest tap an interpolated value can reach. */
const REACH = 1.000001 * Math.max(...PHASES.map((h) => h.reduce((sum, x) => sum + Math.abs(x), 0)));
/** The largest value the 4× oversampled signal reaches at `at` of one channel's samples. */
function between(x, at) {
    const [h0, h1, h2, h3] = PHASES;
    let y0 = 0, y1 = 0, y2 = 0, y3 = 0;
    // Float32 holds the samples exactly; the products are taken in double precision.
    for (let k = 0; k < TAPS; k++) {
        const v = x[at - k];
        y0 += h0[k] * v;
        y1 += h1[k] * v;
        y2 += h2[k] * v;
        y3 += h3[k] * v;
    }
    return Math.max(Math.abs(y0), Math.abs(y1), Math.abs(y2), Math.abs(y3));
}
const db = (linear) => (linear > 0 ? 20 * Math.log10(linear) : SILENT);
const linear = (decibels) => Math.pow(10, decibels / 20);
/** True peak in dBTP (sample peak included) of sound that comes in blocks. */
function peakMeter() {
    // Each channel with the TAPS − 1 samples before the block (zeros before the sound).
    const lines = [0, 1].map(() => new Float32Array(TAPS - 1 + BLOCK));
    let seen = 0;
    let max = 0;
    const take = (samples, from, count) => {
        lines.forEach((x, ch) => {
            // Passages too quiet to reach the maximum so far are not interpolated.
            let loud = 0;
            for (let n = 0; n < count; n++) {
                const v = samples[2 * (from + n) + ch];
                x[n + TAPS - 1] = v;
                if (Math.abs(v) > max)
                    max = Math.abs(v);
                if (Math.abs(v) * REACH > max)
                    loud = n;
                if (n - loud >= TAPS || seen + n < DELAY - 1)
                    continue;
                const peak = between(x, n + TAPS - 1);
                if (peak > max)
                    max = peak;
            }
            x.copyWithin(0, count, count + TAPS - 1);
        });
        seen += count;
    };
    return {
        push(samples) {
            const frames = samples.length >> 1;
            for (let from = 0; from < frames; from += BLOCK)
                take(samples, from, Math.min(BLOCK, frames - from));
        },
        /** At the end of the sound. */
        truePeak() {
            take(new Float32Array(DELAY * 2), 0, DELAY);
            return db(Math.fround(max));
        }
    };
}
/** True peak in dBTP (sample peak included). */
export function truePeak(samples) {
    const meter = peakMeter();
    meter.push(samples);
    return meter.truePeak();
}
/** Measures sound that comes in blocks: integrated loudness and true peak. */
export function soundMeter() {
    const loudness = loudnessMeter();
    const peak = peakMeter();
    return {
        push(samples) {
            loudness.push(samples);
            peak.push(samples);
        },
        /** At the end of the sound. */
        result: () => ({ lufs: loudness.lufs(), truePeak: peak.truePeak() })
    };
}
/** Hold and smoothing radius of the limiter: 5 ms each, so it looks 10 ms ahead. */
const LIMIT_RADIUS = RATE / 200;
/** Release time constant of the limiter. */
const LIMIT_RELEASE = 0.05;
/** The smoothing sum starts afresh this often (BLOCK is a multiple), so rounding never accumulates. */
const RESUM = 4096;
/**
 * The gain each frame of [from, to) needs on its own to stay at or under `ceiling` (linear): from
 * the larger channel, the sample itself or the values the oversampled signal reaches next to it.
 */
function neededGain(samples, scale, ceiling, from, to) {
    const need = new Float32Array(to - from);
    // The interpolated value at n sits between frames n − DELAY and n − DELAY + 1, and both may
    // have to make room for it: frames [from, to) need the values at [from + DELAY − 1, to + DELAY).
    const first = from + DELAY - TAPS;
    // One channel at a time, zeros outside the sound.
    const x = new Float32Array(to + DELAY - first);
    const end = Math.min(x.length, (samples.length >> 1) - first);
    for (let ch = 0; ch < 2; ch++) {
        for (let j = Math.max(0, -first); j < end; j++)
            x[j] = samples[2 * (first + j) + ch] * scale;
        for (let i = 0; i < need.length; i++)
            need[i] = Math.max(need[i], Math.abs(x[i + TAPS - DELAY]));
        // Passages too quiet to pass the ceiling are not interpolated.
        let loud = -TAPS;
        for (let j = 0; j < x.length; j++) {
            if (Math.abs(x[j]) * REACH > ceiling)
                loud = j;
            if (j < TAPS - 1 || j - loud >= TAPS)
                continue;
            const peak = between(x, j);
            const a = j - TAPS;
            if (a >= 0 && peak > need[a])
                need[a] = peak;
            if (a + 1 < need.length && peak > need[a + 1])
                need[a + 1] = peak;
        }
    }
    for (let i = 0; i < need.length; i++)
        need[i] = need[i] > ceiling ? ceiling / need[i] : 1;
    return need;
}
/** The minimum of `need` over ±LIMIT_RADIUS around each of `count` frames from `start` (monotonic queue). */
function heldGain(need, start, count) {
    const held = new Float32Array(count);
    const queue = new Int32Array(need.length);
    let head = 0, tail = 0, next = 0;
    for (let i = 0; i < count; i++) {
        const n = start + i;
        for (; next < need.length && next <= n + LIMIT_RADIUS; next++) {
            while (tail > head && need[queue[tail - 1]] >= need[next])
                tail--;
            queue[tail++] = next;
        }
        while (queue[head] < n - LIMIT_RADIUS)
            head++;
        held[i] = need[queue[head]];
    }
    return held;
}
/**
 * Gain per sample frame (0–1) that keeps the true peak of `samples` × `scale` at or under
 * `ceiling` dBTP, in blocks of BLOCK frames. Each frame's needed gain is held (minimum) over
 * ±5 ms and the result averaged over ±5 ms, so the gain starts falling 10 ms before a peak and is
 * never above what any frame needs; it then rises back with a 50 ms release time constant (about
 * 195 ms to recover from a 6 dB dip to within 0.1 dB).
 */
function* limiterBlocks(samples, scale, ceiling) {
    const frames = samples.length >> 1;
    const r = LIMIT_RADIUS;
    const release = 1 - Math.exp(-1 / (LIMIT_RELEASE * RATE));
    const inside = (n) => Math.max(0, Math.min(frames, n));
    let previous = 1;
    for (let from = 0; from < frames; from += BLOCK) {
        const to = inside(from + BLOCK);
        // The mean reads the held gain r frames around the block, that the needed gain r further.
        const [heldFrom, heldTo] = [inside(from - r), inside(to + r)];
        const needFrom = inside(heldFrom - r);
        const need = neededGain(samples, scale, linear(ceiling), needFrom, inside(heldTo + r));
        const held = heldGain(need, heldFrom - needFrom, heldTo - heldFrom);
        // Mean over [n − r, n + r]; outside the signal the gain counts as the edge value.
        const at = (i) => held[(i < 0 ? 0 : i >= frames ? frames - 1 : i) - heldFrom];
        const gain = new Float32Array(to - from);
        let sum = 0;
        for (let n = from; n < to; n++) {
            if (n % RESUM === 0) {
                sum = 0;
                for (let i = n - r; i <= n + r; i++)
                    sum += at(i);
            }
            else
                sum += at(n + r) - at(n - r - 1);
            previous = Math.min(sum / (2 * r + 1), previous + (1 - previous) * release);
            gain[n - from] = previous;
        }
        yield gain;
    }
}
/** The limiter's gain for every frame. Null when nothing needs limiting. */
export function limiterGain(samples, ceiling, scale = 1) {
    const all = new Float32Array(samples.length >> 1);
    let at = 0;
    let acted = false;
    for (const gain of limiterBlocks(samples, scale, ceiling)) {
        all.set(gain, at);
        at += gain.length;
        acted ||= gain.some((g) => g < 1);
    }
    return acted ? all : null;
}
/** Sound left as it is. */
export function unchanged(samples) {
    const lufs = integratedLoudness(samples);
    return {
        input: lufs,
        gain: 0,
        reduction: 0,
        lufs,
        truePeak: truePeak(samples),
        limiter: () => null,
        blocks: () => [samples]
    };
}
/** Margin under the ceiling the limiter aims at: the gain curve rounds peaks slightly. */
const CEILING_MARGIN = 0.05;
/** Loudness within this many LU of the target is reached. */
const TOLERANCE = 0.05;
/** Rounds of gain, limiting and measuring at most. */
const MAX_ROUNDS = 8;
/** dB one round may change the gain by at most. */
const MAX_STEP = 12;
/** dB the limiter may be asked to make up at most, over the plain gain. */
const MAX_MAKEUP = 30;
/**
 * Brings a mix to `target` LUFS integrated with its true peak at or under `ceiling` dBTP: one
 * gain for the whole mix, then the limiter where peaks would pass the ceiling, then the gain
 * corrected for what the limiter took. The first correction adds the shortfall; later ones step
 * along the secant of the last two rounds (limiting makes loudness grow slower than the gain),
 * at most 12 dB a round and 30 dB over the plain gain, until within 0.05 LU or after eight
 * rounds. A silent mix stays silent.
 */
export function normalizeLoudness(samples, target, ceiling) {
    const input = integratedLoudness(samples);
    if (input === SILENT)
        return unchanged(samples);
    const limit = ceiling - CEILING_MARGIN;
    const run = (gain, trim = 1) => {
        const master = () => masteredBlocks(samples, linear(gain), limit, trim);
        const meter = soundMeter();
        let least = 1;
        for (const block of master()) {
            meter.push(block.sound);
            least = block.gain.reduce((a, b) => Math.min(a, b), least);
        }
        const blocks = function* () {
            for (const { sound } of master())
                yield sound;
        };
        return { ...meter.result(), reduction: db(least), blocks };
    };
    const start = target - input;
    let gain = start;
    let done = run(gain);
    let previous = null;
    for (let round = 1; round < MAX_ROUNDS && Math.abs(done.lufs - target) >= TOLERANCE; round++) {
        // Loudness per dB of gain: 1 without limiting, less the more the limiter takes.
        let slope = 1;
        if (previous && gain !== previous.gain)
            slope = Math.min(1, Math.max(0.05, (done.lufs - previous.lufs) / (gain - previous.gain)));
        previous = { gain, lufs: done.lufs };
        // Bounded: a sound the limiter cannot make louder (sparse clicks) must not run away.
        const step = Math.max(-MAX_STEP, Math.min(MAX_STEP, (target - done.lufs) / slope));
        const next = Math.min(start + MAX_MAKEUP, gain + step);
        if (next === gain)
            break;
        gain = next;
        done = run(gain);
    }
    const limiter = () => limiterGain(samples, limit, linear(gain));
    if (done.truePeak <= ceiling)
        return { input, gain, ...done, limiter };
    // A last safety net: the true peak after limiting must be under the ceiling.
    const trim = ceiling - done.truePeak - 0.01;
    return { input, ...run(gain, linear(trim)), gain: gain + trim, limiter };
}
/** `samples` × `scale`, limited to `ceiling` dBTP, × `trim`, in blocks with the limiter's gain. */
function* masteredBlocks(samples, scale, ceiling, trim) {
    let at = 0;
    for (const gain of limiterBlocks(samples, scale, ceiling)) {
        const sound = samples.slice(at, at + gain.length * 2);
        for (let i = 0; i < sound.length; i++)
            sound[i] *= scale;
        applyGain(sound, gain);
        for (let i = 0; i < sound.length; i++)
            sound[i] *= trim;
        at += sound.length;
        yield { sound, gain };
    }
}
/** Multiplies interleaved stereo samples by a per-frame gain, in place. */
export function applyGain(samples, gain) {
    for (let n = 0; n < gain.length; n++) {
        samples[2 * n] *= gain[n];
        samples[2 * n + 1] *= gain[n];
    }
}
