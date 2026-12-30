import type { MotionWordRef } from '../resolve.js';
import type { Box } from './block-layout.js';
export declare const ENTERS: readonly ["flip", "rise", "slam"];
export declare const EXITS: readonly ["fold", "burst", "drop"];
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
export type Phrase = PhraseProps & {
    words: MotionWordRef[];
};
/** Phrases of up to `maxWords` words, broken where the speaker breaks: punctuation and pauses. */
export declare function autoPhrases(words: MotionWordRef[], maxWords: number): Phrase[];
/**
 * The phrases the author wrote, each found in the bound words after the one before it. Words no
 * phrase names are not shown.
 */
export declare function namedPhrases(words: MotionWordRef[], phrases: (string | PhraseProps)[]): Phrase[];
/** Seconds a phrase appears before its first word is heard, so it is up by then. */
export declare const LEAD = 0.05;
/** When a phrase comes, starts to leave and is gone, in clip seconds. */
export type PhraseTimes = {
    start: number;
    leave: number;
    gone: number;
};
/**
 * When each phrase shows: from its first word until the next phrase, or `hold` seconds after its
 * last word when nobody speaks. Letters that burst or drop still fly over the next phrase, but
 * are gone by the end of the clip.
 */
export declare function phraseTimes(phrases: Phrase[], duration: number, hold: number): PhraseTimes[];
/** The largest box centred on (`x`, `y`) (0–1 of the clip) that stays inside `safe`. */
export declare function phraseBox(safe: Box, clip: {
    width: number;
    height: number;
}, x?: number, y?: number): Box;
