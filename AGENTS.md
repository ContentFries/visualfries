# VisualFries

## Language

Write everything in this repository in English: docs, the site, skills, examples and demo projects, code comments, commit messages and pull requests. In examples this covers the content too — transcripts, cue phrases, on-screen words and captions. When an example starts from a real recording in another language, translate its words and keep the timings plausible.

## What belongs here

This repository is public and MIT licensed, and a published version cannot be taken back.

- **Here:** the engine (programs, shots, transitions, captions, sound, mattes, the live player), its
  command line, including drawing a program in chunks (`render --chunks`), a small set of built-in
  blocks, examples, docs and the agent skill.
- **Not here:** the larger library of ready-made motion blocks, and hosted or cloud rendering. Those
  are part of ContentFries and stay in its private repositories.

The set of built-in blocks stays at 20 or fewer. A block belongs in it when it is useful in almost any
video and shows what VisualFries can do. Blocks inside an example project do not count. Ask the
maintainer before adding one to the set.

## Before a PR: CRAP check

Run `pnpm exec crap-check` before showing a change for approval and before opening or updating a PR
(config in `crap.config.json`). It scores each changed function: CRAP = complexity² × (1 − coverage)³ +
complexity. Functions that complexity alone decides need no tests. For the rest it first runs only
the fast tests that name the changed modules (browser and render tests left out, `testFirst`), and
the related tests (`test`) only where something still fails, so a failing check takes longest.

- New functions must score CRAP 30 or less. Changed functions over 30 must not get more complex.
- Fix a ✗ row with tests or by splitting the function. Never raise the threshold or add excludes to
  pass.
- "Let through" lists existing functions over 30 that passed because they did not get more complex.
  Name them in the PR; a test is the fix.
- Coverage comes from the vitest process. Code that runs only in the browser page
  (`program-stage.ts`, `stage.ts`, `subject-canvas.ts`) or in the CLI's own process (`bin/`) counts
  as untested. Put new decisions there into a plain module with tests and keep the browser or CLI
  side a thin shell.
- Paste the table into the PR. Its "Suggested review" line sizes the independent review.

CI runs the same check on every pull request. The `.githooks/pre-push` hook runs it before a push. In
a new clone run `git config core.hooksPath .githooks` once (worktrees share it). Emergency only, and
say so in the PR: `CRAP_CHECK_SKIP=1 git push`.
