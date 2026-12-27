/**
 * How the colours of a footage video become the colours a page draws. A page is standard dynamic
 * range: its JPEG plates are read with the BT.601 matrix and its H.264 proxies with the one they
 * are tagged with, so every conversion here names its matrix. HDR footage (what iPhones record)
 * is tone mapped to BT.709 with a lookup table, which every ffmpeg build can apply.
 */
/** The colour tags of a video stream as ffprobe names them; left out when it has none. */
export type SourceColour = {
    transfer?: string;
    matrix?: string;
};
/** What of a probed video decides its colours. Probes made by older versions have no `colour`. */
export type ColouredVideo = {
    width: number;
    height: number;
    colour?: SourceColour;
};
export type HdrTransfer = 'arib-std-b67' | 'smpte2084';
/** The HDR curve of a video (HLG or PQ); null for standard dynamic range. */
export declare function hdrTransfer(video: ColouredVideo): HdrTransfer | null;
/** The colour tags of an ffprobe stream. */
export declare function sourceColour(stream: {
    color_transfer?: string;
    color_space?: string;
}): SourceColour;
type Rgb = [number, number, number];
/**
 * The BT.709 picture of an HDR colour, all values 0–1. The curves are the known shapes (the HLG
 * system gamma, an extended Reinhard shoulder for PQ) with their numbers fitted to a colour chart
 * converted by macOS, so a phone's video looks here as it does when the phone or a Mac shares it
 * in standard range: within about 1 % on average.
 */
export declare function hdrToSdr(transfer: HdrTransfer, signal: Rgb): Rgb;
/** `hdrToSdr` as a .cube table (red changes fastest). */
export declare function hdrCube(transfer: HdrTransfer, size?: number): string;
/**
 * The lookup table a video needs, written into `dir` once and kept there; null for a video in
 * standard range.
 */
export declare function hdrTable(dir: string, video: ColouredVideo): Promise<string | null>;
/**
 * Filters that turn decoded frames into what a JPEG plate holds: full range BT.601, the only
 * reading a JPEG has. Without them ffmpeg keeps the video's own BT.709 values and every plate
 * shows shifted colours (greens and skin tones most). `table`: see `hdrTable`.
 */
export declare function plateColours(video: ColouredVideo, table: string | null): string;
/**
 * Filters that scale frames to a proxy's `width`×`height` (limited range YUV) with the colours a
 * page shows. The video's own matrix is kept with its tags; HDR becomes BT.709; an untagged HD
 * video is tagged, as a page would read its small proxy as BT.601.
 */
export declare function proxyColours(video: ColouredVideo, table: string | null, [width, height]: [number, number]): string;
export {};
