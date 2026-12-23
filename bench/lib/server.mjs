import { X509Certificate, createHash } from 'node:crypto';
// Static HTTP/2 server that behaves like the Vercel deployment: headers from vercel.json,
// brotli bodies, and a simulated network. Latency and bandwidth are applied here, not in Chrome,
// so they also cover service-worker and Web-Worker requests, which DevTools throttling misses.
import http2 from 'node:http2';
import { execFileSync } from 'node:child_process';
import { brotliCompressSync, constants } from 'node:zlib';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.txt': 'text/plain', '.bin': 'application/octet-stream' };
const COMPRESS = new Set(['.html', '.js', '.css', '.json', '.svg', '.wasm', '.txt', '.bin']);

function certificate() {
  const dir = mkdtempSync(join(tmpdir(), 'kf-cert-'));
  // Own config file: some installs point OPENSSL_CONF at a file that does not exist.
  const conf = join(dir, "o.cnf");
  writeFileSync(conf, "[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=localhost\n[v3]\nsubjectAltName=DNS:localhost\n");
  const openssl = ['openssl', 'C:/Program Files/Git/mingw64/bin/openssl.exe', 'C:/Program Files/Git/usr/bin/openssl.exe'];
  for (const bin of openssl) {
    try {
      execFileSync(bin, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-config', conf, '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore', env: { ...process.env, OPENSSL_CONF: conf } });
      return { key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) };
    } catch { /* try the next one */ }
  }
  throw new Error('openssl is required for the benchmark certificate (it ships with Git for Windows).');
}
let cert;

export async function serve(root, { rttMs = 0, mbps = 0, extra = {}, port = 0 } = {}) {
  cert ??= certificate();
  // Chrome trusts exactly this key. A blanket --ignore-certificate-errors would switch off its HTTP cache.
  globalThis.__kfSpki ??= createHash('sha256').update(new X509Certificate(cert.cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  root = resolve(root);
  const rules = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')).headers.map((h) => ({ re: new RegExp(`^${h.source}$`), headers: h.headers }));
  const cache = new Map();
  const net = { rttMs, mbps };
  const log = [];
  let freeAt = 0; // the shared link is busy until this time

  const load = (path) => {
    if (cache.has(path)) return cache.get(path);
    let raw = extra[path];
    const file = path === '/' ? '/index.html' : path;
    if (raw === undefined) {
      const full = join(root, file);
      if (!full.startsWith(root + sep) || !existsSync(full) || !statSync(full).isFile()) return null;
      raw = readFileSync(full);
    }
    raw = Buffer.from(raw);
    const ext = extname(file);
    const zip = COMPRESS.has(ext);
    const body = zip ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }) : raw;
    const entry = { body, zip, type: TYPES[ext] ?? 'application/octet-stream' };
    cache.set(path, entry);
    return entry;
  };

  const server = http2.createSecureServer({ ...cert, allowHTTP1: true });
  server.on('request', (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'https://localhost').pathname);
    const hit = load(path);
    const headers = {};
    for (const r of rules) if (r.re.test(path === '/' ? '/index.html' : path) || r.re.test(path)) for (const h of r.headers) headers[h.key.toLowerCase()] = h.value;
    if (!hit) {
      setTimeout(() => { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); }, net.rttMs);
      return;
    }
    const etag = `"${hit.body.length.toString(36)}-${path.length}"`;
    const notModified = req.headers['if-none-match'] === etag;
    log.push({ path, bytes: notModified ? 0 : hit.body.length });
    const now = performance.now();
    const cost = net.mbps && !notModified ? (hit.body.length * 8) / (net.mbps * 1000) : 0;
    freeAt = Math.max(freeAt, now + net.rttMs) + cost;
    setTimeout(() => {
      if (res.stream?.destroyed) return;
      if (notModified) { res.writeHead(304, { ...headers, etag }); res.end(); return; }
      res.writeHead(200, { ...headers, 'content-type': hit.type, etag, ...(hit.zip ? { 'content-encoding': 'br' } : {}) });
      res.end(hit.body);
    }, freeAt - now);
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return {
    url: `https://localhost:${server.address().port}`,
    net,
    log,
    warm: (paths) => paths.forEach(load),
    close: () => { server.close(); },
  };
}
