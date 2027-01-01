// aradziev-api: one Worker serving the site's apps.
//
//   GET  /health
//   POST /dive/logs                 anyone: submit a dive (owner code => approved at once)
//   GET  /dive/logs                 approved logs (the daily forecast reads these)
//   GET  /dive/logs/pending         owner: review queue
//   GET  /dive/feed                 which copy of the forecast the good-day alerts read, and its time
//   POST /dive/logs/:id/approve     owner
//   POST /dive/logs/:id/reject      owner
//   GET  /push/key                  public VAPID key for subscribing
//   POST /push/timer                {subscription, seconds} start/replace this phone's rest alert
//   POST /push/cancel               {subscription}
//   POST /push/dive/subscribe       {subscription, threshold} Dive Forecast good-day alerts
//   POST /push/dive/unsubscribe     {subscription}
//   POST /push/review/subscribe     {subscription} owner: an alert when someone's dive log waits for review
//   POST /push/review/unsubscribe   {subscription}
//   GET  /tiles/<path>              depth-map tiles from R2 (once R2 is on)
//   POST /sync/push                 {id, app, data} store an app's encrypted backup
//   POST /sync/pull                 {id, app} read it back (data is ciphertext; only the phone can decrypt)
//   POST /todo/pull                 {list, since} encrypted to-do rows changed since a server seq
//   POST /todo/push                 {list, rows:[{tid, updated, blob}]} store rows (newest edit wins)
//   POST /todo/ics                  {list, url} fetch a work-schedule calendar feed (ICS) for the Today app
//   POST /todo/sched/set            {list, url, pub} turn on the daily 4 AM schedule check (pub = app's public key)
//   POST /todo/sched/del            {list} turn it off
//   POST /todo/sched/status         {list} when it last ran and how it went
//   POST /todo/remind/sub           {list, subscription} this device gets an alert when a planned task starts
//   POST /todo/remind/unsub         {list, subscription}
//   POST /todo/remind/times         {list, times:[ms]} start times of upcoming planned tasks (times only, no names)
//   GET  /cam/checks                Scripps Pier cam uptime log (checked hourly in daylight, see cam.js)
//
// Every morning (cron in wrangler.toml) the Worker reads the dive forecast and sends one empty
// push to each Dive Forecast subscriber when a day this week newly reaches their rating.
//
// Owner routes need header  Authorization: Bearer <OWNER_CODE>  (a Worker secret).
// Ten wrong codes in a row lock that visitor out, a minute at first and then longer, even with the right code (ownerCheck).

import { DurableObject } from 'cloudflare:workers';
import { camCheck, camList } from './cam.js';

const SPOTS = new Set(['carlsbad', 'leucadia', 'solana', 'shores', 'boomer', 'wipeout',
  'windansea', 'oceanbeach', 'sunsetcliffs', 'lajolla', 'pointloma', 'moonlight',
  // the Pacific map's other beaches (undertopo.com/pacific)
  'danapoint', 'woodscove', 'shawsdivers', 'crescentbay', 'reefpoint', 'littlecorona', 'whitepoint', 'terranea',
  'pelicancove', 'christmastree', 'flatrock', 'malagacove', 'vetspark', 'escondido', 'pointdume', 'westward',
  'nicholas', 'countyline', 'deercreek', 'silverstrand', 'rincon', 'carpinteria', 'butterfly', 'mesalane',
  'arroyoburro', 'coaloil', 'refugio', 'tajiguas', 'casino', 'loverscove', 'descanso', 'twoharbors', 'parsons',
  'littleharbor', 'shellbeachslo', 'spooners', 'leffingwell', 'sansimeon', 'jadecove', 'sanddollar', 'partington',
  'breakwater', 'mcabee', 'loverspoint', 'coralstreet', 'stillwaterpb', 'carmelriver', 'monastery', 'whalers',
  'pleasurepoint', 'davenportlanding', 'greyhoundrock', 'pigeonpoint', 'mossbeach', 'shellbeachson', 'fortross',
  'reefcamp', 'timbercove', 'stillwaterson', 'oceancove', 'gerstle', 'fiskmill', 'anchorbay', 'arenacove', 'albion',
  'vandamme', 'russiangulch', 'caspar', 'glassbeach', 'lagunapoint', 'sheltercove', 'trinidad', 'crescentcity',
  'sharkscove', 'threetables', 'waimeaoahu', 'electric', 'makaha', 'hanauma', 'kaimana', 'magicisland', 'makaipier',
  'honolua', 'mokuleia', 'kapalua', 'napili', 'kahekili', 'blackrock', 'mala', 'olowalu', 'keawakapu', 'ulua',
  'makena', 'maluaka', 'ahihi', 'laperouse', 'hulopoe', 'kumimi', 'koloa', 'poipu', 'lawai', 'tunnels', 'kee', 'anini',
  'hideaways', 'lydgate', 'twostep', 'kealakekua', 'hookena', 'kahaluu', 'kailuapier', 'oldairport', 'honokohau',
  'wawaloli', 'puako', 'waialea', 'hapuna', 'maunakea', 'richardson', 'carlsmith']);
const MAX_PER_HOUR = 5;          // public submissions per IP per hour
// Wrong owner codes in a row, per visitor: the 10th locks for 1 minute, the 15th for 5, the 20th for 15, then every 5th for an hour.
const LOCKS = [[10, 1], [15, 5], [20, 15], [25, 60]], MIN = 60 * 1000, DAY = 24 * 60 * MIN;
const MAX_TIMER_S = 60 * 60;     // longest rest timer

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const cors = {
      'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0] || '',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    // Browsers may only write from the site itself.
    if (req.method === 'POST' && origin && !allowed.includes(origin)) return json({ error: 'origin' }, 403, cors);

    try {
      const p = url.pathname.replace(/\/+$/, '') || '/';
      if (p === '/health') return json({ ok: true }, 200, cors);
      if (p.startsWith('/dive/')) return await dive(req, env, p, cors, ctx);
      if (p.startsWith('/push/')) return await push(req, env, p, cors);
      if (p.startsWith('/tiles/')) return await tiles(req, env, p, cors, ctx);
      if (p.startsWith('/sync/')) return await sync(req, env, p, cors);
      if (p === '/cam/checks' && req.method === 'GET') return json({ until: env.CAM_UNTIL || null, checks: await camList(env) }, 200, { ...cors, 'Cache-Control': 'max-age=60' });
      if (p.startsWith('/todo/')) return await todo(req, env, p, cors);
      return json({ error: 'not found' }, 404, cors);
    } catch (e) {
      return json({ error: 'server', detail: String(e && e.message || e) }, 500, cors);
    }
  },
  // Cron: a few tries after the 7 AM forecast; each run sends at most once per forecast.
  async scheduled(event, env, ctx) {
    if (event.cron === '55 * * * *') {
      ctx.waitUntil(reviewAlert(env).then(m => console.log('review alert:', m)).catch(e => console.log('review alert failed:', e))); // reports that came right after the last alert
      if (env.CAM_UNTIL && laDate(new Date(event.scheduledTime)) > env.CAM_UNTIL) return; // finished
      ctx.waitUntil(camCheck(env, event.scheduledTime).then(m => console.log('cam check:', m)));
      return;
    }
    // 11:00 and 12:00 UTC cover 4 AM Pacific in both PDT and PST; only the one that is 4 AM runs.
    if (event.cron === '0 11,12 * * *') {
      if (laParts(new Date()).hour === 4 || env.SCHED_ANY_HOUR) ctx.waitUntil(schedAll(env).then(m => console.log('schedule check:', m)));
      return;
    }
    ctx.waitUntil(diveAlerts(env).then(m => console.log('dive alerts:', m)).catch(e => console.log('dive alerts failed:', e)));
  },
};

// ---------- dive logs ----------
async function dive(req, env, p, cors, ctx) {
  const who = await ownerCheck(req, env);   // {ok} | {ok:false, left} | {locked, wait}
  if (who.locked) return json({ error: 'too many wrong owner codes, try again later', locked: true, wait_s: who.wait }, 429, { ...cors, 'Retry-After': String(who.wait) });
  if (p === '/dive/logs' && req.method === 'POST') {
    const b = await body(req);
    const owner = who.ok;
    const d = {
      date: String(b.date || ''), spot_id: String(b.spot_id || ''),
      score: num(b.score, 1, 5), vis_low_ft: int(b.vis_low_ft, 0, 120), vis_high_ft: int(b.vis_high_ft, 0, 120),
      note: String(b.note || '').slice(0, 500), name: String(b.name || '').slice(0, 40),
      dive_time: /^\d{2}:\d{2}$/.test(String(b.time || '')) ? String(b.time) : null,
      surge: ['Low', 'Medium', 'High'].includes(b.surge) ? b.surge : null,
      water_f: num(b.water_f, 40, 90),
      activity: ['freedive', 'spear', 'scuba'].includes(b.activity) ? b.activity : null,
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return json({ error: 'date' }, 400, cors);
    const age = (Date.now() - Date.parse(d.date + 'T12:00:00Z')) / 864e5;
    if (!(age > -1.5 && age < 31)) return json({ error: 'date must be within the last 30 days' }, 400, cors);
    if (!SPOTS.has(d.spot_id)) return json({ error: 'spot' }, 400, cors);
    if (d.score == null && d.vis_low_ft == null) return json({ error: 'give a rating or visibility' }, 400, cors);
    if (d.vis_low_ft != null && d.vis_high_ft != null && d.vis_high_ft < d.vis_low_ft) [d.vis_low_ft, d.vis_high_ft] = [d.vis_high_ft, d.vis_low_ft];
    if (b.website) return json({ ok: true, status: 'pending' }, 200, cors); // honeypot field

    const ip = await sha(req.headers.get('CF-Connecting-IP') || 'x');
    if (!owner) {
      const since = new Date(Date.now() - 3600e3).toISOString();
      const r = await env.DB.prepare('SELECT COUNT(*) n FROM dive_logs WHERE ip_hash=? AND created_at>?').bind(ip, since).first();
      if (r.n >= MAX_PER_HOUR) return json({ error: 'too many logs, try again later' }, 429, cors);
    }
    const status = owner ? 'approved' : 'pending';
    const now = new Date().toISOString();
    const res = await env.DB.prepare(`INSERT INTO dive_logs (created_at,date,spot_id,score,vis_low_ft,vis_high_ft,note,name,status,source,ip_hash,reviewed_at,dive_time,surge,water_f,activity)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(now, d.date, d.spot_id, d.score, d.vis_low_ft, d.vis_high_ft, d.note, d.name,
      status, owner ? 'owner' : 'public', ip, owner ? now : null, d.dive_time, d.surge, d.water_f, d.activity).run();
    if (!owner) ctx.waitUntil(reviewAlert(env).catch(e => console.log('review alert failed:', e)));
    return json({ ok: true, id: res.meta.last_row_id, status }, 200, cors);
  }
  if (p === '/dive/logs' && req.method === 'GET') {
    // anyone can read this list: never the name or the notes (undertopo.com/privacy promises that)
    const { results } = await env.DB.prepare(`SELECT id,date,spot_id,score,vis_low_ft,vis_high_ft,source,created_at,dive_time,surge,water_f,activity
      FROM dive_logs WHERE status='approved' ORDER BY date DESC, id DESC LIMIT 500`).all();
    return json({ logs: results }, 200, { ...cors, 'Cache-Control': 'max-age=60' });
  }
  if (p === '/dive/feed' && req.method === 'GET') { const g = await diveFeed(); return json({ from: g && g.f, generated_at: g && g.d.generated_at }, 200, cors); }
  if (!who.ok) return json({ error: env.OWNER_CODE ? 'owner code required' : 'OWNER_CODE secret not set', left: who.left }, 401, cors);
  if (p === '/dive/logs/pending' && req.method === 'GET') {
    const { results } = await env.DB.prepare(`SELECT id,created_at,date,spot_id,score,vis_low_ft,vis_high_ft,note,name,dive_time,surge,water_f,activity
      FROM dive_logs WHERE status='pending' ORDER BY id`).all();
    return json({ logs: results }, 200, cors);
  }
  const m = p.match(/^\/dive\/logs\/(\d+)\/(approve|reject)$/);
  if (m && req.method === 'POST') {
    const st = m[2] === 'approve' ? 'approved' : 'rejected';
    const r = await env.DB.prepare('UPDATE dive_logs SET status=?, reviewed_at=? WHERE id=?').bind(st, new Date().toISOString(), +m[1]).run();
    return json({ ok: r.meta.changes > 0, status: st }, r.meta.changes ? 200 : 404, cors);
  }
  return json({ error: 'not found' }, 404, cors);
}

// ---------- push (Workout App rest timer) ----------
async function push(req, env, p, cors) {
  if (p === '/push/key' && req.method === 'GET') {
    const k = await vapid(env);
    return json({ key: k.pub }, 200, cors);
  }
  if ((p === '/push/timer' || p === '/push/cancel') && req.method === 'POST') {
    const b = await body(req);
    const ep = b.subscription && b.subscription.endpoint;
    if (!ep || !/^https:\/\//.test(ep)) return json({ error: 'subscription' }, 400, cors);
    const id = await sha(ep);
    await env.DB.prepare('INSERT OR REPLACE INTO push_subs (id,endpoint,app,created_at) VALUES (?,?,?,?)')
      .bind(id, ep, 'workout', new Date().toISOString()).run();
    const stub = env.TIMERS.get(env.TIMERS.idFromName(id));
    if (p === '/push/cancel') { await stub.cancel(); return json({ ok: true }, 200, cors); }
    const s = num(b.seconds, 1, MAX_TIMER_S);
    if (s == null) return json({ error: 'seconds' }, 400, cors);
    const at = await stub.schedule(ep, Date.now() + s * 1000);
    return json({ ok: true, at }, 200, cors);
  }
  if ((p === '/push/review/subscribe' || p === '/push/review/unsubscribe') && req.method === 'POST') {
    const b = await body(req);
    const ep = b.subscription && b.subscription.endpoint;
    if (!ep || !/^https:\/\//.test(ep)) return json({ error: 'subscription' }, 400, cors);
    const id = await sha(ep);
    if (p === '/push/review/unsubscribe') {
      await env.DB.prepare("DELETE FROM push_subs WHERE id=? AND app='review'").bind(id).run();
      return json({ ok: true }, 200, cors);
    }
    const who = await ownerCheck(req, env);
    if (who.locked) return json({ error: 'too many wrong owner codes, try again later', locked: true, wait_s: who.wait }, 429, { ...cors, 'Retry-After': String(who.wait) });
    if (!who.ok) return json({ error: 'owner code required', left: who.left }, 401, cors);
    await env.DB.prepare('INSERT OR REPLACE INTO push_subs (id,endpoint,app,created_at) VALUES (?,?,?,?)')
      .bind(id, ep, 'review', new Date().toISOString()).run();
    return json({ ok: true }, 200, cors);
  }
  if ((p === '/push/dive/subscribe' || p === '/push/dive/unsubscribe') && req.method === 'POST') {
    const b = await body(req);
    const ep = b.subscription && b.subscription.endpoint;
    if (!ep || !/^https:\/\//.test(ep)) return json({ error: 'subscription' }, 400, cors);
    const id = await sha(ep);
    if (p === '/push/dive/unsubscribe') {
      await env.DB.prepare("DELETE FROM push_subs WHERE id=? AND app='dive'").bind(id).run();
      return json({ ok: true }, 200, cors);
    }
    const t = num(b.threshold, 1, 5) ?? 3;
    await env.DB.prepare('INSERT OR REPLACE INTO push_subs (id,endpoint,app,created_at,threshold,alerted_days) VALUES (?,?,?,?,?,NULL)')
      .bind(id, ep, 'dive', new Date().toISOString(), t).run();
    return json({ ok: true, threshold: t }, 200, cors);
  }
  return json({ error: 'not found' }, 404, cors);
}

// ---------- a dive log waits for review: tell the owner ----------
// Right after someone sends one, at most once every 15 minutes; the hourly cron picks up those that came in between.
// Only logs newer than the last alert count, so one left waiting doesn't alert again and again.
const REVIEW_GAP = 15 * MIN;
async function reviewAlert(env) {
  const { results } = await env.DB.prepare("SELECT id,endpoint FROM push_subs WHERE app='review'").all();
  if (!results.length) return 'nobody to tell';
  const now = new Date().toISOString();
  const last = (await env.DB.prepare("SELECT v FROM config WHERE k='review-alerted'").first())?.v || '';
  const r = await env.DB.prepare("SELECT MAX(created_at) t FROM dive_logs WHERE status='pending' AND created_at>?").bind(last).first();
  if (!r || !r.t) return 'nothing new';
  if (last && Date.now() - Date.parse(last) < REVIEW_GAP) return 'just sent one';
  let sent = 0;
  for (const s of results) {
    try {
      const res = await sendPush(env, s.endpoint, 2 * 24 * 3600); // a phone that is off still gets it later
      if (res.status === 404 || res.status === 410) await env.DB.prepare('DELETE FROM push_subs WHERE id=?').bind(s.id).run();
      else if (res.ok) sent++;
    } catch {}
  }
  // noted only when one went out, so a failed send is tried again by the hourly cron
  if (sent) await env.DB.prepare("INSERT OR REPLACE INTO config (k,v) VALUES ('review-alerted',?)").bind(now).run();
  return 'sent ' + sent;
}

// ---------- morning good-day alerts (Dive Forecast) ----------
// After each morning forecast, every subscriber gets one push if any day still ahead in the forecast
// (today included, if its best-time window hasn't ended) reaches their rating and they haven't
// already been alerted about that day. A day that drops below and comes back alerts again.
// The forecast lives at undertopo.com; the old copy on GitHub Pages is the fallback. The newer of the two counts.
async function diveFeed() {
  const from = ['https://undertopo.com/feed/', 'https://aradziev.github.io/dive/'];
  const got = await Promise.all(from.map(async f => {
    try { const r = await fetch(f + 'data/forecast.json?t=' + Date.now(), { cf: { cacheTtl: 0 } }); return r.ok ? { f, d: await r.json() } : null; } catch { return null; }
  }));
  const ok = got.filter(x => x && x.d.generated_at);
  return ok.reduce((a, b) => (a && a.d.generated_at >= b.d.generated_at ? a : b), null); // a tie goes to undertopo.com
}
async function diveAlerts(env) {
  const got = await diveFeed();
  if (!got) return 'no forecast';
  const d = got.d;
  const tz = 'America/Los_Angeles';
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = fmt.format(new Date());
  if (!d.generated_at || fmt.format(new Date(d.generated_at)) !== today) return 'no forecast yet today';
  const seen = await env.DB.prepare("SELECT v FROM config WHERE k='dive-alerted'").first();
  if (seen && seen.v === d.generated_at) return 'already sent';
  await env.DB.prepare("INSERT OR REPLACE INTO config (k,v) VALUES ('dive-alerted',?)").bind(d.generated_at).run();
  // Best top-3 rating per day still ahead.
  const best = {};
  for (const x of d.outlook || []) {
    if (!(x.date >= today) || !(+x.rank >= 1 && +x.rank <= 3)) continue;
    best[x.date] = Math.max(best[x.date] || 0, +x.score || 0);
  }
  const { results } = await env.DB.prepare("SELECT id,endpoint,COALESCE(threshold,3) t,alerted_days FROM push_subs WHERE app='dive'").all();
  let sent = 0;
  for (const s of results) {
    const good = Object.keys(best).filter(k => best[k] >= s.t).sort();
    let had = []; try { had = JSON.parse(s.alerted_days || '[]'); } catch {}
    const fresh = good.filter(k => !had.includes(k));
    // Remember only days still good, so a day that dips and recovers alerts again.
    await env.DB.prepare('UPDATE push_subs SET alerted_days=? WHERE id=?').bind(JSON.stringify(good), s.id).run();
    if (!fresh.length) continue;
    try {
      const res = await sendPush(env, s.endpoint);
      if (res.status === 404 || res.status === 410) await env.DB.prepare('DELETE FROM push_subs WHERE id=?').bind(s.id).run();
      else if (res.ok) sent++;
    } catch {}
  }
  return `days ${JSON.stringify(best)}, sent ${sent}`;
}

// One per phone: holds the next alert time and fires it with an alarm.
export class RestTimer extends DurableObject {
  async schedule(endpoint, at) {
    await this.ctx.storage.put('endpoint', endpoint);
    await this.ctx.storage.setAlarm(at);
    return at;
  }
  async cancel() { await this.ctx.storage.deleteAlarm(); }
  async alarm() {
    const ep = await this.ctx.storage.get('endpoint');
    if (!ep) return;
    let r;
    try { r = await sendPush(this.env, ep); } catch { return; } // never retry: a late rest alert is worse than none
    if (r.status === 404 || r.status === 410) { // phone unsubscribed
      await this.ctx.storage.deleteAll();
      await this.env.DB.prepare('DELETE FROM push_subs WHERE endpoint=?').bind(ep).run();
    }
  }
}

// One per to-do list: the devices to alert and the start times of planned tasks. It knows times only;
// each phone's service worker decrypts the list itself to show which task is starting.
export class TodoAlarm extends DurableObject {
  async next() {
    const times = (await this.ctx.storage.get('times')) || [];
    const n = times.find(t => t > Date.now() - 30e3);
    if (n) await this.ctx.storage.setAlarm(Math.max(n, Date.now() + 1000)); else await this.ctx.storage.deleteAlarm();
    return n || null;
  }
  async setTimes(times) {
    await this.ctx.storage.put('times', [...new Set(times)].sort((a, b) => a - b));
    return this.next();
  }
  async addSub(ep) { const s = new Set((await this.ctx.storage.get('subs')) || []); s.add(ep); await this.ctx.storage.put('subs', [...s]); await this.next(); return s.size; }
  async delSub(ep) { const s = new Set((await this.ctx.storage.get('subs')) || []); s.delete(ep); await this.ctx.storage.put('subs', [...s]); return s.size; }
  async alarm() {
    const now = Date.now(), times = (await this.ctx.storage.get('times')) || [];
    const due = times.filter(t => t <= now + 30e3);
    await this.ctx.storage.put('times', times.filter(t => t > now + 30e3));
    if (due.length && due[due.length - 1] > now - 10 * 60e3) { // skip alerts more than 10 min stale
      const subs = (await this.ctx.storage.get('subs')) || [], keep = [];
      for (const ep of subs) {
        try { const r = await sendPush(this.env, ep); if (r.status !== 404 && r.status !== 410) keep.push(ep); } catch { keep.push(ep); }
      }
      await this.ctx.storage.put('subs', keep);
    }
    await this.next();
  }
}

// Empty push (no payload, so no message encryption needed); the app's
// service worker shows "Rest over" when it arrives.
async function sendPush(env, endpoint, ttl = 120) {
  const k = await vapid(env);
  const aud = new URL(endpoint).origin;
  const now = Math.floor(Date.now() / 1000);
  const enc = o => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud, exp: now + 12 * 3600, sub: env.VAPID_SUBJECT });
  const key = await crypto.subtle.importKey('jwk', k.priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned));
  return fetch(endpoint, {
    method: 'POST',
    headers: { TTL: String(ttl), Urgency: 'high', Authorization: `vapid t=${unsigned}.${b64u(sig)}, k=${k.pub}`, 'Content-Length': '0' },
  });
}

// The Worker makes its own push key pair the first time and keeps it in the DB.
async function vapid(env) {
  const row = await env.DB.prepare("SELECT v FROM config WHERE k='vapid'").first();
  if (row) return JSON.parse(row.v);
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const pub = b64u(await crypto.subtle.exportKey('raw', kp.publicKey));
  const v = { priv, pub };
  await env.DB.prepare("INSERT OR IGNORE INTO config (k,v) VALUES ('vapid',?)").bind(JSON.stringify(v)).run();
  const again = await env.DB.prepare("SELECT v FROM config WHERE k='vapid'").first();
  return JSON.parse(again.v);
}

// ---------- depth-map tiles ----------
async function tiles(req, env, p, cors, ctx) {
  if (!env.TILES) return json({ error: 'tiles not set up yet (R2 off)' }, 501, cors);
  const key = p.slice('/tiles/'.length);
  if (!/^[\w\-./]+$/.test(key) || key.includes('..')) return json({ error: 'bad path' }, 400, cors);
  const cache = caches.default;
  const hit = await cache.match(req);
  if (hit) return hit;
  const obj = await env.TILES.get(key);
  if (!obj) return new Response('not found', { status: 404, headers: cors });
  const h = new Headers(cors);
  obj.writeHttpMetadata(h);
  h.set('Cache-Control', 'public, max-age=604800');
  h.set('ETag', obj.httpEtag);
  const res = new Response(obj.body, { headers: h });
  ctx.waitUntil(cache.put(req, res.clone()));
  return res;
}

// ---------- cloud backup ----------
// The phone sends {id, app, data}: id is SHA-256 of its private sync key (with a prefix), data is
// AES-GCM ciphertext made with a different hash of the same key. So this Worker never sees the key
// or the contents, and only a phone holding the key can find or read a backup.
const SYNC_APPS = new Set(['workout', 'apnea', 'tip', 'lock']) /* lock: the homepage's Change code button, see tools/lock.mjs */;
const SYNC_MAX = 900 * 1024; // D1 rows top out near 1 MB
async function sync(req, env, p, cors) {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405, cors);
  const len = +(req.headers.get('Content-Length') || 0);
  if (len > SYNC_MAX + 2048) return json({ error: 'backup too large' }, 413, cors);
  const text = await req.text();
  if (text.length > SYNC_MAX + 2048) return json({ error: 'backup too large' }, 413, cors);
  let b; try { b = JSON.parse(text); } catch { return json({ error: 'json' }, 400, cors); }
  const id = String(b.id || ''), app = String(b.app || '');
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(id)) return json({ error: 'id' }, 400, cors);
  if (!SYNC_APPS.has(app)) return json({ error: 'app' }, 400, cors);
  if (p === '/sync/push') {
    const data = String(b.data || '');
    if (!data || data.length > SYNC_MAX || !/^[A-Za-z0-9+/=.:_-]+$/.test(data)) return json({ error: 'data' }, 400, cors);
    const now = new Date().toISOString();
    await env.DB.prepare('INSERT INTO sync_blobs (id,app,data,updated_at) VALUES (?,?,?,?) ON CONFLICT(id,app) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at')
      .bind(id, app, data, now).run();
    return json({ ok: true, updated_at: now }, 200, cors);
  }
  if (p === '/sync/pull') {
    const r = await env.DB.prepare('SELECT data, updated_at FROM sync_blobs WHERE id=? AND app=?').bind(id, app).first();
    return r ? json({ ok: true, data: r.data, updated_at: r.updated_at }, 200, cors) : json({ ok: false, error: 'none' }, 404, cors);
  }
  return json({ error: 'not found' }, 404, cors);
}

// ---------- to-do list ----------
// Rows are encrypted on the device; the server only sees a hashed list id, task ids and ciphertext.
const TODO_BLOB_MAX = 8 * 1024, TODO_ROWS_MAX = 200;
async function todo(req, env, p, cors) {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405, cors);
  const text = await req.text();
  if (text.length > 1024 * 1024) return json({ error: 'too large' }, 413, cors);
  let b; try { b = JSON.parse(text); } catch { return json({ error: 'json' }, 400, cors); }
  const list = String(b.list || '');
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(list)) return json({ error: 'list' }, 400, cors);
  if (p === '/todo/pull') {
    const since = Math.max(0, +b.since || 0);
    const r = await env.DB.prepare('SELECT tid, updated, seq, blob FROM todo_items WHERE list=? AND seq>? ORDER BY seq LIMIT 2000').bind(list, since).all();
    return json({ ok: true, rows: r.results || [], now: Date.now() }, 200, cors);
  }
  if (p === '/todo/ics') {
    // Fetches the user's schedule feed (e.g. Restaurant365 "Copy calendar link") so the app can read it;
    // browsers can't fetch it directly. Nothing is stored here.
    let u; try { u = new URL(String(b.url || '')); } catch { return json({ error: 'url' }, 400, cors); }
    if (u.protocol === 'webcal:') u = new URL('https:' + u.href.slice(7));
    if (u.protocol !== 'https:' || /^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(u.hostname)) return json({ error: 'url' }, 400, cors);
    const r = await fetch(u.href, { headers: { 'User-Agent': 'aradziev-today/1', Accept: 'text/calendar,*/*' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
    if (!r.ok) return json({ error: 'feed HTTP ' + r.status }, 502, cors);
    const ics = (await r.text()).slice(0, 3 * 1024 * 1024);
    if (!ics.includes('BEGIN:VCALENDAR')) return json({ error: 'not a calendar feed' }, 502, cors);
    return json({ ok: true, ics }, 200, cors);
  }
  if (p === '/todo/sched/set') {
    const url = String(b.url || ''), pub = String(b.pub || '');
    if (!/^(https|webcal):\/\//i.test(url) && !(env.SCHED_ALLOW_HTTP && /^http:\/\//.test(url))) return json({ error: 'url' }, 400, cors);
    if (url.length > 2000 || pub.length > 600) return json({ error: 'too long' }, 400, cors);
    try { await importPub(pub); } catch { return json({ error: 'pub' }, 400, cors); }
    await env.DB.prepare("INSERT INTO todo_sched (list,url,pub,seen) VALUES (?,?,?,'{}') ON CONFLICT(list) DO UPDATE SET url=excluded.url, pub=excluded.pub, seen=CASE WHEN todo_sched.pub=excluded.pub AND todo_sched.url=excluded.url THEN todo_sched.seen ELSE '{}' END")
      .bind(list, url, pub).run();
    if (Array.isArray(b.known)) { // shifts the app already has, so the 4 AM check doesn't rewrite them
      const r = await env.DB.prepare('SELECT seen FROM todo_sched WHERE list=?').bind(list).first();
      const seen = JSON.parse(r?.seen || '{}');
      for (const k of b.known.slice(0, 500)) if (k && k.tid) seen[String(k.tid)] = { a: String(k.a || ''), d: String(k.d || '') };
      await env.DB.prepare('UPDATE todo_sched SET seen=? WHERE list=?').bind(JSON.stringify(seen), list).run();
    }
    return json({ ok: true }, 200, cors);
  }
  if (p === '/todo/sched/del') {
    await env.DB.prepare('DELETE FROM todo_sched WHERE list=?').bind(list).run();
    return json({ ok: true }, 200, cors);
  }
  if (p === '/todo/sched/status') {
    const r = await env.DB.prepare('SELECT checked_at, status FROM todo_sched WHERE list=?').bind(list).first();
    return json({ ok: true, on: !!r, checked_at: r?.checked_at || null, status: r?.status || null }, 200, cors);
  }
  if (p.startsWith('/todo/remind/')) {
    const stub = env.TODO_ALARMS.get(env.TODO_ALARMS.idFromName(list));
    if (p === '/todo/remind/times') {
      const times = (Array.isArray(b.times) ? b.times : []).map(Number).filter(t => Number.isFinite(t) && t > Date.now() - 6e4 && t < Date.now() + 8 * 864e5).slice(0, 300);
      return json({ ok: true, next: await stub.setTimes(times) }, 200, cors);
    }
    const ep = b.subscription && b.subscription.endpoint;
    if (!ep || !/^https:\/\//.test(ep) || ep.length > 1000) return json({ error: 'subscription' }, 400, cors);
    if (p === '/todo/remind/sub') return json({ ok: true, devices: await stub.addSub(ep) }, 200, cors);
    if (p === '/todo/remind/unsub') return json({ ok: true, devices: await stub.delSub(ep) }, 200, cors);
  }
  if (p === '/todo/push') {
    const rows = Array.isArray(b.rows) ? b.rows.slice(0, TODO_ROWS_MAX) : [];
    const seq = Date.now(), stmts = [];
    for (const x of rows) {
      const tid = String(x.tid || ''), blob = String(x.blob || ''), upd = Math.round(+x.updated || 0);
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(tid) || !blob || blob.length > TODO_BLOB_MAX || !/^[A-Za-z0-9_.-]+$/.test(blob) || !(upd > 0)) continue;
      stmts.push(env.DB.prepare('INSERT INTO todo_items (list,tid,updated,seq,blob) VALUES (?,?,?,?,?) ON CONFLICT(list,tid) DO UPDATE SET updated=excluded.updated, seq=excluded.seq, blob=excluded.blob WHERE excluded.updated>=todo_items.updated')
        .bind(list, tid, upd, seq, blob));
    }
    if (stmts.length) await env.DB.batch(stmts);
    return json({ ok: true, seq, saved: stmts.length }, 200, cors);
  }
  return json({ error: 'not found' }, 404, cors);
}

// ---------- 4 AM schedule check ----------
async function schedAll(env) {
  const rows = (await env.DB.prepare('SELECT list, url, pub, seen FROM todo_sched').all()).results || [];
  const out = [];
  for (const r of rows) {
    let status;
    try { status = await schedOne(env, r); } catch (e) { status = 'error: ' + String(e && e.message || e).slice(0, 120); }
    await env.DB.prepare('UPDATE todo_sched SET checked_at=?, status=? WHERE list=?').bind(Date.now(), status, r.list).run();
    out.push(status);
  }
  return out.join('; ') || 'nothing connected';
}
async function schedOne(env, row) {
  let url = row.url; if (/^webcal:/i.test(url)) url = 'https:' + url.slice(7);
  const res = await fetch(url, { headers: { 'User-Agent': 'aradziev-today/1', Accept: 'text/calendar,*/*' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error('feed HTTP ' + res.status);
  const ics = (await res.text()).slice(0, 3 * 1024 * 1024);
  if (!ics.includes('BEGIN:VCALENDAR')) throw new Error('not a calendar feed');
  const pub = await importPub(row.pub), seen = JSON.parse(row.seen || '{}'), now = Date.now();
  const todayLA = laDate(new Date()), fromLA = laDate(new Date(now - 864e5));
  const writes = [], live = new Set();
  let order = now;
  for (const e of parseICS(ics)) {
    const date = e.start.date; if (date < fromLA) continue;
    const tid = await shiftId(e.uid); live.add(tid);
    const text = shiftText(e.start.allDay ? null : e.start.hm, e.end && !e.end.allDay ? e.end.hm : null, e.summary);
    const sh = e.start.allDay ? null : e.start.hm, eh = e.end && !e.end.allDay ? e.end.hm : null;
    const slot = sh ? { s: String(sh[0]).padStart(2, '0') + ':' + String(sh[1]).padStart(2, '0'), m: eh ? ((eh[0] * 60 + eh[1]) - (sh[0] * 60 + sh[1]) + 1440) % 1440 || 60 : 60 } : null;
    const prev = seen[tid];
    if (prev && prev.a === text && prev.d === date) continue;
    writes.push({ tid, t: { text, auto: text, date, slot, kind: 'shift', byShift: false, deleted: false, done: false, star: false, order: e.start.ms || order++, createdAt: now, by: 'schedule' } });
    seen[tid] = { a: text, d: date };
  }
  for (const [tid, s] of Object.entries(seen)) {
    if (live.has(tid)) continue;
    if (s.d > todayLA) writes.push({ tid, t: { text: s.a, auto: s.a, date: s.d, kind: 'shift', deleted: true, byShift: true, by: 'schedule' } });
    if (s.d >= todayLA || !live.has(tid)) delete seen[tid];
  }
  if (writes.length) {
    const seq = Date.now(), stmts = [];
    for (const w of writes) {
      const blob = await sealPub(pub, w.t);
      stmts.push(env.DB.prepare('INSERT INTO todo_items (list,tid,updated,seq,blob) VALUES (?,?,?,?,?) ON CONFLICT(list,tid) DO UPDATE SET updated=excluded.updated, seq=excluded.seq, blob=excluded.blob WHERE excluded.updated>=todo_items.updated')
        .bind(row.list, w.tid, seq, seq, blob));
    }
    await env.DB.batch(stmts);
  }
  await env.DB.prepare('UPDATE todo_sched SET seen=? WHERE list=?').bind(JSON.stringify(seen), row.list).run();
  return `ok, ${writes.length} change${writes.length === 1 ? '' : 's'}`;
}
// Same task ids and wording as the Today app, so both sides agree on each shift.
async function shiftId(uid) {
  return 'r' + b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('shift:' + uid))).replace(/[^A-Za-z0-9]/g, '').slice(0, 18);
}
const LA = 'America/Los_Angeles';
function laParts(d) {
  const o = {}; for (const p of new Intl.DateTimeFormat('en-US', { timeZone: LA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)) o[p.type] = p.value;
  return { date: `${o.year}-${o.month}-${o.day}`, hour: +o.hour, minute: +o.minute };
}
const laDate = d => laParts(d).date;
// Same wording as the Today app: "Work 4–7 PM · Server · Downtown"
const hh = ([h, m]) => `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''}`, ap = ([h]) => h < 12 ? 'AM' : 'PM';
function shiftText(st, en, summary) {
  const parts = (summary || '').split(/\s+-\s+/).map(x => x.trim()).filter(x => x && !/^(shift|work)$/i.test(x));
  const what = parts.length > 1 ? [parts[parts.length - 1], ...parts.slice(0, -1)].join(' · ') : parts.join('');
  const when = !st ? '' : !en ? `${hh(st)} ${ap(st)}` : ap(st) === ap(en) ? `${hh(st)}–${hh(en)} ${ap(en)}` : `${hh(st)} ${ap(st)}–${hh(en)} ${ap(en)}`;
  return ['Work', when].filter(Boolean).join(' '); // just "Work" and the time
}
function parseICS(txt) {
  const lines = txt.replace(/\r?\n[ \t]/g, '').split(/\r?\n/), evs = []; let e = null;
  for (const l of lines) {
    if (l === 'BEGIN:VEVENT') e = {};
    else if (l === 'END:VEVENT') { if (e) evs.push(e); e = null; }
    else if (e) { const i = l.indexOf(':'); if (i < 0) continue; e[l.slice(0, i).split(';')[0]] = l.slice(i + 1); }
  }
  const un = s => (s || '').replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
  const when = v => {
    const m = (v || '').match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/); if (!m) return null;
    if (!m[4]) return { date: `${m[1]}-${m[2]}-${m[3]}`, allDay: true };
    if (m[7]) { const d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6])), p = laParts(d); return { date: p.date, hm: [p.hour, p.minute], ms: d.getTime(), allDay: false }; }
    return { date: `${m[1]}-${m[2]}-${m[3]}`, hm: [+m[4], +m[5]], allDay: false }; // wall-clock time, taken as Pacific
  };
  return evs.filter(e => e.UID && e.DTSTART && !/CANCELLED/i.test(e.STATUS || ''))
    .map(e => ({ uid: e.UID, start: when(e.DTSTART), end: when(e.DTEND), summary: un(e.SUMMARY) })).filter(e => e.start);
}
// Encrypt to the app's public key (ECDH P-256 + AES-GCM): the worker can write but never read.
async function importPub(jwk) { return crypto.subtle.importKey('jwk', JSON.parse(jwk), { name: 'ECDH', namedCurve: 'P-256' }, true, []); }
async function sealPub(pub, obj) {
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, eph.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return 'pk.' + b64u(await crypto.subtle.exportKey('raw', eph.publicKey)) + '.' + b64u(iv) + '.' + b64u(ct);
}

// ---------- helpers ----------
function json(o, status = 200, headers = {}) {
  return new Response(JSON.stringify(o), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}
async function body(req) {
  if (+(req.headers.get('Content-Length') || 0) > 8192) throw new Error('too large');
  try { return await req.json(); } catch { return {}; }
}
function num(v, lo, hi) { if (v === '' || v == null) return null; const n = +v; return Number.isFinite(n) && n >= lo && n <= hi ? n : null; }
function int(v, lo, hi) { const n = num(v, lo, hi); return n == null ? null : Math.round(n); }
// The try is counted before the code is looked at, in one database step, so many guesses sent at once can't slip past the limit.
// The right code clears the count. While locked, the right code is refused too, otherwise a guesser could tell when it's right.
async function ownerCheck(req, env) {
  if (!env.OWNER_CODE || !req.headers.get('Authorization')) return { ok: false };
  const now = Date.now(), id = await sha('try:' + netOf(req.headers.get('CF-Connecting-IP') || 'x')), me = crypto.randomUUID();
  const [a, b, c, d] = LOCKS.map(l => l[0]), [la, lb, lc, ld] = LOCKS.map(l => l[1] * MIN);
  const t = await env.DB.prepare(`INSERT INTO owner_tries (who,n,until,seen,try) VALUES (?1,1,0,?2,?3) ON CONFLICT(who) DO UPDATE SET
      n     = CASE WHEN until>?2 THEN n WHEN seen<?2-${DAY} THEN 1 ELSE n+1 END,
      until = CASE WHEN until>?2 THEN until WHEN seen<?2-${DAY} THEN 0
                   WHEN n+1=${a} THEN ?2+${la} WHEN n+1=${b} THEN ?2+${lb} WHEN n+1=${c} THEN ?2+${lc}
                   WHEN n+1>=${d} AND (n+1)%5=0 THEN ?2+${ld} ELSE 0 END,
      seen  = CASE WHEN until>?2 THEN seen ELSE ?2 END,
      try   = CASE WHEN until>?2 THEN try ELSE ?3 END RETURNING n, until, try`).bind(id, now, me).first();
  if (t.try !== me) return { ok: false, locked: true, wait: Math.max(1, Math.ceil((t.until - now) / 1000)) };
  if (!isOwner(req, env)) return { ok: false, left: t.until > now ? 0 : (t.n < a ? a : (Math.floor(t.n / 5) + 1) * 5) - t.n };
  await env.DB.prepare('DELETE FROM owner_tries WHERE who=? OR seen<?').bind(id, now - DAY).run();
  return { ok: true };
}
// One home has one IPv4 address but countless IPv6 ones, all sharing the first four groups.
function netOf(ip) {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [a, b] = ip.split('::'), h = a ? a.split(':') : [], z = b ? b.split(':') : [];
  const all = b === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - z.length)).fill('0'), ...z];
  return all.slice(0, 4).map(x => parseInt(x || '0', 16).toString(16)).join(':');
}
function isOwner(req, env) {
  const code = (env.OWNER_CODE || '').trim();   // a line break pasted along with the code doesn't count
  const got = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!code || !got || got.length !== code.length) return false;
  let d = 0; for (let i = 0; i < code.length; i++) d |= code.charCodeAt(i) ^ got.charCodeAt(i);
  return d === 0;
}
async function sha(s) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('aradziev:' + s));
  return b64u(h).slice(0, 32);
}
function b64u(buf) {
  const b = new Uint8Array(buf); let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
