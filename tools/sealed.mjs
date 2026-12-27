// A private page whose words and pictures are sealed; without the key the folder is noise. The key travels only inside the
// page's private card on the homepage (sealed by tools/lock.mjs card), so Change code keeps working. Sealing needs only pub.txt,
// so Claude can update a page without any code or key.
//   node tools/sealed.mjs new <folder> <page.html>      makes the folder and prints the key for the card's href: <folder>/#k=<key>
//   node tools/sealed.mjs page <folder> <page.html>     replaces the page itself
//   node tools/sealed.mjs data <folder> <data.json>     replaces the words (what the page shows: see draw() in the page)
//   node tools/sealed.mjs pics <folder> <wide.webp> <tall.webp>
//   SEAL_KEY=<key> node tools/sealed.mjs open <folder>    prints the words again (a page's own key is only in its card; <folder>/p has another key)
import fs from 'node:fs'; import path from 'node:path'; import {webcrypto as C} from 'node:crypto'; import {createRequire} from 'node:module';
const Lock = createRequire(import.meta.url)('../lock.js'), [cmd, dir, a, b] = process.argv.slice(2), at = f => path.join(dir, f);
const BOOT = `(async()=>{
  /* the key arrives after the # from the unlocked homepage: it is never sent to a server, and it leaves the address bar at once */
  const n='sk'+location.pathname;let k=(location.hash.match(/^#k=([\\w-]+)$/)||[])[1];
  try{if(k)sessionStorage.setItem(n,k);else k=sessionStorage.getItem(n)}catch(_){}
  if(location.hash)history.replaceState(null,'',location.pathname);
  try{
    if(!k)throw 0;
    const K=await crypto.subtle.importKey('pkcs8',Lock.d64(k.replace(/-/g,'+').replace(/_/g,'/')),{name:'ECDH',namedCurve:'P-256'},false,['deriveKey']);
    const get=async f=>{const r=await fetch(f,{cache:'no-cache'});if(!r.ok)throw 1;return JSON.parse(await Lock.unseal(K,(await r.text()).trim()))};
    draw(...await Promise.all([get('d.txt'),get('i.txt')]));
  }catch(e){if(e===1||e instanceof TypeError){$('shut').querySelector('h1').textContent='Could not load';$('shut').querySelector('p').textContent='Check your connection and reload the page.'}$('shut').hidden=false}
})();`;
const page = f => { const h = fs.readFileSync(f, 'utf8'); for (const m of ['/*BOOT*/', '<!--LOCK-->']) if (h.split(m).length !== 2) throw new Error('expected one ' + m); fs.writeFileSync(at('index.html'), h.replace('/*BOOT*/', () => BOOT).replace('<!--LOCK-->', '<script src="../lock.js?v=1"></script>')); };
const put = async (f, o) => fs.writeFileSync(at(f), await Lock.seal(fs.readFileSync(at('pub.txt'), 'utf8').trim(), JSON.stringify(o)));
if (cmd === 'new') {
  if (fs.existsSync(dir)) throw new Error('that folder exists'); fs.mkdirSync(dir);
  const k = await C.subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveKey']);
  fs.writeFileSync(at('pub.txt'), Buffer.from(await C.subtle.exportKey('raw', k.publicKey)).toString('base64')); page(a);
  console.log(Buffer.from(await C.subtle.exportKey('pkcs8', k.privateKey)).toString('base64url'));
} else if (cmd === 'page') page(a);
else if (cmd === 'data') await put('d.txt', JSON.parse(fs.readFileSync(a, 'utf8')));
else if (cmd === 'pics') { const u = f => 'data:image/webp;base64,' + fs.readFileSync(f).toString('base64'); await put('i.txt', {wide: u(a), tall: u(b)}); }
else if (cmd === 'open') { const K = await C.subtle.importKey('pkcs8', Buffer.from(process.env.SEAL_KEY || '', 'base64url'), {name: 'ECDH', namedCurve: 'P-256'}, false, ['deriveKey']); console.log(JSON.stringify(JSON.parse(await Lock.unseal(K, fs.readFileSync(at('d.txt'), 'utf8').trim())), null, 1)); }
else { console.error('see the top of this file'); process.exit(1); }
