/* Orbit service worker: offline app shell. Google APIs are never cached. Bump VERSION on each deploy. */
const VERSION = 'studydash-v27';
const SHELL = ['./', 'index.html', 'styles.css?v=27', 'ds.css?v=2', 'app.js?v=27', 'core.js?v=27', 'config.js', 'manifest.webmanifest',
  'icons/orbit-192.png', 'icons/orbit-512.png', 'icons/orbit-apple-touch.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Google APIs/sign-in go straight to network
  if (url.pathname.includes('/physiquelog/')) return; // Gym section has its own service worker (never fall back to Orbit's shell there)
  // Network-first so deploys show up immediately; fall back to cache offline.
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || (e.request.mode === 'navigate' ? caches.match('index.html') : undefined)))
  );
});
