#!/usr/bin/env node
/**
 * Zero-dependency local HTTP preview server for the agy-market Web Storefront (`docs/`).
 * Auto-builds `docs/` if it has not been generated yet.
 *
 * Usage: node scripts/serve-site.mjs [--port 4173] [--host 127.0.0.1]
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from './build-site.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function parseFlag(argv, flag) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === flag && argv[i + 1]) return argv[i + 1];
    if (argv[i].startsWith(`${flag}=`)) return argv[i].slice(flag.length + 1);
  }
  return undefined;
}

export async function startSiteServer(opts = {}) {
  const dir = path.resolve(opts.dir ?? path.join(ROOT, 'docs'));
  const host = opts.host ?? '127.0.0.1';
  const parsedPort = Number.parseInt(String(opts.port ?? 4173), 10);
  const port = Number.isNaN(parsedPort) || parsedPort < 0 ? 4173 : parsedPort;

  if (!fs.existsSync(path.join(dir, 'index.html'))) {
    await buildSite({ outDir: dir, origin: `http://${host}:${port}` });
  }

  const server = http.createServer((req, res) => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    const reqUrl = new URL(req.url ?? '/', `http://${host}:${port}`);
    let pathname;
    try {
      pathname = decodeURIComponent(reqUrl.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    const candidate = path.resolve(dir, `.${pathname}`);
    if (candidate !== dir && !candidate.startsWith(dir + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    let filePath = candidate;
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, 'index.html');
    } else if (!fs.existsSync(filePath) && fs.existsSync(path.join(filePath, 'index.html'))) {
      filePath = path.join(filePath, 'index.html');
    }

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
    if (method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  return { server, url: `http://${host}:${actualPort}`, dir };
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isEntrypoint) {
  const port = parseFlag(process.argv.slice(2), '--port') ?? process.env['PORT'] ?? '4173';
  const host = parseFlag(process.argv.slice(2), '--host') ?? '127.0.0.1';
  startSiteServer({ port, host })
    .then(({ url, dir }) => {
      console.log(`[agy-market] Web storefront listening at ${url}`);
      console.log(`  English : ${url}/`);
      console.log(`  中文    : ${url}/zh/`);
      console.log(`  Catalog : ${url}/plugins.json`);
      console.log(`  Root    : ${dir}`);
    })
    .catch((err) => {
      console.error('[agy-market] Failed to start web storefront server:', err);
      process.exit(1);
    });
}
