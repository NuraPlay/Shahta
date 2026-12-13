/* Igro cloud saves v1.
   Syncs non-monetary game progress only. Wallet, gifts, referrals and daily rewards
   intentionally remain outside this snapshot sync until they have server-authoritative ledgers. */
(function () {
  'use strict';
  if (window.IgroCloudSave) return;

  var resolveReady;
  window.IgroCloudReady = new Promise(function (resolve) { resolveReady = resolve; });
  var PAGE_KEYS = {
    'mine.html': ['mine_v1'],
    'farm.html': ['farm_v1'],
    'orda.html': ['orda_v1'],
    'spot.html': ['spot_v1'],
    'quiz.html': ['quiz_seen2', 'quiz_name']
  };
  var page = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  var keys = PAGE_KEYS[page] || [];
  if (!keys.length || !window.Player) { resolveReady(); return; }

  var META = 'igro_cloud_dirty_v1';
  var rawSet = Storage.prototype.setItem;
  var syncing = false;
  var timer = 0;
  var busy = false;
  var pendingAgain = false;

  function readDirty() {
    try {
      var a = JSON.parse(localStorage.getItem(META) || '[]');
      return Array.isArray(a) ? a.filter(function (k) { return keys.indexOf(k) >= 0; }) : [];
    } catch (_) { return []; }
  }
  function writeDirty(a) {
    try { rawSet.call(localStorage, META, JSON.stringify(a)); } catch (_) {}
  }
  function markDirty(key) {
    if (syncing || keys.indexOf(key) < 0) return;
    var a = readDirty();
    if (a.indexOf(key) < 0) a.push(key);
    writeDirty(a);
    schedule();
  }
  Storage.prototype.setItem = function (key, value) {
    rawSet.call(this, key, value);
    if (this === localStorage) markDirty(String(key));
  };

  var overlay = document.createElement('div');
  overlay.id = 'igro-cloud-sync-status';
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'polite');
  overlay.textContent = 'Синхронизируем сохранение…';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(10,14,24,.92);color:#fff;font:600 16px/1.5 system-ui,sans-serif;text-align:center';
  if (document.body) document.body.appendChild(overlay);
  function finish(message) {
    if (!overlay) return;
    if (message) overlay.textContent = message;
    overlay.style.opacity = '0';
    overlay.style.transition = 'opacity .18s ease';
    setTimeout(function () { if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay); overlay = null; }, 200);
  }
  function same(a, b) { return a === b; }
  function localValue(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }
  function parse(raw) {
    if (raw === null) return null;
    try { return JSON.parse(raw); } catch (_) { return null; }
  }
  function clearDirty(key) {
    writeDirty(readDirty().filter(function (k) { return k !== key; }));
  }

  async function flush() {
    if (busy) { pendingAgain = true; return; }
    busy = true;
    try {
      var dirty = readDirty();
      for (var i = 0; i < dirty.length; i++) {
        var key = dirty[i], raw = localValue(key);
        if (raw === null) continue;
        var value;
        try { value = JSON.parse(raw); } catch (_) { continue; }
        await window.Player.save(key, value);
        clearDirty(key);
      }
    } catch (_) {
      // Keep the dirty marker. The next online event or page visit retries it.
    } finally {
      busy = false;
      if (pendingAgain) { pendingAgain = false; schedule(); }
    }
  }
  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 1200);
  }

  window.IgroCloudSave = {
    syncNow: flush,
    pending: function () { return readDirty().slice(); }
  };

  window.addEventListener('online', schedule);
  window.addEventListener('pagehide', function () { flush(); });
  window.addEventListener('storage', function (event) {
    if (event && keys.indexOf(event.key) >= 0) markDirty(event.key);
  });

  (async function bootstrap() {
    try {
      await window.Player.init();
      var remote = await window.Player.loadSaves();
      var dirty = readDirty();
      var shouldReload = false;
      syncing = true;
      try {
        for (var i = 0; i < keys.length; i++) {
          var key = keys[i], local = localValue(key);
          if (dirty.indexOf(key) >= 0 && local !== null) {
            var localParsed = parse(local);
            if (localParsed !== null) await window.Player.save(key, localParsed);
            clearDirty(key);
            continue;
          }
          if (Object.prototype.hasOwnProperty.call(remote, key)) {
            var remoteRaw = JSON.stringify(remote[key]);
            if (!same(local, remoteRaw)) {
              rawSet.call(localStorage, key, remoteRaw);
              shouldReload = true;
            }
          } else if (local !== null) {
            var initial = parse(local);
            if (initial !== null) await window.Player.save(key, initial);
          }
        }
      } finally {
        syncing = false;
      }
      if (shouldReload) {
        finish('Сохранение загружено. Открываем игру…');
        location.reload();
        return;
      }
      finish();
      resolveReady();
      if (readDirty().length) schedule();
    } catch (_) {
      finish();
      resolveReady();
      // Local progress remains playable. A future visit retries cloud sync.
    }
  })();
})();
