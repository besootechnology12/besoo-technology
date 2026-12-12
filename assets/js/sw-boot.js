/* بيسو تكنولوجي — تشغيل الـ service worker والتحديث التلقائي.
   الملف ده بيتحمّل في كل صفحة (مش بس صفحات site.js) عشان أي تعديل
   ينزل للزائر على طول: الصفحة بتعمل تحديث واحد لوحدها لما تيجي نسخة جديدة. */
(function () {
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.register) return;
  var RELOAD_KEY = 'besoo_reloaded_version';

  function reloadOnce(version) {
    try {
      if (sessionStorage.getItem(RELOAD_KEY) === version) return;
      sessionStorage.setItem(RELOAD_KEY, version);
    } catch (e) {}
    var tries = 0;
    function go() {
      tries += 1;
      var a = document.activeElement;
      var typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
      if (typing && tries < 60) { setTimeout(go, 2000); return; }
      location.reload();
    }
    go();
  }

  try {
    navigator.serviceWorker.addEventListener('message', function (ev) {
      var d = ev.data || {};
      if (d.type !== 'besoo:update') return;
      reloadOnce(String(d.version || 'new'));
    });

    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
      function check() { try { reg.update(); } catch (e) {} }
      check();
      window.addEventListener('load', check);
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') check();
      });
      setInterval(function () {
        if (document.visibilityState === 'visible') check();
      }, 5 * 60 * 1000);
    }).catch(function () {});
  } catch (e) {}
})();
