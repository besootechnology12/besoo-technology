/* ===========================================================
   بيسو تكنولوجي — سكربت الموقع
   بيقرا الإعدادات من config.js ويملا الأسعار واللينكات
   =========================================================== */
(function () {
  var C = window.BESOO || {};
  var L = C.links || {};
  var packs = C.packs || [];
  var currency = C.currency || 'ج.م';

  function fmt(n) {
    return Number(n).toLocaleString('en-US');
  }

  function findPack(uc) {
    for (var i = 0; i < packs.length; i++) {
      if (String(packs[i].uc) === String(uc)) return packs[i];
    }
    return null;
  }

  /* ---------- 1) الأسعار ---------- */
  function paintPrices() {
    var slots = document.querySelectorAll('[data-price-for]');
    Array.prototype.forEach.call(slots, function (slot) {
      var p = findPack(slot.getAttribute('data-price-for'));
      if (!p) return;
      if (typeof p.price === 'number' && isFinite(p.price)) {
        slot.innerHTML = '<b>' + fmt(p.price) + '</b><small>' + currency + '</small>';
        slot.classList.add('is-set');
      }
    });
  }

  /* لو كل الأسعار اتحددت، شيل ملاحظة «الأسعار لسه بتتحدد» */
  function hidePendingNote() {
    var note = document.getElementById('packs-note');
    if (!note || !packs.length) return;
    var allSet = packs.every(function (p) {
      return typeof p.price === 'number' && isFinite(p.price);
    });
    if (allSet) note.hidden = true;
  }

  /* ---------- 2) اللينكات ---------- */
  function paintLinks() {
    var nodes = document.querySelectorAll('[data-link]');
    Array.prototype.forEach.call(nodes, function (el) {
      var key = el.getAttribute('data-link');
      var uc = el.getAttribute('data-uc');
      var url = null;
      if (key === 'telegram' || key === 'telegram-order') url = L.telegram;
      else if (key === 'channel') url = L.telegramChannel;
      else if (key === 'youtube') url = L.youtube;
      else if (key === 'tiktok') url = L.tiktok;
      else if (key === 'pay-order') {
        var C0 = window.BESOO || {};
        var pk = findPack(uc);
        var ok = pk && typeof pk.price === 'number' && isFinite(pk.price);
        if (C0.payment && C0.payment.apiBase && ok) url = 'order.html?uc=' + uc;
      }
      if (url) { el.setAttribute('href', url); el.hidden = false; }
      /* لينكات السوشيال اللي لسه من غير عنوان (زي تيك توك) بتتشال من الصفحة */
      else if (key === 'tiktok' || key === 'youtube' || key === 'channel') el.hidden = true;
    });
  }

  /* ---------- 4) السنة في الفوتر ---------- */
  function paintYear() {
    var y = document.getElementById('year');
    if (y) y.textContent = new Date().getFullYear();
  }

  /* ---------- 5) الظهور التدريجي ---------- */
  function revealOnScroll() {
    var els = document.querySelectorAll('.reveal');
    if (!('IntersectionObserver' in window)) {
      Array.prototype.forEach.call(els, function (el) { el.classList.add('in'); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) {
          e.target.classList.add('in');
          io.unobserve(e.target);
        }
      });
    }, { rootMargin: '0px 0px -60px 0px', threshold: 0.08 });
    Array.prototype.forEach.call(els, function (el) { io.observe(el); });
  }

  /* ---------- 6) شاشة الدخول المميزة (أول زيارة في الجلسة) ---------- */
  function initIntro() {
    var el = document.getElementById('intro');
    if (!el) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var seen = false;
    try { seen = sessionStorage.getItem('besoo_intro') === '1'; } catch (e) {}
    if (reduce || seen) {
      el.classList.add('is-done');
      if (el.parentNode) el.parentNode.removeChild(el);
      return;
    }
    document.documentElement.classList.add('intro-on');
    setTimeout(function () {
      el.classList.add('is-done');
      document.documentElement.classList.remove('intro-on');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 800);
    }, 1150);
    try { sessionStorage.setItem('besoo_intro', '1'); } catch (e) {}
  }

  function init() {
    paintPrices();
    hidePendingNote();
    paintLinks();
    paintYear();
    initIntro();
    revealOnScroll();
    document.documentElement.classList.add('js-ready');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
