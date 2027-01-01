/** Counts the frames of one render as its pages hand them to the encoders. */
export function frameCounter(total, onFrames = () => { }) {
    let drawn = 0;
    return {
        /** Drawing starts, or starts again, with `left` frames to draw. */
        start(left) {
            drawn = total - left;
            onFrames(drawn, total);
        },
        frame() {
            onFrames(++drawn, total);
        }
    };
}
/**
 * `--progress`: a line `progress: 312/2072 frames` at most every `everyMs`, and always one when
 * drawing starts and one with the last frame.
 */
export function progressLines(log, { everyMs = 1000, now = () => performance.now() } = {}) {
    let last = -Infinity;
    return (drawn, total) => {
        const t = now();
        if (t - last < everyMs && drawn < total)
            return;
        last = t;
        log(`progress: ${drawn}/${total} frames`);
    };
}
