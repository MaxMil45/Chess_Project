const CACHE_NAME = 'knightforge-static-v5';
// Room for two complete builds, so an update never evicts files the open page still needs.
const MAX_CACHED_ASSETS = 140;

const shellUrl = () => new URL('./', self.registration.scope);

async function cachedAsset(cache, file) {
  const stored = await cache.match(file);
  if (stored) return stored;
  const asset = await fetch(file);
  if (!asset.ok || (asset.headers.get('content-type') || '').includes('text/html')) throw new Error(`Missing ${file}`);
  await cache.put(file, asset.clone());
  return asset;
}

/**
 * Stores the app shell, but only after every file it loads at start-up is stored too. The cached shell
 * is therefore always able to start, even offline or after a redeploy removed its files from the server.
 *
 * The stored copy also preloads the fonts. From this cache they arrive before the first layout, which
 * then runs once instead of twice. On a first visit they would only hold up the scripts.
 */
async function storeShell(response) {
  const cache = await caches.open(CACHE_NAME);
  const html = await response.text();
  const files = [...html.matchAll(/(?:src|href)="([^"]*assets\/[^"]+)"/g)].map((m) => new URL(m[1], shellUrl()).href);
  // On the first visit, lazy imports run before the worker controls the page.
  // Cache the same tabs and the two training datasets in the background.
  const training = html.match(/name="offline-training" content="([^"]+)"/)?.[1];
  if (training) {
    for (const path of training.split(' ')) {
      const url = new URL(path, shellUrl()).href;
      if (!files.includes(url)) files.push(url);
    }
  }
  const assets = await Promise.all(files.map((file) => cachedAsset(cache, file)));
  const fonts = new Set();
  for (const [i, file] of files.entries()) {
    if (!file.endsWith('.css')) continue;
    for (const m of (await assets[i].text()).matchAll(/url\(["']?([^"')]+\.woff2)["']?\)/g)) fonts.add(new URL(m[1], file).href);
  }
  await Promise.all([...fonts].map((font) => cachedAsset(cache, font)));
  const links = [...fonts].map((font) => `<link rel="preload" as="font" type="font/woff2" crossorigin href="${new URL(font).pathname}">`);
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  await cache.put(shellUrl(), new Response(html.replace('</head>', `${links.join('')}</head>`), { headers }));

  // Most assets now enter via storeShell. Never evict an unchanged file still used by this build.
  const prefix = new URL('assets/', shellUrl()).href;
  const keys = (await cache.keys()).filter((key) => key.url.startsWith(prefix));
  if (keys.length > MAX_CACHED_ASSETS) {
    const keep = new Set([...files, ...fonts]);
    const stale = keys.filter((key) => !keep.has(key.url));
    await Promise.all(stale.slice(0, keys.length - MAX_CACHED_ASSETS).map((key) => cache.delete(key)));
  }
}

const isShell = (response) =>
  response.status === 200 &&
  response.type === 'basic' &&
  (response.headers.get('content-type') || '').includes('text/html');

self.addEventListener('install', (event) => {
  event.waitUntil(
    fetch(shellUrl(), { cache: 'no-cache' }).then((response) => {
      if (!isShell(response)) throw new Error('App shell unavailable');
      return storeShell(response);
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('knightforge-static-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  const basePath = new URL(self.registration.scope).pathname;

  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    !url.pathname.startsWith(basePath)
  ) return;

  if (request.mode === 'navigate') {
    if (url.pathname !== basePath && url.pathname !== `${basePath}index.html`) return;
    // Start from the cache without waiting for the network, and fetch the current version for next time.
    const fresh = fetch(shellUrl(), { cache: 'no-cache' });
    const update = fresh.then((response) => (isShell(response) ? storeShell(response.clone()) : undefined)).catch(() => {});
    event.waitUntil(update);
    event.respondWith(
      caches
        .open(CACHE_NAME)
        .then((cache) => cache.match(shellUrl()))
        .then((cached) => cached ?? fresh)
    );
    return;
  }

  const relativePath = url.pathname.slice(basePath.length);
  const isStaticAsset =
    relativePath.startsWith('assets/') || relativePath.startsWith('stockfish/');
  if (!isStaticAsset) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) return cached;

      const response = await fetch(request);
      const contentType = response.headers.get('content-type') || '';
      if (response.status === 200 && response.type === 'basic' && !contentType.includes('text/html')) {
        try {
          await cache.put(request, response.clone());
          if (relativePath.startsWith('stockfish/')) {
            // Evict any older versioned stockfish directories when a new engine version is cached.
            const versionDir = relativePath.split('/').slice(0, 2).join('/') + '/';
            const stale = (await cache.keys()).filter((key) => {
              const rel = new URL(key.url).pathname.slice(basePath.length);
              return rel.startsWith('stockfish/') && !rel.startsWith(versionDir);
            });
            if (stale.length > 0) {
              await Promise.all(stale.map((key) => cache.delete(key)));
            }
          }
        } catch {
          /* ignore quota or cache errors */
        }
      }
      return response;
    })
  );
});
