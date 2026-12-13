// Field Guide service worker: works offline (handy at the beach). Bump CACHE when files change.
const CACHE = 'fish-v11';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-180.png', 'bg/kelp-tall.webp', 'bg/kelp-wide.webp', 'img/l01-37e76a98.jpg','img/l02-cd3feecb.jpg','img/l05-b3bfd305.jpg','img/01-4787ba05.jpg','img/02-335042be.jpg','img/03-757a498a.jpg','img/07-db157e85.jpg','img/08-1eb8a39d.jpg','img/09-d8170004.jpg','img/10-49e28a0a.jpg','img/11-e6732db3.jpg','img/12-5eaf42fc.jpg','img/16-7354e969.jpg','img/17-41e71ed1.jpg','img/18-1289f840.jpg','img/n04-62300e00.jpg','img/n05-4f2550db.jpg','img/n06-a66fc141.jpg','img/n07-fd6d8da9.jpg','img/n08-6fc37aad.jpg','img/n09-82c1cb0b.jpg','img/n13-c1abad18.jpg','img/n14-6c9d7555.jpg','img/n15-5fc3331c.jpg','img/n22-a2c4df5a.jpg','img/n23-c57389aa.jpg','img/n24-868501e5.jpg','img/n25-db0ee7bf.jpg','img/n26-3889234b.jpg','img/n27-e5ac262d.jpg','img/n28-f7880a6d.jpg','img/n29-da3f3516.jpg','img/n30-1d640489.jpg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first for the page (so updates show up), cache fallback offline.
// Cache first for everything else (photos, icons, fonts).
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(res => {
      const copy = res.clone(); caches.open(CACHE).then(c => c.put('index.html', copy)); return res;
    }).catch(() => caches.match('index.html')));
    return;
  }
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  })));
});
