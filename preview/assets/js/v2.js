/* نسخة المعاينة: تنقل سفلي + فتح البحث */
(function () {
  var nav = document.querySelector('.v2-bottomnav');
  if (!nav) return;
  var here = (location.pathname.split('/').pop() || 'index.html');
  Array.prototype.forEach.call(nav.querySelectorAll('a[data-tab]'), function (a) {
    var href = (a.getAttribute('href') || '').split('?')[0].split('#')[0];
    if (href && href === here) a.classList.add('is-active');
  });
  var s = nav.querySelector('[data-search]');
  if (s) s.addEventListener('click', function (e) {
    var t = document.getElementById('hsearch-toggle');
    if (!t) return;
    e.preventDefault();
    t.click();
    var i = document.getElementById('hsearch-input');
    if (i) setTimeout(function () { try { i.focus(); } catch (err) {} }, 80);
  });
})();
