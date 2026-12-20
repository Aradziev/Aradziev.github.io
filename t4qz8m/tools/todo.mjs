// Read and edit the Today list from a terminal (used by Claude).
// TODO_CODE is the list key (not the site code): a random key Claude keeps in memory.
//   TODO_CODE=... node todo.mjs list [YYYY-MM-DD]
//   TODO_CODE=... node todo.mjs add "text" [YYYY-MM-DD] [--star]
//   TODO_CODE=... node todo.mjs set <id> '{"done":true}'      (any fields: text, date, done, star, deleted)
//   TODO_CODE=... node todo.mjs log "App name" '["what we did", "..."]' [YYYY-MM-DD]
//       Done & worked on entry: one per app per day; logging the same app again that day adds the new lines.
//   TODO_CODE=... node todo.mjs import entries.json   ([{title, notes:[...], date, at?, replace?}, ...], same merging)
//       Each line logged now gets the current time; 'at' (ms) sets when an imported entry happened.
// Set TODO_API to test against another server.
import { webcrypto as crypto } from 'node:crypto';
const API = process.env.TODO_API || 'https://aradziev-api.aradziev.workers.dev';
const code = process.env.TODO_CODE;
if (!code) { console.error('Set TODO_CODE'); process.exit(1); }
const enc = new TextEncoder(), dec = new TextDecoder();
const b64u = b => Buffer.from(b).toString('base64url'), ub64 = s => new Uint8Array(Buffer.from(s, 'base64url'));
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const tzNow = () => new Date(new Date().toLocaleString('en-US', { timeZone: process.env.TZ_LIST || 'America/Los_Angeles' }));

const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode('aradziev-todo-v1'), iterations: 300000, hash: 'SHA-256' }, base, 512));
const list = b64u(bits.slice(0, 32));
const aes = await crypto.subtle.importKey('raw', bits.slice(32), 'AES-GCM', false, ['encrypt', 'decrypt']);
const seal = async o => { const iv = crypto.getRandomValues(new Uint8Array(12)); return b64u(iv) + '.' + b64u(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, enc.encode(JSON.stringify(o)))); };
const open = async s => { const [iv, ct] = s.split('.'); return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub64(iv) }, aes, ub64(ct)))); };
async function post(path, body) {
  const r = await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(path + ' HTTP ' + r.status + ' ' + await r.text());
  return r.json();
}
// Shifts written by the 4 AM check are encrypted to the app's public key; the private key is in the list's settings row.
async function openPk(s, privJwk) {
  const [, ep, iv, ct] = s.split('.');
  const pk = await crypto.subtle.importKey('jwk', JSON.parse(privJwk), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
  const e = await crypto.subtle.importKey('raw', ub64(ep), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const k = await crypto.subtle.deriveKey({ name: 'ECDH', public: e }, pk, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub64(iv) }, k, ub64(ct))));
}
async function all() {
  const r = await post('/todo/pull', { list, since: 0 });
  const out = {}, later = [];
  for (const row of r.rows) {
    if (row.blob.startsWith('pk.')) { later.push(row); continue; }
    try { const t = await open(row.blob); t.id = row.tid; t.updated = row.updated; out[row.tid] = t; } catch {}
  }
  const privJwk = out['cfg-schedule']?.priv;
  for (const row of later) { try { const t = await openPk(row.blob, privJwk); t.id = row.tid; t.updated = row.updated; out[row.tid] = t; } catch {} }
  return out;
}
async function put(t) {
  t.updated = Math.max(Date.now(), (t.updated || 0) + 1);
  await post('/todo/push', { list, rows: [{ tid: t.id, updated: t.updated, blob: await seal(t) }] });
  return t;
}
const [cmd, a, b, c] = process.argv.slice(2);
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
async function logEntries(entries) {
  const items = await all(), rows = [];
  let order = Date.now();
  for (const e of entries) {
    const date = e.date || ymd(tzNow()), id = 'w' + date.replace(/-/g, '') + '-' + slug(e.title);
    const cur = items[id] && !items[id].deleted ? items[id] : null;
    const at = e.at || Date.now(), txt = n => typeof n === 'string' ? n : n?.t;
    const notes = e.replace ? [] : [...(cur?.notes || [])];
    for (const n of e.notes || []) if (!notes.some(x => txt(x) === txt(n))) notes.push(typeof n === 'string' && !e.at ? { t: n, at } : n);
    const t = { ...(cur || { id, kind: 'log', title: e.title, date, order: order++, createdAt: Date.now(), by: 'claude' }), notes, at: Math.max(cur?.at || 0, at), deleted: false };
    t.updated = Math.max(Date.now(), (cur?.updated || 0) + 1);
    items[id] = t;
    rows.push(t);
  }
  for (let i = 0; i < rows.length; i += 100) {
    const chunk = rows.slice(i, i + 100);
    await post('/todo/push', { list, rows: await Promise.all(chunk.map(async t => ({ tid: t.id, updated: t.updated, blob: await seal(t) }))) });
  }
  return rows;
}
if (cmd === 'log') {
  const r = await logEntries([{ title: a, notes: JSON.parse(b || '[]'), date: /^\d{4}-\d{2}-\d{2}$/.test(c || '') ? c : undefined }]);
  console.log('logged', r[0].id, r[0].notes.length, 'lines');
} else if (cmd === 'import') {
  const r = await logEntries(JSON.parse((await import('node:fs')).readFileSync(a, 'utf8')));
  console.log('logged', r.length, 'entries');
} else if (cmd === 'list') {
  const items = Object.values(await all()).filter(t => !t.deleted && t.kind !== 'cfg' && (!a || t.date === a))
    .sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : (y.star ? 1 : 0) - (x.star ? 1 : 0) || x.order - y.order);
  for (const t of items) console.log(t.kind === 'log' ? `${t.date}  [log] ${t.title}: ${(t.notes || []).join(' | ')}   (${t.id})` : `${t.date}  ${t.done ? '[x]' : '[ ]'}${t.star ? ' *' : '  '} ${t.text}   (${t.id})`);
  if (!items.length) console.log('(empty)');
} else if (cmd === 'add') {
  const star = process.argv.includes('--star');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b || '') ? b : ymd(tzNow());
  const id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const t = await put({ id, text: a, date, done: false, star, order: Date.now(), createdAt: Date.now(), by: 'claude' });
  console.log('added', t.id, t.date, t.text);
} else if (cmd === 'set') {
  const items = await all(); const t = items[a];
  if (!t) { console.error('no task', a); process.exit(1); }
  const patch = JSON.parse(b || '{}');
  if (patch.done === true && !t.done) patch.doneAt = Date.now();
  if (patch.done === false) patch.doneAt = null;
  console.log('saved', (await put({ ...t, ...patch })).id);
} else {
  console.log('commands: list [date] | add | set | log | import');
}
