import { SceneShape, type Scene } from '../schemas/scene/index.js';
import { FRAME_EPSILON, frameIndexAtTime } from '../utils/frameTime.js';

export type TimeRange = {
	start: number;
	end: number;
};

export type EffectiveRenderRange = {
	fromFrame: number;
	toFrame: number;
	startSec: number;
	endSec: number;
};

export type EffectiveRenderRangesResult = {
	ranges: EffectiveRenderRange[];
	trimAppliedInRanges: boolean;
};

export const normalizeAndFilterRanges = (ranges: TimeRange[], boundary: TimeRange): TimeRange[] =>
	ranges
		.map((range) => ({
			start: Math.max(boundary.start, range.start),
			end: Math.min(boundary.end, range.end)
		}))
		.filter((range) => range.start < range.end);

export const mergeOverlappingRanges = (ranges: TimeRange[]): TimeRange[] => {
	if (ranges.length < 2) return [...ranges];

	const sortedRanges = [...ranges].sort((a, b) => a.start - b.start);
	return sortedRanges.reduce<TimeRange[]>(
		(acc, range) => {
			const previous = acc[acc.length - 1];
			if (range.start <= previous.end) {
				previous.end = Math.max(previous.end, range.end);
			} else {
				acc.push({ ...range });
			}
			return acc;
		},
		[{ ...sortedRanges[0] }]
	);
};

export const invertRemovedRanges = (
	removedRanges: TimeRange[],
	boundary: TimeRange
): TimeRange[] => {
	const keptRanges: TimeRange[] = [];
	let cursor = boundary.start;

	for (const range of removedRanges) {
		if (range.start > cursor) keptRanges.push({ start: cursor, end: range.start });
		cursor = Math.max(cursor, range.end);
	}

	if (cursor < boundary.end) keptRanges.push({ start: cursor, end: boundary.end });
	return keptRanges;
};

/** The first frame whose time is not before `time`: the page shows that time on it, unmoved. */
export const firstFrameAtOrAfter = (time: number, fps: number): number =>
	Math.max(0, Math.ceil(Math.max(time, 0) * fps - FRAME_EPSILON));

/**
 * The frames of a render, split around the trim zones. This is the one timeline of a render:
 * the picture is these frames and the sound is cut to the same frames
 * (`audioRangesForRenderRanges`), so the two cannot drift apart however many cuts there are.
 * A trim zone removes the frames whose time lies inside it, so one shorter than a frame removes
 * at most one frame and never renders one twice.
 */
export function resolveEffectiveRenderRanges(input: {
	scene: Scene | unknown;
	fromFrame: number;
	toFrame: number;
	fps?: number;
}): EffectiveRenderRangesResult {
	const scene = SceneShape.parse(input.scene);
	const fps = Math.max(1, Number(input.fps || scene.settings.fps || 30));
	const toRenderRange = (range: TimeRange): EffectiveRenderRange => ({
		fromFrame: range.start,
		toFrame: range.end,
		startSec: range.start / fps,
		endSec: range.end / fps
	});
	// The page renders no frame before 0 (SceneBuilder.renderFrameRange), so neither does the sound.
	const boundary = { start: Math.max(0, input.fromFrame), end: input.toFrame };
	const untrimmed = { ranges: [toRenderRange(boundary)], trimAppliedInRanges: false };
	if (boundary.end <= boundary.start) return untrimmed;

	const removedFrames = normalizeAndFilterRanges(
		(scene.settings.trimZones ?? []).map((zone) => ({
			start: firstFrameAtOrAfter(zone.start, fps),
			end: firstFrameAtOrAfter(zone.end, fps)
		})),
		boundary
	);
	if (removedFrames.length === 0) return untrimmed;

	const keptFrames = invertRemovedRanges(mergeOverlappingRanges(removedFrames), boundary);
	return { ranges: keptFrames.map(toRenderRange), trimAppliedInRanges: true };
}

/** The sound of each render range: exactly the time of its frames. */
export const audioRangesForRenderRanges = (ranges: EffectiveRenderRange[]): TimeRange[] =>
	ranges.map((range) => ({ start: range.startSec, end: range.endSec }));

/**
 * The frames a whole-scene render covers when the caller names none: the play range
 * (`settings.startAt` to `settings.endAt`). The first one is the frame of the in-point, which
 * the runtime shows from the in-point on; the last one is the last frame before the out-point.
 */
export function playRangeFrames(
	scene: Scene | unknown,
	fps: number
): { fromFrame: number; toFrame: number } {
	const { settings } = SceneShape.parse(scene);
	const start = settings.startAt || 0;
	// StateManager reads an unset or 0 out-point as the end of the scene.
	const end = Math.min(settings.endAt || settings.duration, settings.duration);
	if (start >= end) {
		const endName =
			end === settings.endAt ? `settings.endAt (${end} s)` : `the end of the scene (${end} s)`;
		throw new Error(
			`The play range of the scene is empty: settings.startAt (${start} s) is not before ${endName}.`
		);
	}
	return {
		fromFrame: frameIndexAtTime(start, fps),
		toFrame: firstFrameAtOrAfter(end, fps)
	};
}
