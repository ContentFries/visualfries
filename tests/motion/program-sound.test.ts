// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadMotionProject, motionProgram } from '../../src/lib/motion/node.js';
import { renderProgramSound } from '../../src/lib/motion/program-render.js';
import {
	isSoundFile,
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
		expect(isSoundFile(`${name}.partial-12.m4a`)).toBe(false);
		expect(isSoundFile('sound-check.320x180.json')).toBe(false);
	});
});
