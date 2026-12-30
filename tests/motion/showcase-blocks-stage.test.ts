// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findChromium, loadMotionProject } from '../../src/lib/motion/node.js';
import { captureProgramFrames, checkProgram } from '../../src/lib/motion/program-node.js';
import { NEUTRAL_BRAND } from '../../src/lib/motion/brand.js';

const hasChromium = !!findChromium();
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

function ffmpeg(args: string[], input?: Buffer): Buffer {
	const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], {
		input,
		maxBuffer: 1 << 28
	});
	if (r.status !== 0) throw new Error(String(r.stderr));
	return r.stdout;
}

type Pixels = { width: number; height: number; at: (x: number, y: number) => number[] };
function rgb(png: Buffer, width: number): Pixels {
	const raw = ffmpeg(['-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], png);
	const at = (x: number, y: number) => [
		...raw.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)
	];
	return { width, height: raw.length / 3 / width, at };
}

/** Pixels (every second one) that `test` accepts. */
function find(px: Pixels, test: (rgb: number[]) => boolean) {
	const found: [number, number][] = [];
	for (let y = 0; y < px.height; y += 2)
		for (let x = 0; x < px.width; x += 2) if (test(px.at(x, y))) found.push([x, y]);
	return found;
}
const near = (a: number[], b: number[], by = 12) => a.every((v, i) => Math.abs(v - b[i]) <= by);
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const ACCENT = hex(NEUTRAL_BRAND.colors.accent);
/** Paints the frame red if a block puts it into the page as markup. */
const HTML = '<i style="position:fixed;inset:0;z-index:9;background:#f00">x</i>';
const isRed = ([r, g, b]: number[]) => r > 230 && g < 40 && b < 40;
const GREEN = [0, 160, 0];

const FORMATS = [
	[640, 360],
	[360, 640]
] as const;

/** Where each block is alone on screen, in program frames. */
const AT = { wall: [0, 60], kinetic: [60, 120], arrows: [120, 165], screen: [165, 225] } as const;

function project([width, height]: readonly [number, number]) {
	const clip = (id: keyof typeof AT, extra: object) => ({
		id,
		block: `@visualfries/${id}`,
		from: { frame: AT[id][0] },
		until: { frame: AT[id][1] },
		...extra
	});
	const picture = { file: 'picture.svg' };
	return {
		size: [width, height],
		fps: 30,
		background: '#000000',
		footage: { talk: { src: 'talk.mp4', transcript: 'talk.transcript.json' } },
		cuts: [{ source: 'talk', out: 7.5 }],
		clips: [
			clip('wall', { props: { out: 0.4, label: HTML, tiles: [{ image: picture, label: HTML }] } }),
			clip('kinetic', {
				words: { kinetic: 'clip' },
				props: {
					background: '#101010',
					emphasis: ['steps'],
					phrases: [
						{ say: 'small steps', enter: 'rise', exit: 'burst' },
						{ say: 'donaudampfschifffahrtsgesellschaftskapitän', enter: 'slam', exit: 'drop' }
					]
				}
			}),
			clip('arrows', {
				props: {
					on: 'footage',
					dim: 0.5,
					rings: [{ at: 0, rect: [0.45, 0.4, 0.1, 0.2] }],
					arrows: [{ at: 0.1, from: [0, 0.1], to: [0.45, 0.4], label: HTML }]
				}
			}),
			clip('screen', {
				props: {
					image: picture,
					title: HTML,
					stops: [
						{ at: 0, label: `Everything ${HTML}` },
						{ at: 0.9, rect: [0, 0, 0.2, 0.2], label: 'The corner' }
					]
				}
			})
		]
	};
}

describe.skipIf(!hasChromium || !hasFfmpeg)('the showcase blocks on the stage', () => {
	let dir: string;
	const file = ([w, h]: readonly [number, number]) => path.join(dir, `${w}x${h}.vf.json`);

	beforeAll(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-showcase-'));
		// A grey room with a light square in the middle: the target of the ring.
		ffmpeg([
			'-f',
			'lavfi',
			'-i',
			'color=black:s=640x360:r=30:d=8',
			'-vf',
			"geq=lum='if(lt(abs(X-320),20)*lt(abs(Y-180),20),220,80+X/16)':cb=128:cr=128",
			'-pix_fmt',
			'yuv420p',
			path.join(dir, 'talk.mp4')
		]);
		// Blue with a green corner: where the screen's camera goes.
		await fs.writeFile(
			path.join(dir, 'picture.svg'),
			'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#0000c0"/><rect width="160" height="90" fill="#00a000"/></svg>'
		);
		const words = [
			['small', 2.1, 2.3],
			['steps', 2.4, 2.7],
			['Donaudampfschifffahrtsgesellschaftskapitän', 2.9, 3.4]
		].map(([text, start, end]) => ({ text, start, end }));
		await fs.writeFile(path.join(dir, 'talk.transcript.json'), JSON.stringify({ words }));
		for (const format of FORMATS) await fs.writeFile(file(format), JSON.stringify(project(format)));
	});
	afterAll(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	it.each(FORMATS)('draws the same frames in any order, at %i × %i', async (...format) => {
		const results = await checkProgram(await loadMotionProject(file(format)), {
			determinism: true
		});
		expect(results.flatMap((r) => r.errors)).toEqual([]);
		expect(results.every((r) => r.ok)).toBe(true);
		// Long words and labels stay in the frame.
		const outside = results.flatMap((r) => r.warnings.map((w) => w.message));
		expect(outside.filter((m) => /outside the frame/.test(m))).toEqual([]);
	});

	it.each(FORMATS)('draws each block, and text as text, at %i × %i', async (...format) => {
		const [width, height] = format;
		const loaded = await loadMotionProject(file(format));
		const frames = {
			closed: 5,
			wall: 38,
			kinetic: 84,
			long: 105,
			ring: 160,
			whole: 188,
			corner: 224
		};
		const pngs = await captureProgramFrames(loaded, Object.values(frames));
		const px = Object.fromEntries(
			Object.entries(frames).map(([name, f]) => [name, rgb(pngs.get(f)!, width)])
		) as Record<keyof typeof frames, Pixels>;
		for (const [name, p] of Object.entries(px))
			expect(find(p, isRed), `${name}: markup in a label is drawn as text`).toEqual([]);

		// Closed, the wall is the picture under it.
		const bare = { ...loaded, project: { ...loaded.project, clips: [] } };
		const under = rgb((await captureProgramFrames(bare, [5])).get(5)!, width);
		let off = 0;
		for (let y = 0; y < height; y += 3)
			for (let x = 0; x < width; x += 3)
				off = Math.max(off, ...px.closed.at(x, y).map((v, i) => Math.abs(v - under.at(x, y)[i])));
		expect(off, 'the closed wall against the bare footage').toBeLessThanOrEqual(2);
		// Open, the other pictures stand around it.
		const blue = (c: number[]) => near(c, [0, 0, 192]);
		const tiles = find(px.wall, blue);
		expect(tiles.some(([x]) => x < width * 0.3)).toBe(true);
		expect(tiles.some(([x]) => x > width * 0.7)).toBe(true);
		expect(near(px.wall.at(width / 2, height / 2), [220, 220, 220], 20)).toBe(true);

		// Kinetic: type in the brand's text and accent colours, never at the frame's edge.
		expect(find(px.kinetic, (c) => near(c, ACCENT)).length).toBeGreaterThan(20);
		const type = find(px.long, (c) => !near(c, [16, 16, 16], 30));
		expect(type.length).toBeGreaterThan(50);
		expect(Math.min(...type.map(([x]) => x))).toBeGreaterThan(4);
		expect(Math.max(...type.map(([x]) => x))).toBeLessThan(width - 5);

		// Arrows: the ring closes around the target of the footage in both formats, whatever
		// part of it the frame shows; the target stays lit and the room is dimmed.
		const s = Math.max(width / 640, height / 360);
		const ring = { x: 0.05 * 640 * s + 360 * 0.012, y: 0.1 * 360 * s + 360 * 0.012 };
		const edges = [
			[width / 2 - ring.x, height / 2],
			[width / 2 + ring.x, height / 2],
			[width / 2, height / 2 - ring.y],
			[width / 2, height / 2 + ring.y]
		].map(([x, y]) => px.ring.at(Math.round(x), Math.round(y)));
		for (const edge of edges) expect(near(edge, ACCENT, 40), String(edge)).toBe(true);
		expect(px.ring.at(width / 2, height / 2)[0]).toBeGreaterThan(200);
		expect(px.ring.at(width - 6, height - 6)[0]).toBeLessThan(80);

		// Screen: the whole picture, then its green corner fills the window.
		const green = (p: Pixels) => find(p, (c) => near(c, GREEN)).length;
		expect(find(px.whole, blue).length).toBeGreaterThan(5 * green(px.whole));
		expect(green(px.whole)).toBeGreaterThan(20);
		expect(find(px.corner, blue).length).toBeLessThan(0.05 * green(px.corner));
	});

	it('draws recordings: a footage on the wall and in the screen’s window', async () => {
		const plain = path.join(dir, 'recording.vf.json');
		const base = project(FORMATS[1]);
		const tiles = [{ footage: 'talk', at: 6 }, { footage: 'talk' }];
		await fs.writeFile(
			plain,
			JSON.stringify({
				...base,
				footage: { talk: { ...base.footage.talk, margin: 'all' } },
				clips: [
					{ ...base.clips[0], props: { out: 0.2, back: false, tiles } },
					{
						...base.clips[3],
						props: {
							aspect: '4:5',
							bar: false,
							background: '#0000c0',
							stops: [{ at: 0.2, rect: [0.45, 0.4, 0.1, 0.2] }]
						}
					}
				]
			})
		);
		const loaded = await loadMotionProject(plain);
		const pngs = await captureProgramFrames(loaded, [55, 167, 222]);
		const [wall, before, after] = [55, 167, 222].map((f) => rgb(pngs.get(f)!, 360));
		const light = (p: Pixels) => find(p, (c) => near(c, [220, 220, 220], 14)).length;
		// The light square stands in the middle tile and in the tiles above and below it.
		const rows = find(wall, (c) => near(c, [220, 220, 220], 14)).map(([, y]) => y);
		expect(Math.min(...rows)).toBeLessThan(200);
		expect(Math.max(...rows)).toBeGreaterThan(440);
		// The camera glides to the square, which then fills most of the window.
		expect(light(after)).toBeGreaterThan(5 * light(before));
		expect(near(after.at(4, 4), [0, 0, 192])).toBe(true);
	});

	/** Smallest box around the points. */
	const bounds = (points: [number, number][]) => {
		const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
		const [x, y] = [Math.min(...xs), Math.min(...ys)];
		return { x, y, right: Math.max(...xs), bottom: Math.max(...ys) };
	};
	const capture = async (name: string, content: object, frames: number[], width: number) => {
		const at = path.join(dir, `${name}.vf.json`);
		await fs.writeFile(at, JSON.stringify(content));
		const pngs = await captureProgramFrames(await loadMotionProject(at), frames);
		return frames.map((f) => rgb(pngs.get(f)!, width));
	};

	it.each(FORMATS)('lays each block out inside its slot, at %i × %i', async (...format) => {
		const [width, height] = format;
		const base = project(format);
		const extra = {
			wall: { back: false },
			kinetic: {
				background: '#101010',
				phrases: [{ say: 'small steps', color: '#00ff00' }]
			},
			arrows: {
				rings: [{ at: 0, rect: [0.4, 0.4, 0.2, 0.2] }],
				arrows: [{ at: 0, from: [1, 1], to: [0.6, 0.6], label: 'A label', color: '#00ff00' }]
			},
			screen: { stops: [{ at: 0, label: 'The caption' }], background: '#101010', title: '' }
		} as Record<string, object>;
		const clips = base.clips.map((c) => {
			const props = 'props' in c ? (c.props as object) : {};
			const own = c.id === 'wall' || c.id === 'screen' ? { ...props, ...extra[c.id] } : extra[c.id];
			return { ...c, slot: 'panel', props: own };
		});
		const [wall, kinetic, arrows, screen] = await capture(
			`slot-${width}`,
			{ ...base, clips, shots: [{ shot: 'strip', from: 0, until: 'end' }] },
			[50, 84, 155, 200],
			width
		);
		// The panel: right of the camera strip in landscape, under it in portrait.
		const wide = width > height;
		const panel = wide
			? { x: width / 3, y: 0, right: width, bottom: height }
			: { x: 0, y: height * 0.45, right: width, bottom: height };
		const inside = (points: [number, number][], what: string) => {
			expect(points.length, what).toBeGreaterThan(40);
			const box = bounds(points);
			expect(box.x, what).toBeGreaterThan(panel.x + 4);
			expect(box.y, what).toBeGreaterThan(panel.y + 4);
			expect(box.right, what).toBeLessThan(panel.right - 4);
			expect(box.bottom, what).toBeLessThan(panel.bottom - 4);
			return box;
		};
		const vivid = (p: Pixels) => find(p, ([r, g, b]) => g > 200 && r < 60 && b < 60);
		inside(vivid(kinetic), 'the type');
		inside(vivid(arrows), 'the arrow and its label');
		// The ring stands in the middle of the panel.
		const ring = bounds(find(arrows, (c) => near(c, ACCENT, 25)));
		expect(Math.abs((ring.x + ring.right) / 2 - (panel.x + panel.right) / 2)).toBeLessThan(4);
		expect(Math.abs((ring.y + ring.bottom) / 2 - (panel.y + panel.bottom) / 2)).toBeLessThan(4);
		// The whole picture is in the panel, in its own shape, and its caption over or beside it.
		const blue = (c: number[]) => near(c, [0, 0, 192]) || near(c, GREEN);
		const picture = inside(find(screen, blue), 'the picture');
		expect((picture.right - picture.x) / (picture.bottom - picture.y)).toBeCloseTo(16 / 9, 0);
		inside(
			find(screen, (c) => c.every((v) => v > 230)).filter(([x, y]) => x > panel.x && y > panel.y),
			'the caption'
		);
		// The picture stands in the middle tile of the wall: its light square in the panel's middle.
		const [cx, cy] = [(panel.x + panel.right) / 2, (panel.y + panel.bottom) / 2].map(Math.round);
		expect(near(wall.at(cx, cy), [220, 220, 220], 20)).toBe(true);
	});

	it('gives the screen the shape of the recording on screen, not of the first footage', async () => {
		// A tall recording with a square: 80 × 80 of 200 × 400.
		ffmpeg([
			'-f',
			'lavfi',
			'-i',
			'color=black:s=200x400:r=30:d=4',
			'-vf',
			"geq=lum='if(lt(abs(X-100),40)*lt(abs(Y-200),40),220,60)':cb=128:cr=128",
			'-pix_fmt',
			'yuv420p',
			path.join(dir, 'rec.mp4')
		]);
		const base = project(FORMATS[0]);
		const [shown] = await capture(
			'tall-recording',
			{
				...base,
				footage: { ...base.footage, rec: { src: 'rec.mp4' } },
				cuts: [
					{ source: 'talk', out: 2 },
					{ source: 'rec', in: 0, out: 3 }
				],
				clips: [
					{
						id: 'screen',
						block: '@visualfries/screen',
						from: { frame: 60 },
						until: { frame: 150 },
						props: { bar: false, background: '#101010' }
					}
				]
			},
			[120],
			640
		);
		const square = bounds(find(shown, (c) => near(c, [220, 220, 220], 20)));
		const [w, h] = [square.right - square.x, square.bottom - square.y];
		expect(w).toBeGreaterThan(20);
		expect(Math.abs(w - h)).toBeLessThanOrEqual(4);
	});

	it('starts the wall as what is under it, also where the picture leaves the frame open', async () => {
		const base = { ...project(FORMATS[0]), background: '#ffffff' };
		const shots = [{ shot: 'full', from: 0, until: 'end', keys: [{ at: 0, scale: 0.8 }] }];
		const [closed] = await capture('open', { ...base, clips: [base.clips[0]], shots }, [2], 640);
		const [under] = await capture('open-bare', { ...base, clips: [], shots }, [2], 640);
		expect(near(under.at(4, 4), [255, 255, 255]), 'the picture leaves an edge free').toBe(true);
		let off = 0;
		for (let y = 0; y < 360; y += 3)
			for (let x = 0; x < 640; x += 3)
				off = Math.max(off, ...closed.at(x, y).map((v, i) => Math.abs(v - under.at(x, y)[i])));
		expect(off).toBeLessThanOrEqual(2);
	});

	it('refuses a mark it could not draw', async () => {
		const base = project(FORMATS[0]);
		const arrow = { at: 0, from: [0, 0.1], to: [0.4, 0.4] };
		for (const [props, message] of [
			[{ arrows: [arrow], on: 'fotage' }, /"on" must be one of frame, footage/],
			[{ arrows: [arrow], dim: 'half' }, /"dim" must be a number from 0 to 1/],
			[{ arrows: [{ ...arrow, color: 'acent' }] }, /"arrows\[0\]\.color" must be text, accent/],
			[{ arrows: [{ ...arrow, at: undefined }] }, /arrows\[0\] needs "at"/]
		] as const)
			await expect(
				capture('wrong', { ...base, clips: [{ ...base.clips[2], props }] }, [130], 640)
			).rejects.toThrow(message);
	});
});
