// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseMotionProject } from '../../src/lib/motion/timeline.js';
import { resolveProgram } from '../../src/lib/motion/program.js';
import { footageMap, intersectRanges } from '../../src/lib/motion/footage-map.js';
import { drawnFootage } from '../../src/lib/motion/drawn-footage.js';
import { wholeShotReads } from '../../src/lib/motion/matte-use.js';
import { isUrl, sourceId } from '../../src/lib/motion/source.js';
import {
	cachedProbe,
	probeFileOf,
	readShippedProbes,
	sourcePath,
	type SourceProbe
} from '../../src/lib/motion/probe-cache.js';

const PROBE: SourceProbe = {
	width: 1920,
	height: 1080,
	fps: 30,
	frames: 36000,
	duration: 1200,
	constant: true,
	seekable: true,
	start: 0,
	sound: 1200
};

describe('a footage source: a file or a URL', () => {
	it('names a URL without its signature and reads it as it is', () => {
		const url = 'https://cdn.example.com/talks/one.mp4?X-Amz-Signature=abc&X-Amz-Date=1';
		expect(isUrl(url)).toBe(true);
		expect(isUrl('talks/one.mp4')).toBe(false);
		expect(sourceId(url)).toBe('https://cdn.example.com/talks/one.mp4');
		expect(sourceId('talks/one.mp4')).toBe('talks/one.mp4');
		expect(sourcePath('/project', url)).toBe(url);
		expect(sourcePath('/project', 'talks/one.mp4')).toBe('/project/talks/one.mp4');
	});
});

describe('the probe cache', () => {
	let dir: string;
	beforeAll(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-probe-'));
	});
	afterAll(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});
	const counting = () => {
		const probed: string[] = [];
		return { probed, probe: async (s: string) => (probed.push(s), PROBE) };
	};

	it('probes a URL once, whatever its signature', async () => {
		const { probed, probe } = counting();
		const url = 'https://cdn.example.com/one.mp4';
		expect(await cachedProbe(dir, `${url}?sig=1`, probe)).toEqual(PROBE);
		expect(await cachedProbe(dir, `${url}?sig=2`, probe)).toEqual(PROBE);
		await cachedProbe(dir, 'https://cdn.example.com/two.mp4', probe);
		expect(probed).toEqual([`${url}?sig=1`, 'https://cdn.example.com/two.mp4']);
	});

	it('probes a file again when it changes', async () => {
		const { probed, probe } = counting();
		const file = path.join(dir, 'talk.mp4');
		await fs.writeFile(file, 'one');
		await cachedProbe(dir, file, probe);
		await cachedProbe(dir, file, probe);
		expect(probed).toHaveLength(1);
		await fs.writeFile(file, 'longer');
		await cachedProbe(dir, file, probe);
		expect(probed).toHaveLength(2);
	});

	it('probes again when its cached file cannot be read as JSON', async () => {
		const { probed, probe } = counting();
		const url = 'https://cdn.example.com/cut.mp4';
		await cachedProbe(dir, url, probe);
		const kept = path.join(dir, '.visualfries', 'probe');
		for (const f of await fs.readdir(kept)) await fs.writeFile(path.join(kept, f), '{"frames":');
		expect(await cachedProbe(dir, url, probe)).toEqual(PROBE);
		expect(probed).toHaveLength(2);
	});

	it('reads the probes a project ships beside it', async () => {
		const project = path.join(dir, 'talk.vf.json');
		expect(probeFileOf(project)).toBe(path.join(dir, 'talk.probe.json'));
		expect(await readShippedProbes(project)).toEqual({});
		await fs.writeFile(probeFileOf(project), JSON.stringify({ talk: { src: PROBE } }));
		expect(await readShippedProbes(project)).toEqual({ talk: { src: PROBE } });
	});
});

describe('the footage a chunk reads', () => {
	const source = { frames: 3000, duration: 100, width: 1920, height: 1080, fps: 30, audio: false };
	/**
	 * Program frames (30 fps): cut a 0–299 shows source 300–599; cut b 300–899 shows source
	 * 1500–2099, with a push window 294–305. Shots: wide 0–449, close (headroom) 450–599, wide.
	 */
	const program = resolveProgram(
		parseMotionProject({
			size: [1920, 1080],
			fps: 30,
			footage: { talk: { src: 'https://cdn.example.com/talk.mp4', matte: 'talk.matte.mp4' } },
			cuts: [
				{ source: 'talk', in: 10, out: 20 },
				{ source: 'talk', in: 50, out: 70, transition: { type: 'push', duration: 0.4 } }
			],
			shots: [
				{ id: 'wide', shot: 'full', from: 0, until: 15 },
				{ id: 'close', shot: 'punch', from: 15, until: 20, params: { headroom: 0.08 } },
				{ id: 'wide2', shot: 'full', from: 20, until: 'end' }
			],
			// Program 660–779 (source 1860–1979): a piece of the speaker frozen at the clip's start.
			clips: [
				{ id: 'piece', block: '@visualfries/subject', from: 22, until: 26, props: { hole: false } }
			]
		}),
		{ words: null, sources: { talk: { ...source, matte: true } } }
	);
	const map = footageMap(program);
	const read = (startFrame: number, frames: number, whole = wholeShotReads(program)) =>
		drawnFootage(program, map, [{ startFrame, frames }], whole).talk;

	it('resolves the fixture', () => {
		expect(program.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
		expect(program.frames).toBe(900);
	});

	it('finds the shots framed by the head', () => {
		expect([...wholeShotReads(program)]).toEqual(['close']);
	});

	it('is what the chunk shows and the subject around it', () => {
		// Program 60–119 shows source 360–419; the subject is smoothed 60 frames around.
		expect(read(60, 60)).toEqual([{ first: 300, last: 479 }]);
	});

	it('takes a transition window whole, both sides', () => {
		// The window 294–305: cut a runs on to source 605, cut b comes in from 1494.
		expect(read(240, 60)).toEqual([
			{ first: 480, last: 665 },
			{ first: 1434, last: 1565 }
		]);
	});

	it('takes a shot framed by the head whole, and no other', () => {
		// Program 420–479 shows source 1620–1679; the close shot is program 450–599.
		expect(read(420, 60)).toEqual([{ first: 1560, last: 1859 }]);
		expect(read(420, 60, new Set())).toEqual([{ first: 1560, last: 1739 }]);
	});

	it('takes a clip that reads the subject whole, from its first frame', () => {
		// Program 720–779 shows source 1920–1979; the clip froze the speaker at source 1860.
		expect(read(720, 60, new Set())).toEqual([{ first: 1860, last: 2039 }]);
		expect(read(720, 60, new Set(['piece']))).toEqual([{ first: 1800, last: 2039 }]);
		// A chunk the clip is not on screen in reads nothing of it.
		expect(read(780, 60, new Set(['piece']))).toEqual([{ first: 1920, last: 2099 }]);
	});

	it('reaches a footage margin wider than the smoothing', () => {
		const wide = drawnFootage(program, map, [{ startFrame: 660, frames: 60 }], new Set(), {
			talk: 90
		});
		expect(wide.talk).toEqual([{ first: 1770, last: 2009 }]);
	});

	it('keeps of the whole program ranges what the chunk reads', () => {
		expect(
			intersectRanges(
				[
					{ first: 270, last: 635 },
					{ first: 1470, last: 2129 }
				],
				read(240, 60)
			)
		).toEqual([
			{ first: 480, last: 635 },
			{ first: 1470, last: 1565 }
		]);
		expect(intersectRanges([{ first: 0, last: 10 }], [{ first: 20, last: 30 }])).toEqual([]);
	});
});
