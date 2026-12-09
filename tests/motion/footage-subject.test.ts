import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
	RETRY_FAILED_MS,
	SUBJECT_BLOCK,
	blockStart,
	composeArgs,
	ensureSubjectFrame,
	fallbackSubjectDir,
	padFrame,
	subjectRequest
} from '../../src/lib/motion/footage-subject.js';

describe('subjectRequest', () => {
	it('reads the range folder and frame of a cut-out path', () => {
		expect(subjectRequest('/p/.visualfries/footage/talk-abc/subject/006233.png')).toEqual({
			folder: '/p/.visualfries/footage/talk-abc',
			frame: 6233
		});
	});
	it('ignores plates, masks and other files', () => {
		expect(subjectRequest('/p/talk-abc/plate/006233.jpg')).toBeNull();
		expect(subjectRequest('/p/talk-abc/mask/006233.png')).toBeNull();
		expect(subjectRequest('/p/talk-abc/subject/6233.png')).toBeNull();
		expect(subjectRequest('/p/talk-abc/subject/006233.png.tmp')).toBeNull();
	});
	it('reads frame numbers past six digits', () => {
		expect(subjectRequest('/p/talk-abc/subject/1000000.png')?.frame).toBe(1000000);
	});
});

describe('blockStart', () => {
	it('counts blocks from the first frame of the range', () => {
		expect(blockStart(6233, 6233, 25)).toBe(6233);
		expect(blockStart(6257, 6233, 25)).toBe(6233);
		expect(blockStart(6258, 6233, 25)).toBe(6258);
		expect(blockStart(10433, 6233, 25)).toBe(6233 + 168 * 25);
	});
	it('never starts before the range', () => {
		expect(blockStart(3, 10, 25)).toBe(10);
	});
});

describe('composeArgs', () => {
	it('reads plates and masks from the same frame number and writes cut-outs under it', () => {
		const args = composeArgs('/r', 100, 25, '/tmp/x/%06d.png');
		expect(args.filter((_, i) => args[i - 1] === '-start_number')).toEqual(['100', '100', '100']);
		expect(args).toContain('/r/plate/%06d.jpg');
		expect(args).toContain('/r/mask/%06d.png');
		expect(args[args.indexOf('-frames:v') + 1]).toBe('25');
		expect(args.at(-1)).toBe('/tmp/x/%06d.png');
	});
});

describe('ensureSubjectFrame', () => {
	let dir: string;
	const calls: string[][] = [];
	// Stands in for ffmpeg: writes one file per frame of the block into the output folder.
	const fake = async (args: string[]) => {
		calls.push(args);
		const start = Number(args[args.lastIndexOf('-start_number') + 1]);
		const count = Number(args[args.indexOf('-frames:v') + 1]);
		const out = path.dirname(args.at(-1)!);
		for (let f = start; f < start + count; f++)
			await fs.writeFile(path.join(out, `${padFrame(f)}.png`), `cut ${f}`);
	};
	beforeEach(async () => {
		calls.length = 0;
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-subject-'));
		await fs.mkdir(path.join(dir, 'mask'));
		await fs.mkdir(path.join(dir, 'plate'));
		for (let f = 10; f <= 70; f++) {
			await fs.writeFile(path.join(dir, 'mask', `${padFrame(f)}.png`), '');
			await fs.writeFile(path.join(dir, 'plate', `${padFrame(f)}.jpg`), '');
		}
		await fs.writeFile(path.join(dir, 'done.json'), JSON.stringify({ first: 10, last: 70 }));
	});
	afterEach(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	it('composes the block of the frame asked for, once, and leaves no temporary folder', async () => {
		expect(await ensureSubjectFrame(dir, 40, fake)).toBe(
			path.join(dir, 'subject', `${padFrame(40)}.png`)
		);
		expect(calls).toHaveLength(1);
		const start = 10 + SUBJECT_BLOCK;
		expect(await fs.readFile(path.join(dir, 'subject', `${padFrame(40)}.png`), 'utf8')).toBe(
			'cut 40'
		);
		const made = (await fs.readdir(path.join(dir, 'subject'))).sort();
		expect(made[0]).toBe(`${padFrame(start)}.png`);
		expect(made).toHaveLength(SUBJECT_BLOCK);
		expect(
			(await fs.readdir(path.join(dir, 'subject')).catch(() => [])).filter((f) =>
				f.includes('.tmp-')
			)
		).toEqual([]);
		// Every frame of that block is there now: no new run.
		expect(await ensureSubjectFrame(dir, start + 1, fake)).toBe(
			path.join(dir, 'subject', `${padFrame(start + 1)}.png`)
		);
		expect(calls).toHaveLength(1);
	});

	it('shares one run between pages asking for the same block at once', async () => {
		const results = await Promise.all(
			[11, 12, 13, 14].map((f) => ensureSubjectFrame(dir, f, fake))
		);
		expect(results).toEqual(
			[11, 12, 13, 14].map((f) => path.join(dir, 'subject', `${padFrame(f)}.png`))
		);
		expect(calls).toHaveLength(1);
	});

	it('stops the last block at the end of the range', async () => {
		expect(await ensureSubjectFrame(dir, 70, fake)).toBe(
			path.join(dir, 'subject', `${padFrame(70)}.png`)
		);
		const args = calls[0];
		expect(args[args.indexOf('-frames:v') + 1]).toBe(String(70 - (10 + 2 * SUBJECT_BLOCK) + 1));
	});

	it('makes nothing without a mask for the frame (older ranges, no matte, outside the range)', async () => {
		expect(await ensureSubjectFrame(dir, 71, fake)).toBeNull();
		await fs.rm(path.join(dir, 'mask'), { recursive: true });
		expect(await ensureSubjectFrame(dir, 20, fake)).toBeNull();
		expect(calls).toHaveLength(0);
	});

	it('composes nothing from plates or masks that are links (a tampered cache)', async () => {
		const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-outside-'));
		await fs.writeFile(path.join(outside, 'secret.jpg'), 'secret');
		await fs.rm(path.join(dir, 'plate', `${padFrame(30)}.jpg`));
		await fs.symlink(
			path.join(outside, 'secret.jpg'),
			path.join(dir, 'plate', `${padFrame(30)}.jpg`)
		);
		expect(await ensureSubjectFrame(dir, 30, fake)).toBeNull();
		// A linked folder is refused as a whole.
		await fs.rm(path.join(dir, 'mask'), { recursive: true });
		await fs.symlink(outside, path.join(dir, 'mask'));
		await fs.writeFile(path.join(outside, `${padFrame(60)}.png`), '');
		expect(await ensureSubjectFrame(dir, 60, fake)).toBeNull();
		expect(calls).toHaveLength(0);
		await fs.rm(outside, { recursive: true, force: true });
	});

	it('reports a failed compose, once per block, and leaves no temporary folder', async () => {
		let runs = 0;
		const broken = async () => {
			runs++;
			throw new Error('ffmpeg failed (1): broken plate');
		};
		await expect(ensureSubjectFrame(dir, 12, broken)).rejects.toThrow('broken plate');
		await expect(ensureSubjectFrame(dir, 13, broken)).rejects.toThrow('broken plate');
		expect(runs).toBe(1);
		expect(
			(await fs.readdir(path.join(dir, 'subject')).catch(() => [])).filter((f) =>
				f.includes('.tmp-')
			)
		).toEqual([]);
	});

	it('tries a failed block again after a while (disk freed, ffmpeg killed)', async () => {
		const now = Date.now();
		const spy = vi.spyOn(Date, 'now').mockReturnValue(now);
		try {
			let ok = false;
			const flaky = async (args: string[]) => {
				if (!ok) throw new Error('No space left on device');
				await fake(args);
			};
			await expect(ensureSubjectFrame(dir, 45, flaky)).rejects.toThrow('No space');
			ok = true;
			await expect(ensureSubjectFrame(dir, 45, flaky)).rejects.toThrow('No space');
			spy.mockReturnValue(now + RETRY_FAILED_MS + 1);
			expect(await ensureSubjectFrame(dir, 45, flaky)).toBe(
				path.join(dir, 'subject', `${padFrame(45)}.png`)
			);
		} finally {
			spy.mockRestore();
		}
	});

	it('removes blocks a killed run left half composed', async () => {
		const orphan = path.join(dir, 'subject', '.tmp-999999999-00000000-0000-0000-0000-000000000000');
		await fs.mkdir(orphan, { recursive: true });
		await fs.writeFile(path.join(orphan, `${padFrame(10)}.png`), 'half');
		await ensureSubjectFrame(dir, 10, fake);
		expect(existsSync(orphan)).toBe(false);
	});

	it.skipIf(process.getuid?.() === 0)(
		'composes into a temp folder when the cache cannot be written',
		async () => {
			await fs.mkdir(path.join(dir, 'subject'));
			await fs.chmod(path.join(dir, 'subject'), 0o555);
			try {
				const file = await ensureSubjectFrame(dir, 20, fake);
				expect(file).toBe(path.join(fallbackSubjectDir(dir), `${padFrame(20)}.png`));
				// A private folder of this process: not guessable, not shared with other users.
				const own = path.dirname(fallbackSubjectDir(dir));
				expect((await fs.stat(own)).mode & 0o777).toBe(0o700);
				expect(path.basename(own)).toMatch(/^visualfries-subject-.{6}$/);
				expect(await fs.readFile(file!, 'utf8')).toBe('cut 20');
				expect(await fs.readdir(path.join(dir, 'subject'))).toEqual([]);
			} finally {
				await fs.chmod(path.join(dir, 'subject'), 0o755);
				await fs.rm(fallbackSubjectDir(dir), { recursive: true, force: true });
			}
		}
	);
});
