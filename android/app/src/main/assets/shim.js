/* Runs before the workout page's own script. Hands rest timing, sound and vibration to Android. */
(() => {
  if (window !== top || !location.pathname.startsWith('/bench')) return;
  const post = o => RestNative.postMessage(JSON.stringify(o));
  // The page saves its timer whenever the end time changes: that is the signal to (re)schedule.
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    set.call(this, k, v);
    if (k === 'bench-timer') { let e = 0; try { e = JSON.parse(v).endAt || 0; } catch {} post({ t: 'rest', endAt: Math.round(e) }); }
  };
  // Android rings, so the page must not.
  Object.defineProperty(Navigator.prototype, 'vibrate', { value: () => true, configurable: true });
  HTMLMediaElement.prototype.play = () => Promise.resolve();
  window.AudioContext = window.webkitAudioContext = undefined;
  try { delete window.PushManager; } catch {}
  document.addEventListener('pointerdown', () => post({ t: 'stop' }), { capture: true });
  // Things a plain WebView lacks.
  const lock = { request: async () => { post({ t: 'wake', on: true }); const l = new EventTarget(); l.release = async () => { post({ t: 'wake', on: false }); l.dispatchEvent(new Event('release')); }; return l; } };
  Object.defineProperty(Navigator.prototype, 'wakeLock', { value: lock, configurable: true });
  Object.defineProperty(Navigator.prototype, 'clipboard', { value: { writeText: async s => post({ t: 'copy', text: s }) }, configurable: true });
  const blobs = new Map(), make = URL.createObjectURL;
  URL.createObjectURL = b => { const u = make.call(URL, b); blobs.set(u, b); return u; };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    const b = this.download && blobs.get(this.href);
    if (b) b.text().then(text => post({ t: 'save', name: this.download, text })); else click.call(this);
  };
})();
