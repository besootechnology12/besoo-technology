/* بيسو تكنولوجي — service worker للإشعارات والتطبيق
   نسخة الكاش: besoo-2026-12-12f
   سياسة التحديث: صفحات HTML والجافاسكريبت والستايل = الشبكة أولاً (network-first)
   والصور والخطوط = الكاش أولاً مع تحديث في الخلفية. */
var VERSION = 'besoo-2026-12-12f';
var SHELL = [
  'assets/img/icon-192.png?v=20261212f',
  'assets/img/favicon-32.png?v=20261212f'
];

self.addEventListener('install', function (event) {
  self.skipWaiting();
  event.waitUntil(
    caches.open(VERSION).then(function (cache) {
      return Promise.all(SHELL.map(function (u) {
        return cache.add(new Request(u, { cache: 'reload' })).catch(function () {});
      }));
    }).catch(function () {})
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== VERSION) return caches.delete(k);
      }));
    }).then(function () {
      return self.clients.claim();
    }).catch(function () {})
  );
});

/* إشعار بأن فيه نسخة جديدة مفتوحة في التابات */
function tellClients() {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    list.forEach(function (c) { try { c.postMessage({ type: 'besoo-sw-ready', version: VERSION }); } catch (e) {} });
  }).catch(function () {});
}

function isFreshFirst(url) {
  if (url.pathname.endsWith('/')) return true;
  return /\.(?:html|css|js)$/i.test(url.pathname);
}

function putInCache(req, res) {
  if (!res || !res.ok || res.type === 'opaque') return;
  try {
    var copy = res.clone();
    caches.open(VERSION).then(function (c) { c.put(req, copy); }).catch(function () {});
  } catch (e) {}
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  /* HTML / JS / CSS: نجيب من الشبكة الأول دايمًا، والكاش للطوارئ بس */
  if (req.mode === 'navigate' || isFreshFirst(url)) {
    event.respondWith(
      fetch(req, { cache: 'no-store' }).then(function (res) {
        putInCache(req, res);
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) { return hit || Response.error(); });
      })
    );
    return;
  }

  /* الصور والخطوط: الكاش أسرع، مع تحديث في الخلفية */
  event.respondWith(
    caches.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) {
        putInCache(req, res);
        return res;
      });
      if (hit) { net.catch(function () {}); return hit; }
      return net.catch(function () { return Response.error(); });
    })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'besoo-sw-check') {
    self.registration.update().catch(function () {});
  }
});

self.addEventListener('push', function (event) {
  var data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: 'بيسو تكنولوجي', body: event.data ? event.data.text() : '' };
  }
  var title = data.title || 'طلب جديد';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      icon: 'assets/img/logo-192.png',
      badge: 'assets/img/favicon-32.png',
      dir: 'rtl',
      lang: 'ar',
      tag: data.tag || 'besoo',
      renotify: false,
      data: { url: data.url || 'admin.html' }
    })
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || 'admin.html';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].url.indexOf(url) > -1 && 'focus' in list[i]) return list[i].focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});

tellClients();
