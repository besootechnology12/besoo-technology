/* بيسو تكنولوجي — service worker للإشعارات والتطبيق */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()); });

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
