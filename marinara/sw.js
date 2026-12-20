// Recipe service worker: works offline in the kitchen. Bump CACHE when files change.
const CACHE = 'marinara-v1';
const SHELL = ["./", "index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-180.png", "img/crockpot.webp", "img/ingredients.webp", "img/tools3.webp", "img/mealprep2.webp", "img/bowl.webp"];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE && !k.startsWith('x-')).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first for the page and the shared sync script (so updates show up), cache fallback offline.
// Cache first for everything else (images, icons, fonts). The live backend and tide/weather APIs are never cached here.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.hostname.endsWith('workers.dev') || /noaa\.gov|open-meteo\.com|komoot\.io/.test(u.hostname)) return;
  if (req.mode === 'navigate' || u.pathname.endsWith('/sync.js') || u.pathname.endsWith('.js') && u.origin === location.origin) {
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req.mode === 'navigate' ? 'index.html' : req, copy)); }
      return res;
    }).catch(() => caches.match(req.mode === 'navigate' ? 'index.html' : req, { ignoreSearch: req.mode !== 'navigate' })));
    return;
  }
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  })));
});
