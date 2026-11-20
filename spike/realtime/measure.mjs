// Measures the live preview in headless Chromium: playback fps per section, A/V drift, seek
// latency, stills. Usage: node spike/realtime/measure.mjs <url> <out-dir> [--width 1280] [--gpu]
import fs from 'node:fs/promises';
import { chromium } from 'playwright';

const [url, outDir] = process.argv.slice(2);
const width = +(process.argv.find((a, i) => process.argv[i - 1] === '--width') ?? 1280);
const moments = (process.argv.find((a, i) => process.argv[i - 1] === '--at') ?? '2,22,29.8,38.5,52')
	.split(',')
	.map(Number);
const skipPlay = process.argv.includes('--no-play');
await fs.mkdir(outDir, { recursive: true });
const browser = await chromium.launch({
	args: [
		'--autoplay-policy=no-user-gesture-required',
		'--enable-unsafe-swiftshader',
		'--ignore-gpu-blocklist'
	]
});
const page = await browser.newPage({
	viewport: { width: width + 32, height: Math.round((width * 9) / 16) + 200 },
	deviceScaleFactor: 1
});
const logs = [];
page.on('console', (m) => logs.push(`${m.type()}: ${m.text()}`));
page.on('pageerror', (e) => logs.push(`pageerror: ${e}`));
const tLoad = Date.now();
await page.goto(url);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
const loadMs = Date.now() - tLoad;
const gl = await page.evaluate(() => {
	const c = document.createElement('canvas').getContext('webgl');
	const ext = c?.getExtension('WEBGL_debug_renderer_info');
	return ext ? c.getParameter(ext.UNMASKED_RENDERER_WEBGL) : String(!!c);
});
const result = { url, width, loadMs, gl, chromium: browser.version() };

if (!skipPlay) {
	// One play-through from 0, with every animation frame's time recorded.
	await page.evaluate(async () => {
		window.__raf = [];
		(function tick(t) {
			window.__raf.push(t);
			if (window.__raf.length < 1e5) requestAnimationFrame(tick);
		})(performance.now());
		await window.__player.seek(0);
		window.__frames.length = 0;
		window.__player.stats.drift.length = 0;
		window.__player.stats.resyncs = 0;
		window.__player.stats.stalls = 0;
		window.__player.stats.audioCorrections = 0;
		window.__player.stats.audio.length = 0;
		window.__longtasks = [];
		try {
			new PerformanceObserver((l) =>
				window.__longtasks.push(...l.getEntries().map((e) => ({ at: e.startTime, ms: e.duration })))
			).observe({ type: 'longtask' });
		} catch {}
		window.__playStart = performance.now();
		await window.__player.play();
	});
	await page.waitForFunction(() => !window.__player.playing, null, {
		timeout: 180000,
		polling: 500
	});
	const run = await page.evaluate(() => ({
		frames: window.__frames,
		drift: window.__player.stats.drift,
		resyncs: window.__player.stats.resyncs,
		stalls: window.__player.stats.stalls,
		audioCorrections: window.__player.stats.audioCorrections,
		audio: window.__player.stats.audio,
		longtasks: window.__longtasks,
		raf: window.__raf.filter((t) => t >= window.__playStart),
		sections: window.__data.sections,
		fps: window.__player.fps,
		total: window.__player.frames,
		wall: performance.now() - window.__playStart
	}));
	const q = (xs, p) => {
		const s = [...xs].sort((a, b) => a - b);
		return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null;
	};
	const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
	const sections = run.sections.map((s) => {
		const inside = run.frames.filter((f) => f.frame >= s.from && f.frame < s.from + s.frames);
		const span = inside.length ? inside.at(-1).perf - inside[0].perf : 0;
		return {
			kind: s.kind,
			id: s.id,
			from: +(s.from / run.fps).toFixed(2),
			seconds: +(s.frames / run.fps).toFixed(2),
			drawn: inside.length,
			of: s.frames,
			fps: span ? r1(((inside.length - 1) / span) * 1000) : null,
			skipped: inside.reduce((n, f) => n + f.skipped, 0),
			workP50: r1(
				q(
					inside.map((f) => f.work),
					0.5
				)
			),
			workP95: r1(
				q(
					inside.map((f) => f.work),
					0.95
				)
			),
			workMax: r1(Math.max(0, ...inside.map((f) => f.work)))
		};
	});
	const gaps = run.raf.slice(1).map((t, i) => t - run.raf[i]);
	// A source switch shows the new video once before its offset is known: left out, counted.
	const switches = run.drift.filter((d) => Math.abs(d.drift) > 1).length;
	const drifts = run.drift.filter((d) => Math.abs(d.drift) <= 1).map((d) => d.drift * 1000);
	const audioMs = run.audio.map((a) => a.offset * 1000);
	const bySecond = {};
	for (const d of run.drift.filter((d) => Math.abs(d.drift) <= 1))
		(bySecond[Math.floor(d.at / 10) * 10] ??= []).push(d.drift * 1000);
	result.play = {
		wallSeconds: r1(run.wall / 1000),
		programSeconds: r1(run.total / run.fps),
		drawn: run.frames.length,
		of: run.total,
		skipped: run.frames.reduce((n, f) => n + f.skipped, 0),
		fps: r1((run.frames.length / run.wall) * 1000),
		rafP50: r1(q(gaps, 0.5)),
		rafP95: r1(q(gaps, 0.95)),
		rafOver50ms: gaps.filter((g) => g > 50).length,
		workP50: r1(
			q(
				run.frames.map((f) => f.work),
				0.5
			)
		),
		workP95: r1(
			q(
				run.frames.map((f) => f.work),
				0.95
			)
		),
		longtasks: run.longtasks.length,
		longtaskMs: r1(run.longtasks.reduce((n, l) => n + l.ms, 0)),
		drift: {
			samples: drifts.length,
			meanMs: r1(drifts.reduce((a, b) => a + b, 0) / (drifts.length || 1)),
			p95AbsMs: r1(q(drifts.map(Math.abs), 0.95)),
			maxAbsMs: r1(Math.max(0, ...drifts.map(Math.abs))),
			per10s: Object.fromEntries(
				Object.entries(bySecond).map(([k, v]) => [
					k,
					{
						meanMs: r1(v.reduce((a, b) => a + b, 0) / v.length),
						p95AbsMs: r1(q(v.map(Math.abs), 0.95))
					}
				])
			)
		},
		switches,
		audioClock: {
			samples: audioMs.length,
			meanMs: r1(audioMs.reduce((a, b) => a + b, 0) / (audioMs.length || 1)),
			p95AbsMs: r1(q(audioMs.map(Math.abs), 0.95)),
			maxAbsMs: r1(Math.max(0, ...audioMs.map(Math.abs))),
			first10: audioMs.slice(0, 10).map(r1),
			last10: audioMs.slice(-10).map(r1)
		},
		resyncs: run.resyncs,
		stalls: run.stalls,
		audioCorrections: run.audioCorrections,
		sections
	};
}

// Seek latency, paused: random program times, and across the cut between the two sources.
const seeks = [];
for (const t of [5, 40, 12, 30, 55, 18.1, 18.4, 0.5, 47, 25, 33, 60]) {
	const ms = await page.evaluate((t) => window.__player.seek(t), t);
	seeks.push({ t, ms: Math.round(ms) });
}
result.seeks = seeks;

// Stills at the moments, as the page shows them.
const host = await page.$('#host');
for (const t of moments) {
	await page.evaluate((t) => window.__player.seek(t), t);
	await page.waitForTimeout(300);
	await host.screenshot({ path: `${outDir}/live-${t}.png` });
}
result.logs = logs.slice(0, 40);
await fs.writeFile(`${outDir}/result.json`, JSON.stringify(result, null, 1));
console.log(
	JSON.stringify(
		{ ...result, play: result.play && { ...result.play, sections: undefined } },
		null,
		1
	)
);
if (result.play) console.table(result.play.sections);
await browser.close();
