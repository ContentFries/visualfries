# Changelog

All notable changes to this project will be documented in this file. See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

## [0.20.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.19.0...visualfries-v0.20.0) (2027-01-01)


### Features

* **motion:** mix a program's sound ahead with render --sound ([#183](https://github.com/ContentFries/visualfries/issues/183)) ([36f90f9](https://github.com/ContentFries/visualfries/commit/36f90f9f60f4527aee9ba4fa231e51e5b42c8b20))
* **render:** --progress says how many frames are drawn ([#185](https://github.com/ContentFries/visualfries/issues/185)) ([cbb212e](https://github.com/ContentFries/visualfries/commit/cbb212e481ca9b493843909922483aaae1f3a919))

## [0.19.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.18.2...visualfries-v0.19.0) (2026-12-30)


### Features

* **motion:** showcase blocks wall, kinetic, arrows and screen ([#182](https://github.com/ContentFries/visualfries/issues/182)) ([6635cc0](https://github.com/ContentFries/visualfries/commit/6635cc001e1f93b5cf8ab7ee81605a23ac1c9d89))


### Performance Improvements

* **motion:** draw a few chunks of a program about 2.5 times faster ([#178](https://github.com/ContentFries/visualfries/issues/178)) ([44acbab](https://github.com/ContentFries/visualfries/commit/44acbabde437140a4a731c8d29d44051e6f915b5))


### Documentation

* say what belongs in this repository ([#180](https://github.com/ContentFries/visualfries/issues/180)) ([abcab8c](https://github.com/ContentFries/visualfries/commit/abcab8caabb6e3c0277cc6601fc3ab85aef923bd))

## [0.18.2](https://github.com/ContentFries/visualfries/compare/visualfries-v0.18.1...visualfries-v0.18.2) (2026-12-29)


### Bug Fixes

* **motion:** an hour of sound mixes in a third of the memory ([#176](https://github.com/ContentFries/visualfries/issues/176)) ([da9b146](https://github.com/ContentFries/visualfries/commit/da9b146467592bdab014a9295ca3a152a3645a89))

## [0.18.1](https://github.com/ContentFries/visualfries/compare/visualfries-v0.18.0...visualfries-v0.18.1) (2026-12-28)


### Bug Fixes

* **motion:** footage keeps its colours, and HDR video is tone mapped ([#174](https://github.com/ContentFries/visualfries/issues/174)) ([f4e18e4](https://github.com/ContentFries/visualfries/commit/f4e18e4abfba871d5da14c05cb14fca56d77709d))

## [0.18.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.17.1...visualfries-v0.18.0) (2026-12-26)


### Features

* **motion:** the live player waits for footage that has not loaded, and loads the next ahead ([#172](https://github.com/ContentFries/visualfries/issues/172)) ([b8f99e8](https://github.com/ContentFries/visualfries/commit/b8f99e8c09c60098d9793f1d2cd5e3a93eefc5b2))

## [0.17.1](https://github.com/ContentFries/visualfries/compare/visualfries-v0.17.0...visualfries-v0.17.1) (2026-12-14)


### Bug Fixes

* surface missing caption words and quieter trim options on long cuts ([#170](https://github.com/ContentFries/visualfries/issues/170)) ([f79801d](https://github.com/ContentFries/visualfries/commit/f79801dad26b69c947b7f9524444ba4e60729cf8))

## [0.17.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.16.0...visualfries-v0.17.0) (2026-12-11)


### Performance Improvements

* **motion:** cut the fixed start cost of chunk renders ([#168](https://github.com/ContentFries/visualfries/issues/168)) ([09a69b3](https://github.com/ContentFries/visualfries/commit/09a69b337e316cf58b3632929f0396296f05b295))

## [0.16.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.15.4...visualfries-v0.16.0) (2026-12-10)


### Features

* **footage:** footage `src` and `matte` may be https URLs; a render reads only the byte ranges it draws, with a shipped probe (`visualfries probe --write`) ([#165](https://github.com/ContentFries/visualfries/issues/165)) ([65c48b1](https://github.com/ContentFries/visualfries/commit/65c48b1))
* **render:** --chunks draws only some chunks into the segment cache ([#164](https://github.com/ContentFries/visualfries/issues/164)) ([1760591](https://github.com/ContentFries/visualfries/commit/1760591c0d0954a8a67b2c177dbaecc69f58cfc1))


### Bug Fixes

* **footage:** write every extracted frame on ffmpeg 7 (-fps_mode passthrough) ([#167](https://github.com/ContentFries/visualfries/issues/167)) ([9eabf72](https://github.com/ContentFries/visualfries/commit/9eabf72547b2c2b1e8a1def8ad4ce20f0e96e026))

## [0.15.4](https://github.com/ContentFries/visualfries/compare/visualfries-v0.15.3...visualfries-v0.15.4) (2026-12-10)


### Bug Fixes

* **motion:** seek footage and matte to the range instead of decoding from frame 0 ([#162](https://github.com/ContentFries/visualfries/issues/162)) ([5355002](https://github.com/ContentFries/visualfries/commit/535500209cd53e7f987915c94eb3b7c4b8987418))

## [0.15.3](https://github.com/ContentFries/visualfries/compare/visualfries-v0.15.2...visualfries-v0.15.3) (2026-12-09)


### Bug Fixes

* **render:** cut the sound to the same frames as the picture ([#155](https://github.com/ContentFries/visualfries/issues/155)) ([e4aac70](https://github.com/ContentFries/visualfries/commit/e4aac70cbdeeacce94a710dafdb28f7cee137632))

## [0.15.2](https://github.com/ContentFries/visualfries/compare/visualfries-v0.15.1...visualfries-v0.15.2) (2026-12-09)


### Bug Fixes

* **render:** convert and tag finished H.264 as BT.709 ([#157](https://github.com/ContentFries/visualfries/issues/157)) ([b423fec](https://github.com/ContentFries/visualfries/commit/b423fece80cb8fb4fec999a6c86b93dc7602b6cf))


### Performance Improvements

* **footage:** make subject frames on request from a grey mask pass ([#158](https://github.com/ContentFries/visualfries/issues/158)) ([bc252cb](https://github.com/ContentFries/visualfries/commit/bc252cbc5f6e41e2f96232939b6f5538b15a9ca0))
* **render:** opt-in JPEG frame capture for program chunks (--capture jpeg) ([#159](https://github.com/ContentFries/visualfries/issues/159)) ([cc576a9](https://github.com/ContentFries/visualfries/commit/cc576a949fc1cf2ab8d0773d458133459286f6e5))

## [0.15.1](https://github.com/ContentFries/visualfries/compare/visualfries-v0.15.0...visualfries-v0.15.1) (2026-12-06)


### Bug Fixes

* **animations:** evaluate byIndex expressions without running code ([#153](https://github.com/ContentFries/visualfries/issues/153)) ([3e308db](https://github.com/ContentFries/visualfries/commit/3e308db90702635e2a996265b08e108821cc8951))
* **animations:** keep scene tween vars from writing markup into the element ([#154](https://github.com/ContentFries/visualfries/issues/154)) ([25fe4e1](https://github.com/ContentFries/visualfries/commit/25fe4e189ea417986333563079a13e9dd9c8754d))

## [0.15.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.14.0...visualfries-v0.15.0) (2026-12-04)


### Features

* **matte:** matte only the frames a program reads ([#146](https://github.com/ContentFries/visualfries/issues/146)) ([6d6129b](https://github.com/ContentFries/visualfries/commit/6d6129bcb125415c76e3a8624eb262650fd59a28))

## [0.14.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.13.0...visualfries-v0.14.0) (2026-11-23)


### Features

* **motion:** a live player of a program, and visualfries live ([#148](https://github.com/ContentFries/visualfries/issues/148)) ([edaf2f5](https://github.com/ContentFries/visualfries/commit/edaf2f5f52e49e40e9b21953e1b4afe0d1dc7ead))


### Bug Fixes

* **agent:** bootstrap frames for media outside a chunk; local render fails loudly and in bounded time ([#150](https://github.com/ContentFries/visualfries/issues/150)) ([535cae8](https://github.com/ContentFries/visualfries/commit/535cae8c78c0973f8fb41d04d5e82afd5c9b335d))

## [0.13.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.12.0...visualfries-v0.13.0) (2026-11-18)


### ⚠ BREAKING CHANGES

* **matte:** `visualfries matte` without `--provider` no longer calls fal.ai.

### Features

* **matte:** local matting by default, fal.ai on request; Soniox recommended for transcripts ([#143](https://github.com/ContentFries/visualfries/issues/143)) ([e27d46c](https://github.com/ContentFries/visualfries/commit/e27d46c45868ab246f164332af04bf1469ce8a26))


### Bug Fixes

* **text:** render legacy em shadows and outlines again ([#147](https://github.com/ContentFries/visualfries/issues/147)) ([ae2e377](https://github.com/ContentFries/visualfries/commit/ae2e377ccf67ab0e78708dad04330bcc476615cb))

## [0.12.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.11.1...visualfries-v0.12.0) (2026-11-14)


### Features

* **site:** position VisualFries for social video, comparison and use-case pages, real showcases ([#138](https://github.com/ContentFries/visualfries/issues/138)) ([f18aac0](https://github.com/ContentFries/visualfries/commit/f18aac050fa162cef51f160139ae318339db50a8))

## [0.11.1](https://github.com/ContentFries/visualfries/compare/visualfries-v0.11.0...visualfries-v0.11.1) (2026-11-14)


### Bug Fixes

* **motion:** content="drawable" canvas opt-in for current Chromium ([#139](https://github.com/ContentFries/visualfries/issues/139)) ([bccbdb4](https://github.com/ContentFries/visualfries/commit/bccbdb4230245f9107a0aca096e9c5923194df1b))

## [0.11.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.10.0...visualfries-v0.11.0) (2026-11-12)


### Features

* **motion:** flash-frame check hints and "snap": "cut" on clip and shot edges ([#136](https://github.com/ContentFries/visualfries/issues/136)) ([51fc78c](https://github.com/ContentFries/visualfries/commit/51fc78c8a26e603f5d54f733060afdd6b8e3469c))


### Documentation

* recipes for talking-head explainers and known pitfalls ([#135](https://github.com/ContentFries/visualfries/issues/135)) ([bb2fbb3](https://github.com/ContentFries/visualfries/commit/bb2fbb3900203b8df4aab8f1979ddf491f23f514))

## [0.10.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.9.0...visualfries-v0.10.0) (2026-11-08)


### Upgrading from 0.9.0

* **Render JSON:** `render --export video` prints `chunks` instead of `segments`. Each chunk is a piece of the program (15 s by default; `--chunk-seconds` or `"chunkSeconds"` sets another length) with the segment `parts` it is drawn from. `encodeSeconds` is now the time of the final join alone, since chunks are encoded as they are drawn and the join does not encode again.
* **Cache:** the cache in `.visualfries/segments/` now holds encoded `.mp4` chunks. A project's first render on 0.10.0 draws everything again. The old lossless `.mkv` files go once no render record in the folder names them; run `visualfries cache <project> --clear` once, before the first render on 0.10.0, to remove them right away (it also drops the extracted footage frames, which that render then extracts again).


### Features

* **motion:** &lt;Front&gt; draws part of a clip in front of the speaker ([#123](https://github.com/ContentFries/visualfries/issues/123)) ([aa8be5d](https://github.com/ContentFries/visualfries/commit/aa8be5d73e97fcedcdc96cc90b32a4925719e15b))
* **motion:** cutout shot, the speaker alone in part of the frame ([#124](https://github.com/ContentFries/visualfries/issues/124)) ([c03eaa4](https://github.com/ContentFries/visualfries/commit/c03eaa4adc5f6fe6d4c5b9a3427982a9d8939656))
* **motion:** npm packages in blocks, a 3D blocks guide, and program time in a block ([#121](https://github.com/ContentFries/visualfries/issues/121)) ([f6f0d3e](https://github.com/ContentFries/visualfries/commit/f6f0d3e8b677f7a9a78db2cbf94a3fcd4b07c38a))
* **motion:** take the speaker off the frame and back with shot away ranges ([#125](https://github.com/ContentFries/visualfries/issues/125)) ([87d5a22](https://github.com/ContentFries/visualfries/commit/87d5a2240381b5739965c70466d76fdf286ef869))
* **render:** cache long segments in 4 s chunks ([#122](https://github.com/ContentFries/visualfries/issues/122)) ([bfb8dad](https://github.com/ContentFries/visualfries/commit/bfb8dadc19683bfb01678188c62d04e6455f73b4))
* **render:** encode each 15 s chunk once and join the video by stream copy ([#129](https://github.com/ContentFries/visualfries/issues/129)) ([a1e825c](https://github.com/ContentFries/visualfries/commit/a1e825c80157c936c071401b5f472c3cbfa49cb3))


### Bug Fixes

* **motion:** the missing-package message skips built-ins and says where to install ([#128](https://github.com/ContentFries/visualfries/issues/128)) ([7ad1753](https://github.com/ContentFries/visualfries/commit/7ad17536a37d9f0c2a3f8ef80dc8dab7527bc9e8))
* **render:** chunk hashes cover the frames a chunk draws and what its page mounts ([#127](https://github.com/ContentFries/visualfries/issues/127)) ([90b389e](https://github.com/ContentFries/visualfries/commit/90b389ef925a7ab61657b2dcf0f04cff6c7c2c24))


### Documentation

* describe the 15 s chunk cache everywhere, and &lt;Front&gt; for labels in front of a 3D world ([#131](https://github.com/ContentFries/visualfries/issues/131)) ([b7eec31](https://github.com/ContentFries/visualfries/commit/b7eec31036bef7ee529b79844a13b8b3dff18bde))

## [0.9.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.8.0...visualfries-v0.9.0) (2026-10-26)


### Features

* **check:** check other formats; warn about content off the frame, captions in shot moves and text behind the speaker ([#119](https://github.com/ContentFries/visualfries/issues/119)) ([c88e926](https://github.com/ContentFries/visualfries/commit/c88e926d151beaf4c963190f98d4de73878315c2))
* **motion:** excerpts of a program and the @visualfries/end-card block ([#118](https://github.com/ContentFries/visualfries/issues/118)) ([394655f](https://github.com/ContentFries/visualfries/commit/394655fc85d3348cc80b7653248f2fecc17470e8))
* **motion:** tell slotted clips the safe part of their slot ([#117](https://github.com/ContentFries/visualfries/issues/117)) ([6283765](https://github.com/ContentFries/visualfries/commit/6283765e779128dacb1991099cd8f02d5f9efe20))

## [0.8.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.7.0...visualfries-v0.8.0) (2026-10-23)


### Features

* **check:** warn when a clip's text covers the speaker's face ([#116](https://github.com/ContentFries/visualfries/issues/116)) ([10422b4](https://github.com/ContentFries/visualfries/commit/10422b4a5ad506f5d48af73ed5cb03f23af3d06b))
* **motion:** repeated phrases resolve by program order; project files in block props ([#115](https://github.com/ContentFries/visualfries/issues/115)) ([a445297](https://github.com/ContentFries/visualfries/commit/a445297cf7c4c82e987e1325de95961dbf82432f))
* **site:** homepage, docs and skill for programs ([#109](https://github.com/ContentFries/visualfries/issues/109)) ([4bd210e](https://github.com/ContentFries/visualfries/commit/4bd210ebacb72d65c5bdebb0c4cd25b46369848c))
* **site:** redirect the bare domain to www and make www canonical ([#113](https://github.com/ContentFries/visualfries/issues/113)) ([1d03334](https://github.com/ContentFries/visualfries/commit/1d0333470e185092f2018592784eeeca990e548d))

## [0.7.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.6.1...visualfries-v0.7.0) (2026-10-22)


### Features

* **check:** flag NaN / undefined in rendered styles and SVG geometry ([#83](https://github.com/ContentFries/visualfries/issues/83)) ([f79f2a6](https://github.com/ContentFries/visualfries/commit/f79f2a6e501325c53cf13a9e101340dbb9915794))
* **matte:** local RobustVideoMatting provider (--provider rvm) ([#81](https://github.com/ContentFries/visualfries/issues/81)) ([7a51c01](https://github.com/ContentFries/visualfries/commit/7a51c01949fe6c0ad31b6ec0654cec36c1b0ac9e))
* **motion:** beat analysis and beat anchors for music-driven edits ([#93](https://github.com/ContentFries/visualfries/issues/93)) ([7b51fe3](https://github.com/ContentFries/visualfries/commit/7b51fe35d054e30ce02eb2dd513be673d6c13634))
* **motion:** brand, style, format and safe-zone tokens for blocks ([#92](https://github.com/ContentFries/visualfries/issues/92)) ([994fb14](https://github.com/ContentFries/visualfries/commit/994fb140a054d2eab7881d3e4aa1832eb9ac5488))
* **motion:** describe a whole program with a cut list ([#94](https://github.com/ContentFries/visualfries/issues/94)) ([445062e](https://github.com/ContentFries/visualfries/commit/445062e123a188f8a8c6947bb2858710a3b393a5))
* **motion:** draw and render whole programs with shots and transitions ([#95](https://github.com/ContentFries/visualfries/issues/95)) ([ae65702](https://github.com/ContentFries/visualfries/commit/ae65702227c64d79e4a5e3de6c0f4821b44167a0))
* **motion:** inserts export from the program (T17) ([#102](https://github.com/ContentFries/visualfries/issues/102)) ([0388084](https://github.com/ContentFries/visualfries/commit/03880842228fab6c8cfb1b560559e01c97da0b92))
* **motion:** interpolate numbers, colours, gradients and shadows ([#90](https://github.com/ContentFries/visualfries/issues/90)) ([3e1efb0](https://github.com/ContentFries/visualfries/commit/3e1efb0fa0afb7fa341e1db523b3337e0cfaf60d))
* **motion:** keys on shots and clips, with animatable block props ([#97](https://github.com/ContentFries/visualfries/issues/97)) ([9c777a5](https://github.com/ContentFries/visualfries/commit/9c777a5ac05b35197db7f2cad4deab742072cb25))
* **motion:** mix program sound with effects, music and loudness ([#96](https://github.com/ContentFries/visualfries/issues/96)) ([b7a4564](https://github.com/ContentFries/visualfries/commit/b7a45646f83b2520a2c6ff2938faf465b8b616a6))
* **motion:** music and beats in program time (T18) ([#98](https://github.com/ContentFries/visualfries/issues/98)) ([1e666a3](https://github.com/ContentFries/visualfries/commit/1e666a35dc73b827226a019b57a1fbbca0b48de9))
* **motion:** one-line motion primitives with use:motion ([#91](https://github.com/ContentFries/visualfries/issues/91)) ([33fa361](https://github.com/ContentFries/visualfries/commit/33fa3615fc5376e2231dfd09b191bfb66a74d76d))
* **motion:** opt-in head framing, window aspect and a head-crop check ([#104](https://github.com/ContentFries/visualfries/issues/104)) ([c3ebd13](https://github.com/ContentFries/visualfries/commit/c3ebd13df895f25a6aa81782fb89cb17fc95a1be))
* **motion:** program papercuts: holds, an end anchor, block events, edit points measured on the sound ([#105](https://github.com/ContentFries/visualfries/issues/105)) ([6f1754d](https://github.com/ContentFries/visualfries/commit/6f1754d6b0219863a39fa6772cffd7cfc56e31ae))
* **motion:** subject region layers, holes with a clean plate, and canvas helpers ([#106](https://github.com/ContentFries/visualfries/issues/106)) ([4696216](https://github.com/ContentFries/visualfries/commit/4696216dade7a34909fb29eddfb40b49de11166c))
* **motion:** window, behind and whip shots ([#100](https://github.com/ContentFries/visualfries/issues/100)) ([776a133](https://github.com/ContentFries/visualfries/commit/776a1336b461eff838aa038793ad59722b57d199))
* **motion:** zoom-through, shape-mask, blinds and card transitions ([#101](https://github.com/ContentFries/visualfries/issues/101)) ([f326aaf](https://github.com/ContentFries/visualfries/commit/f326aafa4948bae198bec77a8e943246ae552ede))
* **site:** serve visualfries.com on www too ([#108](https://github.com/ContentFries/visualfries/issues/108)) ([a7736e9](https://github.com/ContentFries/visualfries/commit/a7736e98f9a870e1879aff3fe3a34b6d3d14f0a5))
* **site:** the Trust-Me-Bro Benchmark, near the top of the homepage ([#107](https://github.com/ContentFries/visualfries/issues/107)) ([3e6ad3f](https://github.com/ContentFries/visualfries/commit/3e6ad3f4b3f7930cb2b978b46d2d0bd9faaac079))


### Bug Fixes

* authoring papercuts (cue names, still --at 1.0, margin "all", cache command, pnpm test) ([#84](https://github.com/ContentFries/visualfries/issues/84)) ([18f8831](https://github.com/ContentFries/visualfries/commit/18f88314b9e97cb7b109307c9e2f69a741d5ff36))
* **matte:** run the local RVM matte on current torchvision ([#110](https://github.com/ContentFries/visualfries/issues/110)) ([ed217f7](https://github.com/ContentFries/visualfries/commit/ed217f7a0663621376c764ba0492bed5e61f1f0f))
* **motion:** stop nested WebGL canvases from crashing the stage ([#89](https://github.com/ContentFries/visualfries/issues/89)) ([feef625](https://github.com/ContentFries/visualfries/commit/feef625edfd3c2dc13be8ab4b006b739fce005d8))

## [0.6.1](https://github.com/ContentFries/visualfries/compare/visualfries-v0.6.0...visualfries-v0.6.1) (2026-10-10)


### Performance Improvements

* **render:** pipe motion frames to ffmpeg instead of buffering them on disk ([#71](https://github.com/ContentFries/visualfries/issues/71)) ([205b290](https://github.com/ContentFries/visualfries/commit/205b29091e56df0580bfc23b06277825f78be299))

## [0.6.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.5.0...visualfries-v0.6.0) (2026-10-03)


### Features

* **motion:** built-in captions and speaker-depth blocks, subject boxes, CI ([#62](https://github.com/ContentFries/visualfries/issues/62)) ([c64fb48](https://github.com/ContentFries/visualfries/commit/c64fb48c7e1e31d13e544b832b61aff410bbe047))


### Bug Fixes

* **build:** approve build scripts for pnpm 11 ([#65](https://github.com/ContentFries/visualfries/issues/65)) ([89aee91](https://github.com/ContentFries/visualfries/commit/89aee913b5dd4be0895737fbca43b713a0f86132))
* **motion:** make frames independent of seek order for every block ([#66](https://github.com/ContentFries/visualfries/issues/66)) ([479564d](https://github.com/ContentFries/visualfries/commit/479564dd1bc0f7700360491d4d7b559e0ff2a72a))
* **render:** draw scene text in its font in the CLI renderer ([#56](https://github.com/ContentFries/visualfries/issues/56)) ([#70](https://github.com/ContentFries/visualfries/issues/70)) ([aa44e8f](https://github.com/ContentFries/visualfries/commit/aa44e8fb8e0a409a4abf17339dbef3fb2709b05e))

## [0.5.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.4.1...visualfries-v0.5.0) (2026-10-02)


### Features

* **motion:** footage with subject mattes, clip audio and the matte command ([#57](https://github.com/ContentFries/visualfries/issues/57)) ([ee4c2a3](https://github.com/ContentFries/visualfries/commit/ee4c2a3aa01e1b68e081402d2492430d68b3b598))
* **motion:** pluggable matte providers ([#58](https://github.com/ContentFries/visualfries/issues/58)) ([cb0ea1c](https://github.com/ContentFries/visualfries/commit/cb0ea1ca6b696510b84df96de762cd93f920dd36))


### Bug Fixes

* **types:** declare gsap/SplitText.js ([#61](https://github.com/ContentFries/visualfries/issues/61)) ([29deaed](https://github.com/ContentFries/visualfries/commit/29deaeda733f57db8088e9fa7d3d6f253a449613))


### Documentation

* English examples throughout and an English-only rule for agents ([#59](https://github.com/ContentFries/visualfries/issues/59)) ([1206c12](https://github.com/ContentFries/visualfries/commit/1206c1294c1a813678b7655b69be230f50c6b75b))

## [0.4.1](https://github.com/ContentFries/visualfries/compare/visualfries-v0.4.0...visualfries-v0.4.1) (2026-10-02)


### Bug Fixes

* **agent:** drop an ffmpeg input option ffmpeg does not have ([#55](https://github.com/ContentFries/visualfries/issues/55)) ([eba3a63](https://github.com/ContentFries/visualfries/commit/eba3a63800b4121bfe7cc4018c1f2c98d4059066))
* **build:** declare workspace packages for older pnpm ([#52](https://github.com/ContentFries/visualfries/issues/52)) ([1b5440a](https://github.com/ContentFries/visualfries/commit/1b5440a5073193853e36c6650056c0a3a525353f))
* **package:** make the published build importable from Node ESM ([#54](https://github.com/ContentFries/visualfries/issues/54)) ([f71111a](https://github.com/ContentFries/visualfries/commit/f71111af62ffeceda425f89d958ed31178706a3f))

## [0.4.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.3.2...visualfries-v0.4.0) (2026-09-28)


### Features

* **motion:** transcript-timed Svelte motion blocks ([#49](https://github.com/ContentFries/visualfries/issues/49)) ([7b1cd04](https://github.com/ContentFries/visualfries/commit/7b1cd044b8afd75c138004c9fdc4219c353136cc))
* **site:** homepage, docs and machine-readable docs ([#50](https://github.com/ContentFries/visualfries/issues/50)) ([6af7ba2](https://github.com/ContentFries/visualfries/commit/6af7ba289c7ba2e0aacbb997efd7aeeb4808ef6b))

## [0.3.2](https://github.com/ContentFries/visualfries/compare/visualfries-v0.3.1...visualfries-v0.3.2) (2026-07-12)


### Bug Fixes

* **release:** align repository metadata ([#47](https://github.com/ContentFries/visualfries/issues/47)) ([639586b](https://github.com/ContentFries/visualfries/commit/639586b091bafce6d17ba3a9bcbc8c087e933d08))

## [0.3.1](https://github.com/ContentFries/visualfries/compare/visualfries-v0.3.0...visualfries-v0.3.1) (2026-07-12)


### Bug Fixes

* **release:** restore npm trusted publishing ([#44](https://github.com/ContentFries/visualfries/issues/44)) ([9533cd7](https://github.com/ContentFries/visualfries/commit/9533cd7c4ddb34988288f73eba072dc0f6887fd2))

## [0.3.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.2.0...visualfries-v0.3.0) (2026-07-12)


### Features

* **authoring:** align runtime capabilities and preview parity ([#43](https://github.com/ContentFries/visualfries/issues/43)) ([414e9e9](https://github.com/ContentFries/visualfries/commit/414e9e92117380bb1b62d512dc99d30dcc8d2b85))
* **browser:** add WebGL MediaBunny export path ([#41](https://github.com/ContentFries/visualfries/issues/41)) ([d66e9c3](https://github.com/ContentFries/visualfries/commit/d66e9c3377030365f7e597cf8ea8665a4981ec6c))

## [0.2.0](https://github.com/ContentFries/visualfries/compare/visualfries-v0.1.13...visualfries-v0.2.0) (2026-07-11)


### Features

* **agent:** add deterministic CLI and production-plan rendering ([#39](https://github.com/ContentFries/visualfries/issues/39)) ([0a5a83b](https://github.com/ContentFries/visualfries/commit/0a5a83bd2e6587a11fda5a795545a244c9c039b4))

## [0.1.13](https://github.com/ContentFries/visualfries/compare/visualfries-v0.1.12...visualfries-v0.1.13) (2026-03-23)


### Features

* **time:** align frame timing and decouple refresh from update execution ([#37](https://github.com/ContentFries/visualfries/issues/37)) ([3bd94be](https://github.com/ContentFries/visualfries/commit/3bd94becd2fc0d6b0b605d5605211cd540c06142))

## [0.1.12](https://github.com/ContentFries/visualfries/compare/visualfries-v0.1.11...visualfries-v0.1.12) (2026-03-22)


### Features

* optimize video playback with media warm windows ([#34](https://github.com/ContentFries/visualfries/issues/34)) ([4b090ca](https://github.com/ContentFries/visualfries/commit/4b090caf7890290c8aa3925bb00ab5a34ecddb92))

## [0.1.11](https://github.com/ContentFries/visualfries/compare/visualfries-v0.1.10...visualfries-v0.1.11) (2026-02-28)


### Bug Fixes

* video elements rendering improvements and deterministic server-side rendering ([#31](https://github.com/ContentFries/visualfries/issues/31)) ([c40cad2](https://github.com/ContentFries/visualfries/commit/c40cad20ad9ae77ce6a318b5ea705aea5b3326c7))

## [0.1.10](https://github.com/ContentFries/visualfries/compare/visualfries-v0.1.9...visualfries-v0.1.10) (2025-12-10)


### Bug Fixes

* filter out emojis from font character list to prevent Google Fonts API failures ([#29](https://github.com/ContentFries/visualfries/issues/29)) ([8acb34e](https://github.com/ContentFries/visualfries/commit/8acb34e7980197e7eb342f5e071ca627cec1ced7))

## [0.1.9](https://github.com/ContentFries/visualfries/compare/visualfries-v0.1.8...visualfries-v0.1.9) (2025-12-01)


### Bug Fixes

* **SceneSettings:** update stops range from 0-1 to 0-100 ([02b3afd](https://github.com/ContentFries/visualfries/commit/02b3afd6ac69e4fa5c7405da4a4de39202b9048f))
* **SceneSettings:** update stops range from 0-1 to 0-100 ([8971af6](https://github.com/ContentFries/visualfries/commit/8971af6d1fda9d3f2ec1ca8e8647956e2812b59e))

## [0.1.8](https://github.com/ContentFries/visualfries/compare/visualfries-v0.1.7...visualfries-v0.1.8) (2025-11-06)


### Bug Fixes

* **MediaHook:** ensure mediaElement is defined before proceeding with operations ([#25](https://github.com/ContentFries/visualfries/issues/25)) ([c6cd362](https://github.com/ContentFries/visualfries/commit/c6cd3621d134256d2b6b666d4c55041cee0c415f))

## [0.1.7](https://github.com/ContentFries/visualfries/compare/visualfries-v0.1.6...visualfries-v0.1.7) (2025-11-06)


### Bug Fixes

* **MediaHook:** handle undefined mediaElement in methods to prevent errors ([#23](https://github.com/ContentFries/visualfries/issues/23)) ([641305f](https://github.com/ContentFries/visualfries/commit/641305f130f1a80b4ae68faa3c93a6a2eb11386c))

## [0.1.6](https://github.com/ContentFries/visualfries/compare/visualfries-v0.1.5...visualfries-v0.1.6) (2025-10-23)


### Bug Fixes

* improve scene destroying ([1810c60](https://github.com/ContentFries/visualfries/commit/1810c60c62e2dcff2681eb078f0102093ebbfefc))

## [0.1.5](https://github.com/ContentFries/visualfries/compare/visualfries-v0.1.4...visualfries-v0.1.5) (2025-10-22)


### Bug Fixes

* characters loading now loads google fonts as expected ([b8e13e2](https://github.com/ContentFries/visualfries/commit/b8e13e2a8b3cce69f27deaf5b2415986bacd7934))
* chars loading now loads google fonts as expected, code is also simpler ([23a82c1](https://github.com/ContentFries/visualfries/commit/23a82c189e277278e594a1ccb8617ccd19d4efb8))

## [0.1.4](https://github.com/ContentFries/visualfries/compare/visualfries-v0.1.3...visualfries-v0.1.4) (2025-10-20)


### Bug Fixes

* allow null background values in component validation ([4aebdc3](https://github.com/ContentFries/visualfries/commit/4aebdc3049f4a3a5f96870b24b338a7915f1464f))

## [0.1.3](https://github.com/ContentFries/visualfries/compare/visualfries-v0.1.2...visualfries-v0.1.3) (2025-10-20)


### Features

* implement comprehensive schema coercion validators and timing validations ([b13a19d](https://github.com/ContentFries/visualfries/commit/b13a19d37d300a3edac7bf3803b8853d50999bfa)), closes [#9](https://github.com/ContentFries/visualfries/issues/9)

## [0.1.2](https://github.com/ContentFries/visualfries/compare/visualfries-v0.1.1...visualfries-v0.1.2) (2025-10-16)


### Features

* initial VisualFries library implementation ([e407968](https://github.com/ContentFries/visualfries/commit/e4079687d1c680190a80e8fa5ec046b86dabe9de))
* integrate release-please for automated versioning and releases ([89634b3](https://github.com/ContentFries/visualfries/commit/89634b3701f6fbdcee0363b3416595998fe54724))


### Bug Fixes

* add missing release-please manifest file ([afff6ad](https://github.com/ContentFries/visualfries/commit/afff6ada7a69af69f754eed1cccc79ae8507e4de))
* prettier config ([71d58c7](https://github.com/ContentFries/visualfries/commit/71d58c796389ab7a3a9df083d715311d29c3542b))

## [Unreleased]

- Initial release setup with release-please automation
- Test feature to verify release automation works
- Add server renderer opt-in mode: `serverRendererMode: "canvas" | "webgl"` (default `canvas`)
- Add server webgl tuning options: `preferWebGL2` and `powerPreference`
- Add automatic server webgl fallback to canvas when unsupported/init fails (with warning)
- Extend deterministic diagnostics with renderer metadata: `selectedRendererType`, `rendererFallbackOccurred`, `rendererFallbackReason`
- In `serverRendererMode: "webgl"`, use native `PIXI.BlurFilter` for `fillBackgroundBlur` (client-parity path)
