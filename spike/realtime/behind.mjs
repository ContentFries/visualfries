// Where the behind-the-head shot loses frames: plays 28.6–31.6 s with parts of the look turned off.
import { chromium } from 'playwright';
const variants = {
	default: '',
	'plate filter off': '#vf-stage .vf-plate canvas{filter:none!important}',
	'subject filter off': '#vf-stage .vf-subject canvas{filter:none!important}',
	'both off': '#vf-stage .vf-plate canvas,#vf-stage .vf-subject canvas{filter:none!important}',
	'plate as CSS blur':
		'#vf-stage .vf-plate canvas{filter:blur(8px) brightness(.5) saturate(.55)!important}',
	'subject hidden': '#vf-stage .vf-subject canvas{visibility:hidden!important}'
};
const browser = await chromium.launch({
	args: [
		'--autoplay-policy=no-user-gesture-required',
		'--enable-unsafe-swiftshader',
		'--ignore-gpu-blocklist'
	]
});
for (const [name, css] of Object.entries(variants)) {
	const page = await browser.newPage({ viewport: { width: 1312, height: 920 } });
	await page.goto(process.argv[2]);
	await page.waitForFunction(() => window.__ready === true);
	if (css) await page.addStyleTag({ content: css });
	const out = [];
	for (let run = 0; run < 2; run++) {
		const r = await page.evaluate(async () => {
			const p = window.__player;
			await p.seek(28.6);
			window.__frames.length = 0;
			await p.play();
			await new Promise((ok) => {
				const w = () => (p.time >= 31.6 ? ok() : requestAnimationFrame(w));
				w();
			});
			p.pause();
			const inside = window.__frames.filter((f) => f.frame >= 738 && f.frame < 771);
			const before = window.__frames.filter((f) => f.frame >= 715 && f.frame < 738);
			return {
				behind: inside.length + '/33',
				skipped: inside.reduce((n, f) => n + f.skipped, 0),
				before: before.length + '/23'
			};
		});
		out.push(r);
	}
	console.log(name.padEnd(20), JSON.stringify(out));
	await page.close();
}
await browser.close();
