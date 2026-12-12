/* بيسو تكنولوجي — service worker للإشعارات والتطبيق
   نسخة الكاش: besoo-2026-12-12o
   سياسة التحديث:
   - صفحات HTML والجافاسكريبت والستايل: الشبكة أولاً وبـ no-store، والكاش للطوارئ بس (لما النت يقطع).
   - الصور والأيقونات والخطوط: الكاش أولاً مع تحديث في الخلفية، وكلها بباراميتر نسخة.
   - أي نسخة جديدة بتاخد اسم كاش جديد، وتمسح القديم، وتاخد السيطرة على طول،
     وتبعت للتابات المفتوحة رسالة تحديث عشان الصفحة تعمل تحديث لوحدها مرة واحدة. */
var VERSION = 'besoo-2026-12-12o';
var SHELL = [
  'assets/img/icon-192.png?v=20261212o',
  'assets/img/favicon-32.png?v=20261212o',
  'favicon.ico?v=20261212o'
];

/* هل كان فيه نسخة قديمة شغالة؟ (لو أول تنصيب، مفيش داعي نعمل reload للصفحة) */
var hadController = false;

self.addEventListener('install', function (event) {
  try { hadController = Boolean(self.registration && self.registration.active); } catch (e) {}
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
    }).then(function () {
      /* نبلّغ التابات المفتوحة إن فيه نسخة جديدة — بس لو دي ترقية مش أول تنصيب */
      if (!hadController) return;
      return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
        list.forEach(function (c) {
          try { c.postMessage({ type: 'besoo:update', version: VERSION }); } catch (e) {}
        });
      });
    }).catch(function () {})
  );
});

/* طلبات الصفحات نفسها (تنقل بين الصفحات) */
function isDocument(req, url) {
  if (req.mode === 'navigate') return true;
  if (req.destination === 'document') return true;
  if (url.pathname.endsWith('/') || /\.html$/i.test(url.pathname)) return true;
  var accept = req.headers.get('accept') || '';
  return accept.indexOf('text/html') !== -1;
}

function isCode(url) {
  return /\.(?:js|css|json|webmanifest)$/i.test(url.pathname);
}

/* بنخزن الأصول بس: صور وخطوط وأيقونات — مش الصفحات ولا الكود */
function isAsset(url) {
  return /\.(?:png|jpe?g|webp|avif|gif|svg|ico|woff2?|ttf)$/i.test(url.pathname);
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

  /* 1) صفحات HTML: من الشبكة دايمًا بدون كاش، والكاش للطوارئ فقط */
  if (isDocument(req, url)) {
    event.respondWith(
      fetch(req, { cache: 'no-store', credentials: 'same-origin' }).catch(function () {
        return caches.match(req).then(function (hit) {
          return hit || caches.match('index.html') || Response.error();
        });
      })
    );
    return;
  }

  /* 2) JS/CSS/JSON: من الشبكة دايمًا بدون كاش */
  if (isCode(url)) {
    event.respondWith(
      fetch(req, { cache: 'no-store' }).catch(function () {
        return caches.match(req).then(function (hit) { return hit || Response.error(); });
      })
    );
    return;
  }

  /* 3) الأصول (صور/خطوط/أيقونات): الكاش أسرع، مع تحديث في الخلفية */
  if (isAsset(url)) {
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
    return;
  }

  /* 4) أي حاجة تانية: شبكة أولاً */
  event.respondWith(fetch(req).catch(function () {
    return caches.match(req).then(function (hit) { return hit || Response.error(); });
  }));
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
