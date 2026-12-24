// The private lock from a terminal (used by Claude). None of this needs the site code. What the lock is: lock.js.
//   node tools/lock.mjs apply "<the line from the homepage's Change code button>"   puts the new lock on the homepage, Today and the private app
//   node tools/lock.mjs card '{"href":"x/","icon":"x/icon-192.webp?v=1","name":"X","desc":"..."}'   adds a private card at the end
//   node tools/lock.mjs list <Today list key>      node tools/lock.mjs room <page.html>              seals a new one
// Set LOCK_API to test against another server. Afterwards look at the diff, then commit and push.
import fs from 'node:fs'; import path from 'node:path'; import {createRequire} from 'node:module'; import {createHash} from 'node:crypto'; import {fileURLToPath} from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), at = f => path.join(ROOT, f), rd = f => fs.readFileSync(at(f), 'utf8'), wr = (f, s) => fs.writeFileSync(at(f), s);
const Lock = createRequire(import.meta.url)('../lock.js'), API = process.env.LOCK_API || 'https://aradziev-api.aradziev.workers.dev';
const die = m => { console.error(m); process.exit(1); }, HOME = 'index.html', TODAY = 't4qz8m/index.html', ROOM = 'r2k4fe5/index.html';
// everything that lands in a public page is checked first: plain base64 and nothing else
const B = '[A-Za-z0-9+/]+={0,2}', b64 = s => typeof s === 'string' && new RegExp(`^${B}$`).test(s), sealed = s => typeof s === 'string' && new RegExp(`^${B}\\.${B}\\.${B}$`).test(s);
const swap = (f, re, to) => { const s = rd(f), n = (s.match(new RegExp(re.source, re.flags.replace('g', '') + 'g')) || []).length; if (n !== 1) die(`${f}: expected one ${re}, found ${n}`); wr(f, s.replace(re, () => to)); };
const bump = f => { const s = rd(f), m = s.match(/(const CACHE = '[a-z]+-v)(\d+)'/); if (!m) die(f + ': no CACHE'); wr(f, s.replace(m[0], `${m[1]}${+m[2] + 1}'`)); };
const now = () => { const m = rd(HOME).match(/^const LOCK=(.*);$/m), l = m && JSON.parse(m[1]); if (!l) die('No new lock on the site yet: press Change code on the homepage first.'); return l; };
const [cmd, arg] = process.argv.slice(2);
if (cmd === 'apply') {
  const id = (String(arg).match(/homepage-lock:([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/) || [])[1]; if (!id) die('That line is not from the Change code button.');
  const r = await fetch(API + '/sync/pull', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id, app: 'lock'})}), j = await r.json(); if (!r.ok) die('Not found on the server: ' + JSON.stringify(j));
  if (createHash('sha256').update(j.data).digest('base64url') !== id) die('The stored text does not match the line. Nothing changed.');
  const d = JSON.parse(Buffer.from(j.data, 'base64')), L = d.lock || {};
  if (d.v !== 1 || !['s', 'i', 'c', 'p'].every(k => b64(L[k])) || !Array.isArray(d.cards) || !d.cards.length || !d.cards.every(sealed) || !sealed(d.list) || (d.room !== null && !sealed(d.room))) die('Unexpected content. Nothing changed.');
  const lock = JSON.stringify({s: L.s, i: L.i, c: L.c, p: L.p}), line = `const LOCK=${lock};`;
  swap(HOME, /^const LOCK=.*;$/m, line); swap(HOME, /^const CARDS=.*;$/m, `const CARDS=${JSON.stringify(d.cards)};`); swap(HOME, /^const BS=.*;$/m, 'const BS=[];'); wr(HOME, rd(HOME).replace(/^const B\d=\{.*\};\n/gm, ''));
  swap(TODAY, /^const LOCK=.*;$/m, line); swap(TODAY, /^const LIST=.*;$/m, `const LIST=${JSON.stringify(d.list)};`); bump('t4qz8m/sw.js');
  if (d.room) { wr(ROOM, rd('tools/room.html').replace('const LOCK=null;', () => line).replace('const PAGE="";', () => `const PAGE=${JSON.stringify(d.room)};`)); bump('r2k4fe5/sw.js'); }
  console.log(`New lock on the homepage (${d.cards.length} cards), Today${d.room ? ' and the private app' : '. THE PRIVATE APP WAS NOT INCLUDED: it opens with another code'}. Made ${d.at}.`);
} else if (cmd === 'card') { const c = JSON.parse(arg); if (!c.href || !c.icon || !c.name || !c.desc) die('href, icon, name, desc'); const a = JSON.parse(rd(HOME).match(/^const CARDS=(.*);$/m)[1]); a.push(await Lock.seal(now().p, JSON.stringify(c))); swap(HOME, /^const CARDS=.*;$/m, `const CARDS=${JSON.stringify(a)};`); console.log(a.length + ' private cards');
} else if (cmd === 'list') { swap(TODAY, /^const LIST=.*;$/m, `const LIST=${JSON.stringify(await Lock.seal(now().p, arg))};`); bump('t4qz8m/sw.js'); console.log('list key sealed');
} else if (cmd === 'room') { swap(ROOM, /^const PAGE=.*;$/m, `const PAGE=${JSON.stringify(await Lock.seal(now().p, fs.readFileSync(arg, 'utf8')))};`); bump('r2k4fe5/sw.js'); console.log('page sealed');
} else die('apply | card | list | room (see the top of this file)');
