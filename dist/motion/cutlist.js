import { isCutBeat, isProgramProject } from './timeline.js';
import { resolveAnchor } from './anchors.js';
import { placeMusic } from './music.js';
/** Seconds of sound a probed source has; Infinity when it was not probed. */
export const soundLength = (info) => info ? (info.audioDuration ?? info.duration) : Infinity;
/** Audio times are kept to the microsecond (a 48 kHz sample is ~21 µs): no float noise in files. */
export const micro = (seconds) => Math.round(seconds * 1e6) / 1e6;
/**
 * Seconds a word must reach past an edit point on both sides for the transcript's warning to
 * stand against a clean measurement (transcripts time edges up to about 0.08 s off).
 */
const INSIDE_WORD = 0.1;
// A timestamp stretched over a pause can hide an entire short utterance at the boundary.
const STRETCHED_WORD = 2;
/** Default anti-click crossfade at every audio edit point, seconds. */
export const DEFAULT_CROSSFADE = 0.01;
const cutName = (index) => `cut ${index + 1}`;
const defaultCutId = (index) => `cut${index + 1}`;
/** The cuts as written, or the one-range shorthand for a single footage. */
function cutsOf(project, diagnostics) {
    if (project.cuts?.length)
        return project.cuts;
    const names = Object.keys(project.footage ?? {});
    if (names.length > 1) {
        diagnostics.push({
            level: 'error',
            field: 'cuts',
            message: `Several footage (${names.join(', ')}) and no "cuts": list the ranges, e.g. "cuts": [{ "source": "${names[0]}" }, { "source": "${names[1]}", "in": "…" }].`
        });
        return [];
    }
    if (!names.length)
        return [];
    const name = names[0];
    const start = project.footage[name].start ?? 0;
    if (start > 0) {
        diagnostics.push({
            level: 'error',
            field: `footage.${name}.start`,
            message: `Footage "${name}" starts at ${start} s, but a program starts with its footage. Choose where it begins with "cuts": [{ "source": "${name}", "in": … }].`
        });
        return [];
    }
    return [{ source: name, in: Math.max(0, -start) }];
}
function checkTranscripts(project, diagnostics) {
    if (!project.transcript)
        return;
    const perSource = Object.entries(project.footage ?? {})
        .filter(([, f]) => f.transcript)
        .map(([name]) => name);
    const target = Object.keys(project.footage ?? {})[0] ?? '<name>';
    if (perSource.length)
        diagnostics.push({
            level: 'error',
            field: 'transcript',
            message: `"transcript" (program time) cannot be combined with "footage.${perSource[0]}.transcript" (source time). Move it to "footage.${target}.transcript".`
        });
    else if (project.cuts?.length)
        diagnostics.push({
            level: 'error',
            field: 'transcript',
            message: `"transcript" is program time, but the cut list changes program time. Move it to "footage.${target}.transcript"; the cut list maps it.`
        });
}
const isNumeric = (t) => t !== undefined && (typeof t === 'number' || (typeof t === 'object' && 'frame' in t));
/**
 * Resolves the cut list: cut points in source time (phrases against the source's transcript,
 * `out` searched from `in`, frame-rounded), program positions, audio edit points and the program
 * transcript. Projects without `cuts` or `shots` stay in inserts mode: their transcript is
 * program time, untouched.
 */
export function resolveCutList(project, inputs) {
    const diagnostics = [];
    if (!isProgramProject(project))
        return {
            mode: 'inserts',
            cuts: [],
            frames: null,
            words: inputs.words?.map((w) => ({ ...w, ...NO_SOURCE })) ?? null,
            diagnostics
        };
    const fps = project.fps;
    checkTranscripts(project, diagnostics);
    const written = cutsOf(project, diagnostics);
    // Cut points on beats read the music placed without words (the cut list decides the words).
    let musicForCuts = null;
    const cutBeats = () => (musicForCuts ??= inputs.tracks
        ? (() => {
            const placed = placeMusic(project, {
                tracks: inputs.tracks,
                words: null,
                sounds: inputs.sounds,
                stage: 'cuts'
            });
            return {
                beats: { music: placed.beats, clip: undefined },
                deferred: placed.deferred,
                failed: placed.failed
            };
        })()
        : { beats: { music: inputs.music ?? [], clip: undefined }, deferred: [], failed: [] });
    /**
     * The program frame of a beat a cut ends on. `at` is a point in the cut's own source, mapped
     * to program time through where the cut starts (`start`, a program frame).
     */
    const beatFrame = (point, ctx, inSec, srcIn, start) => {
        let anchor = point;
        if ('at' in point) {
            const src = resolveAnchor(point.at, { ...ctx, window: { from: inSec, to: Infinity }, scope: 'cut' }, 'end').time;
            anchor = { ...point, at: micro((start - srcIn) / fps + src) };
        }
        const { beats, deferred, failed } = cutBeats();
        // The music the anchor reads: the one it names, else the only one with beats.
        const named = point.music;
        if (named === undefined && deferred.length && beats.music.length)
            throw new Error(`Several music items have beats (${[...beats.music.map((m) => m.name), ...deferred].join(', ')}); say which with "music": "<id>".`);
        try {
            const time = resolveAnchor(anchor, { words: null, fps, window: null, localBase: null, beats }, 'end').time;
            return Math.round(time * fps);
        }
        catch (error) {
            if (named !== undefined && failed.includes(named))
                throw new Error(`Music "${named}" could not be placed; see its error.`);
            const waits = named === undefined ? !beats.music.length && deferred.length : deferred.includes(named);
            if (!waits)
                throw error;
            const which = named ?? deferred[0];
            throw new Error(onEnd(which)
                ? `Music "${which}" starts relative to the program end, which the cut list decides, so cut points cannot read its beats. Start it in seconds or on the beats of other music, or end the cut on a phrase.`
                : `Music "${which}" is placed by a phrase (its own "from", or that of the music it starts on), and the cut list decides where phrases play, so cut points cannot read its beats. Start it in seconds or on the beats of other music, or end the cut on a phrase.`);
        }
    };
    /** Whether music `id` starts on the program end (`"end"`, `{ program: "end" }`). */
    const onEnd = (id) => {
        const m = (project.music ?? []).find((x, i) => (x.id ?? `music${i + 1}`) === id);
        const from = m?.from;
        return from === 'end' || (typeof from === 'object' && from !== null && 'program' in from);
    };
    const cuts = [];
    let at = 0;
    /** Source frames of one written cut, or null once an error diagnostic says why it has none. */
    const sourceRange = (cut, index, fail) => {
        const footage = project.footage?.[cut.source];
        if (!footage) {
            fail('source', `${cutName(index)}: unknown footage "${cut.source}". Footage: ${Object.keys(project.footage ?? {}).join(', ') || 'none'}`);
            return null;
        }
        const info = inputs.sources?.[cut.source];
        const ctx = {
            words: inputs.transcripts?.[cut.source] ?? null,
            fps,
            window: null,
            localBase: null,
            scope: 'source',
            needs: `set "transcript" on footage "${cut.source}"`
        };
        if (isCutBeat(cut.in)) {
            fail('in', `${cutName(index)}: "in" is a point in the source; a cut starts where the one before it ends. Put the beat on the "out" of ${index ? cutName(index - 1) : 'the cut before'}.`);
            return null;
        }
        let inSec;
        let outSec;
        try {
            inSec = resolveAnchor(cut.in ?? 0, ctx, 'start').time;
        }
        catch (error) {
            fail('in', `${cutName(index)}: ${error.message}`);
            return null;
        }
        const srcIn = Math.round(inSec * fps);
        /** Source frame after the last, when the cut ends on a beat. */
        let beatOut = null;
        try {
            if (isCutBeat(cut.out)) {
                const frame = beatFrame(cut.out, ctx, inSec, srcIn, at);
                if (frame <= at) {
                    fail('out', `${cutName(index)}: "out" on the music lands at ${(frame / fps).toFixed(2)} s, not after the cut starts (${(at / fps).toFixed(2)} s).`);
                    return null;
                }
                beatOut = srcIn + frame - at;
                outSec = beatOut / fps;
            }
            else if (cut.out !== undefined)
                outSec = resolveAnchor(cut.out, { ...ctx, window: { from: inSec, to: Infinity }, scope: 'cut' }, 'end').time;
            else if (info)
                outSec = info.frames / fps;
            else {
                fail('out', `${cutName(index)}: no "out" and the length of "${footage.src}" is unknown (file not found or not probed). Give "out".`);
                return null;
            }
        }
        catch (error) {
            fail('out', `${cutName(index)}: ${error.message}`);
            return null;
        }
        // The end edge rounds up, so the frame holding the last word's end stays in the cut; a
        // word ending inside the source's last frame keeps the source end. A beat is a frame.
        const srcOut = beatOut ??
            Math.min(Math.ceil(outSec * fps - 1e-6), Math.max(Math.round(outSec * fps), info?.frames ?? Infinity));
        if (srcIn < 0) {
            fail('in', `${cutName(index)}: "in" lands before the source starts (${inSec.toFixed(2)} s).`);
            return null;
        }
        if (info && srcOut > info.frames) {
            fail('out', `${cutName(index)}: "out" (${outSec.toFixed(2)} s) is after the end of "${footage.src}" (${(info.frames / fps).toFixed(2)} s).`);
            return null;
        }
        if (srcOut <= srcIn) {
            fail('out', `${cutName(index)}: "out" (${outSec.toFixed(2)} s) is not after "in" (${inSec.toFixed(2)} s).`);
            return null;
        }
        return { srcIn, srcOut };
    };
    written.forEach((cut, index) => {
        const id = cut.id ?? defaultCutId(index);
        const fail = (field, message) => diagnostics.push({ level: 'error', item: id, field: `cuts[${index}].${field}`, message });
        const range = sourceRange(cut, index, fail);
        if (!range)
            return;
        const { srcIn, srcOut } = range;
        const split = cut.audio?.split ?? 0;
        if (split && !cuts.length)
            diagnostics.push({
                level: 'warning',
                item: id,
                field: `cuts[${index}].audio.split`,
                message: `${cutName(index)} is the first cut: there is no edit point to split, the split is ignored.`
            });
        const numeric = project.cuts?.length
            ? ['in', 'out'].filter((k) => isNumeric(cut[k]))
            : [];
        for (const k of numeric)
            diagnostics.push({
                level: 'info',
                item: id,
                field: `cuts[${index}].${k}`,
                message: `${cutName(index)}: "${k}" is ${((k === 'in' ? srcIn : srcOut) / fps).toFixed(2)} s of "${cut.source}"; it does not follow a retake.`
            });
        const hold = Math.round((cut.hold ?? 0) * fps);
        if (cut.hold && !hold)
            diagnostics.push({
                level: 'warning',
                item: id,
                field: `cuts[${index}].hold`,
                message: `${cutName(index)}: a hold of ${cut.hold} s is less than half a frame, so nothing holds.`
            });
        cuts.push({
            id,
            index: cuts.length,
            source: cut.source,
            srcIn,
            srcOut,
            startFrame: at,
            frames: srcOut - srcIn + hold,
            hold,
            edit: cuts.length ? micro(at / fps + split) : 0,
            split: cuts.length ? split : 0,
            crossfade: cut.audio?.crossfade ?? DEFAULT_CROSSFADE,
            gain: cut.audio?.gain ?? 0,
            mute: cut.audio?.mute ?? false,
            transition: cut.transition ?? null,
            native: cut.native ?? null,
            numeric
        });
        at += srcOut - srcIn + hold;
    });
    const end = at / fps;
    checkEdits(cuts, end, project, inputs, diagnostics);
    const heard = new Map();
    const words = programWords(project, cuts, end, inputs, diagnostics, heard);
    speechEdgeWarnings(cuts, inputs, heard, diagnostics, end, fps);
    return {
        mode: 'program',
        cuts,
        frames: written.length ? at : null,
        words,
        diagnostics
    };
}
/**
 * The program end in seconds for `"end"` anchors: the cut list's length, else `duration`; null
 * when a program has neither (its length then comes from its clips), undefined in inserts mode.
 */
export function programEnd(project, cutList) {
    if (cutList.mode !== 'program')
        return undefined;
    const frames = cutList.frames ??
        (project.duration !== undefined ? Math.round(project.duration * project.fps) : null);
    return frames === null ? null : frames / project.fps;
}
const directions = {
    in: { extend: 'earlier', trim: 'later', action: 'start' },
    out: { extend: 'later', trim: 'earlier', action: 'end' }
};
function edgeAdvice(edge, which, duration) {
    const d = directions[edge.side];
    const options = [];
    if (edge.move !== null)
        options.push(`move ${which} ${edge.move.toFixed(2)} s ${d.extend}`);
    const trim = edge.trim ?? 0;
    const shown = trim.toFixed(2);
    // The rounded instruction must also fit before the neighbouring edit.
    const canTrim = Number(shown) > 0 && Math.max(trim, Number(shown)) < duration - 0.001;
    if (canTrim)
        options.push(`trim ${which} ${shown} s ${d.trim}`);
    return options.length
        ? options.join(' or ') + (canTrim ? '. Listen for words a trim could remove' : '')
        : `it goes on for more than a second: ${d.action} the cut in a pause`;
}
/** A gain change at consecutive frames does not remove any source time. */
function continuousSource(cuts, edit) {
    const left = cuts[edit - 1];
    const right = cuts[edit];
    if (!left || !right || left.hold || left.mute || right.mute)
        return false;
    return left.source === right.source && left.srcOut === right.srcIn;
}
function editLabel(edit, count, at) {
    if (edit === 0)
        return `"in" of ${cutName(0)}`;
    if (edit === count)
        return `"out" of ${cutName(count - 1)}`;
    return `the audio edit point at ${at.toFixed(2)} s`;
}
/**
 * One warning per measured edge where the voice runs through the point, with how far to move
 * it and the transcript's words there. The field to change is the cut's `in`/`out`, or the
 * `audio.split` that put the point there.
 */
function speechEdgeWarnings(cuts, inputs, heard, diagnostics, end, fps) {
    const edges = (inputs.speechEdges ?? [])
        .filter((e) => !e.clean && cuts[e.cut]?.source === e.source)
        .sort((a, b) => a.cut - b.cut || (a.side === 'in' ? -1 : 1));
    for (const edge of edges) {
        const i = edge.cut;
        if (continuousSource(cuts, edge.side === 'in' ? i : i + 1))
            continue;
        const cut = cuts[i];
        const split = edge.side === 'in' ? cut.split : (cuts[i + 1]?.split ?? 0);
        const held = edge.side === 'out' && cut.hold > 0;
        const splitEdit = split && !held;
        const field = splitEdit
            ? `cuts[${edge.side === 'in' ? i : i + 1}].audio.split`
            : `cuts[${i}].${edge.side}`;
        const which = splitEdit ? '"audio.split"' : `"${edge.side}"`;
        const words = [...new Set(heard.get(edge) ?? [])];
        const said = words.length ? ` in "${words.join(' ')}"` : '';
        const where = `${edge.at.toFixed(2)} s of "${edge.source}"`;
        const what = edge.side === 'out'
            ? `the voice is still sounding where the cut's sound stops (${where})${said}`
            : `the voice has already started where the cut's sound starts (${where})${said}`;
        // A J or L cut can give a short picture more sound than it has frames.
        const sound = soundEnd(cuts, i, end, fps) - cut.edit;
        const picture = (cut.srcOut - cut.srcIn) / fps;
        const fix = edgeAdvice(edge, which, splitEdit ? sound : Math.min(sound, picture));
        diagnostics.push({
            level: 'warning',
            item: cut.id,
            field,
            message: `${cutName(i)}: ${what}; ${fix}.`
        });
    }
}
const NO_SOURCE = {
    source: null,
    sourceIndex: null,
    cut: null,
    sourceStart: null,
    sourceEnd: null
};
/** Program seconds of the next audio edit point after cut `i` (the program end after the last). */
const editAfter = (cuts, i, end) => i + 1 < cuts.length ? cuts[i + 1].edit : end;
/**
 * Program seconds where cut `i`'s sound ends: the next edit point, or where its hold starts
 * when that comes first (a hold is silent).
 */
export const soundEnd = (cuts, i, end, fps) => {
    const cut = cuts[i];
    const next = editAfter(cuts, i, end);
    return cut.hold ? Math.min(next, (cut.startFrame + cut.frames - cut.hold) / fps) : next;
};
/** J/L splits must keep edit points in order and stay inside the source's sound. */
function checkEdits(cuts, end, project, inputs, diagnostics) {
    const fps = project.fps;
    cuts.forEach((cut, i) => {
        if (!cut.split)
            return;
        const field = `cuts[${i}].audio.split`;
        const prev = cuts[i - 1];
        if (cut.split > 0 && prev.hold)
            diagnostics.push({
                level: 'warning',
                item: cut.id,
                field,
                message: `${cutName(i)}: the cut before holds its picture without sound, so this L cut leaves ${cut.split.toFixed(2)} s of silence after it.`
            });
        if (cut.edit <= prev.edit || cut.edit >= editAfter(cuts, i, end)) {
            diagnostics.push({
                level: 'error',
                item: cut.id,
                field,
                message: `${cutName(i)}: a split of ${cut.split} s moves the edit point (${cut.edit.toFixed(2)} s) past a neighbouring one.`
            });
            return;
        }
        // J cut: this source plays before "in"; L cut: the previous source plays after its "out".
        const [source, need, have, side] = cut.split < 0
            ? [cut.source, -cut.split, cut.srcIn / fps, 'before "in"']
            : [
                prev.source,
                cut.split,
                soundLength(inputs.sources?.[prev.source]) - prev.srcOut / fps,
                'after "out" of the previous cut'
            ];
        if (need > have + 1e-9)
            diagnostics.push({
                level: 'error',
                item: cut.id,
                field,
                message: `${cutName(i)}: the ${cut.split < 0 ? 'J' : 'L'} cut needs ${need.toFixed(2)} s of "${source}" sound ${side}, ${Math.max(0, have).toFixed(2)} s available.`
            });
    });
}
/**
 * Source words land in the cut whose sound range [edit, next edit) holds their midpoint, at
 * `start − in + P`, clamped to that range: J and L cuts move words with the sound. A range used
 * twice gives its words twice.
 */
function programWords(project, cuts, end, inputs, diagnostics, 
/** Words the transcript puts across each measured edge where the voice runs through it. */
heard) {
    const fps = project.fps;
    const edgeOf = (cut, side) => inputs.speechEdges?.find((e) => e.cut === cut && e.side === side);
    if (inputs.words) {
        // A project-level transcript is already program time (footage shorthand).
        const only = cuts.length === 1 ? cuts[0] : null;
        return inputs.words.map((w) => only
            ? {
                ...w,
                source: only.source,
                sourceIndex: w.index,
                cut: 0,
                sourceStart: w.start + only.srcIn / fps,
                sourceEnd: w.end + only.srcIn / fps
            }
            : { ...w, ...NO_SOURCE });
    }
    if (!cuts.some((c) => inputs.transcripts?.[c.source]))
        return null;
    const out = [];
    // Frame-rounded cut points may clip a word by up to half a frame; that is not worth a warning.
    const slack = 0.5 / fps + 1e-6;
    /** Warns that the edge of cut `i`'s sound range at `at` cuts through a word. */
    const cutThrough = (i, side, at, w, shift, omittedSeconds) => {
        const edit = side === 'start' ? i : i + 1;
        if (continuousSource(cuts, edit))
            return;
        // Where the sound was measured it decides (a warning of its own, with the word), unless the
        // point lies well inside the word: a quiet stop consonant mid-word measures clean.
        const measured = edgeOf(i, side === 'start' ? 'in' : 'out');
        if (measured) {
            if (!measured.clean) {
                (heard.get(measured) ?? heard.set(measured, []).get(measured)).push(w.text);
                return;
            }
            if (omittedSeconds > 0) {
                // A rounded phrase anchor often catches a few milliseconds of the next word.
                if (micro(omittedSeconds) <= INSIDE_WORD && w.end - w.start <= STRETCHED_WORD)
                    return;
                diagnostics.push({
                    level: 'warning',
                    item: cuts[i].id,
                    field: `cuts[${i}]`,
                    message: `${cutName(i)}: "${w.text}" is left out of the program transcript. Its timing crosses the ${side} of the audio range at ${at.toFixed(2)} s. Check the word against the recording.`
                });
                return;
            }
            if (!(w.start + shift < at - INSIDE_WORD && w.end + shift > at + INSIDE_WORD))
                return;
        }
        const edge = editLabel(edit, cuts.length, at);
        const owner = Math.min(edit, cuts.length - 1);
        diagnostics.push({
            level: 'warning',
            item: cuts[owner].id,
            field: `cuts[${owner}]`,
            message: `${cutName(owner)}: ${edge} cuts through "${w.text}" (${(w.start + shift).toFixed(2)}–${(w.end + shift).toFixed(2)} s)${omittedSeconds ? '; only part of it is heard, and it is left out of the program transcript' : ''}.`
        });
    };
    cuts.forEach((cut, i) => {
        const words = inputs.transcripts?.[cut.source];
        if (!words)
            return;
        const shift = cut.startFrame / fps - cut.srcIn / fps;
        const from = cut.edit;
        const to = soundEnd(cuts, i, end, fps);
        for (const w of words) {
            const wStart = w.start + shift;
            const wEnd = w.end + shift;
            const mid = (wStart + wEnd) / 2;
            if (mid < from || mid >= to) {
                // Mostly outside this cut's sound, but a part longer than the slack is heard.
                const overlap = Math.min(wEnd, to) - Math.max(wStart, from);
                if (overlap > slack)
                    cutThrough(i, mid < from ? 'start' : 'end', mid < from ? from : to, w, shift, overlap);
                continue;
            }
            if (wStart < from - slack)
                cutThrough(i, 'start', from, w, shift, 0);
            if (wEnd > to + slack)
                cutThrough(i, 'end', to, w, shift, 0);
            out.push({
                ...w,
                id: `w${out.length}`,
                index: out.length,
                start: Math.min(to, Math.max(from, wStart)),
                end: Math.min(to, Math.max(from, wEnd)),
                source: cut.source,
                sourceIndex: w.index,
                cut: i,
                sourceStart: w.start,
                sourceEnd: w.end
            });
        }
    });
    return out;
}
