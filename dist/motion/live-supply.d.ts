import { type VideoState } from './live-sync.js';
import type { StageSegment } from './segments.js';
/**
 * What footage the live player needs and whether it is there, apart from the page: the program's
 * footage as stretches, which videos to load ahead, and when playback must wait for one.
 */
type SideName = 'a' | 'b';
/**
 * A run of program frames `[from, until)` where one side of the stage shows one source on end:
 * program frame f shows source frame `f + offset`, held at 0 and at `last`.
 */
export type Stretch = {
    side: SideName;
    source: string;
    from: number;
    until: number;
    offset: number;
    last: number;
};
/** One side's footage at a program frame. */
export type FootageNeed = {
    side: SideName;
    source: string;
    /** Source frame. */
    frame: number;
    /** The next program frame shows the same source frame: the video stands still. */
    held: boolean;
    /** Source frames still to play on end after this one. */
    left: number;
};
/** The first frame of a stretch the program comes to. */
export type NextFootage = {
    source: string;
    frame: number;
    left: number;
    /** The source is still on screen elsewhere when it starts, so one video cannot show both. */
    beside: boolean;
};
type Staged = Pick<StageSegment, 'footageMap' | 'transitions' | 'hold'>;
/**
 * The footage of the program's `frames` frames as stretches, in the order they start; none without
 * a footage map. Under an excerpt's end card the picture holds.
 */
export declare function footageStretches(seg: Staged, frames: number): Stretch[];
/** The footage on screen at program frame `f`. */
export declare function needsAt(stretches: Stretch[], f: number): FootageNeed[];
/** Whether the program shows the same stretches at both frames: no cut between them. */
export declare function sameStretches(stretches: Stretch[], f: number, g: number): boolean;
/** Program seconds the player looks ahead for footage to load: 10 s of wall time at 2x. */
export declare const AHEAD_SECONDS = 20;
/** Videos loaded ahead at a time. */
export declare const MAX_AHEAD = 2;
/**
 * The footage the program comes to within `ahead` frames of `f`, nearest first, one per source:
 * the first frame of each stretch that does not just go on from one before it (a video plays on
 * from a transition's side b into the picture).
 */
export declare function nextFootage(stretches: Stretch[], f: number, ahead: number): NextFootage[];
/** A video to load ahead: for the picture, or for blocks that draw other frames than it does. */
export type Preload = {
    kind: 'screen' | 'block';
    source: string;
    /** The source second it stands on. */
    time: number;
    left: number;
};
/**
 * The videos to load ahead for the `coming` footage, nearest first and at most `MAX_AHEAD`: none
 * where one `inUse` can just jump. `lead` is how many source frames blocks now draw ahead of the
 * picture (null: none do): they will want the coming footage that far off too.
 */
export declare function preloads(coming: NextFootage[], inUse: {
    kind: Preload['kind'];
    source: string;
    buffered: [number, number][];
}[], lead: number | null, fps: number): Preload[];
/** A loaded video of a source, as `assignVideos` picks from: where it stands, and if it shows. */
export type LoadedVideo = {
    source: string;
    time: number;
    onScreen: boolean;
};
/**
 * Which loaded video shows each wanted source second, as indexes into `videos` (null: load
 * another): the one already standing there (within `near`), so a video sought ahead takes over
 * at the cut and one plays on from side b to side a; else the one on screen, else any other.
 * Equal wants share one video.
 */
export declare function assignVideos(wants: {
    source: string;
    time: number;
}[], videos: LoadedVideo[], near?: number): (number | null)[];
/** A video element as the decisions below read it. */
export type VideoSupply = VideoState & {
    /** Buffered ranges in seconds. */
    buffered: [number, number][];
    /** Infinity until it is known. */
    duration: number;
    /** The browser has stopped loading by itself (network idle). */
    idle: boolean;
};
/** Seconds buffered from `time` on; null when `time` is not buffered. */
export declare function bufferedAfter(buffered: [number, number][], time: number): number | null;
/**
 * What playback wants of a video: to show source second `time` and to play the `left` source
 * frames after it (`held`: it stands still on that one).
 */
export type VideoNeed = {
    time: number;
    held: boolean;
    left: number;
};
/**
 * Whether playback has the footage it wants: `there`; `late`, its data is in but the video is
 * still seeking or decoding (an ordinary jump cut); or `missing`, not loaded, or so little of it
 * that it would run out within the grace a late video gets.
 */
export type Supply = 'there' | 'late' | 'missing';
/** `time` inside the video: a proxy a little shorter than its source has nothing after its end. */
export declare const inside: (video: Pick<VideoSupply, "duration">, time: number, fps: number) => number;
export declare function supplyOf(video: VideoSupply, want: VideoNeed, fps: number): Supply;
/** Seconds buffered past the frame wanted before playback goes on, so it does not stutter. */
export declare const HEADROOM = 1;
/**
 * Whether a waiting playback can go on with this video: it shows the frame at `time` and has
 * `HEADROOM` after it, or what is left to play (`left` source frames) when that is less. The
 * browser saying it can play through, or that it loads no more by itself, will do too.
 */
export declare function stocked(video: VideoSupply, want: Pick<VideoNeed, 'time' | 'left'>, fps: number): boolean;
/**
 * Seconds of what plays now that must be buffered before the next videos may load (`start`), and
 * below which they stop again (`stop`): they share its link, so on a slow one they would drain it.
 */
export declare const ROOM: {
    start: number;
    stop: number;
};
/**
 * Whether a video that plays now leaves the link to the next ones (`loading`: they load already):
 * it has enough buffered (see `ROOM`), or all that is left to play, or the browser loads no more.
 */
export declare function hasRoom(video: VideoSupply, want: Pick<VideoNeed, 'time' | 'left'>, loading: boolean, fps: number): boolean;
/** The worst of several supplies; `there` for none. */
export declare const worstSupply: (supplies: Supply[]) => Supply;
/** How long footage may be `late` before playback waits for it (ms): a seek in loaded data. */
export declare const GRACE_MS = 250;
/**
 * Whether playback must wait, asked once per frame at `now` (ms): at once for footage that is
 * `missing`, and for footage that stays `late` longer than the grace.
 */
export declare function createGrace(limit?: number): {
    exceeded(supply: Supply, now: number): boolean;
    reset(): void;
};
/** Milliseconds a video nothing needs any more stays loaded: a step back finds it. */
export declare const KEEP_MS = 3000;
/**
 * Whether to unload a video nothing has needed for `unused` ms: one that still loads where
 * nothing will play it (it takes the link from the footage that is needed), or one of a source
 * that is not `coming` any more. A video that stands on the next frame of its source stays.
 */
export declare function surplus(video: {
    source: string;
    time: number;
    loading: boolean;
    unused: number;
}, coming: NextFootage[], fps: number): boolean;
export {};
