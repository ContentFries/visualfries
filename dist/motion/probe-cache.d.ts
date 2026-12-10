import type { VideoInfo } from './node.js';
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
export type ShippedProbes = Record<string, {
    src?: SourceProbe;
    matte?: SourceProbe;
}>;
/**
 * The file of probes a project ships beside it: `talk.vf.json` → `talk.probe.json`. A footage
 * whose `src` or `matte` is a URL takes its probe from there and the URL is never probed. Made
 * where the video is a file (`visualfries probe <project> --write`) and sent with the project.
 */
export declare const probeFileOf: (project: string) => string;
/** The probes shipped with a project file; none without the file. */
export declare const readShippedProbes: (project: string) => Promise<ShippedProbes>;
/** Where a resolved path or URL is read: a URL as it is, a file against the project folder. */
export declare const sourcePath: (dir: string, source: string) => string;
/**
 * The probe of `source` (a file or a URL), from the project's cache or made by `probe` and
 * kept. A file is the same while its path, size and time are; a URL while it is (its query
 * aside).
 */
export declare function cachedProbe(dir: string, source: string, probe: (source: string) => Promise<SourceProbe>): Promise<SourceProbe>;
