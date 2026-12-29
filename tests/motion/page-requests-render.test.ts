// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
	bundleMotionProject,
	findChromium,
	launch,
	loadMotionProject,
	openClip,
	renderStills
} from '../../src/lib/motion/node.js';

const hasChromium = !!findChromium();

/** Reads a file of another host, as a font of a CDN or a crossorigin picture is read. */
const REMOTE = `<script>
	import { useClip, useReady } from 'visualfries/motion';
	const clip = useClip();
	useReady(fetch(clip.props.url).then((r) => r.text()));
</script>
<p>remote</p>
`;

describe.skipIf(!hasChromium)('what render pages ask for', () => {
	const servers: http.Server[] = [];
	const dirs: string[] = [];
	const listen = async (handler: http.RequestListener) => {
		const server = http.createServer(handler);
		servers.push(server);
		await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
		return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	};
	const project = async (props: object) => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-asks-'));
		dirs.push(dir);
		await fs.writeFile(path.join(dir, 'Remote.svelte'), REMOTE);
		await fs.writeFile(
			path.join(dir, 'p.vf.json'),
			JSON.stringify({
				size: [64, 36],
				fps: 30,
				clips: [{ id: 'a', block: 'Remote.svelte', from: 0, until: 0.5, props }]
			})
		);
		return loadMotionProject(path.join(dir, 'p.vf.json'));
	};

	afterEach(async () => {
		for (const s of servers.splice(0)) await new Promise((r) => s.close(r));
		for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true });
	});

	it('asks other hosts plainly: no preflight, nothing that names the page', async () => {
		const asked: { method?: string; headers: http.IncomingHttpHeaders }[] = [];
		const url = await listen((req, res) => {
			asked.push({ method: req.method, headers: req.headers });
			// A bucket that shares its files with everyone and knows no preflight.
			res.writeHead(req.method === 'GET' ? 200 : 405, { 'access-control-allow-origin': '*' });
			res.end('remote');
		});
		const [still] = await renderStills(await project({ url }), [{ clip: 'a', at: '0' }]);
		expect(still.png.length).toBeGreaterThan(0);
		expect(asked.map((a) => a.method)).toEqual(['GET']);
		expect(JSON.stringify(asked[0].headers)).not.toContain('visualfries-page');
	}, 60_000);

	it('serves nothing more to a page whose browser closed before it', async () => {
		const url = await listen((_, res) => {
			res.writeHead(200, { 'access-control-allow-origin': '*' });
			res.end('remote');
		});
		const loaded = await project({ url });
		// A list of spans alone, as callers passed it before footage files were narrowed too.
		const spans = [{ startFrame: 0, frames: 15 }];
		const bundle = await bundleMotionProject(loaded, loaded.resolved.clips, undefined, spans);
		dirs.push(bundle.dir);
		const browser = await launch();
		const asked: { url: string; at: { ipAddress: string; port: number }; cookie: string }[] = [];
		 
		const open = browser.newPage.bind(browser) as (opts: object) => Promise<any>;
		browser.newPage = async (opts) => {
			const page = await open(opts);
			 
			page.on('response', async (r: any) => {
				const { cookie } = await r.request().allHeaders();
				if (cookie) asked.push({ url: r.url(), at: await r.serverAddr(), cookie });
			});
			return page;
		};
		let status: () => Promise<number | undefined>;
		try {
			await openClip(browser, bundle, loaded.resolved.clips[0]);
			await vi.waitFor(() => expect(asked.length).toBeGreaterThan(0));
			const [{ url: file, at, cookie }] = asked;
			const { hostname, pathname } = new URL(file);
			status = () =>
				new Promise((done, fail) => {
					const headers = { host: hostname, cookie };
					http
						.get({ host: at.ipAddress, port: at.port, path: pathname, headers }, (res) => {
							res.resume();
							done(res.statusCode);
						})
						.on('error', fail);
				});
			expect(await status()).toBe(200);
		} finally {
			await browser.close();
		}
		expect(await status()).toBe(403);
	}, 60_000);
});
