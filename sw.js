// Offline shell. Caches only the app's own code, fonts and icons; your data lives encrypted in IndexedDB, never here.
const VERSION = 'tijori-v13';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'css/fonts.css',
  'js/app.js', 'js/crypto.js', 'js/sync.js', 'js/merge.js', 'js/config.js', 'js/store.js', 'js/calc.js', 'js/types.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-180.png', 'icons/icon-maskable-512.png',
  ...['Barlow-400', 'Barlow-500', 'Barlow-600', 'BarlowCondensed-500', 'BarlowCondensed-600', 'BarlowCondensed-700']
    .flatMap((f) => [`fonts/${f}-latin.woff2`, `fonts/${f}-latin-ext.woff2`]),
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Same-origin GETs: network first so updates arrive at once, cache as the offline fallback.
// Anything cross-origin (the optional NAV lookup) is left alone and goes straight to the network.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const res = await fetch(e.request, { cache: 'no-cache' });
      if (res.ok && !url.search) cache.put(e.request, res.clone()); // never store ?code=… sign-in URLs
      return res;
    } catch {
      return (await cache.match(e.request, { ignoreSearch: true }))
        || (e.request.mode === 'navigate' ? cache.match('index.html') : Response.error());
    }
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const win = list.find((c) => 'focus' in c);
    if (win) { win.navigate?.('./#reminders'); return win.focus(); }
    return self.clients.openWindow('./#reminders');
  }));
});
