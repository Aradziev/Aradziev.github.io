// Dive Forecast service worker: app works offline. Bump CACHE when files change.
const CACHE = 'dive-v45';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-180.png', 'img/abalone-top.webp'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== 'dive-settings').map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first for the page (so updates show up), cache fallback offline.
// Cache first for everything else (icons, fonts).
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).hostname.endsWith('workers.dev')) return; // live backend: never cache
  if (new URL(req.url).pathname.includes('/data/')) {
    const key = new URL(req.url); key.search = '';
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key.href, copy)); }
      return res;
    }).catch(() => caches.match(key.href)));
    return;
  }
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

// Good-day alerts: the Cloudflare backend sends an empty push after the morning forecast when
// a day this week newly reaches the rating you picked. The text is built here from the latest forecast.
const WIN = /(\d{1,2}):(\d{2})\s*(AM|PM)?\s*[\u2013-]\s*(\d{1,2}):(\d{2})\s*(AM|PM)/i;
const localISO = d => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
async function goodDay() {
  let thr = 3;
  try { const r = await (await caches.open('dive-settings')).match('notify-threshold'); if (r) thr = +(await r.text()) || 3; } catch {}
  const d = await (await fetch('data/forecast.json?t=' + Date.now(), { cache: 'no-store' })).json();
  const now = new Date(), today = localISO(now), tmr = localISO(new Date(now.getTime() + 864e5));
  const mins = now.getHours() * 60 + now.getMinutes();
  const vm = v => { const p = String(v || '').split(/[-\u2013]/).map(Number); return p[1] ? (p[0] + p[1]) / 2 : p[0] || 0; };
  const rows = (d.outlook || []).filter(r => r.date >= today && +r.rank >= 1 && +r.rank <= 3 && +r.score >= thr)
    .filter(r => { if (r.date !== today) return true; const m = String(r.best_time || '').replace('\u2248', '').match(WIN);
      if (!m) return true; const h = (+m[4] % 12) + (m[6].toUpperCase() === 'PM' ? 12 : 0); return mins < h * 60 + +m[5]; })
    .sort((a, b) => b.score - a.score || vm(b.vis_ft) - vm(a.vis_ft) || (a.date < b.date ? -1 : 1));
  if (!rows[0]) return null;
  const days = new Set(rows.map(r => r.date));
  const r = rows[0];
  const when = r.date === today ? 'today' : r.date === tmr ? 'tomorrow' : r.day.replace(/ \d+\/\d+$/, '') + ' ' + (r.day.match(/\d+\/\d+$/) || [''])[0];
  return { r, when, others: days.size - 1 };
}
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let title = 'Good dive coming up', body = 'Open Dive Forecast for the details.';
    try {
      const g = await goodDay();
      if (g) {
        const r = g.r;
        title = `${r.spot}: ${r.score}/5 ${g.when.startsWith('to') ? g.when : 'on ' + g.when}`;
        body = `${r.vis_ft} ft visibility, ${String(r.surge || '').toLowerCase()} surge${r.best_time ? '. Go ' + r.best_time : ''}.`
          + (g.others ? ` ${g.others} other good day${g.others > 1 ? 's' : ''} this week.` : '');
      }
    } catch {}
    await self.registration.showNotification(title, { body, icon: 'icon-192.png', badge: 'badge-96.png', tag: 'dive-good-day', renotify: true });
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const c = list.find(c => new URL(c.url).pathname.includes('/dive'));
    return c ? c.focus() : self.clients.openWindow('./');
  }));
});
