import { describe, expect, it } from 'vitest';
import {
	extractedSubjectBox,
	footageFrameRange,
	footageFrameUrl,
	forBlock,
	isMissingFrame,
	sourceFrameUrl,
	sourceSubjectBox,
	subjectBox
} from '../../src/lib/motion/footage.js';
import { loadMotionProject, measureSubject, prepareFootage } from '../../src/lib/motion/node.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { planMatteChunks } from '../../src/lib/motion/matte.js';
import { MotionProjectShape } from '../../src/lib/motion/project.js';
import { resolveMotionProject } from '../../src/lib/motion/resolve.js';

const url = 'http://visualfries.local/@fs/p/.visualfries/footage/talk-1/';
const frames = {
	url,
	first: 30,
	last: 120,
	ranges: [{ url, first: 30, last: 120 }],
	total: 121,
	width: 1000,
	height: 1080,
	startFrame: 15,
	subject: true
};

describe('footageFrameUrl', () => {
	it('maps a program frame to the footage frame that plays then', () => {
		expect(footageFrameUrl(frames, 60, 'plate')).toBe(`${frames.url}plate/000045.jpg`);
		expect(footageFrameUrl(frames, 60, 'subject')).toBe(`${frames.url}subject/000045.png`);
	});

	it('holds the last frame after the footage ends', () => {
		expect(footageFrameUrl(frames, 500, 'plate')).toBe(`${frames.url}plate/000120.jpg`);
		expect(footageFrameUrl({ ...frames, ranges: [{ url, first: 0, last: 120 }] }, 0, 'plate')).toBe(
			`${frames.url}plate/000000.jpg`
		);
	});

	it('reads frames without "ranges" from the single range in url, first and last', () => {
		const { ranges: _ranges, ...single } = frames;
		expect(footageFrameUrl(single, 60, 'plate')).toBe(`${url}plate/000045.jpg`);
		expect(() => footageFrameUrl(single, 20, 'plate')).toThrow(/frames 30–120/);
		const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.4, headX: 0.25, headY: 0.2 };
		const boxed = { ...single, first: 30, last: 31, boxes: [box, { ...box, x: 0.3 }] };
		expect(subjectBox(boxed, 15 + 31)?.x).toBe(0.3);
		// Frame 29 was not extracted: the edge frame 30 holds.
		expect(subjectBox(boxed, 15 + 30, 1)?.x).toBeCloseTo((0.1 + 0.1 + 0.3) / 3);
	});

	it('refuses a frame inside the footage that was not extracted', () => {
		expect(() => footageFrameUrl(frames, 20, 'plate')).toThrow(/margin/);
	});
});

describe('footage extracted for some chunks', () => {
	const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.4, headX: 0.25, headY: 0.2 };
	// Frames 30–60 and 100–110 of the whole 0–80 and 90–120; the second without its matte.
	const part = {
		...frames,
		ranges: [
			{ url, first: 30, last: 60, boxes: Array.from({ length: 31 }, () => box) },
			{ url, first: 100, last: 110 }
		],
		whole: [
			{ first: 0, last: 80 },
			{ first: 90, last: 120 }
		]
	};
	const failure = (read: () => unknown) => {
		try {
			read();
		} catch (error) {
			return (error as Error).message;
		}
		return null;
	};

	it('tells a frame the whole render has from one nobody extracts', () => {
		const chunk = failure(() => sourceFrameUrl(part, 70, 'plate'))!;
		expect(chunk).toBe('Footage frame 70 was not extracted for these chunks.');
		expect(isMissingFrame(`Clip "a": ${chunk}`)).toBe(true);
		const nobody = failure(() => sourceFrameUrl(part, 85, 'plate'))!;
		expect(nobody).toMatch(/margin/);
		expect(isMissingFrame(nobody)).toBe(false);
	});

	it('reads the plate of a range without its matte, not the cut-out', () => {
		expect(sourceFrameUrl(part, 105, 'plate')).toBe(`${url}plate/000105.jpg`);
		for (const layer of ['subject', 'clean'] as const)
			expect(isMissingFrame(failure(() => sourceFrameUrl(part, 105, layer))!)).toBe(true);
	});

	it('gives no box a whole render would measure on other frames', () => {
		expect(sourceSubjectBox(part, 45, 15)?.width).toBeCloseTo(0.3);
		expect(failure(() => sourceSubjectBox(part, 45, 16))).toMatch(/frame 29 was not extracted/);
		expect(failure(() => sourceSubjectBox(part, 59, 2))).toMatch(/frame 61 was not extracted/);
		expect(failure(() => sourceSubjectBox(part, 105))).toMatch(/with its matte/);
		// The framing measures everything and uses a part: what is there, held at its edges.
		expect(extractedSubjectBox(part, 45, 16)?.width).toBeCloseTo(0.3);
	});

	it('tells the clip of every read of a block a whole render answers otherwise', () => {
		const told: string[] = [];
		const block = forBlock(part, (error) => told.push(error.message));
		expect(sourceFrameUrl(block, 105, 'plate')).toBe(`${url}plate/000105.jpg`);
		expect(sourceSubjectBox(block, 45, 15)?.width).toBeCloseTo(0.3);
		expect([block.total, block.subject, block.whole]).toEqual([
			part.total,
			part.subject,
			undefined
		]);
		expect(told).toEqual([]);

		expect(failure(() => sourceFrameUrl(block, 70, 'plate'))).toMatch(/was not extracted/);
		expect(failure(() => sourceSubjectBox(block, 59, 2))).toMatch(/was not extracted/);
		const { first } = block;
		expect(first).toBe(part.first);
		void block.boxes;
		void { ...block };
		expect(told).toHaveLength(9);
		expect(told.every(isMissingFrame)).toBe(true);
		// Footage extracted whole is the block's as it is.
		expect(forBlock(frames, () => {})).toBe(frames);
	});

	it('holds the edge of the whole ranges as a whole render does', () => {
		const start = { ...part, whole: [{ first: 30, last: 80 }] };
		expect(sourceSubjectBox(start, 10, 5)?.width).toBeCloseTo(0.3);
	});
});

describe('footageFrameRange', () => {
	it('covers every clip plus a margin, inside the footage', () => {
		const clips = [
			{ startFrame: 100, frames: 50 },
			{ startFrame: 300, frames: 30 }
		];
		expect(footageFrameRange(clips, 30, 1000, 60)).toEqual({ first: 10, last: 360 });
		expect(footageFrameRange(clips, 0, 200, 60)).toEqual({ first: 40, last: 199 });
	});

	it('returns null when the clips never show the footage', () => {
		expect(footageFrameRange([{ startFrame: 900, frames: 10 }], 0, 100, 0)).toBeNull();
		expect(footageFrameRange([], 0, 100, 0)).toBeNull();
	});
});

describe('planMatteChunks', () => {
	it('splits a video into requests the matte API accepts', () => {
		expect(planMatteChunks(1000, 480)).toEqual([
			{ first: 0, last: 479 },
			{ first: 480, last: 959 },
			{ first: 960, last: 999 }
		]);
		expect(planMatteChunks(510, 512)).toEqual([{ first: 0, last: 509 }]);
	});

	it('rejects chunks above the provider limit', () => {
		expect(() => planMatteChunks(100, 600, 512)).toThrow(/512/);
		expect(planMatteChunks(100, 600)).toEqual([{ first: 0, last: 99 }]);
	});
});

describe('footage in the project file', () => {
	const project = (extra: Record<string, unknown> = {}) =>
		MotionProjectShape.parse({
			size: [1080, 1920],
			fps: 30,
			footage: { talk: { src: 'talk.mp4', matte: 'talk.matte.mp4', start: 0.5 } },
			clips: [{ id: 'a', block: 'blocks/A.svelte', from: 1, until: 2, ...extra }]
		});

	it('resolves the clip audio', () => {
		const resolved = resolveMotionProject(project({ audio: 'talk' }), null);
		expect(resolved.diagnostics).toEqual([]);
		expect(resolved.clips[0].audio).toBe('talk');
	});

	it('reports audio that names no footage', () => {
		const resolved = resolveMotionProject(project({ audio: 'voice' }), null);
		expect(resolved.diagnostics).toContainEqual(
			expect.objectContaining({ level: 'error', clip: 'a', field: 'audio' })
		);
	});

	it('rejects footage names that are not identifiers', () => {
		expect(() =>
			MotionProjectShape.parse({
				size: [100, 100],
				fps: 30,
				footage: { 'my talk': { src: 'a.mp4' } },
				clips: [{ id: 'a', block: 'b.svelte', from: 0, until: 1 }]
			})
		).toThrow();
	});
});

describe('subject boxes', () => {
	it('measures the box and the top of the head on a matte frame', () => {
		const w = 10,
			h = 10;
		const gray = new Uint8Array(w * h);
		// Shoulders across rows 6–9, head at columns 4–5 from row 2.
		for (let y = 2; y < 10; y++)
			for (let x = 0; x < w; x++) if (y >= 6 || x === 4 || x === 5) gray[y * w + x] = 255;
		expect(measureSubject(gray, w, h)).toEqual({
			x: 0,
			y: 0.2,
			width: 1,
			height: 0.8,
			headX: 0.5,
			headY: 0.2,
			// The head is two columns wide: about 1.4 times that from the top to the chin.
			headHeight: 0.28
		});
		expect(measureSubject(new Uint8Array(w * h), w, h)).toBeNull();
	});

	it('measures the head size by its widest row above the shoulders', () => {
		// A 40 × 80 matte: an ellipse head 16 wide and 22 tall from row 10, shoulders from row 36.
		const w = 40,
			h = 80;
		const gray = new Uint8Array(w * h);
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				const head = ((x + 0.5 - 20) / 8) ** 2 + ((y + 0.5 - 21) / 11) ** 2 <= 1;
				if (head || y >= 36) gray[y * w + x] = 255;
			}
		const box = measureSubject(gray, w, h)!;
		expect(box.headY).toBeCloseTo(10 / 80, 3);
		// 1.4 × 16 px of 80: the shoulders never count, however wide.
		expect(box.headHeight).toBeCloseTo((1.4 * 16) / 80, 3);
	});

	it('measures the head alone beside a hand or a second person, and past a speck above it', () => {
		const w = 80,
			h = 80;
		/** The ellipse head of the test above at column `cx`, from row 10, plus `more`. */
		const matte = (cx: number, more: (x: number, y: number) => boolean) => {
			const gray = new Uint8Array(w * h);
			for (let y = 0; y < h; y++)
				for (let x = 0; x < w; x++) {
					const head = ((x + 0.5 - cx) / 8) ** 2 + ((y + 0.5 - 21) / 11) ** 2 <= 1;
					if (head || more(x, y)) gray[y * w + x] = 255;
				}
			return measureSubject(gray, w, h)!;
		};
		const alone = matte(20, () => false).headHeight!;
		expect(alone).toBeCloseTo((1.4 * 16) / 80, 3);
		// A raised hand a few pixels beside the face, as tall as the head.
		expect(matte(20, (x, y) => x >= 32 && x < 44 && y >= 14 && y < 34).headHeight).toBeCloseTo(
			alone,
			3
		);
		// A second person's head at the same height further right.
		expect(
			matte(20, (x, y) => ((x + 0.5 - 60) / 8) ** 2 + ((y + 0.5 - 21) / 11) ** 2 <= 1).headHeight
		).toBeCloseTo(alone, 3);
		// A speck of matte six rows above the head: the head's top is the speck's, the size still
		// reaches the chin.
		const speck = matte(20, (x, y) => x === 20 && y === 4);
		expect(speck.headY).toBeCloseTo(4 / 80, 3);
		expect(speck.headHeight).toBeCloseTo((10 - 4 + 1.4 * 16) / 80, 3);
	});

	it('looks up and smooths the box for a program frame', () => {
		const box = (x: number) => ({
			x,
			y: 0.2,
			width: 0.5,
			height: 0.8,
			headX: x + 0.25,
			headY: 0.2
		});
		const boxes = [box(0.1), box(0.2), null, box(0.3)];
		const withBoxes = { ...frames, ranges: [{ url, first: 30, last: 33, boxes }] };
		expect(subjectBox(withBoxes, 15 + 31)?.x).toBe(0.2);
		expect(subjectBox(withBoxes, 15 + 31, 1)?.x).toBeCloseTo(0.15);
		// Missing frames are skipped; frames outside the extracted range hold the edge.
		expect(subjectBox(withBoxes, 15 + 32)).toBeNull();
		expect(subjectBox(withBoxes, 15 + 32, 1)?.x).toBeCloseTo(0.25);
		expect(subjectBox(withBoxes, 15 + 200)?.x).toBe(0.3);
		expect(subjectBox(frames, 60)).toBeNull();
		// The head's height averages over the boxes that have one (older extractions lack it).
		const sized = [{ ...box(0.1), headHeight: 0.3 }, { ...box(0.1), headHeight: 0.5 }, box(0.1)];
		const withSizes = { ...frames, ranges: [{ url, first: 30, last: 32, boxes: sized }] };
		expect(subjectBox(withSizes, 15 + 31, 1)?.headHeight).toBeCloseTo(0.4);
		expect(subjectBox(withSizes, 15 + 32)?.headHeight).toBeUndefined();
	});
});

describe('prepareFootage subject boxes', () => {
	const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
	it.skipIf(!hasFfmpeg)('measures the subject in every extracted frame', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-boxes-'));
		const run = (args: string[]) => {
			const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);
			if (r.status !== 0) throw new Error(String(r.stderr));
		};
		run([
			'-f',
			'lavfi',
			'-i',
			'testsrc2=size=160x160:rate=30:duration=1',
			'-pix_fmt',
			'yuv420p',
			path.join(dir, 'talk.mp4')
		]);
		// White square from x 40–119, y 60–159: the "subject".
		run([
			'-f',
			'lavfi',
			'-i',
			'color=black:s=160x160:r=30:d=1',
			'-vf',
			"geq=lum='if(between(X,40,119)*gte(Y,60),255,0)':cb=128:cr=128",
			'-pix_fmt',
			'yuv420p',
			path.join(dir, 'talk.matte.mp4')
		]);
		await fs.writeFile(
			path.join(dir, 'p.vf.json'),
			JSON.stringify({
				size: [160, 160],
				fps: 30,
				footage: { talk: { src: 'talk.mp4', matte: 'talk.matte.mp4' } },
				clips: [{ id: 'a', block: 'b.svelte', from: 0, until: 0.5 }]
			})
		);
		const loaded = await loadMotionProject(path.join(dir, 'p.vf.json'));
		await prepareFootage(loaded, loaded.resolved.clips);
		const frames = loaded.resolved.clips[0].footage!.talk;
		expect(frames.boxes).toHaveLength(frames.last - frames.first + 1);
		expect(frames.ranges).toEqual([
			{ url: frames.url, first: frames.first, last: frames.last, boxes: frames.boxes }
		]);
		const box = subjectBox(frames, 5)!;
		expect(box.x).toBeCloseTo(0.25, 1);
		expect(box.width).toBeCloseTo(0.5, 1);
		expect(box.headY).toBeCloseTo(0.375, 1);
		expect(box.headHeight).toBeGreaterThan(0);
		// A cache from before heads had a size is measured again in place, its frames kept.
		const cache = path.join(dir, '.visualfries', 'footage');
		const [folder] = await fs.readdir(cache);
		const donePath = path.join(cache, folder, 'done.json');
		const done = JSON.parse(await fs.readFile(donePath, 'utf8'));
		const old = done.boxes.map((b: Record<string, unknown> | null) => {
			if (!b) return b;
			const { headHeight: _, ...rest } = b;
			return rest;
		});
		// As written before the measure had a version.
		const { measure: _measure, ...unversioned } = done;
		expect(_measure).toBeGreaterThan(1);
		await fs.writeFile(donePath, JSON.stringify({ ...unversioned, boxes: old }));
		const again = await loadMotionProject(path.join(dir, 'p.vf.json'));
		await prepareFootage(again, again.resolved.clips);
		expect(await fs.readdir(cache)).toEqual([folder]);
		expect(again.resolved.clips[0].footage!.talk.boxes).toEqual(done.boxes);
		// A cache that cannot be written still gives this run the new boxes.
		await fs.writeFile(donePath, JSON.stringify({ ...unversioned, boxes: old }));
		await fs.chmod(path.join(cache, folder), 0o555);
		try {
			const locked = await loadMotionProject(path.join(dir, 'p.vf.json'));
			await prepareFootage(locked, locked.resolved.clips);
			expect(locked.resolved.clips[0].footage!.talk.boxes).toEqual(done.boxes);
		} finally {
			await fs.chmod(path.join(cache, folder), 0o755);
		}
		await fs.rm(dir, { recursive: true, force: true });
	});
});
