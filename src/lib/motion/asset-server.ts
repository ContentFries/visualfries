/**
 * The files render pages load (bundle, fonts, images, footage frames), served by a real HTTP
 * server on 127.0.0.1 instead of Playwright's request interception. Pages keep their origin,
 * `http://visualfries.local`: Chromium is launched with a host resolver rule that sends that host
 * to this server, so URLs, bundles and chunk hashes stay as they are.
 *
 * Interception sends every file through the Chrome DevTools Protocol as base64, on the Node
 * thread that also receives every captured frame; a footage frame then waited about 100 ms to be
 * served (measured on a 164 s program: 4617 requests, 1.2 GB). The server streams files from
 * disk instead.
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CONTENT_TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.gif': 'image/gif',
	'.svg': 'image/svg+xml',
	'.ttf': 'font/ttf',
	'.otf': 'font/otf',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.mp4': 'video/mp4',
	'.webm': 'video/webm',
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav'
};

export const contentType = (file: string) =>
	CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';

/** Folders (with everything under them) and single files a page may load. */
export type Allowed = { roots: string[]; files: string[] };

type Resolved = { roots: string[]; files: Set<string> };
const resolvedOf = new WeakMap<Allowed, Promise<Resolved>>();

/** The real paths of `allowed`, resolved once per set (not on every request). */
function resolveAllowed(allowed: Allowed): Promise<Resolved> {
	let r = resolvedOf.get(allowed);
	if (!r) {
		const realOf = (p: string) => fs.realpath(p).catch(() => p);
		r = Promise.all([
			Promise.all(allowed.roots.map(realOf)),
			Promise.all(allowed.files.map(realOf))
		]).then(([roots, files]) => ({ roots, files: new Set(files) }));
		resolvedOf.set(allowed, r);
	}
	return r;
}

export type FileAnswer =
	| { status: 200; file: string; abs: string }
	| { status: 403; abs: string }
	| { status: 404 };

/**
 * What `/@fs/<absolute path>` answers: the file when one of `sets` allows it (symlinks are
 * resolved first, so a link inside the project cannot reach outside it), 403 outside them, 404
 * when it does not exist. `missing` may resolve a path that does not exist yet (a file made on
 * request) to the real path it will have.
 */
export async function answerFile(
	pathname: string,
	sets: Allowed[],
	missing?: (abs: string) => Promise<string | null>
): Promise<FileAnswer> {
	if (!pathname.startsWith('/@fs/')) return { status: 404 };
	let abs: string;
	let real: string;
	try {
		abs = fileURLToPath(`file://${pathname.slice('/@fs'.length)}`);
		const file = abs;
		real = await fs.realpath(file).catch(async (error) => {
			const made = missing ? await missing(file) : null;
			if (!made) throw error;
			return made;
		});
	} catch {
		return { status: 404 };
	}
	for (const allowed of sets) {
		const { roots, files } = await resolveAllowed(allowed);
		if (files.has(real) || roots.some((root) => real === root || real.startsWith(root + path.sep)))
			return { status: 200, file: real, abs };
	}
	return { status: 403, abs };
}

type Entry = {
	allowed: Allowed;
	errors: string[];
	/** Frames a page was asked for and has not sent yet, by key. */
	awaited: Map<string, { bytes: number; done(frame: Buffer): void; fail(error: Error): void }>;
};

/** The request header that names the page asking (set with `page.setExtraHTTPHeaders`). */
export const PAGE_HEADER = 'x-visualfries-page';

export type ServedPage = {
	id: string;
	release(): void;
	receive(key: string, bytes: number): Promise<Buffer>;
};

/** Where a page posts a frame it was asked for. */
export const framePath = (key: string) => `/@frame/${key}`;

export type AssetServer = {
	/** The port it listens on (127.0.0.1), started on first call. */
	port(): Promise<number>;
	/**
	 * Registers a page that may load `allowed`; blocked requests go to `errors`. Returns the id the
	 * page sends in `PAGE_HEADER`, and the release to call when the page closes. `receive` waits
	 * for the page to post exactly `bytes` bytes to `framePath(key)`.
	 */
	allow(allowed: Allowed, errors: string[]): ServedPage;
	close(): Promise<void>;
};

/** Takes a frame a page posts: only one it was asked for, of exactly the size expected. */
async function receiveFrame(
	entry: Entry,
	pathname: string,
	req: http.IncomingMessage,
	res: http.ServerResponse
) {
	const wait = entry.awaited.get(pathname);
	if (!wait || Number(req.headers['content-length']) !== wait.bytes) {
		req.resume();
		return void res.writeHead(400).end();
	}
	entry.awaited.delete(pathname);
	const frame = Buffer.allocUnsafe(wait.bytes);
	let at = 0;
	try {
		for await (const part of req) at += (part as Buffer).copy(frame, at);
		if (at !== wait.bytes) throw new Error(`the page sent ${at} of ${wait.bytes} bytes`);
	} catch (error) {
		wait.fail(error as Error);
		return void res.destroy();
	}
	res.writeHead(204).end();
	wait.done(frame);
}

/**
 * One server for the process. Each page only gets what it registered. `missing` and `prepare`
 * let a file be made on request (see `answerFile`); `prepare` answers the file to send.
 */
export function createAssetServer(
	opts: {
		missing?: (abs: string) => Promise<string | null>;
		prepare?: (real: string) => Promise<string>;
	} = {}
): AssetServer {
	const entries = new Map<string, Entry>();
	let next = 0;
	let listening: Promise<number> | null = null;
	let server: http.Server | null = null;

	async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
		const entry = entries.get(String(req.headers[PAGE_HEADER] ?? ''));
		if (!entry) return void res.writeHead(403).end();
		const { pathname } = new URL(req.url ?? '/', 'http://visualfries.local');
		if (req.method === 'POST') return receiveFrame(entry, pathname, req, res);
		// Chromium asks a real server for one; a 404 would land in the page's console errors.
		if (pathname === '/favicon.ico') return void res.writeHead(204).end();
		const answer = await answerFile(pathname, [entry.allowed], opts.missing);
		if (answer.status === 403) {
			entry.errors.push(`Blocked a request outside the project: ${answer.abs}`);
			return void res.writeHead(403).end();
		}
		if (answer.status === 404) return void res.writeHead(404).end();
		let file = answer.file;
		try {
			file = (await opts.prepare?.(file)) ?? file;
		} catch (error) {
			entry.errors.push((error as Error).message);
			return void res.writeHead(404).end();
		}
		try {
			const { size } = await fs.stat(file);
			res.writeHead(200, {
				'content-type': contentType(answer.abs),
				'content-length': size,
				'cache-control': 'no-store'
			});
			if (req.method === 'HEAD') return void res.end();
			const stream = createReadStream(file);
			stream.on('error', () => res.destroy());
			stream.pipe(res);
		} catch {
			if (!res.headersSent) res.writeHead(404);
			res.end();
		}
	}

	return {
		port() {
			listening ??= new Promise<number>((resolve, reject) => {
				server = http.createServer((req, res) => {
					handle(req, res).catch(() => {
						if (!res.headersSent) res.writeHead(500);
						res.end();
					});
				});
				// Never keeps the process alive on its own.
				server.unref();
				server.once('error', reject);
				server.listen(0, '127.0.0.1', () => {
					const address = server!.address();
					resolve(typeof address === 'object' && address ? address.port : 0);
				});
			});
			return listening;
		},
		allow(allowed, errors) {
			const id = `${process.pid}-${++next}-${Math.random().toString(36).slice(2)}`;
			const awaited: Entry['awaited'] = new Map();
			entries.set(id, { allowed, errors, awaited });
			return {
				id,
				release() {
					entries.delete(id);
					for (const wait of awaited.values()) wait.fail(new Error('the page closed'));
					awaited.clear();
				},
				receive: (key, bytes) =>
					new Promise((done, fail) => awaited.set(framePath(key), { bytes, done, fail }))
			};
		},
		async close() {
			const s = server;
			server = null;
			listening = null;
			if (s) await new Promise<void>((r) => s.close(() => r()));
		}
	};
}
