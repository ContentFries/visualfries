import { programFootageAt, transitionSidesAt } from './footage-map.js';
import { RESYNC } from './live-sync.js';
import { transitionModule } from './transitions/index.js';
/** What each side of the stage shows at `f`, as the scene plans it (`plan` in program-stage). */
function sidesAt(map, seg, f) {
    const staged = seg.transitions.find((t) => t.kind !== 'clip' &&
        f >= t.startFrame &&
        f < t.startFrame + t.frames &&
        !!transitionModule(t.type));
    const both = staged && transitionSidesAt(map, staged, f);
    if (both)
        return { a: both.out ?? undefined, b: both.in ?? undefined };
    return { a: programFootageAt(map, f) ?? undefined };
}
/** Program frames where what a side shows may change, within `[0, end]`, in order. */
function changes(map, seg, end) {
    const spans = [...map.spans, ...seg.transitions];
    const all = [
        ...spans.flatMap((s) => [s.startFrame, s.startFrame + s.frames]),
        ...seg.transitions.map((t) => t.cutFrame)
    ];
    const inside = all.filter((f) => f > 0 && f < end);
    return [0, ...new Set(inside.sort((a, b) => a - b)), end];
}
/** The stretch `view` starts at `from`; `limit` is the last program frame the footage moves on. */
function stretchOf(map, side, view, range, limit) {
    const span = map.spans.find((s) => s.owner === view.owner);
    const offset = span.srcIn - span.startFrame;
    const total = map.totals[view.source] ?? Infinity;
    const last = Math.min(total - 1, span.last ?? Infinity, limit + offset);
    return { side, source: view.source, ...range, offset, last };
}
const goesOn = (a, b) => a.side === b.side &&
    a.source === b.source &&
    a.offset === b.offset &&
    a.last === b.last &&
    a.until === b.from;
/**
 * The footage of the program's `frames` frames as stretches, in the order they start; none without
 * a footage map. Under an excerpt's end card the picture holds.
 */
export function footageStretches(seg, frames) {
    const map = seg.footageMap;
    if (!map || map.frames <= 0)
        return [];
    const limit = Math.min(map.frames, seg.hold?.from ?? Infinity) - 1;
    const edges = changes(map, seg, frames);
    const out = [];
    edges.slice(0, -1).forEach((from, i) => {
        const sides = sidesAt(map, seg, Math.min(from, limit));
        for (const side of ['a', 'b']) {
            const view = sides[side];
            if (!view)
                continue;
            const next = stretchOf(map, side, view, { from, until: edges[i + 1] }, limit);
            const before = out.find((s) => goesOn(s, next));
            if (before)
                before.until = next.until;
            else
                out.push(next);
        }
    });
    return out;
}
const showing = (stretches, f) => stretches.filter((s) => f >= s.from && f < s.until);
const sourceFrame = (s, f) => Math.max(0, Math.min(s.last, f + s.offset));
/** The program frame a stretch plays on to, over the other side too (a transition's handle). */
function endOf(stretches, from) {
    let end = from.until;
    for (const s of stretches)
        if (s.source === from.source && s.offset === from.offset && s.from <= end)
            end = Math.max(end, s.until);
    return end;
}
/** Whether `next` just goes on from `before`: not after a hold, which leaves its video behind. */
const playsOnInto = (before, next) => before.offset === next.offset &&
    sourceFrame(next, next.from) - sourceFrame(before, next.from) <= 1;
/** Source frames left to play after program frame `f`. */
const framesLeft = (stretches, s, f) => Math.max(0, Math.min(endOf(stretches, s) - 1 - f, s.last - sourceFrame(s, f)));
/** The footage on screen at program frame `f`. */
export function needsAt(stretches, f) {
    return showing(stretches, f).map((s) => {
        const frame = sourceFrame(s, f);
        const held = frame !== f + s.offset || (f + 1 < s.until && sourceFrame(s, f + 1) === frame);
        return {
            side: s.side,
            source: s.source,
            frame,
            held,
            left: held ? 0 : framesLeft(stretches, s, f)
        };
    });
}
/** Whether the program shows the same stretches at both frames: no cut between them. */
export function sameStretches(stretches, f, g) {
    const [a, b] = [showing(stretches, f), showing(stretches, g)];
    return a.length === b.length && a.every((s) => b.includes(s));
}
/** Program seconds the player looks ahead for footage to load: 10 s of wall time at 2x. */
export const AHEAD_SECONDS = 20;
/** Videos loaded ahead at a time. */
export const MAX_AHEAD = 2;
/**
 * The footage the program comes to within `ahead` frames of `f`, nearest first, one per source:
 * the first frame of each stretch that does not just go on from one before it (a video plays on
 * from a transition's side b into the picture).
 */
export function nextFootage(stretches, f, ahead) {
    const found = new Map();
    const coming = stretches.filter((s) => s.from > f && s.from <= f + ahead);
    for (const s of coming.sort((a, b) => a.from - b.from)) {
        const others = stretches.filter((o) => o !== s && o.source === s.source && o.from <= s.from && o.until >= s.from);
        if (found.has(s.source) || others.some((o) => playsOnInto(o, s)))
            continue;
        found.set(s.source, {
            source: s.source,
            frame: sourceFrame(s, s.from),
            left: framesLeft(stretches, s, s.from),
            beside: others.some((o) => o.until > s.from)
        });
    }
    return [...found.values()];
}
/**
 * The videos to load ahead for the `coming` footage, nearest first and at most `MAX_AHEAD`: none
 * where one `inUse` can just jump. `lead` is how many source frames blocks now draw ahead of the
 * picture (null: none do): they will want the coming footage that far off too.
 */
export function preloads(coming, inUse, lead, fps) {
    const all = coming.flatMap(({ source, frame, left, beside }) => {
        const using = (kind) => inUse.find((v) => v.kind === kind && v.source === source);
        const now = using('screen');
        const jumps = !!now && !beside && bufferedAfter(now.buffered, (frame + 0.5) / fps) !== null;
        const block = lead !== null && !using('block');
        // For the picture just inside the frame: the video starts with it at the cut.
        return [
            ...(jumps ? [] : [{ kind: 'screen', source, time: (frame + 0.02) / fps, left }]),
            ...(block
                ? [{ kind: 'block', source, time: Math.max(0.5, frame + lead + 0.5) / fps, left }]
                : [])
        ];
    });
    return all.slice(0, MAX_AHEAD);
}
/**
 * Which loaded video shows each wanted source second, as indexes into `videos` (null: load
 * another): the one already standing there (within `near`), so a video sought ahead takes over
 * at the cut and one plays on from side b to side a; else the one on screen, else any other.
 * Equal wants share one video.
 */
export function assignVideos(wants, videos, near = RESYNC) {
    const picked = new Map();
    const key = (w) => `${w.source}:${w.time}`;
    const pick = (rank) => {
        for (const w of wants) {
            if (picked.has(key(w)))
                continue;
            const free = videos
                .map((v, i) => ({ i, source: v.source, rank: rank(v, w.time) }))
                .filter((v) => v.source === w.source && v.rank < Infinity)
                .filter((v) => ![...picked.values()].includes(v.i))
                .sort((a, b) => a.rank - b.rank);
            if (free.length)
                picked.set(key(w), free[0].i);
        }
    };
    const off = (v, time) => Math.abs(v.time - time);
    pick((v, time) => (off(v, time) <= near ? off(v, time) : Infinity));
    pick((v) => (v.onScreen ? 0 : 1));
    return wants.map((w) => picked.get(key(w)) ?? null);
}
/** Seconds buffered from `time` on; null when `time` is not buffered. */
export function bufferedAfter(buffered, time) {
    // Ranges start on the first frame's own time, which may lie a hair after 0.
    const range = buffered.find(([start, end]) => time >= start - 0.1 && time < end);
    return range ? range[1] - time : null;
}
/**
 * Whether `seconds` are buffered from `time` on, or all that is left to play or in the file when
 * that is less.
 */
function covers(video, time, left, seconds, fps) {
    const ahead = bufferedAfter(video.buffered, time);
    if (ahead === null)
        return false;
    return ahead >= Math.min(seconds, left / fps, video.duration - time) - 1 / fps;
}
/** `time` inside the video: a proxy a little shorter than its source has nothing after its end. */
export const inside = (video, time, fps) => Math.max(0, Math.min(time, video.duration - 0.5 / fps));
const atEnd = (video, fps) => video.currentTime >= video.duration - 1 / fps;
export function supplyOf(video, want, fps) {
    if (video.failed)
        return 'missing';
    const time = inside(video, want.time, fps);
    const shows = !video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - time) <= RESYNC;
    if (shows && (want.held || video.readyState >= 3 || atEnd(video, fps)))
        return 'there';
    return covers(video, time, want.left, GRACE_MS / 1000, fps) ? 'late' : 'missing';
}
/** Seconds buffered past the frame wanted before playback goes on, so it does not stutter. */
export const HEADROOM = 1;
/**
 * Whether a waiting playback can go on with this video: it shows the frame at `time` and has
 * `HEADROOM` after it, or what is left to play (`left` source frames) when that is less. The
 * browser saying it can play through, or that it loads no more by itself, will do too.
 */
export function stocked(video, want, fps) {
    const time = inside(video, want.time, fps);
    const off = Math.abs(video.currentTime - time) * fps;
    if (video.failed || video.seeking || video.readyState < 2 || off > 1.01)
        return false;
    if (want.left === 0 || atEnd(video, fps) || enough(video))
        return true;
    return covers(video, time, want.left, HEADROOM, fps);
}
const enough = (video) => video.readyState === 4 || (video.readyState === 3 && video.idle);
/**
 * Seconds of what plays now that must be buffered before the next videos may load (`start`), and
 * below which they stop again (`stop`): they share its link, so on a slow one they would drain it.
 */
export const ROOM = { start: 4, stop: 2 };
/**
 * Whether a video that plays now leaves the link to the next ones (`loading`: they load already):
 * it has enough buffered (see `ROOM`), or all that is left to play, or the browser loads no more.
 */
export function hasRoom(video, want, loading, fps) {
    if (video.failed)
        return false;
    if (video.idle && video.readyState >= 3)
        return true;
    const seconds = loading ? ROOM.stop : ROOM.start;
    return covers(video, inside(video, want.time, fps), want.left, seconds, fps);
}
const WORST = ['missing', 'late', 'there'];
/** The worst of several supplies; `there` for none. */
export const worstSupply = (supplies) => WORST.find((s) => supplies.includes(s)) ?? 'there';
/** How long footage may be `late` before playback waits for it (ms): a seek in loaded data. */
export const GRACE_MS = 250;
/**
 * Whether playback must wait, asked once per frame at `now` (ms): at once for footage that is
 * `missing`, and for footage that stays `late` longer than the grace.
 */
export function createGrace(limit = GRACE_MS) {
    let since = null;
    return {
        exceeded(supply, now) {
            since = supply === 'late' ? (since ?? now) : null;
            return supply === 'missing' || (since !== null && now - since >= limit);
        },
        reset() {
            since = null;
        }
    };
}
/** Milliseconds a video nothing needs any more stays loaded: a step back finds it. */
export const KEEP_MS = 3000;
/**
 * Whether to unload a video nothing has needed for `unused` ms: one that still loads where
 * nothing will play it (it takes the link from the footage that is needed), or one of a source
 * that is not `coming` any more. A video that stands on the next frame of its source stays.
 */
export function surplus(video, coming, fps) {
    const next = coming.find((n) => n.source === video.source);
    if (next && Math.abs(video.time - next.frame / fps) <= RESYNC)
        return false;
    return (video.loading && video.unused > GRACE_MS) || (!next && video.unused > KEEP_MS);
}
