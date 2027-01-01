/** Told while a program is drawn: frames done, those found in the cache included, of all. */
export type OnFrames = (drawn: number, total: number) => void;

/** Counts the frames of one render as its pages hand them to the encoders. */
export function frameCounter(total: number, onFrames: OnFrames = () => {}) {
	let drawn = 0;
	return {
		/** Drawing starts, or starts again, with `left` frames to draw. */
		start(left: number) {
			drawn = total - left;
			onFrames(drawn, total);
		},
		frame() {
			onFrames(++drawn, total);
		}
	};
}

export type FrameCounter = ReturnType<typeof frameCounter>;

/**
 * `--progress`: a line `progress: 312/2072 frames` at most every `everyMs`, and always one when
 * drawing starts and one with the last frame.
 */
export function progressLines(
	log: (line: string) => void,
	{ everyMs = 1000, now = () => performance.now() } = {}
): OnFrames {
	let last = -Infinity;
	return (drawn, total) => {
		const t = now();
		if (t - last < everyMs && drawn < total) return;
		last = t;
		log(`progress: ${drawn}/${total} frames`);
	};
}
