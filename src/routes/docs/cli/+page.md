---
title: 'CLI: program, check, still, render'
description: Reference for the VisualFries motion CLI. Resolve a whole program with program and transcript cues with clips, test every block or segment in seconds with check, review moments as a contact sheet with still, render a program as one video or its clips as inserts with render, and make mattes and beat grids.
updated: 2026-10-22
---

Four commands cover the life of a motion project: see where things land (`clips`, or `program` for a [program](/docs/programs)), check that blocks behave, look at moments, render. They accept `--transcript <file>` to work against a new voiceover; in a program, point `footage.<name>.transcript` at the new take's transcript instead.

## program

```bash
npx visualfries program reel.vf.json [--format <WxH>] [--excerpt <id>] [--json]
```

For a project with `cuts` or `shots`. Resolves the whole program (cuts, program words, shots, clips, transitions, audio pieces and segments), measures every audio edit point on the sound and saves the result as `.visualfries/program/<format>.json`. Prints one line per cut, shot, clip, transition, music item and segment, then every warning and error; exits with code 1 on errors. `--format` resolves another frame size of the same project; `--excerpt <id>` resolves the whole program and slices one of its `excerpts` (a teaser, see [Programs](/docs/programs)), saved as `.visualfries/program/<id>.<format>.json`; `--json` prints the whole resolved program, including its `events`. See [Programs](/docs/programs).

## clips

```bash
npx visualfries clips project.vf.json [--clip <id>] [--json]
```

Resolves every clip and cue against the transcript and prints program times, frames, cues with their words, bound words and every warning or error. Exits with code 1 when a clip has errors.

## check

```bash
npx visualfries check project.vf.json [--clip <id>]... [--determinism] [--export inserts] [--json]
npx visualfries check program.vf.json --format 1080x1920   # a program in another frame size
```

With music beats in the project, it first prints each music item's bar grid (bar, start, BPM, energy, first beats): a BPM column at twice the tempo you hear calls for `"tempo": "half"` on the music item. Then it mounts every block and runs it at every fifth frame and around each cue, without rendering video. Finds resolution errors, runtime errors (unknown cues, bad eases, `map()` going back in time) and CSS animations on wall-clock time. `--determinism` also captures about a dozen sampled frames forward and backward and fails when they differ. An unknown `--clip` id is an error. The 16 clips of the CF004 example check in about six seconds.

In a program, `check` first lists the program's warnings and errors, mixes the sound and prints its loudness, then checks every segment (a range between hard cuts) with every clip on screen in it; `--determinism` compares each segment forward, backward, scrambled and against a page holding the whole program. With a matte, it warns where a shot cuts the speaker's head and where a clip's text covers the face for half a second or more (the clip, its first time, the share of the face and the side of the frame clear of the head), where the speaker covers more than half of a text placed behind them, and where captions that start inside a shot move are drawn over the moving panel or the face until it lands (with the time the move ends); see [Shots and transitions](/docs/shots-and-transitions). It also warns where a clip's content does not fit the frame: a quarter or more of what reaches into the frame cut by its edge for a second, or an opaque full-frame card whose content is laid out like a frame of the other orientation (the bottom of a portrait frame or the right of a landscape one stays empty), the sign of a block laid out in fixed pixels for another size. Scrims, full-bleed pictures and short lists are not judged; tickers and other content that bleeds off the frame on purpose can warn. `--format WxH` checks the program in that frame size, as `render --format` draws it, and adds text outside that format's safe zone (the `--safe-*` insets). Every warning is a hint: look at a still at the time it names and decide; nothing moves on its own. `--export inserts` adds, as notes, every place where inserts would rely on the program render (cut and shot transitions, reframing shots, clips with audio).

## still

```bash
npx visualfries still project.vf.json --clip <id> [--at <moment>]... [--columns <n>] --output sheet.png
npx visualfries still program.vf.json [--clip <id>] [--at <moment>]... [--columns <n>] [--format <WxH>] --output sheet.png   # a program
```

Without `--at` it renders frame 0, frame 10, each cue plus 0.6 s and the last frame as one labelled contact sheet. With one `--at` it writes a single frame. Moments use the [clip moment grammar](/docs/clip-api): `extra`, `extra.end+0.3`, `2.5s`, `f120`, `mid`, `end`. In a program, `still` draws the whole program (footage and every clip on screen), `--clip` is optional and `--at` takes program moments (`2.5s`, `f120`, `end`); with `--clip`, the moments are that clip's. `--format WxH` draws the program in another frame size, as `render --format` does.

## render

```bash
npx visualfries render project.vf.json --output out/ [--clip <id>]... [--jobs <n>] [--keep-frames]
```

Renders clips to `out/<id>.mp4`, or `out/<id>.mov` (ProRes 4444) for `"alpha": true` clips, with `--jobs` pages capturing frames in parallel (default: up to six). Frames are piped to ffmpeg in order as they are captured, so memory stays flat however long the clip is; if the pipe fails, the clip is rendered again through PNG files in the temp directory. `--keep-frames` uses that path and keeps the files. With a single clip, `--output reel.mp4` (or `.mov`) writes that file directly and skips the manifest. The videos are silent unless the clip names a footage in `"audio"` ([Footage and mattes](/docs/footage)). Writes `out/manifest.json`; this is the real output for the Quickstart project:

```json
{
	"fps": 30,
	"size": [1080, 1350],
	"transcript": "25556a1eb505",
	"clips": [
		{
			"id": "quote",
			"file": "/home/me/quote/out/quote.mp4",
			"frames": 189,
			"programStartFrame": 0,
			"programStart": 0,
			"programEnd": 6.3,
			"alpha": false,
			"mode": "html-in-canvas",
			"seconds": 2.946,
			"transcript": "25556a1eb505"
		}
	]
}
```

| Field                                             | Meaning                                                                          |
| ------------------------------------------------- | -------------------------------------------------------------------------------- |
| `file`                                            | Absolute path of the rendered video.                                             |
| `programStartFrame`, `programStart`, `programEnd` | Where the clip belongs on the program timeline (frame, seconds).                 |
| `mode`                                            | Capture mode used: `html-in-canvas` or `dom`.                                    |
| `seconds`                                         | Wall-clock render time.                                                          |
| `transcript`                                      | Hash of the transcript the clip was timed against (`null` without a transcript). |
| `stale`                                           | Present and `true` on kept entries timed against another transcript.             |

A render refuses to start when any requested clip has errors, and verifies that every frame was written before encoding.

### Rendering a program

```bash
npx visualfries render reel.vf.json --output out/ [--format <WxH>] [--excerpt <id>] [--jobs <n>] [--chunk-seconds <s>] [--no-cache] [--stems] [--progress]
npx visualfries render reel.vf.json --chunks <a-b> [--dry-run] [--format <WxH>] [--excerpt <id>] [--jobs <n>] [--chunk-seconds <s>] [--no-cache] [--progress]
npx visualfries render reel.vf.json --sound [--format <WxH>] [--excerpt <id>] [--no-cache]
npx visualfries render reel.vf.json --export inserts --output inserts/ [--handles <frames>] [--clip <id>]... [--jobs <n>]
```

With `cuts` or `shots`, `render` makes the whole program one video (`--export video`, the default there). `--output` is an `.mp4`, or a directory that gets `<project>[.<format>].mp4`; `--format 1920x1080` renders another frame size from the same project, and `--excerpt <id>` one of its excerpts as `<project>.<id>.mp4` (`check` and `still` take `--excerpt` too). The sound is mixed first (speech, effects and music, normalised to −14 LUFS and −1 dBTP; see [Program sound](/docs/program-sound)), then the program is drawn in chunks of at most 15 s (`--chunk-seconds` or `"chunkSeconds"` in the project sets another length; the chunks are all as long, and a boundary moves to a shot start within 15 % of the chunk length, so a chunk can be up to 1.3 times that length), each encoded once or taken from the cache in `.visualfries/segments/`, and the chunks are joined without encoding again. The mixed sound is kept in the same folder and mixed again only when the program's audio or one of its files changed. `--no-cache` draws every chunk and mixes the sound again; `--stems` also writes `<name>.speech.wav`, `<name>.sfx.wav` and `<name>.music.wav`. `--progress` (also with `--chunks`) writes a line `progress: 312/2072 frames` to stderr when drawing starts, then at most once a second, and with the last frame: the frames all pages have drawn so far, chunks from the cache included, for a progress bar. The resolved program is saved beside the video as `<name>.program.json`, and the result is printed as JSON.

#### Drawing chunks on several machines

`--chunks 4-7` (0-based chunk indices, both drawn; `--chunks 5` is one chunk) draws and encodes only those chunks into `.visualfries/segments/`. It mixes no sound and joins nothing, so `--output` and `--stems` are refused. `--dry-run` draws nothing, leaves the cache as it is (no `segments/` folder, no chunk file) and names the chunks; without `--chunks` it names every chunk of the program. Both print JSON:

```json
{
	"format": "1080x1920",
	"fps": 30,
	"frames": 36000,
	"chunkCount": 80,
	"segments": "/work/reel/.visualfries/segments",
	"mode": "html-in-canvas",
	"chunks": [
		{
			"index": 4,
			"id": "chunk5",
			"startFrame": 1800,
			"frames": 450,
			"hash": "…",
			"file": "/work/reel/.visualfries/segments/<hash>-<engine>.mp4",
			"cached": false,
			"seconds": 12.4
		}
	]
}
```

`index` is the number `--chunks` takes; `id` is the chunk's name in the progress lines and in `<name>.program.json`, which count from one (`chunk5` is index 4). `chunkCount` is the number of chunks of the whole program, so `render reel.vf.json --dry-run` plans a fan-out: give each machine a range, copy every `file` into the `.visualfries/segments/` of one machine, and a plain `render --output` there finds every chunk cached, mixes the sound once and joins. The joining machine can mix the sound while the others draw: `render reel.vf.json --sound` mixes and encodes only the sound into its `.visualfries/segments/`, prints its file and levels, and the `render --output` that follows only joins. Pass the same `--format`, `--excerpt`, `--chunk-seconds` and `--capture` to every run (`--sound` needs only the first two). A run with `--chunks` extracts only the source frames its chunks read, and no matte where they do not read it; on a machine where a whole render already extracted the footage of a file, it uses that. With `--excerpt` it extracts what the whole excerpt shows. `VISUALFRIES_TIMINGS=1` writes one `timing <step>: <seconds> s` line per step of a render to stderr (project, program, bundle, each footage extraction, browser, page, frames, encode), to see where a machine's time goes.

A chunk's file name is its key: the hash of what the chunk shows, and of the engine that draws it. It holds no host name, clock or random id, but two machines only agree on it when they have:

- the same project files at the same relative paths (the project folder itself may be anywhere), and footage files (video, matte, clean plate image) with the same size **and modification time**. A download gets a new time and a copy may round it, so set it on every machine, the joining one too, in whole seconds: `touch -t 202601010000 footage/*`;
- the same VisualFries install, Chromium and ffmpeg at the same absolute paths, Chromium with the same modification time: in practice the same container image.

A joining machine with another engine, such as a Mac that joins chunks drawn in Linux containers, never agrees on the second half of the name. The first half is the chunk's `hash`, which only the project files decide: save each chunk file under the `file` that the joining machine's own `--dry-run` gives for the same `index`. Do that only when every chunk comes from the workers: the engine half exists so that frames drawn by two different Chromium builds do not end up in one video.

To check before drawing, run `--dry-run` on every machine and compare the file names. A chunk whose name differs is not an error: the joining render draws it again.

`--export inserts` renders every clip of the program as its own frame-sized file instead, with `--handles` frames before and after (default 10), transparent unless the clip says `"alpha": false`, and `manifest.json` with the cut list under each insert. See [Inserts for an editor](/docs/programs#inserts-for-an-editor).

## cache

```bash
npx visualfries cache project.vf.json [--clear]
```

Prints the size of the project's `.visualfries/` cache: extracted footage frames and rendered program segments. `--clear` removes both; the next render extracts and draws what it needs again.

## probe

```bash
npx visualfries probe project.vf.json [--write]
```

Prints the frame count, rate, size and length of every footage video and matte (each is read once and kept in `.visualfries/probe/`). `--write` saves them as `<project>.probe.json` beside the project: send it with a project whose footage is a URL, and the render reads only the byte ranges it draws. See [Footage from a URL](/docs/footage#footage-from-a-url).

## matte

```bash
# RobustVideoMatting on the CPU (default provider): no key, needs uv and ffmpeg
npx visualfries matte talk.mp4 --output talk.matte.mp4 [--threads 8]

# BiRefNet v2 on fal.ai: paid, cleaner edges on hair and microphones
# (--model or --resolution without --provider also means fal)
FAL_KEY=… npx visualfries matte talk.mp4 --output talk.matte.mp4 --provider fal [--model Matting] [--resolution 1024x1024]

# any local tool: one run per piece, with placeholders
npx visualfries matte talk.mp4 --output talk.matte.mp4 \
  --command "python rvm.py --in {input} --out {output}" [--command-output luma|alpha] [--max-frames 900]
```

Makes a greyscale matte (white = subject) for a [footage](/docs/footage). VisualFries splits the video into pieces of `--chunk-frames` (default 480, at most the provider's limit; `--jobs` at once), hands each piece to the provider, checks that every mask has the piece's frame count (two missing frames are padded), scales it to the video and joins the pieces; the command fails unless the matte has exactly as many frames as the input.

| Provider        |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rvm` (default) | RobustVideoMatting (mobilenetv3) on the CPU, no key, temporally stable; about 3 fps at 1080p on 12 cores; `--threads` (default: the CPU count, at most 10). Needs `uv` and `ffmpeg` on the PATH: `uv` brings Python, torch, torchvision and numpy, and the first run downloads them, the model code (tag v1.0.0) and its weights from the project's GitHub release (SHA-256 checked), a few hundred MB cached in `$TORCH_HOME` (default `~/.cache/torch`). uv runs with `--no-project --no-config`, so a `pyproject.toml` or `uv.toml` near the video never applies; set a package mirror with `UV_INDEX_URL`. |
| `fal`           | BiRefNet v2 on fal.ai, `FAL_KEY`, ≤512 frames per request. Models: `Matting` (keeps hair), `Portrait`, `General Use (Light)`, `General Use (Light 2K)`, `General Use (Heavy)`, `General Use (Dynamic)`.                                                                                                                                                                                                                                                                                                                                                                                                        |
| `command`       | Your tool. Placeholders: `{input}`, `{output}` (paths, passed through environment variables so any character is safe), `{fps}`, `{width}`, `{height}`, `{frames}`. The tool writes greyscale with white = subject, or with `--command-output alpha` a video with transparency (ProRes 4444 `.mov` by default; `--command-ext .webm` for VP9 with alpha). A mask without an alpha channel is rejected.                                                                                                                                                                                                          |

In Node, pass any object with `name`, `maxFrames` and `segment(piece)` as `provider` to `createSubjectMatte` from `visualfries/motion/matte` ([example](/docs/footage#make-a-matte)).

### Only the frames a program reads

```bash
# after the program is written, and again after edits that add or move matte-reading shots and clips
npx visualfries matte project.vf.json [--format 1080x1920]... [--handles 24] [--json] [provider flags]

# chosen seconds of one video
npx visualfries matte talk.mp4 --output talk.matte.mp4 --ranges 12.5-20,31-40
```

Given a project, `matte` mattes each footage's `matte` only where the program reads it: `behind` and `cutout` shots, clips with `"layer": "behind"`, subject layers and blocks that use the subject or the clean plate, transition windows (they centre on the face), and shots whose framing follows the head (a `punch`, a `strip`, keys that scale about the face, 16:9 footage in a 9:16 frame). Each read gets a margin of about a second and a half, bounds move out of words into pauses of the footage's transcript, and close ranges join. Masks are cached in four-second blocks in `.visualfries/matte/` (each block is matted from a second before it, so the model settles first; none for `--provider fal`, which segments frame by frame; local RVM takes the blocks in runs of up to 64, and each block is kept as soon as it is done), so after an edit only new blocks are matted, and frames covered by earlier runs stay covered. It writes one full-length, frame-exact matte at the footage's `matte` path (black outside the covered blocks) and `<matte>.ranges.json` beside it, both renamed into place, and prints frames covered and matted and how long every frame would have taken. The project's excerpts are included; `--format` adds a frame size `render --format` draws, and `--handles` the handles of `render --export inserts` beyond the default 10 frames. A matte path that is a footage's video, transcript or sound is refused. A full matte made before with `matte <video>` (no ranges file) already covers every frame and stays as it is; `--force` replaces it with one of only what the program reads, and leaves it as it is when the program reads none of it.

`check`, `still` and `render` (inserts exports and projects without cuts too) stop with an error when they read a partial matte at a frame it does not cover, or when its ranges file does not belong to the matte present, and name the seconds; run `visualfries matte project.vf.json` again. A matte without a ranges file covers every frame. Delete `.visualfries/matte/` to free the cached blocks. See [Programs](/docs/programs#mattes-for-a-program) for what counts as a read.

## beats

```bash
npx visualfries beats music.mp3 [--output music.beats.json] [--model final0|small0] [--threads 4]
npx visualfries beats music.mp3 --command "tool {input} {output}" [--analyzer-name n] [--analyzer-version v]
```

Analyses a music file once and writes `music.beats.json`: beats with bar and beat-in-bar, tempo, energy per beat and per bar, the analyzer's name and version, and the music file's SHA-256. Beat anchors, `check` and `render` only read that file; a changed music file is an error until it is analysed again. The default analyzer is beat_this, an optional install (`VISUALFRIES_BEAT_THIS` points to its executable). With `--command`, `{input}` is the decoded mono WAV and the tool writes `time [position-in-bar]` lines or JSON to `{output}`.

## Node API

```ts
import { loadMotionProject, checkMotionProject, renderMotionClips } from 'visualfries/motion/node';

const project = await loadMotionProject('quote.vf.json', { transcript: 'retake.json' });
const report = await checkMotionProject(project, { determinism: true });
const clips = await renderMotionClips(project, { output: 'out', jobs: 6 });
```

The CLI is a thin layer over these functions; `renderStills` and `composeSheet` produce contact sheets. `project.resolved` holds every resolved clip, cue and diagnostic.

## Scene commands

The same `visualfries` command also works on scene JSON: `validate`, `inspect`, `qa`, `explain`, `render`, `caption-scene` and more. See [Scene CLI and captions](/docs/scene-cli).
