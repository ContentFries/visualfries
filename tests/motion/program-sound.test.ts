// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { loadMotionProject, motionProgram } from '../../src/lib/motion/node.js';
import { trackPartial } from '../../src/lib/motion/partials.js';
import { renderProgramSound } from '../../src/lib/motion/program-render.js';
import {
	isSoundFile,
	isSoundPartial,
	programSound,
	soundLines,
	type ProgramSoundOptions
} from '../../src/lib/motion/program-sound.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ENGINE = 'abcdef012345';

describe.skipIf(!hasFfmpeg)('program sound in the cache', () => {
	let dir: string;
	let cacheDir: string;
	let n = 0;

	const tone = (file: string, source: string) => {
		const made = spawnSync('ffmpeg', [
			...['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', source],
			path.join(dir, file)
		]);
		if (made.status !== 0) throw new Error(String(made.stderr));
	};
	/** A two-second program that plays `music`, loaded from a project file of its own. */
	const project = async (music: object[]) => {
		const file = path.join(dir, `p${++n}.vf.json`);
		await fs.writeFile(
			file,
			JSON.stringify({
				size: [320, 180],
				fps: 30,
				footage: { v: { src: 'v.mp4', audio: false } },
				shots: [{ shot: 'full', from: 0, until: 2 }],
				duration: 2,
				music
			})
		);
		return loadMotionProject(file);
	};
	const program = async (music: object[]) => (await motionProgram(await project(music))).program;
	const options = (more: Partial<ProgramSoundOptions> = {}): ProgramSoundOptions => ({
		dir,
		cacheDir,
		engine: ENGINE,
		...more
	});

	beforeAll(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-program-sound-'));
		cacheDir = path.join(dir, '.visualfries', 'segments');
		tone('v.mp4', 'testsrc2=s=320x180:r=30:d=2');
		tone('bed.wav', 'sine=frequency=440:sample_rate=48000:duration=2');
		tone('silence.wav', 'anullsrc=r=48000:cl=stereo:d=2');
	});
	afterAll(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	it('mixes once and then takes the same file and levels from the cache', async () => {
		const bed = await program([{ src: 'bed.wav' }]);
		const first = (await programSound(bed, options()))!;
		expect(first.cached).toBe(false);
		expect(path.dirname(first.file)).toBe(cacheDir);
		// The sound and its levels; nothing half-written stays.
		const files = await fs.readdir(cacheDir);
		expect(files).toHaveLength(2);
		expect(files.every(isSoundFile)).toBe(true);

		const again = (await programSound(bed, options()))!;
		expect(again).toEqual({ ...first, cached: true, seconds: 0 });
		expect(soundLines(first)[0]).toMatch(/^mix in \d+\.\d s: /);
		expect(soundLines(again)[0]).toMatch(/^mix cached: /);
	}, 60_000);

	it('mixes again when the audio, a file or the engine changed, or when told to', async () => {
		const bed = await program([{ src: 'bed.wav' }]);
		const { file } = (await programSound(bed, options()))!;
		const louder = await program([{ src: 'bed.wav', keys: [{ at: 0, gain: 3 }] }]);
		expect((await programSound(louder, options()))!.file).not.toBe(file);
		expect((await programSound(bed, options({ engine: '543210fedcba' })))!.file).not.toBe(file);
		expect(await programSound(bed, options({ fresh: true }))).toMatchObject({
			file,
			cached: false
		});
		const stems = (await programSound(bed, options({ stems: true })))!;
		expect(stems.cached).toBe(false);
		expect(Object.keys(stems.stems!)).toEqual(['speech', 'sfx', 'music']);

		await fs.utimes(path.join(dir, 'bed.wav'), new Date(0), new Date(0));
		const touched = (await programSound(bed, options()))!;
		expect(touched.cached).toBe(false);
		expect(touched.file).not.toBe(file);
	}, 60_000);

	it('mixes again when only half of what it keeps is there', async () => {
		const bed = await program([{ src: 'bed.wav' }]);
		const { file } = (await programSound(bed, options()))!;
		await fs.rm(file);
		expect((await programSound(bed, options()))!.cached).toBe(false);
	}, 60_000);

	it('keeps the levels of a silent file as they were measured', async () => {
		const silent = await program([{ src: 'silence.wav' }]);
		const first = (await programSound(silent, options()))!;
		expect(first.mix.lufs).toBe(-Infinity);
		expect((await programSound(silent, options()))!.mix).toEqual(first.mix);
	}, 60_000);

	it('names a file that is missing and leaves nothing behind', async () => {
		const bed = await program([{ src: 'bed.wav' }]);
		const gone = path.join(dir, 'gone', 'segments');
		bed.audio.music[0].file = 'missing.wav';
		await expect(programSound(bed, options({ cacheDir: gone }))).rejects.toThrow(/missing\.wav/);
		expect(await fs.readdir(gone)).toEqual([]);
	}, 60_000);

	it('two runs mixing the same sound at once do not touch each other', async () => {
		const bed = await program([{ src: 'bed.wav', keys: [{ at: 0, gain: -6 }] }]);
		const both = options({ cacheDir: path.join(dir, 'both'), fresh: true });
		const [one, two] = await Promise.all([programSound(bed, both), programSound(bed, both)]);
		expect(two!.mix).toEqual(one!.mix);
		const files = await fs.readdir(both.cacheDir);
		expect(files).toHaveLength(2);
		expect(files.every(isSoundFile)).toBe(true);
	}, 60_000);

	it('removes what a killed mix left, also when there is nothing to mix, but not a live one', async () => {
		const left = path.join(dir, 'left');
		await fs.mkdir(left);
		// No process has id 2^22 + 1 (the Linux maximum is 2^22).
		const partial = (key: string) =>
			`sound-${key.repeat(40)}-${ENGINE}.partial-4194305-${'0'.repeat(36)}.wav`;
		const own = partial('c').replace('4194305', String(process.pid));
		const tracked = partial('d').replace('4194305', String(process.pid));
		for (const name of [partial('a'), partial('b'), own, tracked])
			await fs.writeFile(path.join(left, name), '');
		// Hours old, one of them of a container whose process had the id of this one.
		for (const name of [partial('a'), own, tracked])
			await fs.utimes(path.join(left, name), new Date(0), new Date(0));
		const untrack = trackPartial(path.join(left, tracked));
		expect(await programSound(await program([]), options({ cacheDir: left }))).toBeNull();
		untrack();
		// One was written just now: its process may run in another container. This one uses the other.
		expect((await fs.readdir(left)).sort()).toEqual([partial('b'), tracked].sort());
	}, 60_000);

	it('finds the sound of a link signed again, and mixes again when the footage behind it changed', async () => {
		const server = createServer((_, res) => res.end(readFileSync(path.join(dir, 'bed.wav'))));
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
		try {
			const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/talk.wav`;
			const linked = async (query: string, hash: string) => {
				const film = await program([{ src: 'bed.wav' }]);
				film.audio.music[0].file = film.sources.v.src = film.sources.v.audio = url + query;
				film.hashes.sources.v = hash;
				return (await programSound(film, options()))!;
			};
			const first = await linked('?sig=one', 'a');
			expect(first.cached).toBe(false);
			expect(await linked('?sig=two', 'a')).toMatchObject({ file: first.file, cached: true });
			expect((await linked('?sig=two', 'b')).file).not.toBe(first.file);

			// A URL no footage was measured from: whatever is there now is what plays.
			const separate = await program([{ src: 'bed.wav' }]);
			separate.audio.music[0].file = separate.sources.v.audio = url;
			// Another footage has it as its video, but without its sound.
			separate.sources.silent = { ...separate.sources.v, src: url, audio: null };
			for (let run = 0; run < 2; run++)
				expect((await programSound(separate, options()))!.cached).toBe(false);

			// Two versions of the footage at one address: which one a piece plays is in the key.
			const versions = async (...played: string[]) => {
				const film = await program(played.map(() => ({ src: 'bed.wav' })));
				film.audio.music.forEach((piece, i) => (piece.file = url + played[i]));
				for (const v of ['?v=1', '?v=2']) {
					film.sources[v] = { ...film.sources.v, src: url + v, audio: url + v };
					film.hashes.sources[v] = v;
				}
				return (await programSound(film, options()))!.file;
			};
			expect(await versions('?v=1', '?v=2', '?v=1')).not.toBe(
				await versions('?v=1', '?v=2', '?v=2')
			);
		} finally {
			server.close();
		}
	}, 60_000);

	it('renderProgramSound mixes for the render that joins, and says when there is no sound', async () => {
		const loaded = await project([{ src: 'bed.wav', keys: [{ at: 0, gain: -3 }] }]);
		const lines: string[] = [];
		const first = await renderProgramSound(loaded, { onProgress: (line) => lines.push(line) });
		expect(first).toMatchObject({ audio: 'mixed', cached: false });
		expect(lines[0]).toMatch(/^mix in /);
		expect(await renderProgramSound(loaded)).toMatchObject({ file: first.file, cached: true });

		expect(await renderProgramSound(await project([]))).toMatchObject({
			file: null,
			audio: 'silent',
			mix: null,
			cached: false
		});
	}, 60_000);
});

describe('isSoundFile', () => {
	it('knows the files a render may remove', () => {
		const name = `sound-${'a'.repeat(40)}-${ENGINE}`;
		expect(isSoundFile(`${name}.m4a`)).toBe(true);
		expect(isSoundFile(`${name}.json`)).toBe(true);
		const partial = `${name}.partial-12-${'0'.repeat(36)}.json`;
		expect(isSoundFile(partial)).toBe(false);
		expect(isSoundPartial(partial)).toBe(true);
		expect(isSoundPartial(`${name}.json`)).toBe(false);
		expect(isSoundFile('sound-check.320x180.json')).toBe(false);
	});
});
