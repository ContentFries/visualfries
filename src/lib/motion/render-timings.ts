/**
 * Where a render's time goes, step by step: opt in with `VISUALFRIES_TIMINGS=1`. Each step of a
 * render (loading the project, resolving the program, hashing, bundling, every ffmpeg run that
 * extracts footage, the browser, the first page and frame, the frames, the encode) writes one
 * line to stderr when it ends, `timing <step>: 1.23 s (detail)`; what every frame repeats
 * (paint, capture, the trip back to Node, waiting for the encoder) adds up to one line per
 * stage. Off, a step costs one check.
 */

export type RenderTimings = {
	readonly enabled: boolean;
	/** Runs `work` and reports how long it took; `detail` may read its result. */
	time<T>(
		step: string,
		work: () => Promise<T>,
		detail?: string | ((result: T) => string)
	): Promise<T>;
	/** Reports a step measured by the caller. */
	step(step: string, ms: number, detail?: string): void;
	/** Adds one frame's share of a per-frame stage. */
	add(stage: string, ms: number): void;
	/** Reports every per-frame stage since the last call, slowest first. */
	frames(): void;
};

export function createRenderTimings(
	enabled: boolean,
	write: (line: string) => void,
	now: () => number = () => performance.now()
): RenderTimings {
	let stages = new Map<string, { ms: number; count: number }>();
	const step = (name: string, ms: number, detail?: string) => {
		if (enabled)
			write(`timing ${name}: ${(ms / 1000).toFixed(2)} s${detail ? ` (${detail})` : ''}`);
	};
	return {
		enabled,
		step,
		async time(name, work, detail) {
			if (!enabled) return work();
			const t0 = now();
			const result = await work();
			step(name, now() - t0, typeof detail === 'function' ? detail(result) : detail);
			return result;
		},
		add(stage, ms) {
			if (!enabled || !Number.isFinite(ms)) return;
			const s = stages.get(stage) ?? { ms: 0, count: 0 };
			s.ms += ms;
			s.count++;
			stages.set(stage, s);
		},
		frames() {
			for (const [stage, s] of [...stages].sort((a, b) => b[1].ms - a[1].ms))
				step(`frames ${stage}`, s.ms, `${s.count}×, mean ${(s.ms / s.count).toFixed(1)} ms`);
			stages = new Map();
		}
	};
}

/** The process-wide timings, on when `VISUALFRIES_TIMINGS` is set to anything but 0 or empty. */
export const timings = createRenderTimings(
	!!process.env.VISUALFRIES_TIMINGS && process.env.VISUALFRIES_TIMINGS !== '0',
	(line) => process.stderr.write(line + '\n')
);
