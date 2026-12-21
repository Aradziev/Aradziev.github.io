/* Cloud backup shared by Workout App, Apnea Tables and Tip Calculator.
   One private sync key per phone (kept in this site's localStorage, shared by all three apps).
   From the key the phone derives two different hashes: one is the backup's id, the other is
   the AES-GCM key that encrypts the data before it leaves the phone. The server (Cloudflare
   Worker, /sync/*) only ever sees the id and ciphertext.

   Usage:
     const cloud = CloudSync({ app:'workout', get:()=>data, merge:data=>{...}, onStatus:txt=>{...} });
     cloud.changed();          // call after every local change (debounced upload)
     cloud.mount(element);     // draws the "Cloud backup" panel into element
*/
(function () {
  const API = 'https://aradziev-api.aradziev.workers.dev';
  const KEY = 'aradziev-sync-key';
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const fromB64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
  const ls = { get(k) { try { return localStorage.getItem(k) } catch { return null } }, set(k, v) { try { localStorage.setItem(k, v); return true } catch { return false } } };

  function newKey() { const b = new Uint8Array(18); crypto.getRandomValues(b); return b64u(b).replace(/[-_]/g, c => c === '-' ? 'x' : 'y'); }
  // Key looks like: 24 letters/digits, shown in groups of 4 so it's easy to copy by hand.
  const pretty = k => k.match(/.{1,4}/g).join('-');
  const clean = k => String(k || '').replace(/[^A-Za-z0-9]/g, '');
  function getKey() { let k = ls.get(KEY); if (!k) { k = newKey(); ls.set(KEY, k); } return k; }

  async function derive(key) {
    const idHash = await crypto.subtle.digest('SHA-256', enc.encode('aradziev-sync-id:' + key));
    const kHash = await crypto.subtle.digest('SHA-256', enc.encode('aradziev-sync-enc:' + key));
    const aes = await crypto.subtle.importKey('raw', kHash, 'AES-GCM', false, ['encrypt', 'decrypt']);
    return { id: b64u(idHash), aes };
  }
  async function seal(aes, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, enc.encode(JSON.stringify(obj)));
    return b64u(iv) + '.' + b64u(ct);
  }
  async function open(aes, s) {
    const [iv, ct] = s.split('.');
    return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, aes, fromB64(ct))));
  }
  async function post(path, body) {
    const r = await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok && r.status !== 404) throw new Error(j.error || ('HTTP ' + r.status));
    return j;
  }
  const when = t => { if (!t) return 'never'; const d = new Date(t), m = (Date.now() - d) / 6e4; return m < 1 ? 'just now' : m < 60 ? Math.round(m) + ' min ago' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };

  // Neutral look that inherits each app's colors; apps can override .cs rules.
  const css = document.createElement('style');
  css.textContent = `.cs{display:flex;flex-direction:column;gap:10px}.cs-row{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:baseline}
.cs-state,.cs-note,.cs-msg{font-size:14px;opacity:.85;margin:0}.cs-msg:empty{display:none}
.cs-key{display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:13px}.cs-key code{font:500 15px ui-monospace,Menlo,monospace;letter-spacing:.04em;padding:6px 10px;border-radius:8px;background:rgba(127,127,127,.15);user-select:all}
.cs-btns{display:flex;gap:8px;flex-wrap:wrap}.cs-btns button,.cs-restore button{font:inherit;font-size:14px;min-height:40px;padding:0 14px;border-radius:999px;border:1px solid rgba(127,127,127,.45);background:transparent;color:inherit;cursor:pointer}
.cs-restore{display:flex;gap:8px;flex-wrap:wrap}.cs-restore[hidden]{display:none}.cs-restore input{flex:1 1 200px;font:inherit;font-size:16px;min-height:40px;padding:0 12px;border-radius:10px;border:1px solid rgba(127,127,127,.45);background:transparent;color:inherit}`;
  document.head.appendChild(css);

  window.CloudSync = function ({ app, get, merge, onStatus }) {
    const LAST = 'aradziev-sync-last-' + app, OFF = 'aradziev-sync-off', KF = 'aradziev-sync-keyfor-' + app;
    let timer = null, busy = false, again = false, panel = null, msg = '', showKey = false;
    const on = () => ls.get(OFF) !== '1';
    const say = t => { msg = t || ''; if (onStatus) onStatus(msg); render(); };

    async function upload() {
      if (!on() || !navigator.onLine) return;
      if (busy) { again = true; return; }
      busy = true;
      try {
        const key = getKey(), { id, aes } = await derive(key);
        // First upload with this key from this app (new phone, or the key was restored in another
        // app): bring in what's already in the cloud first, so an empty phone never overwrites it.
        if (ls.get(KF) !== key) {
          const r0 = await post('/sync/pull', { id, app });
          if (r0.ok && r0.data) merge((await open(aes, r0.data)).data);
          ls.set(KF, key);
        }
        const data = await seal(aes, { v: 1, app, at: Date.now(), data: get() });
        if (data.length > 900 * 1024) { say('Cloud backup is too big to upload. Use Download backup instead.'); return; }
        const r = await post('/sync/push', { id, app, data });
        ls.set(LAST, r.updated_at || new Date().toISOString()); say('');
      } catch (e) { say("Cloud backup didn't go through. It will try again."); }
      finally { busy = false; if (again) { again = false; schedule(5000); } }
    }
    function schedule(ms = 4000) { clearTimeout(timer); timer = setTimeout(upload, ms); }
    async function restore(key) {
      const k = clean(key); if (k.length < 16) { say('That key looks too short.'); return false; }
      say('Looking for a backup…');
      try {
        const { id, aes } = await derive(k);
        const r = await post('/sync/pull', { id, app });
        if (!r.ok || !r.data) { say('No cloud backup found for that key in this app.'); return false; }
        const box = await open(aes, r.data);
        const res = merge(box.data);
        ls.set(KEY, k); ls.set(KF, k); ls.set(LAST, r.updated_at);
        say(typeof res === 'string' ? res : 'Restored from the cloud backup of ' + when(r.updated_at) + '.');
        schedule(1500);
        return true;
      } catch (e) { say("Couldn't restore: " + (e.message === 'none' ? 'no backup for that key.' : 'check the key and your connection.')); return false; }
    }

    function render() {
      if (!panel) return;
      const k = getKey(), active = on();
      panel.innerHTML = `
        <div class="cs-row"><b>Cloud backup</b><span class="cs-state">${active ? 'On · last saved ' + when(ls.get(LAST)) : 'Off'}</span></div>
        <p class="cs-note">${active ? 'Saves automatically, encrypted on this phone first. Moving to a new phone? Tap Show sync key here on the old phone and enter it on the new one.' : 'Turn it on to save an encrypted copy to the cloud automatically.'}</p>
        ${active && showKey ? `<div class="cs-key"><span>Sync key</span><code>${pretty(k)}</code></div>` : ''}
        <div class="cs-btns">
          ${active ? `<button type="button" data-cs="now">Back up now</button><button type="button" data-cs="show">${showKey ? 'Hide sync key' : 'Show sync key'}</button>${showKey ? '<button type="button" data-cs="copy">Copy key</button>' : ''}` : ''}
          <button type="button" data-cs="restore">Restore from a key</button>
          <button type="button" data-cs="toggle">${active ? 'Turn off' : 'Turn on'}</button>
        </div>
        <form class="cs-restore" hidden><input placeholder="Paste your sync key" autocomplete="off" aria-label="Sync key"><button type="submit">Restore</button></form>
        <p class="cs-msg" role="status">${msg.replace(/[<>&]/g, '')}</p>`;
    }
    function mount(el) {
      panel = el; panel.classList.add('cs');
      panel.addEventListener('click', async e => {
        const b = e.target.closest('[data-cs]'); if (!b) return;
        const a = b.dataset.cs;
        if (a === 'now') { say('Backing up…'); await upload(); if (!msg) say('Backed up.'); }
        if (a === 'show') { showKey = !showKey; render(); }
        if (a === 'copy') { try { await navigator.clipboard.writeText(pretty(getKey())); say('Sync key copied. Paste it somewhere safe.'); } catch { say('Copy failed. Write the key down instead.'); } }
        if (a === 'toggle') { ls.set(OFF, on() ? '1' : '0'); if (on()) schedule(500); render(); }
        if (a === 'restore') { const f = panel.querySelector('.cs-restore'); f.hidden = !f.hidden; if (!f.hidden) f.querySelector('input').focus(); }
      });
      panel.addEventListener('submit', async e => { e.preventDefault(); const v = panel.querySelector('.cs-restore input').value; if (await restore(v)) render(); });
      render();
    }
    addEventListener('online', () => schedule(2000));
    document.addEventListener('visibilitychange', () => { if (document.hidden && timer) { clearTimeout(timer); timer = null; upload(); } });
    setInterval(render, 60000);
    // First run on a phone that already has data: make an initial backup.
    if (on() && !ls.get(LAST)) schedule(3000);
    return { changed: () => schedule(), mount, upload, restore };
  };
})();
