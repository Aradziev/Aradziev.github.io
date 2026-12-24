// Service worker: opens offline. Bump CACHE when files change.
const CACHE = 'today-v37';
const SHELL = ['./', 'index.html', '../lock.js?v=1', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-180.png', 'bg-phone.webp', 'bg-wide.webp'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Page: network first so updates show up. API calls: never cached. Everything else: cache first.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).hostname.endsWith('workers.dev')) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put('index.html', copy)); return res; }).catch(() => caches.match('index.html')));
    return;
  }
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  })));
});

// Task-start alerts. The worker sends an empty push at a planned start time (it never knows what the
// task is). Here the phone pulls the list, decrypts it with its own keys and shows what's starting.
const kvGet = k => new Promise(res => {
  const r = indexedDB.open('today', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onerror = () => res(null);
  r.onsuccess = () => { try { const g = r.result.transaction('kv').objectStore('kv').get(k); g.onsuccess = () => res(g.result || null); g.onerror = () => res(null); } catch { res(null); } };
});
const ub64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const pad2 = n => String(n).padStart(2, '0');
const ymdL = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const toMin = s => { const [h, m] = (s || '0:0').split(':').map(Number); return h * 60 + m; };
const fm = x => { x = ((x % 1440) + 1440) % 1440; const h = Math.floor(x / 60), m = x % 60; return `${h % 12 || 12}${m ? ':' + pad2(m) : ''}`; };
const ap = x => ((x % 1440) + 1440) % 1440 < 720 ? 'AM' : 'PM';
const slotText = sl => { const a = toMin(sl.s), b = a + (+sl.m || 0); return ap(a) === ap(b) ? `${fm(a)}–${fm(b)} ${ap(b)}` : `${fm(a)} ${ap(a)}–${fm(b)} ${ap(b)}`; };
async function openRow(blob, keys, priv) {
  const dec = new TextDecoder();
  if (blob.startsWith('pk.')) {
    if (!priv) throw 0;
    const [, ep, iv, ct] = blob.split('.');
    const e = await crypto.subtle.importKey('raw', ub64(ep), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const k = await crypto.subtle.deriveKey({ name: 'ECDH', public: e }, priv, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub64(iv) }, k, ub64(ct))));
  }
  const [iv, ct] = blob.split('.');
  return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub64(iv) }, keys.aes, ub64(ct))));
}
async function startingNow() {
  const keys = await kvGet('keys'); if (!keys) return [];
  const r = await fetch(keys.api + '/todo/pull', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ list: keys.id, since: 0 }) });
  const rows = (await r.json()).rows || [], items = {};
  rows.sort((a, b) => (a.blob.startsWith('pk.') ? 1 : 0) - (b.blob.startsWith('pk.') ? 1 : 0));
  let priv = null;
  for (const row of rows) {
    try {
      if (row.blob.startsWith('pk.') && !priv) {
        const pj = items['cfg-schedule']?.priv || keys.priv;
        if (pj) priv = await crypto.subtle.importKey('jwk', JSON.parse(pj), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
      }
      const t = await openRow(row.blob, keys, priv); t.id = row.tid; t.updated = row.updated;
      if (!items[row.tid] || items[row.tid].updated <= row.updated) items[row.tid] = t;
    } catch {}
  }
  const now = new Date(), nowM = now.getHours() * 60 + now.getMinutes(), day = ymdL(now);
  return Object.values(items).filter(t => !t.deleted && !t.done && t.kind !== 'log' && t.kind !== 'cfg' && t.date === day && t.slot?.s && Math.abs(toMin(t.slot.s) - nowM) <= 3);
}
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let due = [];
    try { due = await startingNow(); } catch {}
    const opts = { icon: 'icon-192.png', badge: 'icon-192.png', vibrate: [400, 150, 400], requireInteraction: false, renotify: true };
    if (!due.length) return self.registration.showNotification('Time for your next task', { ...opts, body: 'Open Today to see what’s planned.', tag: 'today-next' });
    for (const t of due.slice(0, 3)) {
      const title = t.kind === 'shift' ? (t.text || 'Work') : (t.text || 'Next task');
      await self.registration.showNotification(title, { ...opts, body: (t.kind === 'shift' ? 'Shift starting' : 'Starting now') + ' · ' + slotText(t.slot), tag: 'today-' + t.id });
    }
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const c = list.find(c => new URL(c.url).pathname.includes('/t4qz8m'));
    return c ? c.focus() : self.clients.openWindow('./');
  }));
});
