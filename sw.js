/* Raise VERSION whenever a file in vendor/ or icons/ changes. */
const VERSION = 'kwentakwarta-2';
const SHELL = ['./', 'config.js', 'manifest.webmanifest', 'privacy.html', 'vendor/figtree.woff2', 'vendor/bricolage.woff2', 'vendor/firebase-app-compat.js', 'vendor/firebase-auth-compat.js', 'vendor/firebase-firestore-compat.js', 'icons/icon-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => (k.startsWith('kwentakwarta-') || k.startsWith('kwentaflow-')) && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const keep = (r) => { if (r.ok) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); } return r; };
  if (/\/(vendor|icons)\//.test(url.pathname)) e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then(keep)));
  else e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(keep).catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || caches.match('./'))));
});
