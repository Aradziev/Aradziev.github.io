// Field Guide service worker: works offline (handy at the beach). Bump CACHE when files change.
const CACHE = 'fish-v5';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-180.png', 'bg/kelp-tall.webp', 'bg/kelp-wide.webp', 'img/01-4787ba05.jpg','img/02-335042be.jpg','img/03-757a498a.jpg','img/04-a0779915.jpg','img/05-55e585f4.jpg','img/06-d84bb9c2.jpg','img/07-db157e85.jpg','img/08-1eb8a39d.jpg','img/09-d8170004.jpg','img/10-49e28a0a.jpg','img/11-e6732db3.jpg','img/12-5eaf42fc.jpg','img/13-a2297426.jpg','img/14-1315af14.jpg','img/15-61c69332.jpg','img/16-7354e969.jpg','img/17-41e71ed1.jpg','img/18-1289f840.jpg','img/19-0224801c.jpg','img/20-1d6dd6bd.jpg','img/21-029fb8e0.jpg','img/22-55e9ee33.jpg','img/23-4609c987.jpg','img/24-8ea832c9.jpg','img/25-e31c6fea.jpg','img/26-0ecab27d.jpg','img/27-248593f8.jpg','img/28-c9827d14.jpg','img/29-caff7067.jpg','img/30-ebc7cb9c.jpg'];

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
