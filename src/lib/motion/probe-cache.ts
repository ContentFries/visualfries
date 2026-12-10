import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { VideoInfo } from './node.js';
import { isUrl, sourceId } from './source.js';

/**
 * What a render needs to know of a footage video before it reads a frame. Finding it out reads
 * every packet of the video (the frame count and whether the rate is constant), which over
 * HTTP is the whole download: it is done once per source and kept in `.visualfries/probe/`, and a
 * project can ship it for its URL sources (see `probeFileOf`).
 */
export type SourceProbe = VideoInfo & {
	/** Seconds of the first sound track; null without one. */
	sound: number | null;
};

/** The probes a project ships, by footage name. */
export type ShippedProbes = Record<string, { src?: SourceProbe; matte?: SourceProbe }>;

/** Raise it when a probe measures something else: every cached probe is then made again. */
const VERSION = 1;

/**
 * The file of probes a project ships beside it: `talk.vf.json` → `talk.probe.json`. A footage
 * whose `src` or `matte` is a URL takes its probe from there and the URL is never probed. Made
 * where the video is a file (`visualfries probe <project> --write`) and sent with the project.
 */
export const probeFileOf = (project: string) =>
	project.replace(/(\.vf)?\.json$/i, '') + '.probe.json';

/** The probes shipped with a project file; none without the file. */
export const readShippedProbes = (project: string): Promise<ShippedProbes> =>
	fs.readFile(probeFileOf(project), 'utf8').then(JSON.parse, () => ({}));

/** Where a resolved path or URL is read: a URL as it is, a file against the project folder. */
export const sourcePath = (dir: string, source: string) =>
	isUrl(source) ? source : path.resolve(dir, source);

/**
 * The probe of `source` (a file or a URL), from the project's cache or made by `probe` and
 * kept. A file is the same while its path, size and time are; a URL while it is (its query
 * aside).
 */
export async function cachedProbe(
	dir: string,
	source: string,
	probe: (source: string) => Promise<SourceProbe>
): Promise<SourceProbe> {
	let id: unknown[] = [sourceId(source)];
	if (!isUrl(source)) {
		const st = await fs.stat(source);
		id = [path.relative(dir, source), st.size, st.mtimeMs];
	}
	const key = createHash('sha1')
		.update(JSON.stringify([VERSION, ...id]))
		.digest('hex')
		.slice(0, 16);
	const file = path.join(dir, '.visualfries', 'probe', `${key}.json`);
	const cached = await fs
		.readFile(file, 'utf8')
		.then(JSON.parse)
		.catch(() => null); // no file, or one cut short: probe again
	if (cached) return cached;
	const found = await probe(source);
	// A cache that cannot be written (read-only, shared) costs the next run a probe.
	const tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
	await fs
		.mkdir(path.dirname(file), { recursive: true })
		.then(() => fs.writeFile(tmp, JSON.stringify(found)))
		.then(() => fs.rename(tmp, file))
		.catch(() => fs.rm(tmp, { force: true }).catch(() => {}));
	return found;
}
