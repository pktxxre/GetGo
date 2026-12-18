// Local test server for a fresh Expo static export, not a deployment server.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';

const root = resolve('.context/e2e-web');
const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2' };
await stat(resolve(root, 'index.html')); // Fail immediately rather than serve an absent build.

createServer(async (req, res) => {
  try {
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
    const path = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    const candidates = path === '/' ? ['/index.html'] : [path, `${path}.html`];
    if (/^\/(quest|user)\/[^/]+$/.test(path)) candidates.push(`/${path.split('/')[1]}/[id].html`);
    for (const candidate of candidates) {
      const file = resolve(root, `.${candidate}`);
      if (!file.startsWith(`${root}${sep}`)) continue;
      if (!(await stat(file).catch(() => null))?.isFile()) continue;
      res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store' });
      if (req.method === 'HEAD') res.end();
      else createReadStream(file).on('error', () => res.destroy()).pipe(res);
      return;
    }
    res.writeHead(404).end();
  } catch { res.writeHead(400).end(); }
}).listen(8082, '127.0.0.1', () => console.log('Serving the local Expo export on 127.0.0.1:8082'));
