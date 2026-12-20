// Workout App service worker: app works offline. Bump CACHE when files change.
const CACHE = 'bench-v18';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-180.png', 'img/plates.webp?v=2', 'img/plates-wide.webp', '../sync.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first for the page (so updates show up), cache fallback offline.
// Cache first for everything else (icons, fonts).
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).hostname.endsWith('workers.dev')) return; // live backend: never cache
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

// Rest timer: the Cloudflare backend sends an empty push when rest ends.
// If the app is on screen it beeps by itself, so only notify when it isn't.
// The alert re-buzzes every ~3 s so it stays up and vibrates for 10 s, then clears
// itself; tapping or swiping it away stops it early.
const ALERT_MS = 10000, REBUZZ_MS = 3300;
let restAlert = 0; // bumps when the user taps or dismisses, so the loop stops
const sleep = ms => new Promise(r => setTimeout(r, ms));
const appVisible = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  .then(list => list.some(c => c.visibilityState === 'visible'));
const showRest = () => self.registration.showNotification('Rest over — lift!', {
  body: 'Your rest timer is done.', icon: 'icon-192.png', badge: 'badge-96.png',
  tag: 'rest', renotify: true, requireInteraction: true, silent: false,
  vibrate: [600, 200, 600, 200, 600, 200, 600],
});
self.addEventListener('push', e => {
  const run = ++restAlert;
  e.waitUntil((async () => {
    if (await appVisible()) return;
    const end = Date.now() + ALERT_MS;
    await showRest();
    for (let i = 0; i < 2; i++) { // buzzes at 0, ~3 s and ~7 s
      await sleep(REBUZZ_MS);
      if (run !== restAlert || await appVisible()) return;
      await showRest();
    }
    await sleep(Math.max(0, end - Date.now()));
    if (run !== restAlert) return;
    (await self.registration.getNotifications({ tag: 'rest' })).forEach(n => n.close());
  })());
});
self.addEventListener('notificationclose', e => { if (e.notification.tag === 'rest') restAlert++; });
self.addEventListener('notificationclick', e => {
  e.notification.close();
  restAlert++;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const c = list.find(c => new URL(c.url).pathname.includes('/bench'));
    return c ? c.focus() : self.clients.openWindow('./');
  }));
});
