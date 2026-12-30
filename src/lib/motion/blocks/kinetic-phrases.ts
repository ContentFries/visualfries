// How the words of the kinetic block become phrases, kept out of the component so it can be
// tested.
import type { MotionWordRef } from '../resolve.js';
import { describeWords, findPhrase } from '../transcript.js';
import { keepIn, type Box } from './block-layout.js';
import { oneOf, share } from './block-props.js';

export const ENTERS = ['flip', 'rise', 'slam'] as const;
export const EXITS = ['fold', 'burst', 'drop'] as const;

/** One phrase of the `phrases` prop. */
export type PhraseProps = {
	say: string;
	color?: string;
	enter?: (typeof ENTERS)[number];
	exit?: (typeof EXITS)[number];
	size?: number;
	x?: number;
	y?: number;
};
export type Phrase = PhraseProps & { words: MotionWordRef[] };

/** A pause longer than this ends a phrase (seconds). */
const PAUSE = 0.45;
/** Punctuation that ends a phrase, also inside closing quotes or brackets. */
const ENDS = /[.,?!;:…]["'”“’‘»«)\]}]*$/;

/** Phrases of up to `maxWords` words, broken where the speaker breaks: punctuation and pauses. */
export function autoPhrases(words: MotionWordRef[], maxWords: number): Phrase[] {
	const phrases: Phrase[] = [];
	let current: MotionWordRef[] = [];
	words.forEach((word, i) => {
		current.push(word);
		const next = words[i + 1];
		const breaks =
			!next ||
			current.length >= maxWords ||
			ENDS.test(word.raw) ||
			next.localStart - word.localEnd > PAUSE;
		if (!breaks) return;
		phrases.push({ say: current.map((w) => w.text).join(' '), words: current });
		current = [];
	});
	return phrases;
}

/**
 * The phrases the author wrote, each found in the bound words after the one before it. Words no
 * phrase names are not shown.
 */
export function namedPhrases(words: MotionWordRef[], phrases: (string | PhraseProps)[]): Phrase[] {
	let rest = words;
	return phrases.map((entry, i) => {
		const props = typeof entry === 'string' ? { say: entry } : entry;
		if (!props?.say)
			throw new Error(`kinetic: phrases[${i}] needs "say": the spoken words it shows.`);
		oneOf('kinetic: "enter"', props.enter, ENTERS);
		oneOf('kinetic: "exit"', props.exit, EXITS);
		const [match] = findPhrase(rest, String(props.say));
		if (!match)
			throw new Error(
				`kinetic: the phrase ${JSON.stringify(props.say)} is not in the bound words${rest === words ? '' : ' after the phrase before it'}. They say: ${describeWords(rest, 0, 12) || '(nothing left)'}`
			);
		const said = match.words as MotionWordRef[];
		rest = rest.slice(rest.indexOf(said[said.length - 1]) + 1);
		return { ...props, words: said };
	});
}

/** Seconds a phrase appears before its first word is heard, so it is up by then. */
export const LEAD = 0.05;
/** How long a phrase takes to fold away, or its letters or words to fly off (seconds). */
const FOLD = 0.2;
const FLY = 0.5;
/** Letters start to fly this long before the phrase's end: they pass over the next one. */
const FLY_BEFORE = 0.1;
/** A word needs this long to land, or in fast speech this share of its time on screen. */
const LAND = 0.3;
const LAND_SHARE = 0.65;

/** When a phrase comes, starts to leave and is gone, in clip seconds. */
export type PhraseTimes = { start: number; leave: number; gone: number };

/**
 * When each phrase shows: from its first word until the next phrase, or `hold` seconds after its
 * last word when nobody speaks. Letters that burst or drop still fly over the next phrase, but
 * are gone by the end of the clip. No phrase leaves before its last word has landed: where there
 * is little time, it leaves faster.
 */
export function phraseTimes(phrases: Phrase[], duration: number, hold: number): PhraseTimes[] {
	const starts = phrases.map((p) => p.words[0].localStart - LEAD);
	return phrases.map((p, i) => {
		const last = p.words[p.words.length - 1];
		const lands = last.localStart - LEAD;
		const end = Math.max(lands, Math.min(starts[i + 1] ?? duration, last.localEnd + hold));
		const landed = lands + Math.min(LAND, LAND_SHARE * (end - lands));
		if ((p.exit ?? 'fold') === 'fold')
			return { start: starts[i], leave: Math.max(landed, end - FOLD), gone: end };
		const leave = Math.max(landed, Math.min(end - FLY_BEFORE, duration - FLY));
		return { start: starts[i], leave, gone: Math.max(leave, Math.min(leave + FLY, duration)) };
	});
}

/** Seconds a letter has flown when its phrase is `gone` (0–1): a short exit flies faster. */
export const flown = (gone: number) => FLY * gone;

/** Seconds word `i` of `count` has fallen: they fall one by one, all of them within the exit. */
export const fallen = (gone: number, i: number, count: number) =>
	Math.max(0, FLY * gone - i * Math.min(0.03, (0.5 * FLY) / count));

/**
 * Where type of `size` stands: centred on (`x`, `y`) (0–1 of the clip; default: the middle of the
 * safe area), moved as little as needed to stay inside `safe`.
 */
export function phraseBox(
	safe: Box,
	clip: { width: number; height: number },
	size: { width: number; height: number },
	x?: number,
	y?: number
): Box {
	const fx = share('kinetic: "x"', x, null);
	const fy = share('kinetic: "y"', y, null);
	const middle: [number, number] = [
		fx === null ? safe.x + safe.width / 2 : fx * clip.width,
		fy === null ? safe.y + safe.height / 2 : fy * clip.height
	];
	const [cx, cy] = keepIn(middle, size, safe);
	return { x: cx - size.width / 2, y: cy - size.height / 2, ...size };
}
