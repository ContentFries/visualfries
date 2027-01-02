/**
 * Frames as the encoder stores them: 4:2:0 YUV (I420), BT.709, limited range. A page that
 * converts its own pixels hands over 1.5 bytes a pixel instead of 4 (`--capture yuv`).
 *
 * The weights are BT.709's, scaled to limited range and to 16 fraction bits; each row of them adds
 * up exactly, so a grey has no colour and white is 235.
 */
/** How a page posts its pixels: as they are on the canvas, or as the encoder stores them. */
export type PixelFormat = 'rgba' | 'i420';
/** The bytes of one posted frame. I420 shares a colour between 2×2 pixels: both sides are even. */
export declare function frameBytes(format: PixelFormat, [w, h]: [number, number]): number;
/**
 * Writes `rgba` (`w`×`h`, both even) to `out` as I420: all luma, then U, then V. A chroma sample is
 * the mean of its four pixels. Alpha is ignored, as ffmpeg ignores it on the way to yuv420p.
 */
export declare function rgbaToI420(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, out: Uint8Array): void;
