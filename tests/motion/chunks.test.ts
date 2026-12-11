// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
	CHUNK_SECONDS,
	chunkRange,
	chunkSpans,
	chunkStarts,
	keyStates,
	programChunks
} from '$lib/motion/chunks.js';
import { parseMotionProject } from '$lib/motion/timeline.js';
import { parseTranscriptWords } from '$lib/motion/transcript.js';
import { resolveProgram, type ProgramInputs, type ResolvedKey } from '$lib/motion/program.js';

const key = (frame: number, values: ResolvedKey['values'], ease = 'none'): ResolvedKey => ({
	frame,
	values,
	ease,
	mix: 'oklch'
});

describe('the chunks of a program', () => {
	it('lasts 15 s unless the project or the render says otherwise', () => {
		expect(CHUNK_SECONDS).toBe(15);
	});

	it('cuts a program into the fewest chunks of the length or less, all as long to a frame', () => {
		// 5274 frames at 25 fps in 15 s chunks: 15 chunks of 351.6 frames, no short one at the end.
		const starts = chunkStarts(5274, 25, 15);
		expect(starts).toHaveLength(15);
		const lengths = [...starts.slice(1), 5274].map((f, i) => f - starts[i]);
		expect(Math.min(...lengths)).toBe(351);
		expect(Math.max(...lengths)).toBe(352);
		expect(chunkStarts(250, 25, 4)).toEqual([0, 83, 167]);
		expect(chunkStarts(200, 25, 4)).toEqual([0, 100]);
		expect(chunkStarts(30, 30, 15)).toEqual([0]);
		expect(chunkStarts(0, 30, 15)).toEqual([0]);
	});

	it('moves a boundary to the nearest shot start within 15 % of the chunk length', () => {
		// 300 frames in 100-frame chunks: a boundary moves at most 15 frames.
		expect(chunkStarts(300, 25, 4, [0, 90, 216, 217])).toEqual([0, 90, 200]);
		expect(chunkStarts(300, 25, 4, [0, 85, 116, 195, 205])).toEqual([0, 85, 195]);
		expect(chunkStarts(300, 25, 4, [0, 108, 93])).toEqual([0, 93, 200]);
	});

	it('cuts a segment into parts at every chunk start inside it', () => {
		const starts = [0, 100, 200];
		expect(chunkSpans({ startFrame: 0, frames: 250 }, starts)).toEqual([
			{ startFrame: 0, frames: 100 },
			{ startFrame: 100, frames: 100 },
			{ startFrame: 200, frames: 50 }
		]);
		expect(chunkSpans({ startFrame: 130, frames: 120 }, starts)).toEqual([
			{ startFrame: 130, frames: 70 },
			{ startFrame: 200, frames: 50 }
		]);
		// A part may be short: it is drawn into the same chunk file as its neighbour.
		expect(chunkSpans({ startFrame: 190, frames: 110 }, starts)).toEqual([
			{ startFrame: 190, frames: 10 },
			{ startFrame: 200, frames: 100 }
		]);
		expect(chunkSpans({ startFrame: 0, frames: 30 }, [0])).toEqual([{ startFrame: 0, frames: 30 }]);
	});

	it('groups the parts of every segment into chunks, across segment edges', () => {
		const part = (segment: string, startFrame: number, frames: number) => ({
			id: `${segment}@${startFrame}`,
			startFrame,
			frames,
			hash: `${segment}:${startFrame}:${frames}`
		});
		// Segments 0–29, 30–59 and 60–119, chunks from frames 0, 45 and 90.
		const segments = [
			{ id: 'seg1', parts: [part('seg1', 0, 30)] },
			{ id: 'seg2', parts: [part('seg2', 30, 15), part('seg2', 45, 15)] },
			{ id: 'seg3', parts: [part('seg3', 60, 30), part('seg3', 90, 30)] }
		];
		const chunks = programChunks(segments, 120, [0, 45, 90]);
		expect(
			chunks.map((c) => [c.id, c.startFrame, c.frames, c.parts.map((p) => p.segment)])
		).toEqual([
			['chunk1', 0, 45, ['seg1', 'seg2']],
			['chunk2', 45, 45, ['seg2', 'seg3']],
			['chunk3', 90, 30, ['seg3']]
		]);
		expect(chunks[1].parts.map((p) => [p.id, p.startFrame, p.frames])).toEqual([
			['seg2@45', 45, 15],
			['seg3@60', 60, 30]
		]);
		// A chunk's hash follows the parts it holds and nothing else.
		const edited = structuredClone(segments);
		edited[1].parts[1].hash = 'changed';
		const again = programChunks(edited, 120, [0, 45, 90]);
		expect(again.map((c, i) => c.hash === chunks[i].hash)).toEqual([true, false, true]);
	});
});

describe('the chunks --chunks names', () => {
	it('reads a range of 0-based indices, both ends drawn, or one index', () => {
		expect(chunkRange('4-7', 8)).toEqual({ from: 4, to: 7 });
		expect(chunkRange('5', 8)).toEqual({ from: 5, to: 5 });
		expect(chunkRange(' 0-0 ', 1)).toEqual({ from: 0, to: 0 });
	});

	it('refuses what is not a range, a reversed range and chunks past the last', () => {
		for (const text of ['', 'a-b', '1-', '-3', '1.5', '1-2-3', '2,3'])
			expect(() => chunkRange(text, 8)).toThrow(/range of chunk indices like 4-7 or 5/);
		expect(() => chunkRange('5-4', 8)).toThrow(/first chunk comes after the last/);
		expect(() => chunkRange('4-8', 8)).toThrow(/has 8 chunks \(0–7\)/);
		expect(() => chunkRange('1', 1)).toThrow(/has 1 chunk \(0–0\)/);
	});
});

describe('key states', () => {
	const away = [
		key(0, { x: -250, scale: 0.78 }),
		key(140, { x: -250, scale: 0.8 }, 'sine.inOut'),
		key(144, { x: -1800, scale: 0.78 }, 'power2.in'),
		key(1070, { x: -1800, scale: 0.78 }),
		key(1076, { x: -250, scale: 0.78 }, 'expo.out')
	];
	const moved = away.map((k, i) => (i === 2 ? { ...k, frame: 147 } : k));

	it('are the same while the value holds, whatever the keys around it', () => {
		expect(keyStates(away, 400, 500)).toEqual(keyStates(moved, 400, 500));
		expect(keyStates(away, 400, 500)).toHaveLength(1);
	});

	it('differ where the drawn value may change', () => {
		expect(keyStates(away, 100, 200)).not.toEqual(keyStates(moved, 100, 200));
		// The scale eases towards key 140 from frame 0 on, so the frames before change too.
		expect(keyStates(away, 0, 100)).toEqual(keyStates(moved, 0, 100));
		expect(keyStates(away, 1000, 1100)).toEqual(keyStates(moved, 1000, 1100));
	});

	it('tell a value between keys from the same value held after the last key', () => {
		const red = (frame: number) => key(frame, { props: { color: '#ff0000' } });
		expect(keyStates([red(0), red(10)], 12, 13)).not.toEqual(keyStates([red(0), red(20)], 12, 13));
	});

	it('cover props by name', () => {
		const a = [key(0, { props: { glow: 0 } }), key(50, { props: { glow: 1 } })];
		const b = [key(0, { props: { glow: 0 } }), key(50, { props: { glow: 2 } })];
		expect(keyStates(a, 60, 70)).not.toEqual(keyStates(b, 60, 70));
		expect(keyStates(a, 0, 10)).not.toEqual(keyStates(b, 0, 10));
	});
});

describe('chunk hashes of a program', () => {
	const DIR = path.join(__dirname, 'fixtures/program');
	const words = parseTranscriptWords(
		JSON.parse(fs.readFileSync(path.join(DIR, 'take1.transcript.json'), 'utf8'))
	);
	const inputs: ProgramInputs & { hashes: object } = {
		words: null,
		transcripts: { talk: words },
		sources: {
			talk: { frames: 400, duration: 400 / 30, width: 1920, height: 1080, fps: 30, audio: true }
		},
		hashes: {
			project: 'p',
			transcripts: { talk: 't' },
			sources: { talk: 's' },
			assets: { 'blocks/World.svelte': 'world-block' }
		}
	};
	/** One cut, one long shot that leaves at `out` seconds, a world clip across the program. */
	const json = (out: number, props = {}, chunkSeconds: number | null = 4) => ({
		size: [1080, 1920],
		fps: 30,
		...(chunkSeconds === null ? {} : { chunkSeconds }),
		footage: { talk: { src: 'talk.mp4' } },
		cuts: [{ id: 'a', source: 'talk', in: 0, out: 13 }],
		shots: [
			{
				id: 'speaker',
				shot: 'full',
				from: 0,
				until: 'end',
				keys: [
					{ at: 0, x: 0 },
					{ at: out, x: 0 },
					{ at: out + 0.2, x: -1800, ease: 'power2.in' }
				]
			}
		],
		clips: [
			{ id: 'world', block: 'blocks/World.svelte', from: 0, until: 'end', layer: 'behind', props }
		]
	});
	const resolve = (j: object) => resolveProgram(parseMotionProject(j), inputs);
	const hashes = (j: object) => resolve(j).chunks.map((c) => c.hash);

	it('cut the program into even chunks that cover it', () => {
		const p = resolve(json(5));
		expect(p.segments).toHaveLength(1);
		expect(p.segments[0].parts.map((c) => [c.id, c.startFrame, c.frames])).toEqual([
			['seg1.1', 0, 98],
			['seg1.2', 98, 97],
			['seg1.3', 195, 98],
			['seg1.4', 293, 97]
		]);
		expect(p.chunks.map((c) => [c.id, c.startFrame, c.frames])).toEqual([
			['chunk1', 0, 98],
			['chunk2', 98, 97],
			['chunk3', 195, 98],
			['chunk4', 293, 97]
		]);
		// 13 s fit one chunk of the default 15 s; a render may choose another length.
		expect(resolve(json(5, {}, null)).chunks.map((c) => c.frames)).toEqual([390]);
		const two = resolveProgram(parseMotionProject(json(5)), inputs, { chunkSeconds: 2 });
		expect(two.chunks.map((c) => c.frames)).toEqual([56, 55, 56, 56, 56, 55, 56]);
		for (const bad of [0, -1, Number.NaN, Infinity])
			expect(() =>
				resolveProgram(parseMotionProject(json(5)), inputs, { chunkSeconds: bad })
			).toThrow(/chunkSeconds must be a positive number/);
	});

	it('change only where a moved key changes the picture', () => {
		const a = hashes(json(5));
		const b = hashes(json(5.5));
		// The exit moves from 5–5.2 s to 5.5–5.7 s: frames 150–171 change, inside chunk 2 only.
		expect(b.map((h, i) => h === a[i])).toEqual([true, false, true, true]);
	});

	it('change in the first segment of a cutout when the footage of its second cut changes', () => {
		// A cutout's panel holds below how high the head gets over the whole shot (`shotTop`), so
		// the first cut's frames depend on the second cut's footage too.
		const two = (second: number) => ({
			...json(5),
			cuts: [
				{ id: 'a', source: 'talk', in: 0, out: 4 },
				{ id: 'b', source: 'talk', in: second, out: second + 4 }
			],
			shots: [{ id: 'me', shot: 'cutout', from: 0, until: 'end', params: { anchor: 'bottom' } }],
			clips: []
		});
		const a = resolve(two(4));
		const b = resolve(two(8));
		expect(a.segments).toHaveLength(2);
		expect(b.segments[0].parts.map((c) => c.hash)).not.toEqual(
			a.segments[0].parts.map((c) => c.hash)
		);
	});

	it('all change with the props of a clip on screen in all of them', () => {
		const a = hashes(json(5));
		const b = hashes(json(5, { tint: 'red' }));
		expect(b.map((h, i) => h === a[i])).toEqual([false, false, false, false]);
	});

	/** `json(5)` with one more clip: `label` from 0 to 2 s, on screen in the first chunk only. */
	const withLabel = (label: object) => {
		const j = json(5);
		return {
			...j,
			clips: [
				...j.clips,
				{ id: 'label', block: 'blocks/Label.svelte', from: 0, until: 2, ...label }
			]
		};
	};
	const labelled = (label: object, assets = {}) =>
		resolveProgram(parseMotionProject(withLabel(label)), {
			...inputs,
			hashes: {
				...inputs.hashes,
				assets: { ...inputs.hashes.assets, 'blocks/Label.svelte': 'label-block', ...assets }
			}
		}).chunks.map((c) => c.hash);

	it('all change with the props or code of a clip mounted in the segment', () => {
		// A page mounts every clip of its segment for every chunk it draws: a block off screen in
		// a chunk still runs there (global styles, fonts, what it does to the document).
		const a = labelled({ props: { text: 'ONE' } });
		const b = labelled({ props: { text: 'TWO' } });
		expect(b.map((h, i) => h === a[i])).toEqual([false, false, false, false]);
		const c = labelled({ props: { text: 'ONE' } }, { 'blocks/Label.svelte': 'label-block-2' });
		expect(c.map((h, i) => h === a[i])).toEqual([false, false, false, false]);
	});

	it('all change with the value a keyed prop mounts with', () => {
		// A block mounts with its keyed props at the clip's first frame: one that reads them only
		// then shows that value in every chunk.
		const keys = (glow: number) => ({
			props: { text: 'ONE' },
			keys: [
				{ at: 0.5, props: { glow } },
				{ at: 1, props: { glow: 1 } }
			]
		});
		const a = labelled(keys(0));
		const b = labelled(keys(0.5));
		expect(b.map((h, i) => h === a[i])).toEqual([false, false, false, false]);
	});

	it('all change when a mounted clip gains placement keys', () => {
		// Placement keys put a `.vf-keys` box around the block for the whole segment: project CSS
		// or another block may see it in every chunk.
		const a = labelled({ props: { text: 'ONE' } });
		const b = labelled({ props: { text: 'ONE' }, keys: [{ at: 0, x: 0 }] });
		expect(b.map((h, i) => h === a[i])).toEqual([false, false, false, false]);
	});

	it('all change when a shot that blurs its moves joins the segment of a slotted clip', () => {
		// A shot that blurs gives every slotted clip of its segment a streak box, in every chunk.
		const late = (shot: string) => {
			const j = json(5);
			return {
				...j,
				shots: [
					{ id: 'speaker', shot: 'full', from: 0, until: 10 },
					{ id: 'late', shot, from: 10, until: 'end' }
				],
				clips: [
					...j.clips,
					{ id: 'card', block: 'blocks/World.svelte', from: 0, until: 2, slot: 'card' }
				]
			};
		};
		const a = hashes(late('full'));
		const b = hashes(late('whip'));
		expect(b.map((h, i) => h === a[i])).toEqual([false, false, false, false]);
	});

	it('change only where a moved placement key of a mounted clip draws', () => {
		const keys = (at: number) => ({
			props: { text: 'ONE' },
			keys: [
				{ at: 0, x: 0 },
				{ at, x: 0 },
				{ at: 1.9, x: 100 }
			]
		});
		const a = labelled(keys(1));
		const b = labelled(keys(1.5));
		expect(b.map((h, i) => h === a[i])).toEqual([false, true, true, true]);
	});

	it('cover what a clip held at its last frame shows inside a transition window', () => {
		// Cut a ends at 237 with a 0.4 s push: the window runs 231–243, so chunk 4 (from 232)
		// shows the title held at its last frame, 236, where the keys from 7.2 s fade it.
		const pushed = (fade: number) => ({
			size: [1080, 1920],
			fps: 30,
			chunkSeconds: 3.2,
			footage: { talk: { src: 'talk.mp4' } },
			cuts: [
				{ id: 'a', source: 'talk', in: 0, out: 7.9 },
				{ id: 'b', source: 'talk', in: 8, out: 13, transition: { type: 'push', duration: 0.4 } }
			],
			clips: [
				{
					id: 'title',
					block: 'blocks/World.svelte',
					from: 0,
					until: 7.9,
					keys: [
						{ at: 0, opacity: 1 },
						{ at: fade, opacity: 1 },
						{ at: 7.9, opacity: 0 }
					]
				}
			]
		});
		const p = resolve(pushed(7.2));
		expect(p.transitions.map((t) => [t.startFrame, t.frames])).toEqual([[231, 12]]);
		expect(p.chunks.map((c) => c.startFrame)).toEqual([0, 77, 155, 232, 310]);
		const a = hashes(pushed(7.2));
		const b = hashes(pushed(7.5));
		expect(b.map((h, i) => h === a[i])).toEqual([true, true, false, false, true]);
	});
});

describe('chunk hashes under an end card', () => {
	const DIR = path.join(__dirname, 'fixtures/program');
	const words = parseTranscriptWords(
		JSON.parse(fs.readFileSync(path.join(DIR, 'take1.transcript.json'), 'utf8'))
	);
	const inputs = (source = 's') => ({
		words: null,
		transcripts: { talk: words },
		sources: {
			talk: { frames: 400, duration: 400 / 30, width: 1920, height: 1080, fps: 30, audio: true }
		},
		hashes: {
			project: 'p',
			transcripts: { talk: 't' },
			sources: { talk: source },
			assets: { 'blocks/Title.svelte': 'title-block' }
		}
	});
	/**
	 * The excerpt of 0–6 s with a 4 s end card: chunks 0–119, 120–239 and 240–299 on a 4 s grid, the last all
	 * under the card, which holds frame 179 (the title's last).
	 */
	const json = (o: { shot?: string; key?: number; text?: string } = {}) => ({
		size: [1080, 1920],
		fps: 30,
		chunkSeconds: 4,
		footage: { talk: { src: 'talk.mp4' } },
		cuts: [{ id: 'a', source: 'talk', in: 0, out: 13 }],
		shots: [{ id: 'speaker', shot: o.shot ?? 'full', from: 0, until: 6 }],
		clips: [
			{
				id: 'title',
				block: 'blocks/Title.svelte',
				from: 0,
				until: 6,
				props: { text: o.text ?? 'ONE' },
				keys: [
					{ at: 0, x: 0 },
					{ at: o.key ?? 5, x: 0 },
					{ at: 6, x: 100 }
				]
			}
		],
		excerpts: [{ id: 'x', from: 0, until: 6, end: { duration: 4 } }]
	});
	const resolve = (j: object, source?: string) =>
		resolveProgram(parseMotionProject(j), inputs(source), { excerpt: 'x' });
	const hashes = (j: object, source?: string) => resolve(j, source).chunks.map((c) => c.hash);

	it('are cut as the excerpt runs', () => {
		const p = resolve(json());
		expect(p.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
		expect(p.chunks.map((c) => [c.startFrame, c.frames])).toEqual([
			[0, 100],
			[100, 100],
			[200, 100]
		]);
	});

	it('cover the held frame: its keys, shot and footage', () => {
		const a = hashes(json());
		// The title's key moves from 5 s to 5.5 s: the held frame 179 moves differently.
		expect(hashes(json({ key: 5.5 })).map((h, i) => h === a[i])).toEqual([true, false, false]);
		expect(hashes(json({ shot: 'punch' }))[2]).not.toBe(a[2]);
		expect(hashes(json(), 's2')[2]).not.toBe(a[2]);
		expect(hashes(json({ text: 'TWO' }))[2]).not.toBe(a[2]);
	});
});
