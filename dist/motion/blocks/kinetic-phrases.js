import { describeWords, findPhrase } from '../transcript.js';
export const ENTERS = ['flip', 'rise', 'slam'];
export const EXITS = ['fold', 'burst', 'drop'];
/** A pause longer than this ends a phrase (seconds). */
const PAUSE = 0.45;
/** Phrases of up to `maxWords` words, broken where the speaker breaks: punctuation and pauses. */
export function autoPhrases(words, maxWords) {
    const phrases = [];
    let current = [];
    words.forEach((word, i) => {
        current.push(word);
        const next = words[i + 1];
        const breaks = !next ||
            current.length >= maxWords ||
            /[.,?!;:…]$/.test(word.raw) ||
            next.localStart - word.localEnd > PAUSE;
        if (!breaks)
            return;
        phrases.push({ say: current.map((w) => w.text).join(' '), words: current });
        current = [];
    });
    return phrases;
}
const oneOf = (key, value, allowed) => {
    if (value !== undefined && !allowed.includes(value))
        throw new Error(`kinetic: "${key}" must be one of ${allowed.join(', ')} (got ${JSON.stringify(value)}).`);
};
/**
 * The phrases the author wrote, each found in the bound words after the one before it. Words no
 * phrase names are not shown.
 */
export function namedPhrases(words, phrases) {
    let rest = words;
    return phrases.map((entry) => {
        const props = typeof entry === 'string' ? { say: entry } : entry;
        oneOf('enter', props.enter, ENTERS);
        oneOf('exit', props.exit, EXITS);
        const [match] = findPhrase(rest, String(props.say ?? ''));
        if (!match)
            throw new Error(`kinetic: the phrase ${JSON.stringify(props.say ?? null)} is not in the bound words${rest === words ? '' : ' after the phrase before it'}. They say: ${describeWords(rest, 0, 12) || '(nothing left)'}`);
        const said = match.words;
        rest = rest.slice(rest.indexOf(said[said.length - 1]) + 1);
        return { ...props, words: said };
    });
}
/** Seconds a phrase appears before its first word is heard, so it is up by then. */
export const LEAD = 0.05;
/** Per exit: how long it takes, and how long before the phrase's end it starts (seconds). */
const LEAVE = {
    fold: { takes: 0.2, before: 0.2 },
    burst: { takes: 0.5, before: 0.1 },
    drop: { takes: 0.5, before: 0.1 }
};
/**
 * When each phrase shows: from its first word until the next phrase, or `hold` seconds after its
 * last word when nobody speaks. Letters that burst or drop still fly over the next phrase, but
 * are gone by the end of the clip.
 */
export function phraseTimes(phrases, duration, hold) {
    const starts = phrases.map((p) => p.words[0].localStart - LEAD);
    return phrases.map((p, i) => {
        const end = Math.min(starts[i + 1] ?? duration, p.words[p.words.length - 1].localEnd + hold);
        const { takes, before } = LEAVE[p.exit ?? 'fold'];
        const leave = Math.min(end - before, duration - takes);
        return { start: starts[i], leave, gone: leave + takes };
    });
}
/** The largest box centred on (`x`, `y`) (0–1 of the clip) that stays inside `safe`. */
export function phraseBox(safe, clip, x, y) {
    const cx = x === undefined ? safe.x + safe.width / 2 : x * clip.width;
    const cy = y === undefined ? safe.y + safe.height / 2 : y * clip.height;
    const width = 2 * Math.min(cx - safe.x, safe.x + safe.width - cx);
    const height = 2 * Math.min(cy - safe.y, safe.y + safe.height - cy);
    if (width <= 0 || height <= 0)
        throw new Error(`kinetic: a phrase at x ${x ?? 'auto'}, y ${y ?? 'auto'} is centred outside the safe area of this format.`);
    return { x: cx - width / 2, y: cy - height / 2, width, height };
}
