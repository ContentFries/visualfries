// Builds the live preview of a program: the blocks bundle with the live player, the whole
// program as one stage segment, and a page. Usage: node spike/realtime/build.mjs <project> <out> <proxy-dir>
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadMotionProject, bundleMotionProject } from '../../dist/motion/node.js';
import { resolveProgram } from '../../dist/motion/program.js';
import { segmentStage, wholeProgram } from '../../dist/motion/segments.js';

const [projectFile, outDir, proxyDir] = process.argv.slice(2).map((p) => path.resolve(p));
const ORIGIN = 'http://visualfries.local';
const loaded = await loadMotionProject(projectFile);
const program = resolveProgram(loaded.project, loaded.inputs, {});
const errors = program.diagnostics.filter((d) => d.level === 'error');
if (errors.length) throw new Error(JSON.stringify(errors, null, 1));
const t0 = Date.now();
const bundle = await bundleMotionProject(loaded, program.clips, undefined, { live: true });
console.log(`bundled + footage in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
const seg = segmentStage(program, wholeProgram(program), bundle.footage, bundle.brand);
seg.clips = seg.clips.map((c) => (bundle.props[c.id] ? { ...c, props: bundle.props[c.id] } : c));

await fs.rm(outDir, { recursive: true, force: true });
await fs.mkdir(outDir, { recursive: true });
for (const f of await fs.readdir(bundle.dir))
	if (f !== 'index.html') await fs.copyFile(path.join(bundle.dir, f), path.join(outDir, f));
const html = await fs.readFile(bundle.html, 'utf8');
const fonts = JSON.parse(html.match(/window\.__vfFonts=(\[.*?\]);/)[1]);
const css = JSON.parse(html.match(/window\.__vfCss=(".*?");window/)[1]);
const local = (s) => s.replaceAll(`${ORIGIN}/@fs`, '/@fs');
const footage = {};
for (const name of Object.keys(seg.footage)) {
	const packed = `${proxyDir}/${name}.packed.mp4`;
	const plate = `${proxyDir}/${name}.plate.mp4`;
	const has = async (f) => !!(await fs.stat(f).catch(() => null));
	footage[name] = (await has(packed))
		? { url: `/@fs${packed}`, packed: true }
		: { url: `/@fs${plate}`, packed: false };
}
const data = {
	segment: seg,
	fonts,
	footage,
	proxySize: [960, 540],
	audio: `/@fs${proxyDir}/program.m4a`,
	render: `/@fs${proxyDir}/part1-render.mp4`,
	sections: [
		...program.shots.map((s) => ({
			kind: 'shot',
			id: `${s.id} (${s.shot})`,
			from: s.startFrame,
			frames: s.frames
		})),
		...program.clips.map((c) => ({
			kind: 'clip',
			id: `${c.id} ${c.block}`,
			from: c.startFrame,
			frames: c.frames
		}))
	]
};
await fs.writeFile(path.join(outDir, 'data.json'), local(JSON.stringify(data)));
const template = await fs.readFile(new URL('./page.html', import.meta.url), 'utf8');
await fs.writeFile(
	path.join(outDir, 'index.html'),
	template
		.replace(
			'/*FONTS*/',
			`window.__vfFonts=${local(JSON.stringify(fonts))};window.__vfCss=${JSON.stringify(local(css))};`
		)
		.replace(
			'<!--CSS-->',
			(await fs.stat(path.join(outDir, 'bundle.css')).catch(() => null))
				? '<link rel="stylesheet" href="bundle.css">'
				: ''
		)
);
// What the server may read besides the page: the bundle's roots and files, and the proxies.
await fs.writeFile(
	path.join(outDir, 'allow.json'),
	JSON.stringify({ roots: [...bundle.roots, proxyDir], files: bundle.files })
);
await fs.rm(bundle.dir, { recursive: true, force: true });
console.log(
	`wrote ${outDir}: ${program.frames} frames, ${seg.clips.length} clips, footage ${Object.keys(footage)}`
);
