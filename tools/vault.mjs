// A private page of files. Everything on it (names, pictures, files) is encrypted before it is committed; without the key the folder is noise.
// The key travels only inside the page's private card on the homepage (sealed by tools/lock.mjs card), so Change code keeps working.
//   node tools/vault.mjs build <folder> <key file> <plan.json> <page.html>
// plan.json: {title, intro, sections:[{title, note, files:[{path, name, about, thumb?}]}], links:[{name, url, about}]}. Unchanged files are kept as they are.
import fs from 'node:fs'; import path from 'node:path'; import {webcrypto as C, createHash, randomBytes} from 'node:crypto';
const [cmd, dir, keyFile, planFile, page] = process.argv.slice(2); if (cmd !== 'build') { console.error('see the top of this file'); process.exit(1); }
if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, randomBytes(32).toString('base64url'), {mode: 0o600});
const raw = Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'base64url'), K = await C.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
const enc = async b => { const i = C.getRandomValues(new Uint8Array(12)); return Buffer.concat([i, Buffer.from(await C.subtle.encrypt({name: 'AES-GCM', iv: i}, K, b))]); };
const dec = async b => Buffer.from(await C.subtle.decrypt({name: 'AES-GCM', iv: b.subarray(0, 12)}, K, b.subarray(12)));
fs.mkdirSync(dir, {recursive: true}); const at = f => path.join(dir, f), plan = JSON.parse(fs.readFileSync(planFile)), keep = new Set(['index.html', 'm.bin']);
let had = {}; try { for (const s of JSON.parse(await dec(fs.readFileSync(at('m.bin')))).sections) for (const f of s.files) had[f.sha] = f.id; } catch {}
const uri = p => 'data:image/webp;base64,' + fs.readFileSync(p).toString('base64');
for (const s of plan.sections) for (const f of s.files) {
  const b = fs.readFileSync(f.path), sha = createHash('sha256').update(b).digest('hex'); let id = had[sha];
  if (!id || !fs.existsSync(at(id))) { id = randomBytes(9).toString('hex') + '.bin'; fs.writeFileSync(at(id), await enc(b)); had[sha] = id; }
  if (fs.statSync(at(id)).size > 95e6) throw new Error(f.name + ' is too big for GitHub'); keep.add(id);
  f.id = id; f.sha = sha; f.size = b.length; if (f.thumb) f.thumb = uri(f.thumb); delete f.path;
}
fs.writeFileSync(at('m.bin'), await enc(Buffer.from(JSON.stringify(plan)))); fs.copyFileSync(page, at('index.html'));
for (const f of fs.readdirSync(dir)) if (!keep.has(f)) fs.unlinkSync(at(f));
for (const s of plan.sections) for (const f of s.files) if (createHash('sha256').update(await dec(fs.readFileSync(at(f.id)))).digest('hex') !== f.sha) throw new Error('check failed: ' + f.name);
console.log(plan.sections.reduce((n, s) => n + s.files.length, 0) + ' files sealed and checked');
