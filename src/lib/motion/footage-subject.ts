/**
 * Subject frames on demand. Extracting a footage range writes its plates (`plate/N.jpg`) and the
 * matte as grey masks (`mask/N.png`, a few kB each); the cut-out a page loads, `subject/N.png`
 * (the plate with the mask as alpha), is composed only when a page asks for it, in blocks of
 * frames, and kept on disk next to them. Most of a range is never drawn as a cut-out (the
 * camera is on screen for a few seconds of a section), and an RGBA PNG of a full HD frame is
 * the costliest file the extraction made: 1.4 MB and about 40 ms to write, each.
 *
 * A cache that cannot be written (read-only, shared) gets its cut-outs in a private temp folder of
 * the process instead, removed when it exits. Only plain files are read: a range whose plate, mask or subject
 * entries are symbolic links composes nothing, so a tampered cache cannot pull pictures from
 * outside it or write outside it.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { removeOrphans } from './partials.js';

/** Frames composed together when a page asks for one that is missing. */
export const SUBJECT_BLOCK = 25;

/** The frame number and range folder of a `<folder>/subject/NNNNNN.png` path, or null. */
export function subjectRequest(file: string): { folder: string; frame: number } | null {
	// Six digits at least: frame names grow past a million frames.
	const m = /^(.*)[\\/]subject[\\/](\d{6,})\.png$/.exec(file);
	if (!m) return null;
	return { folder: m[1], frame: Number(m[2]) };
}

/** The first frame of the block `frame` belongs to, not before the range's `first`. */
export function blockStart(frame: number, first: number, block = SUBJECT_BLOCK): number {
	return Math.max(first, first + Math.floor((frame - first) / block) * block);
}

export const padFrame = (n: number) => String(n).padStart(6, '0');

/** ffmpeg arguments that compose `count` cut-outs from `start` into `out` (an image pattern). */
export function composeArgs(folder: string, start: number, count: number, out: string): string[] {
	return [
		'-y',
		'-v',
		'error',
		'-start_number',
		String(start),
		'-i',
		path.join(folder, 'plate', '%06d.jpg'),
		'-start_number',
		String(start),
		'-i',
		path.join(folder, 'mask', '%06d.png'),
		'-filter_complex',
		'[0:v]format=rgb24[c];[1:v]format=gray[m];[c][m]alphamerge,format=rgba',
		'-frames:v',
		String(count),
		'-start_number',
		String(start),
		'-compression_level',
		'1',
		out
	];
}

type Run = (args: string[]) => Promise<void>;
/** What a range needs to compose: its frames and where its cut-outs go. */
type Range = { first: number; last: number; subject: string };

const inFlight = new Map<string, Promise<void>>();
/** Blocks whose compose failed in this process, with the error and when: not run again soon. */
const failed = new Map<string, { error: Error; at: number }>();
/** How long a failed block answers with its error before it is tried again (disk freed, …). */
export const RETRY_FAILED_MS = 30_000;
const ranges = new Map<string, Promise<Range | null>>();

let ownTemp: string | null = null;
/**
 * Where cut-outs of a range that cannot be written go: a folder of this process only (mkdtemp:
 * unpredictable, mode 0700), one subfolder per range, removed when the process exits.
 */
export function fallbackSubjectDir(folder: string): string {
	if (!ownTemp) {
		const dir = mkdtempSync(path.join(os.tmpdir(), 'visualfries-subject-'));
		ownTemp = dir;
		process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
	}
	const id = createHash('sha1').update(folder).digest('hex').slice(0, 16);
	return path.join(ownTemp, id);
}

async function isLink(p: string): Promise<boolean> {
	const st = await fs.lstat(p).catch(() => null);
	return !!st && st.isSymbolicLink();
}

async function loadRange(folder: string): Promise<Range | null> {
	const done = await fs
		.readFile(path.join(folder, 'done.json'), 'utf8')
		.then((text) => JSON.parse(text) as { first: number; last: number })
		.catch(() => null);
	if (!done) return null;
	for (const sub of ['plate', 'mask', 'subject'])
		if (await isLink(path.join(folder, sub))) return null;
	// Blocks a killed run left half composed (best effort: another user's leftovers stay).
	await removeOrphans(path.join(folder, 'subject'), /^\.tmp-(\d+)-/).catch(() => {});
	let subject = path.join(folder, 'subject');
	try {
		await fs.mkdir(subject, { recursive: true });
		await fs.access(subject, fs.constants.W_OK);
	} catch {
		subject = fallbackSubjectDir(folder);
		await fs.mkdir(subject, { recursive: true });
	}
	// Only the numbers: done.json also holds a box per frame, not needed here.
	return { first: done.first, last: done.last, subject };
}

function rangeOf(folder: string): Promise<Range | null> {
	let r = ranges.get(folder);
	if (!r) {
		// A range that cannot be read now is read again on the next ask.
		r = loadRange(folder).catch(() => {
			ranges.delete(folder);
			return null;
		});
		ranges.set(folder, r);
	}
	return r;
}

/** Whether every plate and mask of the block is a plain file (no link out of the range). */
async function plainInputs(folder: string, start: number, count: number): Promise<boolean> {
	if ((await isLink(path.join(folder, 'plate'))) || (await isLink(path.join(folder, 'mask'))))
		return false;
	for (let f = start; f < start + count; f++) {
		const n = padFrame(f);
		for (const file of [path.join('plate', `${n}.jpg`), path.join('mask', `${n}.png`)]) {
			const st = await fs.lstat(path.join(folder, file)).catch(() => null);
			if (!st || !st.isFile()) return false;
		}
	}
	return true;
}

/**
 * The file of `<folder>/subject/<frame>.png`, composing its block from the plates and masks when
 * the range has masks: in the range's own `subject/`, or in a temp folder when the cache cannot be
 * written. Returns null when the frame cannot be made (no masks: an older range, or no matte;
 * outside the range; links). Concurrent asks for one block share one run; a failed run throws
 * its error, then and on asks for the block in the next RETRY_FAILED_MS.
 */
export async function ensureSubjectFrame(
	folder: string,
	frame: number,
	run: Run
): Promise<string | null> {
	const name = `${padFrame(frame)}.png`;
	const own = path.join(folder, 'subject', name);
	if (existsSync(own) && !(await isLink(own))) return own;
	if (!existsSync(path.join(folder, 'mask', name))) return null;
	const range = await rangeOf(folder);
	if (!range || frame < range.first || frame > range.last) return null;
	const file = path.join(range.subject, name);
	if (existsSync(file)) return file;
	const start = blockStart(frame, range.first);
	const count = Math.min(SUBJECT_BLOCK, range.last - start + 1);
	const key = `${folder}#${start}`;
	let work = inFlight.get(key);
	if (!work) {
		const fail = failed.get(key);
		if (fail && Date.now() - fail.at < RETRY_FAILED_MS) throw fail.error;
		failed.delete(key);
		if (!(await plainInputs(folder, start, count))) return null;
		// Another ask may have started the block while the inputs were checked.
		work = inFlight.get(key);
	}
	if (!work) {
		work = composeBlock(folder, start, count, range.subject, run)
			.catch((e: Error) => {
				failed.set(key, { error: e, at: Date.now() });
				throw e;
			})
			.finally(() => inFlight.delete(key));
		inFlight.set(key, work);
	}
	await work;
	return existsSync(file) ? file : null;
}

async function composeBlock(
	folder: string,
	start: number,
	count: number,
	target: string,
	run: Run
) {
	// Inside the target: same filesystem for the renames, and writable whenever the target is. The
	// target is made again in case the range was cleared and extracted again meanwhile.
	const tmp = path.join(target, `.tmp-${process.pid}-${randomUUID()}`);
	await fs.mkdir(tmp, { recursive: true });
	try {
		await run(composeArgs(folder, start, count, path.join(tmp, '%06d.png')));
		// Each frame is published on its own and atomically; one another run published first stays.
		for (const name of await fs.readdir(tmp)) {
			const dest = path.join(target, name);
			if (!existsSync(dest)) await fs.rename(path.join(tmp, name), dest).catch(() => {});
		}
	} finally {
		await fs.rm(tmp, { recursive: true, force: true });
	}
}
