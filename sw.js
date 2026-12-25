// שומר את קבצי האפליקציה בטלפון כדי שתיפתח גם בלי רשת.
// כשמעדכנים קבצים – מעלים את מספר הגרסה.
var CACHE = 'sadap-v12';
var FILES = ['./', 'index.html', 'manifest.json', 'icon.svg'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// קבצי האפליקציה: מהרשת כשיש (כדי לקבל עדכונים), מהזיכרון כשאין.
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(req, copy); });
      return res;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (r) { return r || caches.match('index.html'); });
    })
  );
});

// ---------- שליחה ברקע ----------
// הדף שומר עותק של העדכונים הממתינים ב-IndexedDB ומבקש Background Sync.
// כשהרשת חוזרת, הדפדפן מעיר את הקובץ הזה – גם כשהאפליקציה סגורה – והוא שולח אותם.
// אם האפליקציה פתוחה על המסך, הדף שולח בעצמו, ולכן כאן מדלגים (כדי לא לשלוח פעמיים).
// כישלון = זורקים שגיאה, והדפדפן ינסה שוב מאוחר יותר.
function idb() {
  return new Promise(function (res, rej) {
    var r = indexedDB.open('sadap', 1);
    r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
    r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); };
  });
}
function idbGet(db, k) { return new Promise(function (res) { var q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = function () { res(q.result); }; q.onerror = function () { res(null); }; }); }
function idbSet(db, k, v) { return new Promise(function (res) { var tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = res; tx.onerror = res; }); }

function bgSend(force) {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (cl) {
    if (!force && cl.some(function (c) { return c.visibilityState === 'visible'; })) return;
    return idb().then(function (db) {
      return Promise.all([idbGet(db, 'key'), idbGet(db, 'out'), idbGet(db, 'api')]).then(function (v) {
        var key = v[0], out = v[1] || [], api = v[2];
        if (!key || !api || !out.length) return;
        return fetch(api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'sync', key: key, updates: out }) })
          .then(function (r) { return r.json(); })
          .then(function (r) {
            if (r.noauth) return;
            if (!r.ok) throw new Error('retry');
            var done = {}; (r.results || []).forEach(function (x) { done[x.id] = true; });
            return idbGet(db, 'bgSent').then(function (prev) {
              return Promise.all([
                idbSet(db, 'bgSent', (prev || []).concat(Object.keys(done))),
                idbSet(db, 'out', out.filter(function (u) { return !done[u.id]; }))
              ]);
            });
          });
      });
    });
  });
}
self.addEventListener('sync', function (e) {
  if (e.tag === 'sadap-outbox') e.waitUntil(bgSend(false));
});
