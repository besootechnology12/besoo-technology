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
    /* لو الباقة مش في القائمة العامة، دوّر في باقات الخدمات نفسها */
    var svcs = C.services || C.games || [];
    for (var j = 0; j < svcs.length; j++) {
      var sp = svcs[j].packs || [];
      for (var k = 0; k < sp.length; k++) {
        if (String(sp[k].uc) === String(uc)) return sp[k];
      }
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
  /* زرار «طلباتي» بيظهر بس لو الجهاز ده عليه طلبات محفوظة */
  function paintMyOrders() {
    var nodes = document.querySelectorAll('[data-my-orders]');
    if (!nodes.length) return;
    var list = [];
    try {
      list = JSON.parse(localStorage.getItem('besoo_orders_v1') || '[]') || [];
    } catch (e) { list = []; }
    var has = !!(list && list.length);
    /* اللينك يوديه على طول على تفاصيل أحدث طلب مفتوح، وإلا أحدث طلب */
    var target = null;
    for (var i = 0; i < list.length; i++) {
      var st = list[i] && list[i].status;
      if (list[i] && list[i].id && (st === 'pending' || st === 'review')) { target = list[i]; break; }
    }
    if (!target && has) target = list[0];
    var href = target && target.id ? 'order.html?id=' + encodeURIComponent(target.id) : 'order.html';
    Array.prototype.forEach.call(nodes, function (el) {
      el.hidden = !has;
      if (has) el.setAttribute('href', href);
    });
  }

  function paintLinks() {
    var nodes = document.querySelectorAll('[data-link]');
    Array.prototype.forEach.call(nodes, function (el) {
      var key = el.getAttribute('data-link');
      var uc = el.getAttribute('data-uc');
      var url = null;
      if (key === 'telegram' || key === 'telegram-order') url = L.telegram;
      else if (key === 'channel') url = L.telegramChannel;
      else if (key === 'support') url = L.support;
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


  /* ---------- البحث الفوري ---------- */
  function norm(v) {
    return String(v == null ? '' : v).toLowerCase()
      .replace(/[\u064B-\u0652\u0670]/g, '')
      .replace(/[\u0623\u0625\u0622]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/\u0640/g, '');
  }

  function searchIndex() {
    var out = [];
    svcList().forEach(function (g) {
      out.push({
        title: g.name,
        sub: g.tagline || '',
        href: 'game.html?game=' + g.id,
        keys: norm(g.name + ' ' + (g.tagline || ''))
      });
      (g.packs || []).forEach(function (p) {
        if (isHiddenPack(p)) return;
        var priced = typeof p.price === 'number' && isFinite(p.price);
        out.push({
          title: p.uc + ' ' + (g.unit || 'UC') + (p.name ? ' — ' + p.name : ''),
          sub: g.name + (priced ? ' · ' + p.price + ' ' + currency : ''),
          href: priced ? 'order.html?uc=' + p.uc : 'game.html?game=' + g.id,
          keys: norm(p.name + ' ' + p.uc + ' ' + g.name + ' ' + (g.unit || ''))
        });
      });
    });
    return out;
  }

  function searchQuery(q) {
    var s = norm(q).trim();
    if (!s) return [];
    var parts = s.split(/\s+/);
    return searchIndex().filter(function (it) {
      return parts.every(function (p) { return it.keys.indexOf(p) !== -1; });
    });
  }

  window.BESOO_SEARCH = { all: searchIndex, query: searchQuery };

  function esc2(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function paintSearch() {
    var wrap = document.getElementById('hsearch');
    if (!wrap) return;
    var btn = document.getElementById('hsearch-toggle');
    var panel = document.getElementById('hsearch-panel');
    var input = document.getElementById('hsearch-input');
    var res = document.getElementById('hsearch-results');

    function open() {
      panel.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      setTimeout(function () { input.focus(); }, 30);
    }
    function close() {
      panel.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    }

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (panel.hidden) open(); else close();
    });

    input.addEventListener('input', function () {
      var q = input.value;
      if (!q.trim()) { res.hidden = true; res.innerHTML = ''; return; }
      var hits = searchQuery(q);
      var rows = hits.slice(0, 6).map(function (it) {
        return '<a class="hsearch__row" href="' + it.href + '">' +
          '<b>' + esc2(it.title) + '</b>' +
          (it.sub ? '<span>' + esc2(it.sub) + '</span>' : '') +
        '</a>';
      }).join('');
      if (!hits.length) {
        rows = '<p class="hsearch__empty">لا توجد نتيجة مطابقة. حاول بكلمة أخرى أو راسلنا على تليجرام.</p>';
      } else {
        rows += '<a class="hsearch__all" href="search.html?q=' + encodeURIComponent(q.trim()) + '">عرض كل النتائج</a>';
      }
      res.innerHTML = rows;
      res.hidden = false;
    });

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close();
      if (e.key === 'Enter') {
        e.preventDefault();
        if (input.value.trim()) location.href = 'search.html?q=' + encodeURIComponent(input.value.trim());
      }
    });

    document.addEventListener('click', function (e) {
      if (!wrap.contains(e.target)) close();
    });
  }

  /* ---------- 6) الخدمات ---------- */
  function svcList() {
    return (C.services || C.games || []).filter(function (g) { return !g.hidden; });
  }

  /* باقات مخفية عن الزوار (زي خدمة التجربة) */
  function isHiddenPack(p) {
    var hid = C.hiddenPacks || [];
    for (var i = 0; i < hid.length; i++) if (String(hid[i]) === String(p.uc)) return true;
    return false;
  }

  function renderGames() {
    var host = document.getElementById('games-grid');
    if (!host) return;
    var list = svcList();
    if (!list.length) { host.innerHTML = ''; return; }
    host.innerHTML = list.map(function (g) {
      var logo = g.logo
        ? '<img class="game-card__logo" src="' + g.logo + '" alt="' + g.name + '" width="116" height="116" loading="lazy" decoding="async">'
        : '<span class="game-card__logo game-card__logo--ph" aria-hidden="true"><svg viewBox="0 0 24 24"><use href="#' + (g.icon || 'i-bolt') + '"/></svg></span>';
      var cta = (g.contactOnly || !(g.packs && g.packs.length)) ? 'تواصل معنا للطلب' : 'اعرض الباقات';
      return '<a class="game-card" href="game.html?game=' + g.id + '">' + logo +
        '<span class="game-card__name">' + g.name + '</span>' +
        (g.tagline ? '<span class="game-card__tag">' + g.tagline + '</span>' : '') +
        '<span class="game-card__cta">' + cta + '</span></a>';
    }).join('');
  }

  function renderGamePacks() {
    var host = document.getElementById('game-packs');
    if (!host) return;
    var list = svcList();
    if (!list.length) return;
    var id = (new URLSearchParams(location.search)).get('game') || list[0].id;
    var g = list.filter(function (x) { return x.id === id; })[0] || list[0];
    var ttl = document.getElementById('game-name'); if (ttl) ttl.textContent = g.name;
    var sub = document.getElementById('game-tagline'); if (sub) sub.textContent = g.tagline || '';
    var lg = document.getElementById('game-logo');
    if (lg) {
      if (g.logo) { lg.src = g.logo; lg.alt = g.name; lg.hidden = false; }
      else { lg.hidden = true; }
    }
    var hasPacks = g.packs && g.packs.length;
    if (!hasPacks) {
      host.innerHTML = '<div class="packs__empty">' +
        '<p>هذه الخدمة تُطلب بالتواصل المباشر، ولا توجد لها باقات ثابتة منشورة بعد.</p>' +
        '<a class="btn btn--support" href="https://t.me/BesooSocial" data-link="support">' +
        '<svg class="btn__ic" aria-hidden="true"><use href="#i-tg"/></svg> تواصل معنا للطلب</a></div>';
      paintLinks();
      return;
    }
    host.innerHTML = g.packs.map(function (p) {
      var ok = typeof p.price === 'number' && isFinite(p.price);
      var price = ok ? '<b>' + fmt(p.price) + '</b><small>' + currency + '</small>'
                     : '<span class="price-pending">غير متاحة الآن</span>';
      var cta = ok
        ? '<a class="btn btn--primary btn--block" href="https://t.me/BesooSocial" data-link="pay-order" data-uc="' + p.uc + '">اطلب الباقة</a>'
        : '<a class="btn btn--ghost btn--block" href="https://t.me/BesooSocial" data-link="support" data-notify-uc="' + p.uc + '">أبلغني عند التوفر</a>';
      return '<article class="pack' + (p.hot ? ' pack--hot' : '') + '">' +
        (p.hot ? '<span class="pack__badge">الأفضل مبيعًا</span>' : '') +
        '<div class="pack__art" aria-hidden="true"><svg viewBox="0 0 220 120"><use href="#i-uc-bars"/></svg></div>' +
        '<div class="pack__uc"><span class="pack__num">' + p.uc + '</span><span class="pack__unit">' + (g.unit || 'UC') + '</span></div>' +
        '<p class="pack__name">' + (p.name || '') + '</p>' +
        '<div class="pack__price">' + price + '</div>' +
        cta +
        '</article>';
    }).join('');
    paintLinks();
  }

  /* ---------- 2ب) تحديث الموقع: تسجيل الـservice worker على كل الصفحات ---------- */
  /* ---------- 2) service worker: التحديث يبان على طول ---------- */
  function initServiceWorker() {
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker.register) return;
    var RELOAD_KEY = 'besoo_reloaded_version';

    function reloadOnce(version) {
      try {
        if (sessionStorage.getItem(RELOAD_KEY) === version) return;
        sessionStorage.setItem(RELOAD_KEY, version);
      } catch (e) {}
      /* منعملش reload لو المستخدم بيكتب في خانة، وبنستنى لحد ما يسيبها */
      function go() {
        var a = document.activeElement;
        var typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
        if (typing || document.visibilityState !== 'visible') { setTimeout(go, 5000); return; }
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
  }

  /* ---------- 3) التمرير الناعم للروابط الداخلية (#) ---------- */
  function initAnchorScroll() {
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var a = e.target;
      while (a && a !== document && !(a.tagName === 'A' && a.getAttribute('href'))) a = a.parentNode;
      if (!a || a === document) return;
      var href = a.getAttribute('href') || '';
      if (href.charAt(0) !== '#' || href.length < 2) return;
      var id = href.slice(1);
      var target = document.getElementById(id);
      if (!target) return;
      e.preventDefault();
      var hdr = document.querySelector('.site-header');
      var off = (hdr ? hdr.getBoundingClientRect().height : 0) + 16;
      var y = window.pageYOffset || document.documentElement.scrollTop || 0;
      var top = Math.round(target.getBoundingClientRect().top + y - off);
      /* لو آخر عنصر جوه السكشن مش داخل الشاشة، انزل لأول عنصر فيه بدل عنوان السكشن */
      var inner = target.querySelector ? target.querySelector('[data-scroll-anchor]') : null;
      if (inner && inner.lastElementChild) {
        var lastBottom = Math.round(inner.lastElementChild.getBoundingClientRect().bottom + y - top);
        if (lastBottom > (window.innerHeight || 0) - 8) {
          top = Math.round(inner.getBoundingClientRect().top + y - off);
        }
      }
      if (top < 0) top = 0;
      if ('scrollBehavior' in document.documentElement.style) {
        window.scrollTo({ top: top, behavior: 'smooth' });
      } else {
        window.scrollTo(0, top);
      }
      if (history.replaceState) {
        try { history.replaceState(null, '', '#' + id); } catch (err) {}
      }
    }, false);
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
    var force = /[?&]intro=1(?:&|$)/.test(location.search);
    if (reduce || (seen && !force)) {
      el.classList.add('is-done');
      return;
    }
    document.documentElement.classList.add('intro-on');
    try { sessionStorage.setItem('besoo_intro', '1'); } catch (e) {}
    setTimeout(function () {
      el.classList.add('is-done');
      document.documentElement.classList.remove('intro-on');
      document.documentElement.classList.add('intro-revealed');
      setTimeout(function () {
        document.documentElement.classList.remove('intro-revealed');
      }, 600);
    }, 620);
  }

  function init() {
    renderGames();
    paintSearch();
    renderGamePacks();
    paintPrices();
    hidePendingNote();
    paintLinks();
    paintMyOrders();
    paintYear();
    initIntro();
    revealOnScroll();
    initAnchorScroll();
    initServiceWorker();
    document.documentElement.classList.add('js-ready');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
