// Caches the app shell so canvassers can open the report form with no signal.
// API calls are never cached; unsent reports wait in IndexedDB (see js/offline.js).
const CACHE = 'dcms-shell-v1';
const SHELL = ['/', '/index.html', '/styles.css', '/icon.svg', '/manifest.webmanifest',
  '/js/app.js', '/js/lib.js', '/js/charts.js', '/js/offline.js',
  '/js/views/dashboard.js', '/js/views/social.js', '/js/views/people.js', '/js/views/outreach.js', '/js/views/field.js', '/js/views/admin.js'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/hooks/')) return;
  // network first, fall back to cache (keeps the shell fresh after deploys)
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html'))));
});
