// The private lock, shared by the homepage, Today and the private app. Loaded as lock.js?v=N: raise N on the pages
// (index.html, t4qz8m/, r2k4fe5/, tools/room.html) and in the two sw.js files when this file changes.
// The site code opens one private key (LOCK); everything private is sealed to the matching public key. So new private things can be
// added without the code (tools/lock.mjs), and only the code opens them. The code never leaves the device.
const Lock = (() => {
  const S = crypto.subtle, te = new TextEncoder(), EC = {name: 'ECDH', namedCurve: 'P-256'}, ROUNDS = 600000;
  const e64 = b => { const u = new Uint8Array(b); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
  const d64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)), rnd = n => crypto.getRandomValues(new Uint8Array(n));
  const codeKey = async (code, salt) => S.deriveKey({name: 'PBKDF2', salt, iterations: ROUNDS, hash: 'SHA-256'}, await S.importKey('raw', te.encode(code), 'PBKDF2', false, ['deriveKey']), {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
  const share = (mine, theirs, use) => S.deriveKey({name: 'ECDH', public: theirs}, mine, {name: 'AES-GCM', length: 256}, false, [use]);
  const through = async (bytes, t) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(t)).arrayBuffer());
  // a new lock for this code: {s, i, c} is the private key locked with the code, p the public key
  async function make(code) {
    const k = await S.generateKey(EC, true, ['deriveKey']), s = rnd(16), i = rnd(12);
    const c = await S.encrypt({name: 'AES-GCM', iv: i}, await codeKey(code, s), await S.exportKey('pkcs8', k.privateKey));
    return {s: e64(s), i: e64(i), c: e64(c), p: e64(await S.exportKey('raw', k.publicKey))};
  }
  // the private key, or null when the code is wrong
  async function open(lock, code) {
    try { return await S.importKey('pkcs8', await S.decrypt({name: 'AES-GCM', iv: d64(lock.i)}, await codeKey(code, d64(lock.s)), d64(lock.c)), EC, false, ['deriveKey']); } catch { return null; }
  }
  // text <-> sealed text, squeezed first
  async function seal(p, text) {
    const e = await S.generateKey(EC, true, ['deriveKey']), i = rnd(12), k = await share(e.privateKey, await S.importKey('raw', d64(p), EC, false, []), 'encrypt');
    return [e64(await S.exportKey('raw', e.publicKey)), e64(i), e64(await S.encrypt({name: 'AES-GCM', iv: i}, k, await through(te.encode(text), new CompressionStream('gzip'))))].join('.');
  }
  async function unseal(key, sealed) {
    const [e, i, c] = sealed.split('.').map(d64), k = await share(key, await S.importKey('raw', e, EC, false, []), 'decrypt');
    return new TextDecoder().decode(await through(await S.decrypt({name: 'AES-GCM', iv: i}, k, c), new DecompressionStream('gzip')));
  }
  return {make, open, seal, unseal, e64, d64};
})();
if (typeof module !== 'undefined') module.exports = Lock;
