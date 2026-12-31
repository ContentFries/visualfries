import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { encodeProgramMix, hasSound, type MixReport, type MixedProgram } from './audio.js';
import { removeOrphans, trackPartial } from './partials.js';
import { sourcePath } from './probe-cache.js';
import type { ResolvedProgram } from './program.js';
import { isUrl, sourceId } from './source.js';

/**
 * The encoded sound of a program, kept beside its chunks in `.visualfries/segments/` as
 * `sound-<key>-<engine>.m4a` with its levels in a `.json` of the same name. A render mixes only
 * when the sound changed, and `render --sound` mixes it ahead, while other processes or machines
 * draw the chunks.
 */

/** The files of a program's sound in the cache: a render of the program keeps both. */
const SOUND_FILE = /^sound-[0-9a-f]{40}-[0-9a-f]{12}\.(?:m4a|json)$/;
export const isSoundFile = (name: string) => SOUND_FILE.test(name);

/** What a mix writes before its files are whole. */
const SOUND_PARTIAL =
	/^sound-[0-9a-f]{40}-[0-9a-f]{12}\.partial-(\d+)-[0-9a-f-]{36}\.(?:m4a|wav|json)$/;
export const isSoundPartial = (name: string) => SOUND_PARTIAL.test(name);

/**
 * How long nothing was written to a partial file before it counts as left behind: a mix in
 * another container shares the folder but not the process ids, so its process looks dead here.
 */
const ABANDONED_MS = 60 * 60 * 1000;

export type ProgramSound = {
	/** The encoded sound (AAC in an .m4a). */
	file: string;
	mix: MixReport;
	/** Only when asked for: the stems of the mix (see `mixProgram`). */
	stems: MixedProgram['stems'];
	/** True when an earlier run mixed it. */
	cached: boolean;
	/** Seconds spent mixing and encoding (0 when cached). */
	seconds: number;
};

export type ProgramSoundOptions = {
	/** The project's folder. */
	dir: string;
	/** `.visualfries/segments/` of the project. */
	cacheDir: string;
	/** What the sound depends on besides the program: the VisualFries and ffmpeg that make it. */
	engine: string;
	/** Mix again, replacing what the cache holds. */
	fresh?: boolean;
	/** Give the stems too: they are not kept, so the sound is mixed again. */
	stems?: boolean;
};

/**
 * A sound file as chunks know footage: its path, size and time. A URL has neither: its name
 * without the query, and the hashes of the footage that plays it, which hold its length.
 */
async function fileId(program: ResolvedProgram, dir: string, file: string): Promise<unknown[]> {
	const source = sourcePath(dir, file);
	if (isUrl(source)) {
		const played = Object.keys(program.sources).filter((n) => program.sources[n].audio === file);
		return [sourceId(source), ...played.map((n) => program.hashes.sources[n] ?? null)];
	}
	// A missing file has no size: the mix then says which one it is.
	const st = await fs.stat(source).catch(() => null);
	return [path.relative(dir, source), st?.size, st?.mtimeMs];
}

/**
 * The mix depends only on the program's length, its audio and the files it plays. Each piece
 * counts with what stands for its file, so a link signed again finds the same sound.
 */
async function soundKey(program: ResolvedProgram, dir: string): Promise<string> {
	const { speech, sfx, music } = program.audio;
	const files = [...new Set([...speech, ...sfx, ...music].map((p) => p.file))];
	const ids = new Map<string, unknown[]>();
	for (const file of files) ids.set(file, await fileId(program, dir, file));
	const audio = JSON.stringify(program.audio, (name, value) =>
		name === 'file' ? ids.get(value) : value
	);
	return createHash('sha1')
		.update(JSON.stringify([program.frames, program.fps, audio]))
		.digest('hex');
}

/**
 * Whether it plays a URL that is not the video of the footage it sounds with. Nothing measured that
 * sound, so the key cannot tell when another one is put there.
 */
function playsUnknownUrl({ audio, sources }: ResolvedProgram): boolean {
	const own = Object.values(sources).filter((s) => s.audio === s.src);
	const known = new Set(own.map((s) => s.src));
	return [...audio.speech, ...audio.sfx, ...audio.music].some(
		(p) => isUrl(p.file) && !known.has(p.file)
	);
}

/** Silence measures -Infinity, which JSON has no number for. */
const writeReport = (mix: MixReport) =>
	JSON.stringify(mix, (_, v) => (v === -Infinity ? '-Infinity' : v), 2) + '\n';
const readReport = (text: string): MixReport =>
	JSON.parse(text, (_, v) => (v === '-Infinity' ? -Infinity : v));

/** The mix the cache holds under `name`; null without both of its files. */
async function cachedMix(name: string): Promise<MixReport | null> {
	try {
		await fs.access(`${name}.m4a`);
		return readReport(await fs.readFile(`${name}.json`, 'utf8'));
	} catch {
		return null;
	}
}

/** The program's sound, from the cache or mixed into it. Null when the program has none. */
export async function programSound(
	program: ResolvedProgram,
	opts: ProgramSoundOptions
): Promise<ProgramSound | null> {
	// Left by a run that was killed before it could clean up.
	await removeOrphans(opts.cacheDir, SOUND_PARTIAL, ABANDONED_MS);
	if (!hasSound(program)) return null;
	const t0 = Date.now();
	const name = path.join(
		opts.cacheDir,
		`sound-${await soundKey(program, opts.dir)}-${opts.engine}`
	);
	const file = `${name}.m4a`;
	const mixAgain = opts.fresh || opts.stems || playsUnknownUrl(program);
	const kept = mixAgain ? null : await cachedMix(name);
	if (kept) return { file, mix: kept, stems: null, cached: true, seconds: 0 };

	await fs.mkdir(opts.cacheDir, { recursive: true });
	// Two runs may mix the same sound at once, in containers even under the same process id.
	const run = `${process.pid}-${randomUUID()}`;
	const partial = (type: string) => `${name}.partial-${run}.${type}`;
	const temporary = ['m4a', 'wav', 'json'].map(partial);
	const untrack = temporary.map(trackPartial);
	try {
		const mixed = await encodeProgramMix(program, {
			dir: opts.dir,
			stems: opts.stems,
			wav: partial('wav'),
			output: partial('m4a')
		});
		const { report, stems } = mixed!;
		await fs.writeFile(partial('json'), writeReport(report));
		await fs.rename(partial('m4a'), file);
		await fs.rename(partial('json'), `${name}.json`);
		return { file, mix: report, stems, cached: false, seconds: (Date.now() - t0) / 1000 };
	} finally {
		for (const f of temporary) await fs.rm(f, { force: true });
		for (const done of untrack) done();
	}
}

/** The sound as a render reports it: the levels, then what misses its target. */
export function soundLines({ mix, cached, seconds }: ProgramSound): string[] {
	const d = mix.delivered!;
	const limiter = mix.limiter ? ` (limiter ${mix.limiter} dB)` : '';
	return [
		`mix ${cached ? 'cached' : `in ${seconds.toFixed(1)} s`}: speech ${mix.speech ?? '–'} LUFS, delivered ${d.lufs} LUFS and ${d.truePeak} dBTP after ${mix.gain} dB${limiter}`,
		...mix.warnings.map((warning) => `warning: ${warning}`)
	];
}
