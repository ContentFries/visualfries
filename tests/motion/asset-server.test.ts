import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	answerFile,
	contentType,
	createAssetServer,
	framePath,
	PAGE_COOKIE,
	pageOf
} from '../../src/lib/motion/asset-server.js';

let dir: string;
let project: string;
let outside: string;
const server = createAssetServer();
const as = (id: string) => ({ cookie: `${PAGE_COOKIE}=${id}` });
const fsPath = (abs: string) => `/@fs${pathToFileURL(abs).pathname}`;

async function get(abs: string, id?: string) {
	const port = await server.port();
	return fetch(`http://127.0.0.1:${port}${fsPath(abs)}`, {
		headers: id ? as(id) : {}
	});
}

beforeAll(async () => {
	dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vf-assets-')));
	project = path.join(dir, 'project');
	outside = path.join(dir, 'outside');
	await fs.mkdir(path.join(project, 'img'), { recursive: true });
	await fs.mkdir(outside);
	await fs.writeFile(path.join(project, 'img', 'a.png'), 'png-bytes');
	await fs.writeFile(path.join(project, 'page.html'), '<p>hi</p>');
	await fs.writeFile(path.join(outside, 'secret.txt'), 'secret');
	await fs.writeFile(path.join(outside, 'font.woff2'), 'font');
	await fs.symlink(path.join(outside, 'secret.txt'), path.join(project, 'img', 'link.txt'));
});

afterAll(async () => {
	await server.close();
	await fs.rm(dir, { recursive: true, force: true });
});

describe('answerFile', () => {
	it('allows files under a root and single allowed files, nothing else', async () => {
		const sets = [{ roots: [project], files: [path.join(outside, 'font.woff2')] }];
		const inRoot = await answerFile(fsPath(path.join(project, 'img', 'a.png')), sets);
		expect(inRoot).toMatchObject({ status: 200, file: path.join(project, 'img', 'a.png') });
		expect(await answerFile(fsPath(path.join(outside, 'font.woff2')), sets)).toMatchObject({
			status: 200
		});
		expect(await answerFile(fsPath(path.join(outside, 'secret.txt')), sets)).toMatchObject({
			status: 403
		});
	});

	it('resolves symlinks first, so a link inside a root cannot reach outside it', async () => {
		const answer = await answerFile(fsPath(path.join(project, 'img', 'link.txt')), [
			{ roots: [project], files: [] }
		]);
		expect(answer.status).toBe(403);
	});

	it('answers 404 for missing files and paths outside /@fs/', async () => {
		const sets = [{ roots: [project], files: [] }];
		expect(await answerFile(fsPath(path.join(project, 'nope.png')), sets)).toEqual({
			status: 404
		});
		expect(await answerFile('/index.html', sets)).toEqual({ status: 404 });
	});

	it('lets `missing` name the real path of a file that does not exist yet', async () => {
		const later = path.join(project, 'img', 'later.png');
		const answer = await answerFile(
			fsPath(later),
			[{ roots: [project], files: [] }],
			async (abs) => (abs === later ? later : null)
		);
		expect(answer).toMatchObject({ status: 200, file: later });
	});
});

describe('createAssetServer', () => {
	it('streams an allowed file with its content type', async () => {
		const { id, release } = server.allow({ roots: [project], files: [] }, []);
		const res = await get(path.join(project, 'img', 'a.png'), id);
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('image/png');
		expect(await res.text()).toBe('png-bytes');
		release();
	});

	it('gives each page only what it registered, and reports blocks to that page', async () => {
		const errorsA: string[] = [];
		const errorsB: string[] = [];
		const a = server.allow({ roots: [project], files: [] }, errorsA);
		const b = server.allow({ roots: [outside], files: [] }, errorsB);
		expect((await get(path.join(outside, 'secret.txt'), b.id)).status).toBe(200);
		expect((await get(path.join(outside, 'secret.txt'), a.id)).status).toBe(403);
		expect(errorsA).toEqual([
			`Blocked a request outside the project: ${path.join(outside, 'secret.txt')}`
		]);
		expect(errorsB).toEqual([]);
		a.release();
		b.release();
	});

	it('refuses requests without a registered page, and after release', async () => {
		const { id, release } = server.allow({ roots: [project], files: [] }, []);
		expect((await get(path.join(project, 'page.html'))).status).toBe(403);
		release();
		expect((await get(path.join(project, 'page.html'), id)).status).toBe(403);
	});

	it('closes the file when a page drops the request halfway', async () => {
		const big = path.join(project, 'big.bin');
		await fs.writeFile(big, Buffer.alloc(40_000_000));
		const { id, release } = server.allow({ roots: [project], files: [] }, []);
		const open = async () => (await fs.readdir('/dev/fd')).length;
		const before = await open();
		const port = await server.port();
		for (let i = 0; i < 20; i++)
			await new Promise<void>((resolve, reject) => {
				const asked = http.get({ port, path: fsPath(big), headers: as(id) }, (res) =>
					res.once('data', () => {
						asked.destroy();
						resolve();
					})
				);
				asked.on('error', reject);
			});
		await expect.poll(open, { timeout: 5000 }).toBeLessThan(before + 10);
		release();
	});

	it('answers 404 for a missing file', async () => {
		const { id, release } = server.allow({ roots: [project], files: [] }, []);
		expect((await get(path.join(project, 'missing.png'), id)).status).toBe(404);
		release();
	});
});

describe('frames posted by a page', () => {
	const post = async (id: string, key: string, body: Uint8Array<ArrayBuffer>) =>
		fetch(`http://127.0.0.1:${await server.port()}${framePath(key)}`, {
			method: 'POST',
			headers: as(id),
			body
		});

	it('hands over the bytes of a frame that was asked for, once', async () => {
		const page = server.allow({ roots: [project], files: [] }, []);
		const pixels = new Uint8Array(300_000).map((_, i) => i % 251);
		const received = page.receive('1', pixels.length);
		expect((await post(page.id, '1', pixels)).status).toBe(204);
		expect((await received).equals(Buffer.from(pixels))).toBe(true);
		expect((await post(page.id, '1', pixels)).status).toBe(400);
		page.release();
	});

	it('refuses a frame of another size, of another page or nobody asked for', async () => {
		const a = server.allow({ roots: [project], files: [] }, []);
		const b = server.allow({ roots: [project], files: [] }, []);
		const received = a.receive('1', 8);
		expect((await post(a.id, '1', new Uint8Array(7))).status).toBe(400);
		expect((await post(b.id, '1', new Uint8Array(8))).status).toBe(400);
		expect((await post(a.id, '2', new Uint8Array(8))).status).toBe(400);
		expect((await post('nobody', '1', new Uint8Array(8))).status).toBe(403);
		expect((await post(a.id, '1', new Uint8Array(8))).status).toBe(204);
		expect((await received).length).toBe(8);
		a.release();
		b.release();
	});

	it('fails a frame still awaited when its page closes', async () => {
		const page = server.allow({ roots: [project], files: [] }, []);
		const received = page.receive('1', 8);
		page.release();
		await expect(received).rejects.toThrow('the page closed');
	});

	it('fails a frame half sent when its page closes, and takes it from one request only', async () => {
		const page = server.allow({ roots: [project], files: [] }, []);
		const received = page.receive('1', 8);
		const failed = expect(received).rejects.toThrow('the page closed');
		// The server answers "continue" as it takes the request.
		const headers = { ...as(page.id), 'content-length': 8, expect: '100-continue' };
		const half = http.request({
			port: await server.port(),
			path: framePath('1'),
			method: 'POST',
			headers
		});
		half.on('error', () => {});
		half.flushHeaders();
		await new Promise((taken) => half.once('continue', taken));
		half.write(new Uint8Array(4));
		expect((await post(page.id, '1', new Uint8Array(8))).status).toBe(400);
		page.release();
		await failed;
		half.destroy();
	});
});

describe('pageOf', () => {
	it('finds the page among the cookies a block set', () => {
		expect(pageOf(`theme=dark; ${PAGE_COOKIE}=12-1-ab; x=1`)).toBe('12-1-ab');
		expect(pageOf(`not-${PAGE_COOKIE}=12`)).toBe('');
		expect(pageOf(undefined)).toBe('');
	});
});

describe('contentType', () => {
	it('maps known extensions case-insensitively and falls back to octet-stream', () => {
		expect(contentType('/a/b.HTML')).toBe('text/html; charset=utf-8');
		expect(contentType('/a/b.woff2')).toBe('font/woff2');
		expect(contentType('/a/b.xyz')).toBe('application/octet-stream');
	});
});

describe('favicon', () => {
	it('answers the favicon Chromium asks for with no content, so no 404 reaches the console', async () => {
		const port = await server.port();
		const { id, release } = server.allow({ roots: [project], files: [] }, []);
		const res = await fetch(`http://127.0.0.1:${port}/favicon.ico`, {
			headers: as(id)
		});
		expect(res.status).toBe(204);
		release();
	});
});
