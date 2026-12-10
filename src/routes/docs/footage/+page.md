---
title: Footage, mattes and speaker depth
description: Draw the source video inside a motion block, cut the speaker out with a matte, and put type, light or a copy of the speaker between the room and the speaker. Frame-accurate, cached, with the clip's sound.
updated: 2026-10-02
---

A motion project can declare **footage**: a video the blocks draw frame by frame, usually the talking head the transcript belongs to. With a **matte** (a greyscale video of the same footage, white = subject) a block can also draw the subject alone, so anything placed between the two layers ends up **behind the speaker**.

The [speaker-depth demo](https://github.com/ContentFries/visualfries/tree/main/static/demo/speaker-depth) uses this for type that slams in behind the head, a grey delayed copy of the speaker and a rim light that follows the speaker's outline.

## Declare footage

```json
{
	"size": [1080, 1920],
	"fps": 30,
	"transcript": "talk.transcript.json",
	"footage": {
		"talk": { "src": "talk.mp4", "matte": "talk.matte.mp4", "start": 0 }
	},
	"clips": [
		{ "id": "depth", "block": "blocks/Depth.svelte", "from": 0, "until": 17, "audio": "talk" }
	]
}
```

| Field    | Meaning                                                                                    |
| -------- | ------------------------------------------------------------------------------------------ |
| `src`    | The video, relative to the project file, or an `https://` URL.                             |
| `matte`  | Optional greyscale video of the same footage; white = subject. A file or a URL.            |
| `start`  | Program seconds at which the footage's first frame plays. Default `0`.                     |
| `margin` | Seconds extracted before and after the clips. Default `2`; raise it for a larger `offset`. |

A clip's **`audio`** names a footage whose sound is muxed into the rendered clip, cut to the clip's program range.

## Draw it in a block

```svelte
<script>
	import { Footage, useClip } from 'visualfries/motion';
	const clip = useClip();
</script>

<Footage name="talk" layer="plate" class="fill" />
<h1 class="behind" style:opacity={clip.p('ai')}>AI</h1>
<Footage name="talk" layer="subject" class="fill" />
<Footage name="talk" layer="subject" offset={-0.4} class="ghost" />
```

`<Footage>` is an `<img>` that shows the footage frame playing at the current program frame. Size and place it with CSS, wrap it in elements for transforms, filters and masks.

| Prop             | Meaning                                                                                                                                                                                   |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`           | Footage name from the project.                                                                                                                                                            |
| `layer`          | `plate`: the original picture. `subject`: only the subject (needs a matte).                                                                                                               |
| `offset`         | Seconds; negative shows an earlier frame (a delayed echo). Before the footage starts and after it ends the nearest frame holds; an offset larger than the footage's `margin` is an error. |
| `class`, `style` | Passed to the `<img>`.                                                                                                                                                                    |

`clip.footage.talk` has the footage's `width` and `height` for layout. Frames are loaded before each frame is captured, so stills, checks and renders are frame-accurate in any order.

The first command that needs frames extracts the range the clips use (plus two seconds on each side) into `.visualfries/footage/` next to the project, as JPEG plates and, with a matte, grey PNG masks (a PNG cut-out is made from plate and mask the first time a frame shows the speaker cut out), and reuses them until the video, matte, frame rate or range changes. Add `.visualfries/` to `.gitignore`.

## Footage from a URL

A render machine does not need the whole recording. With `src` (and `matte`) as a URL, ffmpeg reads byte ranges, and a program render extracts only the frames its uncached chunks read: one minute of a 20-minute, 900 MB talk downloads about 60 MB.

Finding a video's frame count reads every packet of it, which over HTTP is the whole file. So make the probe where the video is a file and send it with the project:

```bash
npx visualfries probe talk.vf.json --write   # writes talk.probe.json
```

A project whose footage is a URL takes the probe from `<project>.probe.json` (by footage name) and never probes the URL. Without it the URL is probed once and kept in `.visualfries/probe/`.

The query of a URL (a signature) is in no hash or cache key, so a link signed again finds the same chunks and frames; changed footage needs a new path. Give the footage `"audio": "talk.wav"` (a file) or `"audio": false` so the sound mix does not read the URL. Seeking needs an MP4 or MOV with a constant frame rate; other files are decoded from their start.

## Follow the subject

The matte also says where the speaker is. VisualFries measures the subject's box and the top of the head in every extracted frame, so a block can place things relative to the person instead of hard-coded pixels:

```svelte
<script>
	import { useClip } from 'visualfries/motion';
	const clip = useClip();
	// Fractions of the footage frame; convert with the size you draw the footage at.
	const head = $derived(clip.subject('talk'));
</script>

{#if head}
	<h1 style:left="{head.headX * 1080}px" style:top="{head.headY * 1166 + 120}px">BEHIND</h1>
{/if}
```

`clip.subject(name, frame, smooth)` returns `{ x, y, width, height, headX, headY }`, averaged over `smooth` seconds (default 0.15) so text that follows the person does not jitter. Use it for type behind the head, captions that avoid the face, a punch-in on the speaker, or a 9:16 crop that follows them.

## Make a matte

```bash
npx visualfries matte talk.mp4 --output talk.matte.mp4
FAL_KEY=… npx visualfries matte talk.mp4 --output talk.matte.mp4 --provider fal
npx visualfries matte talk.mp4 --output talk.matte.mp4 --command "rvm --in {input} --out {output}"
```

[`visualfries matte`](/docs/cli#matte) does the bookkeeping every segmentation model needs: it splits the video into pieces the model accepts, checks each mask's frame count, scales and joins the masks, and verifies the result is frame-exact. Who segments is a **provider**: RobustVideoMatting locally on the CPU by default (no key), BiRefNet v2 on fal.ai with `--provider fal` (paid; model `Matting` keeps hair and microphones; a 17-second 1000×1080 clip takes one to three minutes), or any local tool through `--command`. The input must have a constant frame rate; convert a variable-frame-rate recording first.

A provider is a small object, so another API or model plugs in without touching the rest:

```ts
import { createSubjectMatte, type MatteProvider } from 'visualfries/motion/matte';

const myModel: MatteProvider = {
	name: 'my segmenter',
	maxFrames: 900, // longest piece it accepts
	parallel: 2, // pieces at once
	output: 'luma', // or 'alpha' for a video with transparency
	async segment({ input, output, frames, fps, width, height }) {
		// read the piece at `input`, write its mask video to `output`
	}
};

await createSubjectMatte('talk.mp4', { output: 'talk.matte.mp4', provider: myModel });
```

A matte made anywhere else works too, as long as it has the same size, frame rate and frame count as the video.

In a [program](/docs/programs#mattes-for-a-program), `npx visualfries matte project.vf.json` mattes only the frames the program reads (shots and clips behind or cut out of the speaker, framing that follows the head) and leaves the rest black, which turns hours into minutes on a long talk. Run it again after edits; `check` and `render` say when it is needed.

## Speaker depth without writing a block

The built-in block `@visualfries/speaker-depth` does the whole edit from JSON: the room falls away, words slam in behind the head on cues, an optional grey echo of the speaker, a mood change and captions on top. Words are placed under the top of the head automatically, from the matte.

```json
{
	"id": "reel",
	"block": "@visualfries/speaker-depth",
	"from": 0,
	"until": 17,
	"audio": "talk",
	"words": { "captions": "clip" },
	"cues": { "ai": "AI", "huge": "huge", "far": "far from", "replace": "replace it" },
	"props": {
		"words": [
			{ "text": "AI", "at": "ai", "style": "accent", "hit": true },
			{ "text": "HUGE", "at": "huge", "style": "accent", "hit": true },
			{ "text": "FAR", "at": "far", "style": "echo" },
			{ "text": "REPLACE", "at": "replace", "style": "strike" }
		],
		"ghost": { "at": "ai+1", "until": "huge", "label": "no AI", "labelOwn": "with AI" },
		"cold": { "at": "far", "until": "replace" },
		"captions": { "preset": "bold" }
	}
}
```

| Prop                                                     | Meaning                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `words`                                                  | `{ text, at, until?, style?, enter?, size?, y?, hit? }`. `style`: `solid`, `accent`, `outline`, `echo` (three receding copies), `strike`. `enter`: `slam`, `left`, `right`, `rise`. `y` (0–1) overrides the automatic height. `hit` adds a flash, a shake and a punch-in on the face. |
| `intro`                                                  | Moment the room falls away (default `start`); `false` keeps the room.                                                                                                                                                                                                                 |
| `ghost`                                                  | `{ at, until, label?, labelOwn? }`: a grey copy of the speaker, 0.4 s behind, beside them.                                                                                                                                                                                            |
| `cold`                                                   | `{ at, until }`: the mood turns blue.                                                                                                                                                                                                                                                 |
| `captions`                                               | [Captions](/docs/captions) props plus `words` (the selection name, default `captions`); `false` for none.                                                                                                                                                                             |
| `footage`, `accent`, `alt`, `cool`, `font`, `background` | Which footage (default: the only one) and the colours and font.                                                                                                                                                                                                                       |

The demo project `static/demo/speaker-depth/template.vf.json` is the full 17-second edit in about 40 lines of JSON.

## Take a part of the speaker

A region of the speaker (above a forehead line, inside a path) can be its own layer that flies away, and the speaker is then left with a hole that shows the background: add `"clean": true` to the footage (a plate with the speaker removed, built once and cached) and use the built-in `"block": "@visualfries/subject"` with a `region` and placement keys, or `<Subject>` in a block. Needs a program (`cuts` or `shots`). Full guide: `docs/MOTION.md`, "Subject layers".

```json
{
	"id": "lid",
	"block": "@visualfries/subject",
	"from": "blew my lid",
	"until": "end",
	"props": { "region": { "above": 0.3 }, "rim": { "opening": 0.2 } },
	"keys": [
		{ "at": 0, "x": 0, "y": 0, "rotation": 0 },
		{ "at": 0.9, "x": -500, "y": -1500, "rotation": -700, "ease": "power1.in" }
	]
}
```

## Speaker depth, step by step

1. **Pick a stretch without cutaways.** A matte of a screen recording or B-roll is meaningless.
2. **Crop wider than 9:16** (e.g. 1000×1080 from 1920×1080) so the shoulders touch the left and right edges: the cut-out then never shows a hard edge, and placing the footage at the bottom of a 1080×1920 frame leaves room above the head.
3. **Make the matte** with `visualfries matte`.
4. **Name beats after words** in `cues` and animate on them (`useTimeline` with `at('huge')`).
5. **Overlap the head.** Type placed above the head reads as an ordinary title; let the head cover part of each word. Long words read across the head (`NA…CH`), two-letter words need very large type.
6. **Check stills at every cue** (`visualfries still`), then render.

## Rules

- The subject layer is only as good as the matte: hands moving fast, hair against a busy background and a microphone in front of the face are the usual problems. Look at a still at every cue.
- Draw footage only through `<Footage>`, `<Subject>` or `clip.picture()`. A `<video>` element plays on wall-clock time and gives different frames per render.
- Filters on the subject (`drop-shadow`, `blur`) follow the matte's outline; that is how the rim light in the demo works.
