/**
 * Frames as the encoder stores them: 4:2:0 YUV (I420), BT.709, limited range. A page that
 * converts its own pixels hands over 1.5 bytes a pixel instead of 4 (`--capture yuv`).
 *
 * The weights are BT.709's, scaled to limited range and to 16 fraction bits; each row of them adds
 * up exactly, so a grey has no colour and white is 235.
 */
/** The bytes of one posted frame. I420 shares a colour between 2×2 pixels: both sides are even. */
export function frameBytes(format, [w, h]) {
    if (format === 'rgba')
        return w * h * 4;
    if (w % 2 || h % 2)
        throw new Error(`yuv capture needs even dimensions, got ${w}x${h}.`);
    return w * h * 1.5;
}
/** 16.5: black is 16, and the half rounds. */
const LUMA_ZERO = 16.5 * 65536;
/** 128.5, for a sum of four pixels. */
const CHROMA_ZERO = 128.5 * 65536 * 4;
/**
 * Writes `rgba` (`w`×`h`, both even) to `out` as I420: all luma, then U, then V. A chroma sample is
 * the mean of its four pixels. Alpha is ignored, as ffmpeg ignores it on the way to yuv420p.
 */
export function rgbaToI420(rgba, w, h, out) {
    const chroma = w >> 1;
    const row = w * 4;
    let u = w * h;
    let v = u + chroma * (h >> 1);
    for (let y = 0; y < h; y += 2) {
        let top = y * row;
        let bottom = top + row;
        let a = y * w;
        let b = a + w;
        for (let x = 0; x < chroma; x++) {
            let r = rgba[top];
            let g = rgba[top + 1];
            let l = rgba[top + 2];
            let red = r;
            let green = g;
            let blue = l;
            out[a++] = (11966 * r + 40254 * g + 4064 * l + LUMA_ZERO) >> 16;
            r = rgba[top + 4];
            g = rgba[top + 5];
            l = rgba[top + 6];
            red += r;
            green += g;
            blue += l;
            out[a++] = (11966 * r + 40254 * g + 4064 * l + LUMA_ZERO) >> 16;
            r = rgba[bottom];
            g = rgba[bottom + 1];
            l = rgba[bottom + 2];
            red += r;
            green += g;
            blue += l;
            out[b++] = (11966 * r + 40254 * g + 4064 * l + LUMA_ZERO) >> 16;
            r = rgba[bottom + 4];
            g = rgba[bottom + 5];
            l = rgba[bottom + 6];
            out[b++] = (11966 * r + 40254 * g + 4064 * l + LUMA_ZERO) >> 16;
            red += r;
            green += g;
            blue += l;
            out[u++] = (-6596 * red - 22188 * green + 28784 * blue + CHROMA_ZERO) >> 18;
            out[v++] = (28784 * red - 26145 * green - 2639 * blue + CHROMA_ZERO) >> 18;
            top += 8;
            bottom += 8;
        }
    }
}
