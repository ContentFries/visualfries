/**
 * Where a render spends its time, frame by frame: opt in with `VISUALFRIES_PROFILE=1`. Each
 * stage of a frame (paint in the page, draw and encode of the capture, the trip back to Node,
 * serving footage files to the page, waiting for ffmpeg) adds its milliseconds here; `summary`
 * turns them into one line per stage (count, total, mean, p50, p95) for the render log.
 */
/** The value at quantile `q` (0..1) of `sorted`, nearest rank. */
export function quantile(sorted, q) {
    if (!sorted.length)
        return 0;
    const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
    return sorted[i];
}
function line(stage, s) {
    const sorted = [...s.ms].sort((a, b) => a - b);
    const total = sorted.reduce((a, b) => a + b, 0);
    const mb = s.bytes ? ` ${(s.bytes / 1e6).toFixed(1)} MB` : '';
    return `${stage}: ${sorted.length}× total ${(total / 1000).toFixed(1)} s, mean ${(total / sorted.length).toFixed(1)} ms, p50 ${quantile(sorted, 0.5).toFixed(1)} ms, p95 ${quantile(sorted, 0.95).toFixed(1)} ms${mb}`;
}
export function createRenderProfile(enabled) {
    let stages = new Map();
    return {
        enabled,
        add(stage, ms, bytes = 0) {
            if (!enabled || !Number.isFinite(ms))
                return;
            const s = stages.get(stage) ?? { ms: [], bytes: 0 };
            s.ms.push(ms);
            s.bytes += bytes;
            stages.set(stage, s);
        },
        summary() {
            const total = (s) => s.ms.reduce((a, b) => a + b, 0);
            return [...stages.entries()]
                .sort((a, b) => total(b[1]) - total(a[1]))
                .map(([stage, s]) => line(stage, s));
        },
        reset() {
            stages = new Map();
        }
    };
}
/** The process-wide profile, on when `VISUALFRIES_PROFILE` is set to anything but 0 or empty. */
export const renderProfile = createRenderProfile(!!process.env.VISUALFRIES_PROFILE && process.env.VISUALFRIES_PROFILE !== '0');
