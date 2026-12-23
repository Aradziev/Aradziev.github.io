// Scripps Pier underwater cam uptime log. Once an hour in daylight the Worker checks whether the
// cam's video on HDOnTap is really playing, and stores up / down / unknown. Shown at /scrippscam/.
const PAGE = 'https://hdontap.com/stream/018408/scripps-pier-underwater-live-webcam/';
// A different HDOnTap cam, tried only when Scripps isn't up. If it plays, the checker itself works.
const CONTROL = 'https://hdontap.com/stream/227456/birch-aquarium-penguin-exhibit-live-webcam/';
const LAT = 32.867, LON = -117.257; // Scripps Pier

const get = async u => {
  const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(30000), cf: { cacheTtl: 0 } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r;
};
const wait = ms => new Promise(r => setTimeout(r, ms));

// Follows the playlists down to the newest video segment's address.
async function newest(u) {
  for (let i = 0; i < 3; i++) {
    const lines = (await (await get(u)).text()).split(/\r?\n/).filter(s => s && s[0] !== '#');
    if (!lines.length) throw new Error('empty playlist');
    u = new URL(lines[lines.length - 1], u).href;
    if (!u.includes('.m3u8')) return u;
  }
  throw new Error('no video segments');
}

// {s: 'up'|'down'|'unknown', d: reason, soft: true if a fault of ours could look the same}
export async function look(page, gap = 25000) {
  let h;
  try { h = await (await get(page)).text(); } catch (e) { return { s: 'unknown', d: 'page did not load: ' + e.message }; }
  const m = h.match(/https:\/\/live\.hdontap\.com\/hls\/[^"]+?\.m3u8[^"]*/);
  if (!m) return /currently offline/i.test(h) ? { s: 'down', d: 'page says Currently Offline' } : { s: 'unknown', d: 'no stream link and no offline notice' };
  const u = m[0].replaceAll('\\u0026', '&').replaceAll('&amp;', '&');
  try {
    const a = await newest(u), size = (await (await get(a)).arrayBuffer()).byteLength;
    if (size < 5000) return { s: 'down', d: 'video segment empty', soft: true };
    await wait(gap);
    if (await newest(u) === a) return { s: 'down', d: 'stream frozen, no new video in 25 s', soft: true };
    return { s: 'up', d: 'video playing' };
  } catch (e) { return { s: 'down', d: 'stream link present but video failed: ' + e.message, soft: true }; }
}

// Is the sun up at the pier? (Sun's altitude above -0.83 degrees, the usual sunrise/sunset line.)
export function daylight(ms) {
  const rad = Math.PI / 180, n = ms / 864e5 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * n) * rad, q = 280.459 + 0.98564736 * n;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, e = (23.439 - 3.6e-7 * n) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const H = (280.46061837 + 360.98564736629 * n + LON) * rad - ra;
  return Math.asin(Math.sin(LAT * rad) * Math.sin(dec) + Math.cos(LAT * rad) * Math.cos(dec) * Math.cos(H)) / rad > -0.833;
}

export async function camCheck(env, at) {
  if (!daylight(at)) return 'night, skipped';
  let r = await look(PAGE), control = null;
  if (r.s !== 'up') { await wait(20000); r = await look(PAGE); }
  if (r.s !== 'up') {
    control = (await look(CONTROL)).s;
    if (r.soft && control !== 'up') r = { s: 'unknown', d: 'no cam would play, so the fault may not be this one (' + r.d + ')' };
  }
  await env.DB.prepare('INSERT OR REPLACE INTO cam_checks (at,status,detail,control) VALUES (?,?,?,?)')
    .bind(at, r.s, r.d.slice(0, 200), control).run();
  return `${r.s}: ${r.d}; control ${control}`;
}

export async function camList(env) {
  const { results } = await env.DB.prepare('SELECT at,status,detail,control FROM cam_checks ORDER BY at DESC LIMIT 1500').all();
  return results;
}
