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
      else if (key === 'tiktok') url = L.tiktok;
      else if (key === 'whatsapp') url = L.whatsapp;
      else if (key === 'whatsapp-order') {
        url = (L.whatsappByUc && L.whatsappByUc[uc]) || L.whatsapp;
      }
      if (url) { el.setAttribute('href', url); el.hidden = false; }
      /* لينكات السوشيال اللي لسه من غير عنوان (زي تيك توك) بتتشال من الصفحة */
      else if (key === 'tiktok' || key === 'youtube' || key === 'channel') el.hidden = true;
    });
  }

  /* ---------- 3) التقييمات ---------- */
  function starSvg() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-star"/></svg>';
  }

  function cleanReviews(list) {
    return (list || []).filter(function (r) {
      return r && typeof r.text === 'string' && r.text.trim() !== '';
    });
  }

  function renderReviews(list) {
    var grid = document.getElementById('reviews-grid');
    if (!grid || !list.length) return;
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
    /* لو التقييمات قليلة، الظبط الشبكة عشان القسم ميبقاش فاضي حواليه */
    grid.classList.toggle('reviews--single', list.length === 1);
    grid.classList.toggle('reviews--few', list.length === 2);
  }

  function paintReviews() {
    var list = cleanReviews(C.reviews);
    if (!list.length) return; /* القسم بيفضل بالشكل الفاضي الأمين */
    renderReviews(list);
  }

  /* تقييمات جاهزة من مصدر خارجي (Google Sheet منشور CSV أو JSON) — اختياري */
  function parseFeedRows(txt) {
    var t = String(txt || '').trim();
    if (!t) return [];
    if (t.charAt(0) === '[' || t.charAt(0) === '{') {
      try {
        var j = JSON.parse(t);
        if (Array.isArray(j)) return j;
        if (j && Array.isArray(j.reviews)) return j.reviews;
        if (j && Array.isArray(j.rows)) return j.rows;
      } catch (e) { return []; }
      return [];
    }
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < t.length; i++) {
      var ch = t.charAt(i);
      if (q) {
        if (ch === '"') { if (t.charAt(i + 1) === '"') { cell += '"'; i++; } else { q = false; } }
        else cell += ch;
      } else if (ch === '"') { q = true; }
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (ch !== '\r') cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    if (rows.length < 2) return [];
    var head = rows.shift().map(function (h) { return String(h).trim().toLowerCase(); });
    function pick(obj, keys) {
      for (var k = 0; k < keys.length; k++) {
        var idx = head.indexOf(keys[k]);
        if (idx >= 0) return String(obj[idx] || '').trim();
      }
      return '';
    }
    return rows.map(function (r) {
      return {
        name: pick(r, ['الاسم', 'name']),
        stars: pick(r, ['النجوم', 'stars', 'rating']),
        text: pick(r, ['التقييم', 'النص', 'review', 'text']),
        pack: pick(r, ['الباقة', 'pack']),
        approved: pick(r, ['منشور', 'approved', 'publish'])
      };
    }).filter(function (r) {
      if (!r.text) return false;
      if (!r.approved) return true;
      return /^(true|yes|1|نعم|✓|✔)$/i.test(r.approved);
    });
  }

  function loadReviewsFeed(url) {
    if (!url || !window.fetch) return;
    fetch(url, { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.text() : Promise.reject(new Error('feed')); })
      .then(function (txt) {
        var rows = cleanReviews(parseFeedRows(txt));
        if (!rows.length) return;
        renderReviews(cleanReviews(C.reviews).concat(rows));
      })
      .catch(function () { /* المصدر مش متاح؟ القسم بيفضل زي ما هو */ });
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

  function initReviewForm() {
    var form = document.getElementById('review-form');
    if (!form) return;
    var stars = 0;
    var starBtns = form.querySelectorAll('.star-btn');
    var hint = document.getElementById('rf-hint');
    var packSel = document.getElementById('rf-pack');

    if (packSel && C.packs) {
      C.packs.forEach(function (p) {
        var o = document.createElement('option');
        o.value = p.uc + ' UC';
        o.textContent = p.uc + ' UC';
        packSel.appendChild(o);
      });
    }

    Array.prototype.forEach.call(starBtns, function (b) {
      b.addEventListener('click', function () {
        stars = parseInt(b.getAttribute('data-star'), 10) || 0;
        Array.prototype.forEach.call(starBtns, function (x) {
          var on = (parseInt(x.getAttribute('data-star'), 10) || 0) <= stars;
          x.classList.toggle('is-on', on);
          x.setAttribute('aria-checked', String((parseInt(x.getAttribute('data-star'), 10) || 0) === stars));
        });
      });
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var nameEl = document.getElementById('rf-name');
      var textEl = document.getElementById('rf-text');
      var name = nameEl ? nameEl.value.trim() : '';
      var text = textEl ? textEl.value.trim() : '';
      var pack = packSel ? packSel.value : '';
      if (!stars) { if (hint) hint.textContent = 'اختار عدد النجوم الأول.'; return; }
      if (text.length < 10) { if (hint) hint.textContent = 'اكتب رأيك في سطرين على الأقل.'; return; }

      var lines = ['تقييم من ' + (name || 'عميل'), 'النجوم: ' + stars + '/5'];
      if (pack) lines.push('الباقة: ' + pack);
      lines.push('', text);
      var base = (C.links && C.links.whatsapp ? C.links.whatsapp : 'https://wa.me/201212117683').split('?')[0];
      var url = base + '?text=' + encodeURIComponent(lines.join('\n'));
      window.open(url, '_blank', 'noopener');
      if (hint) hint.textContent = 'تمام، كمّل الإرسال في واتساب وهننشر تقييمك بعد التأكد من الطلب.';
      form.reset();
      stars = 0;
      Array.prototype.forEach.call(starBtns, function (x) { x.classList.remove('is-on'); x.setAttribute('aria-checked', 'false'); });
    });
  }

  function init() {
    paintPrices();
    hidePendingNote();
    paintLinks();
    paintReviews();
    loadReviewsFeed(C.reviewsFeed);
    initReviewForm();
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
