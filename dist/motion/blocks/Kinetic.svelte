<!--
	Built-in block "@visualfries/kinetic": kinetic typography from the spoken words, for a line
	that deserves the whole frame. Phrase by phrase, each word lands as it is said, as large as the
	safe area allows; long words make the type smaller, never run off the frame.
	Bind the words: "words": { "kinetic": "clip" }. Props:

	  words      name of the clip's `words` selection (default "kinetic")
	  phrases    ["said words", { say, color?, enter?, exit?, size?, x?, y? }]: what is shown, in
	             the order it is said; words no phrase names are not shown. Default: every word, in
	             phrases broken at punctuation and pauses.
	               color  "text" (default), "accent", "primary" or another role of the brand, or a
	                      CSS colour
	               enter  how its words land: "flip" (default), "rise" or "slam"
	               exit   how it leaves: "fold" (default), "burst" (into letters) or "drop"
	               size   largest font size, as a share of the frame's shorter side (default 0.3)
	               x, y   its centre, 0–1 of the clip (default: the middle of the safe area); it
	                      moves as far as its type leaves room in the safe area, so give a phrase
	                      that stands aside a smaller size
	  maxWords   words per phrase without `phrases` (default 4)
	  emphasis   words in the accent colour, e.g. ["free", "never"]
	  hold       seconds a phrase stays after its last word when nobody speaks (default 0.6)
	  uppercase  default true
	  background CSS background (default none: over the picture; can be keyed in a program). Over
	             a speaker use a translucent one, e.g. "rgb(8 9 12 / 0.72)", or "layer": "behind"

	Font (heading) and colours come from the project's brand. In a program, "layer": "behind" puts
	the words behind the speaker.
-->
<script module lang="ts">
	/** Props a program's keys may animate (see docs/MOTION.md, "Keys"). */
	export const animatable = { background: 'gradient' } as const;
</script>

<script lang="ts">
	import { noise, useClip } from '../runtime.svelte.js';
	import type { MotionWordRef } from '../resolve.js';
	import { normalizeToken } from '../transcript.js';
	import { blockArea, fitWords, safeBox, textMeasurer } from './block-layout.js';
	import { colorOf } from './block-props.js';
	import {
		autoPhrases,
		fallen,
		flown,
		LEAD,
		namedPhrases,
		phraseBox,
		phraseTimes,
		type PhraseProps
	} from './kinetic-phrases.js';

	const clip = useClip();
	const props = clip.props as {
		words?: string;
		phrases?: (string | PhraseProps)[];
		maxWords?: number;
		emphasis?: string[];
		hold?: number;
		uppercase?: boolean;
		background?: string;
	};
	const key = props.words ?? 'kinetic';
	const words = clip.words[key];
	if (!words)
		throw new Error(
			`Clip "${clip.id}" has no words "${key}". Add "words": { "${key}": "clip" } to the clip.`
		);

	const LINE = 1.04;
	/** The type fits this share of its box: the turned plane and landing words need the rest. */
	const ROOM = { width: 0.92, height: 0.8 };
	const upper = props.uppercase ?? true;
	const shown = (w: MotionWordRef) => (upper ? w.text.toLocaleUpperCase() : w.text);
	const measure = textMeasurer(clip.brand.fonts.heading, 900);
	const space = `${measure(' ')}em`;
	const strong = new Set((props.emphasis ?? []).map(normalizeToken));

	const phrases = props.phrases
		? namedPhrases(words, props.phrases)
		: autoPhrases(words, props.maxWords ?? 4);
	const times = phraseTimes(phrases, clip.duration, props.hold ?? 0.6);
	const timed = phrases.map((phrase, i) => ({
		...phrase,
		...times[i],
		ink: colorOf('kinetic: "color"', phrase.color ?? 'text', clip.brand),
		side: i % 2 ? -1 : 1
	}));
	type Timed = (typeof timed)[number];

	const area = $derived(blockArea(clip));
	/** The type of each phrase: its size, its lines and where it stands. */
	const laid = $derived.by(() => {
		const safe = safeBox(area);
		return timed.map((phrase) => {
			const { size, lines, width } = fitWords(phrase.words.map(shown), {
				box: { width: safe.width * ROOM.width, height: safe.height * ROOM.height },
				max: (phrase.size ?? 0.3) * Math.min(area.width, area.height),
				measure,
				lineHeight: LINE
			});
			const type = {
				width: width / ROOM.width,
				height: (lines.length * LINE * size) / ROOM.height
			};
			return { size, lines, box: phraseBox(safe, area, type, phrase.x, phrase.y) };
		});
	});

	/** How far a phrase is on its way out (0–1). */
	const leaving = (p: Timed, ease = 'none') => clip.p(p.leave, p.gone - p.leave, ease);

	/**
	 * How a phrase stands: it swings in, settles slightly turned and may fold away. No perspective
	 * here or on the words: on a GPU Chromium draws text under one a rounding step differently
	 * each time.
	 */
	function plane(p: Timed): string {
		const swing = 1 - clip.p(p.start, 0.6, 'expo.out');
		const fold = (p.exit ?? 'fold') === 'fold' ? leaving(p, 'power2.in') : 0;
		return (
			`opacity:${1 - fold};transform:translateY(${-0.4 * fold}em) ` +
			`rotate(${-p.side * (1 + 3 * swing)}deg) skewX(${-p.side * (2 + 10 * swing)}deg) ` +
			`scale(${1 - 0.08 * swing},${1 - 0.6 * fold})`
		);
	}

	/** A word lands on its first syllable; in a phrase that drops, the words fall one by one. */
	function landing(p: Timed, i: number): string {
		const at = p.words[i].localStart - LEAD;
		const enter = p.enter ?? 'flip';
		const e = clip.p(at, 0.3, enter === 'slam' ? 'expo.out' : 'back.out(1.7)');
		const from = {
			flip: `skewX(${-24 * (1 - e)}deg) scaleY(${Math.max(0, e)})`,
			rise: `translateY(${0.7 * (1 - e)}em)`,
			slam: `scale(${2.4 - 1.4 * e})`
		}[enter];
		const opacity = Math.min(1, clip.p(at, 0.08, 'none'));
		const fall = p.exit === 'drop' ? fallen(leaving(p), i, p.words.length) : 0;
		if (fall <= 0) return `opacity:${opacity};transform:${from}`;
		return (
			`opacity:${1 - leaving(p, 'power3.in')};transform:translateY(${9 * fall * fall}em) ` +
			`rotate(${(noise(i, 4) - 0.5) * 120 * fall}deg)`
		);
	}

	/** Where a letter of a bursting phrase has flown to. */
	function flight(p: Timed, word: number, letter: number): string {
		const t = flown(leaving(p));
		if (!t) return '';
		const angle = noise(word, letter, 2) * Math.PI * 2;
		const speed = 4 + noise(word, letter, 3) * 5;
		const x = Math.cos(angle) * speed * t;
		const y = Math.sin(angle) * speed * t + 6 * t * t;
		const turn = (noise(word, letter, 8) - 0.5) * 500 * t;
		return `opacity:${1 - leaving(p)};transform:translate(${x}em,${y}em) rotate(${turn}deg)`;
	}
</script>

<div
	class="vf-kin"
	style:--space={space}
	style:background={clip.props.background as string | undefined}
>
	{#each timed as p, n (n)}
		{#if clip.t >= p.start && clip.t < p.gone}
			{@const { box, size, lines } = laid[n]}
			<div
				class="vf-kin-phrase"
				style:left="{box.x}px"
				style:top="{box.y}px"
				style:width="{box.width}px"
				style:height="{box.height}px"
				style:font-size="{size}px"
				style:line-height={LINE}
				style:color={p.ink}
			>
				<div style={plane(p)}>
					{#each lines as line, l (l)}
						<div class="vf-kin-line">
							{#each line as i (i)}
								{@const text = shown(p.words[i])}
								<span
									class="vf-kin-word"
									class:strong={strong.has(normalizeToken(p.words[i].raw))}
									style={landing(p, i)}
									>{#if p.exit === 'burst'}{#each [...text.normalize('NFC')] as letter, c (c)}<span
												class="vf-kin-letter"
												style={flight(p, i, c)}>{letter}</span
											>{/each}{:else}{text}{/if}</span
								>
							{/each}
						</div>
					{/each}
				</div>
			</div>
		{/if}
	{/each}
</div>

<style>
	.vf-kin {
		position: absolute;
		inset: 0;
		overflow: hidden;
		font-family: var(--brand-font-heading);
		font-weight: 900;
		font-synthesis: none;
	}
	.vf-kin-phrase {
		position: absolute;
		display: flex;
		align-items: center;
		justify-content: center;
		text-align: center;
		/* Not text-shadow, with which a GPU draws large type a rounding step differently each time. */
		filter: drop-shadow(0 0.04em 0.09em rgb(0 0 0 / 0.45));
	}
	.vf-kin-line {
		white-space: nowrap;
	}
	.vf-kin-word,
	.vf-kin-letter {
		display: inline-block;
	}
	.vf-kin-word {
		transform-origin: 50% 80%;
	}
	.vf-kin-word + .vf-kin-word {
		margin-left: var(--space);
	}
	.vf-kin-word.strong {
		color: var(--brand-accent);
	}
</style>
