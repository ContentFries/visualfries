import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { mergeRanges, type FrameRange } from './footage-map.js';
import {
	matteReads,
	planMatteRanges,
	propsReadSubject,
	rangeSeconds,
	rangesFileOf,
	rangesFileProblem,
	toFootageFrames,
	uncovered,
	type MattePlanOptions
} from './matte-use.js';
import { blockFile, FOOTAGE_MARGIN_SECONDS, probeVideo, type LoadedMotionProject } from './node.js';
import { resolveProgram, type ResolvedProgram } from './program.js';
import { createRangeMatte, fileFingerprint, realPath, type RangeMatteOptions } from './matte.js';
import { DEFAULT_INSERT_HANDLES } from './inserts.js';

/**
 * Partial mattes of a project's footage, in Node: which frames `visualfries matte <project>`
 * mattes, and the check that a program never reads a partial matte where it is black.
 */

/**
 * How a block's code reads what the matte makes: a name that starts with `Subject` (`<Subject>`,
 * `SubjectLayer`, the `SubjectBox` type), a call of anything named after the subject
 * (`clip.subject()`, `subjectBox()`), the layer `subject` or `clean` as a string or a path part
 * (`layer="clean"`, `picture('subject')`, `${url}subject/`), or the measured boxes themselves
 * (`.boxes`). The words alone do not count: a comment about a clean-up or a prop named `subject`
 * (of an e-mail) made every clip of its block read the footage over its whole length.
 */
const SUBJECT_USE = /\bSubject|[sS]ubject\w*\s*\(|['"`/}](?:subject|clean)['"`/]|\.boxes\b/;
/** Local files a block imports (`./x.svelte`, `../lib/y.js`). */
const LOCAL_IMPORT = /(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;
/**
 * Packages a block imports (`three`, `@scope/fx/glow.js`): `import … from '…'`, `export … from
 * '…'`, `import '…'` and `import('…')`, never another `from('…')` such as `Array.from('ABC')`.
 */
const PACKAGE_IMPORT =
	/\b(?:(?:import|export)\s+(?:[\w$*{},\s]+?\s*from\s*)?|import\s*\(\s*)['"]([^./'"][^'"]*)['"]/g;
/**
 * Packages that never draw the subject on their own: the runtime VisualFries bundles its own
 * copies of, and VisualFries itself (its subject parts are named in the block that uses them).
 */
const RUNTIME_PACKAGE = /^(svelte|gsap|visualfries)(\/|$)|^node:/;
/** Project files followed from one block at most; past that the block counts as reading. */
const MAX_FILES = 200;
/** Files tried at most (imports that lead nowhere too); past that the block counts as reading. */
const MAX_TRIES = 1000;

/**
 * The files an import of `file` can name, as the block bundler resolves it: the file, with an
 * extension added, a TypeScript file for the `.js` name it compiles to, or a folder's index.
 */
function importCandidates(file: string): string[] {
	const ts = /\.(m|c)?js$/.exec(file);
	const swapped = ts
		? [file.slice(0, ts.index) + `.${ts[1] ?? ''}ts`, file.slice(0, ts.index) + '.tsx']
		: [];
	const index = ['ts', 'js'].map((ext) => path.join(file, `index.${ext}`));
	return [file, ...swapped, `${file}.ts`, `${file}.js`, ...index];
}

/**
 * A block that may draw footage at an `offset` from the frame on screen: it names footage (the
 * `<Footage>` part, `clip.footage`), draws a frame itself (`clip.picture`) or names an offset at
 * all.
 */
const FOOTAGE_USE = /[fF]ootage|\.picture\b|\boffset\b/;
/**
 * A block that reads what was extracted by itself, not through `<Footage>`, `clip.picture` or
 * `clip.subject`: the ranges and their boxes, or a footage's own URL and first and last frame.
 */
const RANGES_USE = /\.(?:ranges|boxes)\b|[fF]ootage\b[^;\n]*\.(?:url|first|last)\b/;

/**
 * Whether a block's file, or a file of the project it imports, matches `use`, or the block
 * imports a package (other than the runtime, see `RUNTIME_PACKAGE`), or it imports more files
 * than are followed (or tries more paths than are tried). Files of VisualFries itself are not
 * followed (only its subject blocks name it). Any doubt counts as a match: a few frames matted
 * or extracted too many are cheap. With `packages` false an import of a package is no doubt.
 */
async function blockUses(
	dir: string,
	block: string,
	use: RegExp,
	packages = true
): Promise<boolean> {
	const seen = new Set<string>();
	let read = 0;
	// The engine's own folder (`motion/`, which holds `blocks/`).
	const own = path.dirname(path.dirname(blockFile(dir, '@visualfries/subject')));
	const visit = async (file: string): Promise<boolean> => {
		if (seen.has(file)) return false;
		seen.add(file);
		if (seen.size > MAX_TRIES) return true;
		const text = await fs.readFile(file, 'utf8').catch(() => null);
		if (text === null) return false;
		if (++read > MAX_FILES || use.test(text)) return true;
		for (const [, name] of text.matchAll(PACKAGE_IMPORT))
			if (packages && !RUNTIME_PACKAGE.test(name)) return true;
		for (const [, ref] of text.matchAll(LOCAL_IMPORT)) {
			const next = path.resolve(path.dirname(file), ref);
			if (next.startsWith(own + path.sep)) continue;
			for (const candidate of importCandidates(next)) if (await visit(candidate)) return true;
		}
		return false;
	};
	return visit(blockFile(dir, block));
}

/** Whether a block draws or measures the subject (see `SUBJECT_USE` and `blockUses`). */
export const blockReadsSubject = (dir: string, block: string) => blockUses(dir, block, SUBJECT_USE);

/** The blocks of a program's clips that `uses` holds for. */
async function blocksWhere(
	program: Pick<ResolvedProgram, 'clips'>,
	uses: (block: string) => Promise<boolean>
) {
	const found = new Set<string>();
	for (const block of new Set(program.clips.map((c) => c.block)))
		if (await uses(block)) found.add(block);
	return found;
}

/** The blocks of a program's clips that draw or measure the subject (see `blockReadsSubject`). */
const subjectBlocks = (dir: string, program: Pick<ResolvedProgram, 'clips'>) =>
	blocksWhere(program, (block) => blockReadsSubject(dir, block));

/**
 * The clips of a program that read the subject (their block does, or their props name it), by
 * id. Such a clip may read the footage at any of its frames, not only the one it draws: a piece
 * frozen at the clip's start (`<Subject freeze>`), the head where the clip began
 * (`clip.subject(name, 0)`).
 */
export async function subjectClips(
	dir: string,
	program: Pick<ResolvedProgram, 'clips'>
): Promise<string[]> {
	const reading = await subjectBlocks(dir, program);
	return program.clips
		.filter((c) => reading.has(c.block) || propsReadSubject(c.props))
		.map((c) => c.id);
}

/**
 * The clips of a program that may draw footage away from the frame on screen (see
 * `FOOTAGE_USE`), by id: only around them does a chunk render keep a footage's margin.
 */
export async function offsetClips(
	dir: string,
	program: Pick<ResolvedProgram, 'clips'>
): Promise<string[]> {
	const drawing = await blocksWhere(program, (block) => blockUses(dir, block, FOOTAGE_USE));
	return program.clips.filter((c) => drawing.has(c.block)).map((c) => c.id);
}

/** Whether a block of a program reads the extracted ranges themselves (see `RANGES_USE`). */
export async function readsRanges(
	dir: string,
	program: Pick<ResolvedProgram, 'clips'>
): Promise<boolean> {
	return (await blocksWhere(program, (b) => blockUses(dir, b, RANGES_USE, false))).size > 0;
}

/** What else a render draws that reads the matte: an inserts export's handles. */
type ReadsExtra = {
	/** Frames of handle around each insert (`render --export inserts --handles`). */
	handles?: number;
};

/**
 * Program frames an inserts export with `handles` draws holdouts over: each clip behind the
 * speaker, widened by its handles (as `planInserts` widens it).
 */
function holdoutWindows(program: ResolvedProgram, handles: number) {
	return program.clips
		.filter((c) => c.layer === 'behind')
		.map((c) => {
			const before = Math.max(0, Math.min(handles, c.startFrame));
			const after = Math.max(0, Math.min(handles, program.frames - (c.startFrame + c.frames)));
			return { startFrame: c.startFrame - before, frames: c.frames + before + after };
		});
}

/**
 * Source frames a program reads each matte at (see `matteReads`), by footage name: outside them
 * a render draws the same with or without the matte.
 */
export async function programReads(
	loaded: LoadedMotionProject,
	program: ResolvedProgram,
	extra: ReadsExtra = {}
): Promise<Record<string, FrameRange[]>> {
	const reading = await subjectBlocks(loaded.dir, program);
	const fps = loaded.project.fps;
	const margins = Object.fromEntries(
		Object.entries(loaded.project.footage ?? {}).map(([name, spec]) => [
			name,
			spec.margin === 'all'
				? Number.MAX_SAFE_INTEGER
				: Math.round((spec.margin ?? FOOTAGE_MARGIN_SECONDS) * fps)
		])
	);
	return matteReads(program, {
		readsSubject: (b) => reading.has(b),
		margins,
		extra: holdoutWindows(program, extra.handles ?? DEFAULT_INSERT_HANDLES)
	});
}

/** One footage with a matte: its files and its frame count and rate. */
type MattedFootage = {
	name: string;
	src: string;
	matte: string;
	frames: number;
	fps: number;
	duration: number;
};

/** The footage with a matte (with `partial`, only one with a ranges file), probed. */
async function mattedFootage(
	loaded: LoadedMotionProject,
	partial = false
): Promise<MattedFootage[]> {
	const out: MattedFootage[] = [];
	for (const [name, spec] of Object.entries(loaded.project.footage ?? {})) {
		if (!spec.matte) continue;
		const matte = path.resolve(loaded.dir, spec.matte);
		if (partial && !existsSync(rangesFileOf(matte))) continue;
		const src = path.resolve(loaded.dir, spec.src);
		const info = await probeVideo(src);
		out.push({ name, src, matte, ...info });
	}
	return out;
}

/** Throws when a matte path is a file the project reads otherwise, or another footage's matte. */
function refuseOverwrites(loaded: LoadedMotionProject) {
	const used = new Map<string, string>();
	const footage = Object.entries(loaded.project.footage ?? {});
	for (const [name, spec] of footage)
		for (const [what, file] of [
			['video', spec.src],
			['transcript', spec.transcript],
			['sound', typeof spec.audio === 'string' ? spec.audio : undefined]
		] as const)
			if (file)
				used.set(realPath(path.resolve(loaded.dir, file)), `the ${what} of footage "${name}"`);
	for (const [name, spec] of footage) {
		if (!spec.matte) continue;
		const matte = realPath(path.resolve(loaded.dir, spec.matte));
		// The matte and its ranges file are both written.
		for (const [file, how] of [
			[matte, ''],
			[rangesFileOf(matte), ' with its ranges file']
		] as const) {
			const taken = used.get(file);
			if (taken)
				throw new Error(
					`Footage "${name}": its matte ${spec.matte} would overwrite ${taken}${how}. Give the matte its own file name.`
				);
		}
		used.set(matte, `the matte of footage "${name}"`);
		used.set(rangesFileOf(matte), `the ranges file of the matte of footage "${name}"`);
	}
}

export type FootageMattePlan = MattedFootage & {
	/** Frames of the footage (its own rate) the programs read the matte at. */
	reads: FrameRange[];
	/** Frames to matte: the reads widened, out of words, joined (see `planMatteRanges`). */
	ranges: FrameRange[];
};

/**
 * What `visualfries matte <project>` mattes of each footage with a matte: the frames the program
 * reads it at, in the project's frame size, in each excerpt and in each of `formats` (frame sizes
 * `render --format` draws, with each excerpt in them too), with the handles of an inserts export
 * (`handles`, default 10 frames), widened by a margin, moved out of words and joined. A project
 * without cuts or shots (inserts mode) reads every frame.
 */
export async function projectMattePlan(
	loaded: LoadedMotionProject,
	opts: { formats?: string[] } & ReadsExtra & Pick<MattePlanOptions, 'margin' | 'gap'> = {}
): Promise<FootageMattePlan[]> {
	refuseOverwrites(loaded);
	const footage = await mattedFootage(loaded);
	const reads = await neededReads(loaded, footage, opts.formats ?? [], opts);
	return footage.map((f) => {
		const own = reads[f.name] ?? [];
		return {
			...f,
			reads: own,
			ranges: planMatteRanges(own, {
				total: f.frames,
				fps: f.fps,
				margin: opts.margin,
				gap: opts.gap,
				words: loaded.inputs.transcripts?.[f.name] ?? null
			})
		};
	});
}

/**
 * The programs `render` can draw of a project: its own, each excerpt, and each extra format
 * with each excerpt in it.
 */
function programsOf(loaded: LoadedMotionProject, formats: string[]): ResolvedProgram[] {
	const { project, inputs } = loaded;
	const out = [resolveProgram(project, inputs)];
	if (out[0].mode !== 'program') return out;
	const excerpts = (project.excerpts ?? []).map((e) => e.id);
	for (const format of [undefined, ...formats]) {
		if (format !== undefined) out.push(resolveProgram(project, inputs, { format }));
		for (const excerpt of excerpts) out.push(resolveProgram(project, inputs, { excerpt, format }));
	}
	return out;
}

/** Frames of each footage (its own rate) that `programs` read the matte at. */
async function neededReads(
	loaded: LoadedMotionProject,
	footage: MattedFootage[],
	formats: string[],
	extra: ReadsExtra
): Promise<Record<string, FrameRange[]>> {
	const found: Record<string, FrameRange[]> = {};
	for (const f of footage) found[f.name] = [];
	for (const program of programsOf(loaded, formats))
		await addReads(loaded, program, footage, found, extra);
	return mergeRanges(found);
}

async function addReads(
	loaded: LoadedMotionProject,
	program: ResolvedProgram,
	footage: MattedFootage[],
	found: Record<string, FrameRange[]>,
	extra: ReadsExtra
) {
	const reads =
		program.mode === 'program'
			? await programReads(loaded, program, extra)
			: Object.fromEntries(
					footage.map((f) => [
						f.name,
						[{ first: 0, last: Math.round((f.frames / f.fps) * loaded.project.fps) - 1 }]
					])
				);
	for (const f of footage)
		found[f.name].push(
			...toFootageFrames(reads[f.name] ?? [], loaded.project.fps, f.fps, f.frames)
		);
}

/**
 * The frames a partial matte covers (its ranges file); null: the whole footage (no ranges
 * file). Throws when the ranges file does not belong to the matte or the video present.
 */
async function coveredFrames(f: MattedFootage): Promise<FrameRange[] | null> {
	const ranges = rangesFileOf(f.matte);
	const text = await fs.readFile(ranges, 'utf8').catch(() => null);
	if (text === null) return null;
	let parsed: unknown = null;
	try {
		parsed = JSON.parse(text);
	} catch {
		// Reported below as a file this version cannot read.
	}
	const matte = existsSync(f.matte) ? await fileFingerprint(f.matte) : 'missing';
	const problem = rangesFileProblem(parsed, {
		source: { fingerprint: await fileFingerprint(f.src), frames: f.frames },
		matte: { fingerprint: matte }
	});
	if (problem)
		throw new Error(
			`Footage "${f.name}": ${path.basename(ranges)} cannot be used: ${problem}. Run visualfries matte on the project again (or delete that file if the matte covers the whole video).`
		);
	return (parsed as { ranges: [number, number][] }).ranges.map(([first, last]) => ({
		first,
		last
	}));
}

/**
 * Throws when `program` reads a partial matte (one `visualfries matte <project>` made) at a
 * frame it does not cover, where it is black: the program changed since. Mattes without a
 * ranges file cover the whole footage and pass. `format` and `handles` (an inserts export's)
 * say how the program is drawn, for the reads and for the command the error suggests.
 */
export async function assertMatteCovers(
	loaded: LoadedMotionProject,
	program: ResolvedProgram,
	opts: { format?: string } & ReadsExtra = {}
): Promise<void> {
	// Mattes without a ranges file cover every frame: nothing to probe or check.
	const footage = await mattedFootage(loaded, true);
	const partial: { f: MattedFootage; covered: FrameRange[] }[] = [];
	for (const f of footage) {
		const covered = await coveredFrames(f);
		if (covered) partial.push({ f, covered });
	}
	if (!partial.length) return;
	const found: Record<string, FrameRange[]> = {};
	for (const { f } of partial) found[f.name] = [];
	await addReads(
		loaded,
		program,
		partial.map((p) => p.f),
		found,
		opts
	);
	const problems: string[] = [];
	for (const { f, covered } of partial) {
		const missing = uncovered(mergeRanges(found)[f.name] ?? [], covered);
		if (missing.length)
			problems.push(
				`Footage "${f.name}": the program reads its matte at ${rangeSeconds(missing, f.fps)} of the footage, which the matte does not cover (it is black there: it was made for an earlier version of the program).`
			);
	}
	if (problems.length) throw new Error(`${problems.join('\n')}\n${rerunHint(loaded, opts)}`);
}

/** The command that makes the matte cover what failed. */
function rerunHint(loaded: LoadedMotionProject, opts: { format?: string } & ReadsExtra): string {
	const relative = path.relative(process.cwd(), loaded.file);
	const project = relative && !relative.startsWith('..') ? relative : loaded.file;
	const flags = [
		...(opts.format === undefined ? [] : [`--format ${opts.format}`]),
		...(opts.handles === undefined || opts.handles <= DEFAULT_INSERT_HANDLES
			? []
			: [`--handles ${opts.handles}`])
	];
	return `Run visualfries matte ${[project, ...flags].join(' ')} again: it keeps what it matted before and mattes only the new parts.`;
}

/**
 * Throws when a project without cuts or shots (inserts mode, every footage frame can be drawn)
 * has a partial matte that does not cover its whole footage.
 */
export async function assertClipsMatteCovers(loaded: LoadedMotionProject): Promise<void> {
	if (loaded.cutList.mode !== 'inserts') return;
	const partial = Object.values(loaded.project.footage ?? {}).some(
		(spec) => spec.matte && existsSync(rangesFileOf(path.resolve(loaded.dir, spec.matte)))
	);
	if (partial) await assertMatteCovers(loaded, resolveProgram(loaded.project, loaded.inputs));
}

export type ProjectMatteReport = {
	footage: string;
	matte: string;
	/** Frames of the footage, the frames the matte covers, and those matted in this run. */
	frames: number;
	covered: number;
	matted: number;
	ranges: FrameRange[];
	fps: number;
	seconds: number;
	/** Seconds a matte of every frame would take at this run's pace; null when nothing was matted. */
	fullSeconds: number | null;
	written: boolean;
};

/**
 * Frames an earlier run covered that still belong to this footage and matte (another format, an
 * earlier edit): kept, so following one error never breaks another render. Empty when there is
 * no ranges file or it does not match.
 */
async function coveredBefore(plan: FootageMattePlan): Promise<FrameRange[]> {
	if (!existsSync(plan.matte)) return [];
	return (await coveredFrames(plan).catch(() => null)) ?? [];
}

/** Whether the matte has a ranges file that does not belong to it or its video any more. */
async function staleRangesFile(plan: FootageMattePlan): Promise<boolean> {
	return coveredFrames(plan).then(
		() => false,
		() => true
	);
}

type RunOptions = Omit<RangeMatteOptions, 'output' | 'ranges' | 'cacheDir'> & {
	/** Matte what the program reads also over a full matte made before (no ranges file). */
	force?: boolean;
};

/**
 * Whether the footage's matte was made for every frame (`matte <video>`): it has no ranges file
 * and as many frames as the video, over as long a time.
 */
async function fullMatte(plan: FootageMattePlan): Promise<boolean> {
	if (!existsSync(plan.matte) || existsSync(rangesFileOf(plan.matte))) return false;
	const info = await probeVideo(plan.matte).catch(() => null);
	// As long as the video, with the two frames of slack loading a footage allows.
	const long = info && Math.abs(info.duration - plan.duration) <= 2 / plan.fps + 1e-6;
	return !!long && info.frames === plan.frames;
}

/**
 * `visualfries matte <project>`: for each footage with a `matte`, mattes only the frames the
 * program reads it at (see `projectMattePlan`), plus what an earlier run covered, into one
 * full-length matte at that path, black elsewhere, with its ranges file. Blocks matted before
 * are reused from `.visualfries/matte/<footage>/`. A footage whose matte the program never reads
 * gets a black matte when it has none, and an existing matte is left as it is. A full matte made
 * before (no ranges file, every frame) covers everything and is left alone unless `force`. `loaded` keeps
 * the hashes of the mattes it was loaded with: load the project again before drawing with it.
 */
export async function matteProject(
	loaded: LoadedMotionProject,
	opts: RunOptions & { formats?: string[] } & ReadsExtra
): Promise<ProjectMatteReport[]> {
	const plans = await projectMattePlan(loaded, { formats: opts.formats, handles: opts.handles });
	if (!plans.length)
		throw new Error(
			'No footage of this project has a "matte". Add "matte": "<name>.matte.mp4" to the footage that needs one, then run this again.'
		);
	const out: ProjectMatteReport[] = [];
	for (const plan of plans) out.push(await mattePlan(loaded, plan, opts));
	return out;
}

/** One footage of `matteProject`. */
async function mattePlan(
	loaded: LoadedMotionProject,
	plan: FootageMattePlan,
	opts: RunOptions
): Promise<ProjectMatteReport> {
	const base = { footage: plan.name, matte: plan.matte, frames: plan.frames, fps: plan.fps };
	const { force, ...run } = opts;
	if (!force && (await fullMatte(plan))) {
		opts.onProgress?.(
			`matte: footage "${plan.name}": ${plan.matte} covers every frame already; it stays as it is (--force mattes only what the program reads)`
		);
		const ranges = [{ first: 0, last: plan.frames - 1 }];
		const covered = plan.frames;
		return { ...base, covered, matted: 0, ranges, seconds: 0, fullSeconds: null, written: false };
	}
	// A matte nothing reads stays as it is, unless its ranges file no longer matches it (a new
	// recording, a run stopped half way): then it is made again, so running this recovers.
	if (!plan.ranges.length && existsSync(plan.matte) && !(await staleRangesFile(plan))) {
		opts.onProgress?.(
			`matte: footage "${plan.name}": the program reads none of it; ${plan.matte} stays as it is`
		);
		const ranges = await coveredBefore(plan);
		const covered = ranges.reduce((n, r) => n + r.last - r.first + 1, 0);
		return { ...base, covered, matted: 0, ranges, seconds: 0, fullSeconds: null, written: false };
	}
	const ranges = mergeRanges({ x: [...plan.ranges, ...(await coveredBefore(plan))] }).x ?? [];
	const count = `${ranges.length} range${ranges.length === 1 ? '' : 's'}`;
	opts.onProgress?.(
		`matte: footage "${plan.name}": ${count} (${rangeSeconds(ranges, plan.fps) || 'none'})`
	);
	const r = await createRangeMatte(plan.src, {
		...run,
		output: plan.matte,
		ranges,
		cacheDir: path.join(loaded.dir, '.visualfries', 'matte', plan.name)
	});
	return {
		...base,
		covered: r.covered,
		matted: r.matted,
		ranges: r.ranges,
		seconds: r.seconds,
		fullSeconds: r.matted ? (r.seconds / r.matted) * r.frames : null,
		written: r.written
	};
}

const duration = (s: number) => (s < 90 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);

/** What `matteProject` did, one line per footage for the terminal. */
export function matteReportLines(reports: ProjectMatteReport[]): string[] {
	return reports.map((r) => {
		const share = r.frames ? Math.round((r.covered / r.frames) * 100) : 0;
		const head = `${r.footage}: ${r.covered} of ${r.frames} frames covered (${share} %), ${r.matted} matted now in ${duration(r.seconds)}`;
		const full =
			r.fullSeconds === null
				? ''
				: `; every frame would take about ${duration(r.fullSeconds)} at this pace`;
		const file = r.written ? `. Wrote ${r.matte}` : `. ${r.matte} is up to date`;
		return head + full + file;
	});
}

/**
 * `--ranges` of `visualfries matte <video>`: seconds as `from-to` pairs separated by commas
 * ("12.5-20,31-40.2"), as sorted, joined frame ranges of a video at `fps` with `total` frames.
 */
export function parseRangesFlag(text: string, fps: number, total: number): FrameRange[] {
	const ranges = text.split(',').map((part) => {
		const m = /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$/.exec(part);
		if (!m || Number(m[2]) <= Number(m[1]))
			throw new Error(
				`--ranges takes seconds as from-to pairs, e.g. 12.5-20,31-40; got "${part}".`
			);
		return {
			first: Math.max(0, Math.floor(Number(m[1]) * fps)),
			last: Math.min(total - 1, Math.ceil(Number(m[2]) * fps) - 1)
		};
	});
	return mergeRanges({ x: ranges.filter((r) => r.last >= r.first) }).x ?? [];
}
