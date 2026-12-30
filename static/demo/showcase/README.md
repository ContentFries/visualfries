# showcase — wall, kinetic type, arrows and a screen from props alone

A 16-second program without a hand-written block: four built-in blocks over one take, timed by
the words of its transcript. It draws in any format.

- **0–4 s, `@visualfries/wall`**: on "everything we baked" the picture shrinks into a wall of
  other pictures and comes back.
- **4–8.9 s, `@visualfries/kinetic`**: the spoken line as large type; the last phrase bursts.
- **8.9–11.2 s, `@visualfries/arrows`**: a ring, a spotlight and a labelled arrow on the badge.
  `"on": "footage"` keeps them there in portrait too.
- **11.2–16 s, `@visualfries/screen`**: a screenshot whose camera glides to the part being
  talked about.

```bash
npm install visualfries playwright
npx visualfries check showcase.vf.json
npx visualfries check showcase.vf.json --format 1080x1920
npx visualfries render showcase.vf.json --output showcase.mp4
```

Swap `talk.mp4` and its transcript for your own take, the phrases for yours, and the pictures for
your screenshots. The props are in `docs/MOTION.md`, "Showcase blocks".

The photos were made with an image generator and the take is one of them with a slow push-in: the
speaker does not exist, the bakery and its orders are made up, and there is no sound. Brand and fonts come from the `reel` example next to it (`../reel`; Anton
and the other fonts under the SIL Open Font License 1.1).
