// Static server for the live preview, on 127.0.0.1 only: the page, and /@fs/<abs> inside allow.json.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const [dir, port = '4877'] = process.argv.slice(2);
const root = path.resolve(dir);
const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.json': 'application/json',
	'.mp4': 'video/mp4',
	'.m4a': 'audio/mp4',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.ttf': 'font/ttf',
	'.woff2': 'font/woff2',
	'.wav': 'audio/wav',
	'.svg': 'image/svg+xml'
};
const allowed = (abs) => {
	const { roots, files } = JSON.parse(fs.readFileSync(path.join(root, 'allow.json'), 'utf8'));
	return files.includes(abs) || roots.some((r) => abs === r || abs.startsWith(r + path.sep));
};
http
	.createServer((req, res) => {
		const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
		const abs = url.startsWith('/@fs/')
			? path.normalize(url.slice(4))
			: path.join(root, path.normalize(url === '/' ? '/index.html' : url));
		if (
			(url.startsWith('/@fs/') && !allowed(abs)) ||
			(!url.startsWith('/@fs/') && !abs.startsWith(root))
		) {
			res.writeHead(403).end();
			return;
		}
		fs.stat(abs, (err, st) => {
			if (err || !st.isFile()) return res.writeHead(404).end();
			const type = TYPES[path.extname(abs).toLowerCase()] ?? 'application/octet-stream';
			const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
			const headers = {
				'Content-Type': type,
				'Accept-Ranges': 'bytes',
				'Cache-Control': 'no-cache'
			};
			if (range) {
				const start = range[1] ? +range[1] : st.size - +range[2];
				const end = range[1] && range[2] ? Math.min(+range[2], st.size - 1) : st.size - 1;
				res.writeHead(206, {
					...headers,
					'Content-Range': `bytes ${start}-${end}/${st.size}`,
					'Content-Length': end - start + 1
				});
				fs.createReadStream(abs, { start, end }).pipe(res);
			} else {
				res.writeHead(200, { ...headers, 'Content-Length': st.size });
				fs.createReadStream(abs).pipe(res);
			}
		});
	})
	.listen(+port, '127.0.0.1', () => console.log(`serving ${root} on 127.0.0.1:${port}`));
