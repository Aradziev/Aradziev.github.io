// Field Guide service worker: works offline (handy at the beach). Bump CACHE when files change.
const CACHE = 'fish-v13';
const SHELL = ["./", "index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-180.png", "bg/kelp-tall.webp", "bg/kelp-wide.webp", "img/01-4787ba05.jpg", "img/02-335042be.jpg", "img/03-757a498a.jpg", "img/07-db157e85.jpg", "img/08-1eb8a39d.jpg", "img/09-d8170004.jpg", "img/10-49e28a0a.jpg", "img/11-e6732db3.jpg", "img/12-5eaf42fc.jpg", "img/16-7354e969.jpg", "img/17-41e71ed1.jpg", "img/18-1289f840.jpg", "img/l01-37e76a98.jpg", "img/l02-cd3feecb.jpg", "img/l05-b3bfd305.jpg", "img/n04-62300e00.jpg", "img/n05-4f2550db.jpg", "img/n06-a66fc141.jpg", "img/n07-fd6d8da9.jpg", "img/n08-6fc37aad.jpg", "img/n09-82c1cb0b.jpg", "img/n13-c1abad18.jpg", "img/n14-6c9d7555.jpg", "img/n15-5fc3331c.jpg", "img/n22-a2c4df5a.jpg", "img/n23-c57389aa.jpg", "img/n24-868501e5.jpg", "img/n25-db0ee7bf.jpg", "img/n26-3889234b.jpg", "img/n27-e5ac262d.jpg", "img/n28-f7880a6d.jpg", "img/n29-da3f3516.jpg", "img/n30-1d640489.jpg", "img/x-barred1-57357feb.jpg", "img/x-barred2-2080ac43.jpg", "img/x-barred3-d2f668bf.jpg", "img/x-cab1-980f35e5.jpg", "img/x-cab2-d32e7dda.jpg", "img/x-cab3-3e77a801.jpg", "img/x-cuda1-078c1e9f.jpg", "img/x-cuda2-1f1c67a3.jpg", "img/x-cuda3-d66d7387.jpg", "img/x-gopher-5f54d5fc.jpg", "img/x-half1-7438e967.jpg", "img/x-half2-24e4e050.jpg", "img/x-half3-d9704db9.jpg", "img/x-kelprf-dee2023c.jpg", "img/x-scorp1-0cea1494.jpg", "img/x-scorp2-38498a94.jpg", "img/x-scorp3-4192675c.jpg", "img/x-treefish-a30aebf9.jpg"];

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
