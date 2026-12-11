const CACHE_NAME = 'knightforge-static-v2';
const MAX_CACHED_ASSETS = 80;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.add(new URL('./', self.registration.scope)))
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
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          // Keep the offline shell current so it points at chunks that still exist.
          if (response.ok && response.type === 'basic') {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(new URL('./', self.registration.scope), response.clone());
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (await cache.match(new URL('./', self.registration.scope))) ?? Response.error();
        })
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
      if (response.ok && response.type === 'basic') {
        await cache.put(request, response.clone());
        // Prune only hashed app chunks; never evict the (large, versioned) engine files.
        const keys = (await cache.keys()).filter((key) =>
          new URL(key.url).pathname.slice(basePath.length).startsWith('assets/')
        );
        if (keys.length > MAX_CACHED_ASSETS) {
          await Promise.all(keys.slice(0, keys.length - MAX_CACHED_ASSETS).map((key) => cache.delete(key)));
        }
      }
      return response;
    })
  );
});
