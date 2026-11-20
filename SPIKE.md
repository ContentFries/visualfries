# Spike: a VisualFries program playing in real time in the browser

Question: can the ContentFries 3 live preview play a motion program in an ordinary browser on the
client, using the same Svelte blocks as the render? Answer: **yes**. CF053 part 1 (1523 frames,
25 fps, 1920×1080, 6 clips, a behind shot, a punch-in) plays at **24.9 fps** in headless Chromium
with **no GPU** (SwiftShader software raster). The deterministic render is unchanged.

## What works

- **The real scene.** `createProgramScene` builds the same sides, shot layouts, looks, behind layer
  and clips as `render`/`still`. Only the footage pictures are swapped: proxy `<video>` →
  `<canvas>` instead of extracted JPEG/PNG `<img>`.
- **Footage.** One packed H.264 proxy per talking source: picture and matte side by side at
  1920×540, GOP 12. The matte cannot be a frame off its picture. WebGL computes picture × matte
  for the subject, a 2D canvas draws the plate. Montage sources use a plain plate proxy. The proxies
  for CF053 are 7.3 MB talk and 4.6 MB montage.
- **Looks without SVG filters.** `dim`/`blur`/`edge` go into the painters, which cost nothing on
  the main thread. Plate: a 2D `filter` plus a downscaled draw for blur. Subject: a shader with
  `edge = alpha³`. This fix took the behind shot from 13 fps to 23 fps.
- **Clock.** The clock runs on `performance.now()` and is pulled back to the program audio
  (`<audio>`) when it drifts more than 40 ms. Videos follow it through `playbackRate` 0.9–1.1 and
  are hard-reseeked only when off by more than 250 ms. Before a cut, the next source's video is
  seeked 25 frames ahead.
- **Seek** works anywhere and resolves when the picture shows the frame.
- **Render path untouched.** `visualfries still` from this branch and from `main` gives
  byte-identical PNGs at all 5 test moments.

## Numbers (netcup, Chromium 149 headless, SwiftShader, 1280 px wide)

Full play-through, 61.1 s wall for 60.9 s of program: **1520/1523 frames drawn, 4 skipped,
24.9 fps.** rAF p50 16.7 ms and p95 16.8 ms. 6 rAF gaps over 50 ms, 4 long tasks totalling
294 ms. Main-thread seek+draw per frame: p50 0.4 ms, p95 0.7 ms, max 5.2 ms.

| Section | fps | skipped | work p95 / max ms |
| --- | --- | --- | --- |
| mont-cam (full), 0–18.2 s | 25.1 | 0 | 0.3 / 0.6 |
| ProofWall over giganti, 18.2–27.3 s | 24.9 | 1 | 0.8 / 5.2 |
| preco (full) | 25.0 | 0 | 0.5 / 1.3 |
| **SideWords behind veta-b, 29.5–30.8 s** | **22.6** | **3** | 1.5 / 1.7 |
| mironet-cam punch (morph) | 25.0 | 0 | 0.5 / 0.9 |
| ShotCam / skusil / Ring / Term / Pivo | 24.8–25.1 | 0 | ≤ 0.8 / 1.5 |

Before the looks moved out of SVG filters, the behind shot ran at 13.2 fps (15 skipped) and the
punch at 23.5 fps (5 skipped).

**A/V over 60 s.** 1516 rVFC samples of `mediaTime` of the presented video frame minus the clock:
mean −18.5 ms, p95 |48| ms, max |65| ms, 0 resyncs, 1 stall, 1 audio re-anchor. In 0–25 s it
sits at +10…+15 ms. From the behind shot at about 30 s it sits at −41 ms (one frame late) and
stays there to the end without growing. Clock minus `audio.currentTime` is a flat +32 ms over 231
samples. Together, the video is about 47 ms ahead of the sound early on and 9 ms behind it later.
That is at the edge of lip-sync tolerance (+45/−125 ms), and it does not drift.

**Seek latency** (12 seeks, until the frame is on screen): 48–98 ms, median about 65 ms. Page load
to first frame: 314 ms.

**Stills vs `visualfries still`** (1280×720) at 5 moments; `spike/realtime/compare.sh` makes
`side-by-side.jpg`:

| t | SSIM live/still | PSNR | SSIM final/still |
| --- | --- | --- | --- |
| 2 s (talk + caption) | 0.976 | 37.3 | 0.968 |
| 22 s (ProofWall) | 0.961 | 26.1 | 0.977 |
| 30.4 s (behind) | 0.914 | 32.3 | 0.974 |
| 38.5 s (Ring) | 0.950 | 24.7 | 0.976 |
| 52 s (Pivo) | 0.991 | 32.3 | 0.986 |

By eye the scenes match. Differences:
- At 30.4 s the 960-px proxy plate and the downsample blur are softer and darker in tone than the
  SVG blur.
- At 38.5 s the chip layout is a few pixels off mid-animation (not yet explained).
- The final film is an older render (v4), so it differs from `still` at 2 s, where "tohto" is
  sharp in the final film and blurred in `still`.

## Changes, file by file (branch `spike/realtime-player`, all additive)

- `src/lib/motion/program-stage.ts`:
  - New `FootagePictures` interface: `create(layer, side, backdrop)` and
    `show(el, source, frames, frame, layer, look)`, plus `live`.
  - `createProgramScene(…, pictures = EXTRACTED)`. The default is the old `<img>` path, so render
    output stays identical.
  - When `pictures.live`, the scene passes the look (`dim`, `blur`, `edge`, `motionBlur`) to
    `show` instead of setting `filter: url(#…)`.
- `src/lib/motion/node.ts`: `bundleMotionProject(…, { live: true })` adds
  `window.__vfLive = { createProgramPlayer, blocks, animatable }` to the bundle.
- `src/lib/motion/live-footage.ts` (new): proxy videos, one per side and source, kept on the clock.
  It contains the 2D plate painter, the WebGL matte painter, preroll, `settled()`, and drift
  stats.
- `src/lib/motion/live-player.ts` (new): `createProgramPlayer`, which provides the stage scaled to
  the host, the rAF loop, the clock, audio master, lookahead, seek and `onFrame`.
- `spike/realtime/`:
  - `make-proxies.sh`: builds the proxies.
  - `build.mjs`: builds the bundle, `data.json` and the page.
  - `serve.mjs`: static server bound to 127.0.0.1, with Range support and a `/@fs` allow-list.
  - `page.html`: the demo.
  - `measure.mjs`: the Playwright measurement.
  - `behind.mjs`: the filter-cost experiment.
  - `compare.sh`: the stills comparison.

Run: `pnpm run package` (the build loads from `dist`, and `dist` is not committed on this branch).
Then `node spike/realtime/build.mjs <project.json> <site> <proxy-dir>`,
`node spike/realtime/serve.mjs <site> 4877`, and
`node spike/realtime/measure.mjs http://127.0.0.1:4877/ <out> --at 2,22,30.4,38.5,52`.

## What blocks or is missing

1. **SVG filters are the cost.** In software raster each `url(#…)` filter on a 1920×1080 layer costs
   several ms. Experiment over the behind shot (33 frames):

   | Setup | Frames |
   | --- | --- |
   | Both filters | 11–15 |
   | Plate filter off | 25–30 |
   | Subject filter off | 28–29 |
   | Both off | 33 |
   | CSS `blur()` instead | 22 |
   | Moved into the painters | 32–33 |

   Any block that uses SVG/CSS filters on large areas will drop frames the same way. Blocks should
   get a "live" variant, or the filters should move to canvas/WebGL. On a real GPU this matters far
   less, and all these numbers are pessimistic.
2. **Motion blur on morph and punch** is left out live (the streak filter is skipped). It needs a
   shader.
3. **Sound** comes from the finished render's audio track. A live editor needs a WebAudio mix of
   source sound, music and SFX on the same clock.
4. **Extraction is still needed for subject boxes.** For CF053 this is 1.7 GB of `.visualfries`
   cache and 36 s, but the player uses only `boxes`. The server should ship a boxes JSON (a few KB)
   with the proxies.
5. **The A/V step at the behind shot.** Sync measures `video.currentTime`, while the true value is
   rVFC `mediaTime`. Syncing on `mediaTime` should remove the −41 ms step.
6. Not ported live:
   - holds (frozen footage frames)
   - `<Subject hole>`
   - the `<Footage>` block component
   - transitions with two different sources on the same side (needs a second video; one video per
     side and source today)

   CF053 part 1 uses none of these.
7. Each live picture is its own canvas: 2D for plate and backdrop, WebGL for subject. That is 3
   contexts per side, which is fine for 2 sides, but one shared WebGL compositor would scale better.

## Recommended API

The spike has `createProgramPlayer(host, segment, blocks, animatable, { footage, proxySize, audio,
fonts })`. Not built yet: accepting a program directly, `boxes`, and `update`.

```ts
const player = await createProgramPlayer(host, program /* or a StageSegment */, blocks, {
	footage: { talk: { url, packed: true }, mont: { url, packed: false } }, // server-made proxies
	boxes,          // subject boxes per source frame, from the server (replaces extraction)
	audio,          // program mix URL now; a WebAudio graph later
	fonts
});
player.play(); player.pause();
await player.seek(t);            // resolves when the frame is on screen (≈65 ms)
player.onFrame(({ frame, time, work, skipped }) => …);
player.update(nextProgram);      // for MCP edits: re-resolve, remount only the clips that changed
player.stats; player.destroy();
```

The server keeps rendering the final film with the existing deterministic path. For each source,
the preview needs only proxies (packed picture|matte), a boxes JSON and the block bundle.
HTML-in-Canvas is needed only to capture the preview, not to play it.
