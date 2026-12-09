import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	answerFile,
	contentType,
	createAssetServer,
	PAGE_HEADER
} from '../../src/lib/motion/asset-server.js';

let dir: string;
let project: string;
let outside: string;
const server = createAssetServer();
const fsPath = (abs: string) => `/@fs${pathToFileURL(abs).pathname}`;

async function get(abs: string, id?: string) {
	const port = await server.port();
	return fetch(`http://127.0.0.1:${port}${fsPath(abs)}`, {
		headers: id ? { [PAGE_HEADER]: id } : {}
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

	it('answers 404 for a missing file', async () => {
		const { id, release } = server.allow({ roots: [project], files: [] }, []);
		expect((await get(path.join(project, 'missing.png'), id)).status).toBe(404);
		release();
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
			headers: { [PAGE_HEADER]: id }
		});
		expect(res.status).toBe(204);
		release();
	});
});
