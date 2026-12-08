/* ===========================================================
   بيسو تكنولوجي — سكربت الموقع
   بيقرا الإعدادات من config.js ويملا الأسعار واللينكات والتقييمات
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
      else if (key === 'whatsapp') url = L.whatsapp;
      else if (key === 'whatsapp-order') {
        url = (L.whatsappByUc && L.whatsappByUc[uc]) || L.whatsapp;
      }
      if (url) el.setAttribute('href', url);
    });
  }

  /* ---------- 3) التقييمات ---------- */
  function starSvg() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-star"/></svg>';
  }

  function paintReviews() {
    var grid = document.getElementById('reviews-grid');
    if (!grid) return;
    var list = (C.reviews || []).filter(function (r) {
      return r && typeof r.text === 'string' && r.text.trim() !== '';
    });
    if (!list.length) return; /* القسم بيفضل بالشكل الفاضي الأمين */

    var html = '';
    list.forEach(function (r) {
      var stars = Math.max(0, Math.min(5, parseInt(r.stars, 10) || 5));
      var starRow = '';
      for (var i = 0; i < stars; i++) starRow += starSvg();
      html += '<article class="review reveal in">' +
        '<div class="review__stars" aria-label="' + stars + ' من 5">' + starRow + '</div>' +
        '<p class="review__text">' + escapeHtml(r.text) + '</p>' +
        (r.pack ? '<span class="review__pack">' + escapeHtml(r.pack) + '</span>' : '') +
        (r.name ? '<p class="review__who">— ' + escapeHtml(r.name) + '</p>' : '') +
        '</article>';
    });
    grid.innerHTML = html;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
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

  function init() {
    paintPrices();
    hidePendingNote();
    paintLinks();
    paintReviews();
    paintYear();
    revealOnScroll();
    document.documentElement.classList.add('js-ready');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
