/* ===========================================================
   بيسو تكنولوجي — صفحة الطلب والدفع
   بيقرا إعدادات الدفع من config.js (payment.apiBase)
   =========================================================== */
(function () {
  var C = window.BESOO || {};
  var P = C.payment || {};
  var L = C.links || {};
  var CURRENCY = C.currency || 'ج.م';
  var API = String(P.apiBase || '').replace(/\/+$/, '');
  var OAPI = String(P.ordersApi || P.apiBase || '').replace(/\/+$/, '');

  var $ = function (id) { return document.getElementById(id); };
  var qs = new URLSearchParams(location.search);
  var wantUc = qs.get('uc');
  var trackId = qs.get('id');

  var state = { packs: [], payTo: null, selected: null, order: null, timer: null };

  /* ---------- لينكات احتياطية ---------- */
  function setHref(id, url) { var el = $(id); if (el && url) el.href = url; }
  setHref('offline-tg', L.telegram);
  setHref('panel-tg', L.telegram);
  setHref('track-tg', L.telegram);
  var y = $('year'); if (y) y.textContent = new Date().getFullYear();

  function show(el) { if (el) el.hidden = false; }
  function hide(el) { if (el) el.hidden = true; }

  function fmtMoney(n) {
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function showOffline(msg) {
    hide($('pay-form-card'));
    show($('pay-offline'));
    if (msg) {
      var b = $('pay-offline');
      var p = document.createElement('p');
      p.textContent = msg;
      b.appendChild(p);
    }
  }

  function showError(msg) {
    var e = $('form-error');
    if (!e) return;
    e.textContent = msg;
    e.hidden = !msg;
  }

  /* ---------- إشعار المتصفح لما الدفع يتأكد ---------- */
  function canNotify() {
    try { return ('Notification' in window) && Notification.permission === 'granted'; }
    catch (e) { return false; }
  }

  /* بنطلب الإذن في لحظة مناسبة، مرة واحدة بس، ومش أول ما الصفحة تفتح */
  function askNotify() {
    try {
      if (!('Notification' in window)) return;
      if (Notification.permission !== 'default') return;
      if (localStorage.getItem('besoo_notify_asked') === '1') return;
      localStorage.setItem('besoo_notify_asked', '1');
      var r = Notification.requestPermission();
      if (r && r.catch) r.catch(function () {});
    } catch (e) {}
  }

  /* نغمة قصيرة، ولو المتصفح مش سامح بيسكت من غير أي خطأ */
  function beep() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      var ctx = new AC();
      var t0 = ctx.currentTime;
      [880, 1320].forEach(function (f, i) {
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        var t = t0 + i * 0.18;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.14, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
        o.connect(g); g.connect(ctx.destination);
        o.start(t); o.stop(t + 0.18);
      });
      setTimeout(function () { try { ctx.close(); } catch (e) {} }, 900);
    } catch (e) {}
  }

  function notifyPaid(order) {
    try {
      var key = 'besoo_notified_' + order.id;
      if (localStorage.getItem(key) === '1') return;
      localStorage.setItem(key, '1');
    } catch (e) {}
    beep();
    if (!canNotify()) return;
    try {
      var body = 'الباقة: ' + order.uc + ' UC' + (order.name ? ' — ' + order.name : '') +
        ' · المبلغ: ' + fmtMoney(order.amount) + ' ' + CURRENCY +
        ' · كود الطلب: ' + order.id;
      new Notification('تم تأكيد دفعك', { body: body, tag: 'besoo-' + order.id, icon: 'assets/img/logo-192.png' });
    } catch (e) {}
  }

  /* ---------- رسم الباقات ---------- */
  function paintPacks() {
    var wrap = $('packs');
    if (!wrap) return;
    wrap.innerHTML = '';
    state.packs.forEach(function (p) {
      var hasPrice = typeof p.price === 'number' && isFinite(p.price) && p.price > 0;
      var label = document.createElement('label');
      label.className = 'pay-pack' + (hasPrice ? '' : ' is-off');
      label.innerHTML =
        '<input type="radio" name="pack" value="' + p.uc + '"' + (hasPrice ? '' : ' disabled') + '>' +
        '<div class="pay-pack__uc">' + p.uc + ' <small>UC</small></div>' +
        '<div class="pay-pack__price">' + (hasPrice ? fmtMoney(p.price) + ' ' + CURRENCY : 'غير متاحة الآن') + '</div>' +
        '<div class="pay-pack__name">' + (p.name || '') + '</div>' +
        (hasPrice ? '' : '<a class="pay-pack__soon" href="' + esc(L.telegram || 'https://t.me/BesooSocial') + '" target="_blank" rel="noopener">أبلغني عند التوفر</a>');
      label.addEventListener('click', function (e) {
        if (!hasPrice) return;
        if (e.target && e.target.closest && e.target.closest('.pay-pack__soon')) return;
        selectPack(p.uc);
        jumpToPay();
      });
      wrap.appendChild(label);
    });

    var preselect = wantUc || state.selected;
    if (preselect) {
      selectPack(preselect, true);
      /* لو اللينك جاي بباقة مش متاحة للدفع، منختارش باقة تانية مكانها */
      if (wantUc && String(state.selected) !== String(wantUc)) {
        showError('هذه الخدمة غير متاحة للدفع الأونلاين الآن. تواصل معنا على تليجرام لإتمام الطلب.');
      }
    } else {
      var firstOn = state.packs.filter(function (p) { return p.price > 0; })[0];
      if (firstOn) selectPack(firstOn.uc, true);
    }
  }

  /* لما اللينك جاي بباقة محددة: نخفي شبكة الباقات وندخل على الدفع على طول */
  function applyChosenPack() {
    var step = $('pack-step');
    if (!step) return;
    var p = null;
    state.packs.forEach(function (x) {
      if (String(x.uc) === String(state.selected) && x.price > 0) p = x;
    });
    var collapsed = !!wantUc && p && String(state.selected) === String(wantUc);
    if (collapsed) hide(step); else show(step);
  }

  /* سطر صغير يوضّح الباقة المختارة وسعرها قبل ما يكتب بياناته */
  function paintPicked() {
    var box = $('pay-picked');
    if (!box) return;
    var pack = null;
    state.packs.forEach(function (p) {
      if (String(p.uc) === String(state.selected) && p.price > 0) pack = p;
    });
    if (!pack) { hide(box); return; }
    var val = $('pay-picked-val');
    if (val) {
      val.innerHTML = esc(pack.uc + ' UC' + (pack.name ? ' — ' + pack.name : '')) +
        ' · <span class="pay-picked__price">' + fmtMoney(pack.price) + ' ' + CURRENCY + '</span>';
    }
    show(box);
  }

  /* ---------- التوجيه التلقائي على جزء الدفع ---------- */
  /* بنوقف الصفحة بحيث سطر الباقة المختارة يبقى تحت الهيدر الثابت مباشرة،
     وخانات الآيدي والرقم وزرار التأكيد كلهم باينين تحته */
  var userMoved = false;
  function armUserMove() {
    userMoved = false;
    ['touchmove', 'wheel', 'keydown'].forEach(function (ev) {
      window.addEventListener(ev, function () { userMoved = true; }, { once: true, passive: true });
    });
  }

  function headerOffset() {
    var h = document.querySelector('.site-header');
    var hb = h ? h.getBoundingClientRect().height : 64;
    return Math.round(hb) + 10;
  }

  function alignPay() {
    var anchor = $('pay-picked');
    if (!anchor || anchor.hidden) anchor = $('playerId');
    if (!anchor) return;
    var top = headerOffset();
    function ok() {
      var r = anchor.getBoundingClientRect();
      return r.top >= top - 8 && r.top <= top + 80;
    }
    function place(smooth) {
      var r = anchor.getBoundingClientRect();
      var y = (window.pageYOffset || document.documentElement.scrollTop || 0) + r.top - top;
      if (y < 0) y = 0;
      try { window.scrollTo({ top: y, behavior: smooth ? 'smooth' : 'auto' }); }
      catch (e) { window.scrollTo(0, y); }
    }
    if (ok()) return;
    place(true);
    var tries = 0;
    var id = setInterval(function () {
      tries++;
      if (ok() || tries > 6) { clearInterval(id); return; }
      place(false);
    }, 250);
  }

  function jumpToPay() {
    armUserMove();
    alignPay();
    /* لو الصور أو الخطوط لسه بتتحمل وغيّرت الارتفاعات، بنثبّت تاني بعد التحميل */
    if (document.readyState !== 'complete') {
      window.addEventListener('load', function () { if (!userMoved) alignPay(); }, { once: true });
    }
  }

  function selectPack(uc, silent) {
    var found = null;
    state.packs.forEach(function (p) { if (String(p.uc) === String(uc) && p.price > 0) found = p; });
    if (!found) return;
    state.selected = found.uc;
    var inputs = document.querySelectorAll('.pay-pack');
    Array.prototype.forEach.call(inputs, function (el) {
      var input = el.querySelector('input');
      var on = input && String(input.value) === String(found.uc);
      el.classList.toggle('is-on', on);
      if (input) input.checked = on;
    });
    if (!silent) showError('');
    hideConfirm();
    refreshForm();
    paintPicked();
  }

  /* ---------- التحقق من البيانات ---------- */
  /* تحويل الأرقام العربية والفارسية إلى أرقام لاتينية */
  function toLatin(v) {
    return String(v == null ? '' : v)
      .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); });
  }
  function digitsOnly(v) { return toLatin(v).replace(/[^0-9]/g, ''); }
  function hasOther(v) { return /[^0-9\s\-\u2010-\u2015]/.test(toLatin(v)); }

  var RE_PLAYER = /^[0-9]{6,15}$/;
  var RE_PHONE = /^01[0125][0-9]{8}$/;

  function readFields() {
    var rawPid = ($('playerId') && $('playerId').value) || '';
    var rawPhone = ($('customerPhone') && $('customerPhone').value) || '';
    var pid = digitsOnly(rawPid);
    var phone = digitsOnly(rawPhone);
    return {
      pid: pid, phone: phone,
      pidOther: hasOther(rawPid), phoneOther: hasOther(rawPhone),
      pidOk: !hasOther(rawPid) && RE_PLAYER.test(pid),
      phoneOk: !hasOther(rawPhone) && RE_PHONE.test(phone)
    };
  }

  function setFieldError(id, msg) {
    var box = $(id + '-err');
    var input = $(id);
    if (box) { box.textContent = msg || ''; box.hidden = !msg; }
    if (input) input.classList.toggle('is-bad', !!msg);
  }

  function refreshForm() {
    var f = readFields();
    var pidMsg = '';
    if (f.pidOther) pidMsg = 'آيدي اللاعب أرقام فقط، بدون حروف أو رموز.';
    else if (f.pid && !f.pidOk) pidMsg = 'آيدي اللاعب لازم يكون من 6 إلى 15 رقم.';
    setFieldError('playerId', pidMsg);

    var phoneMsg = '';
    if (f.phoneOther) phoneMsg = 'رقم المحفظة أرقام فقط، بدون حروف أو رموز.';
    else if (f.phone && !f.phoneOk) phoneMsg = 'الرقم لازم يكون 11 رقم ويبدأ بـ 010 أو 011 أو 012 أو 015.';
    setFieldError('customerPhone', phoneMsg);

    var btn = $('submit-btn');
    if (btn) btn.disabled = !(state.selected && f.pidOk && f.phoneOk);
    return f;
  }

  function bindField(id) {
    var el = $(id);
    if (!el) return;
    el.addEventListener('input', function () {
      var latin = toLatin(el.value);
      if (el.value !== latin) el.value = latin;
      hideConfirm();
      refreshForm();
    });
    el.addEventListener('blur', function () { refreshForm(); });
  }

  /* ---------- طلبات هذا الجهاز (localStorage) ---------- */
  var STORE = 'besoo_orders_v1';

  function readOrders() {
    try {
      var list = JSON.parse(localStorage.getItem(STORE) || '[]');
      return Object.prototype.toString.call(list) === '[object Array]' ? list : [];
    } catch (e) { return []; }
  }
  function writeOrders(list) {
    try { localStorage.setItem(STORE, JSON.stringify(list.slice(0, 20))); } catch (e) {}
  }
  function rememberOrder(order) {
    if (!order || !order.id) return;
    var list = readOrders().filter(function (o) { return o.id !== order.id; });
    list.unshift({
      id: order.id, uc: order.uc, name: order.name || '', amount: order.amount,
      status: order.status || 'pending', createdAt: Date.now()
    });
    writeOrders(list);
  }
  function setStoredStatus(id, status) {
    if (!id || !status) return;
    var list = readOrders(), hit = false;
    list.forEach(function (o) { if (o.id === id && o.status !== status) { o.status = status; hit = true; } });
    if (hit) writeOrders(list);
  }
  function isOpen(o) { return o && (o.status === 'pending' || o.status === 'review'); }
  function statusLabel(st) {
    if (st === 'paid') return 'تم الدفع';
    if (st === 'review') return 'قيد المراجعة';
    if (st === 'expired') return 'انتهى';
    if (st === 'cancelled') return 'ملغي';
    return 'في انتظار التحويل';
  }
  function statusClass(st) {
    if (st === 'paid') return 'pay-badge pay-badge--ok';
    if (st === 'expired' || st === 'cancelled') return 'pay-badge pay-badge--bad';
    return 'pay-badge pay-badge--wait';
  }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function shortDate(ts) {
    try {
      var d = new Date(ts);
      return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    } catch (e) { return ''; }
  }

  /* يرسم شريط الطلب المفتوح وقائمة الطلبات المحفوظة على الجهاز */
  function paintOrders() {
    var list = readOrders();
    var link = $('my-orders-link');
    var card = $('my-orders');
    var banner = $('open-order-banner');
    var localList = $('my-orders-list');
    var localTitle = $('myo-local-title');

    if (card) show(card);

    if (!list.length) {
      if (link) link.hidden = true;
      if (banner) hide(banner);
      if (localList) hide(localList);
      if (localTitle) hide(localTitle);
      return;
    }

    if (link) link.hidden = false;
    if (localList) show(localList);
    if (localTitle) show(localTitle);

    var open = list.filter(isOpen)[0];
    if (link) {
      var first = open || list[0];
      if (first && first.id) link.setAttribute('href', 'order.html?id=' + encodeURIComponent(first.id));
    }
    if (open && banner) {
      var txt = $('open-order-text');
      if (txt) txt.textContent = open.uc + ' UC' + (open.name ? ' — ' + open.name : '') + ' — ' + statusLabel(open.status) + '.';
      var go = $('open-order-link');
      if (go) go.href = 'order.html?id=' + encodeURIComponent(open.id);
      show(banner);
    } else if (banner) {
      hide(banner);
    }

    var host = $('my-orders-list');
    if (!host) return;
    host.innerHTML = list.map(function (o) {
      var href = 'order.html?id=' + encodeURIComponent(o.id);
      return '<a class="pay-order-item" href="' + href + '">' +
        '<div class="pay-order-item__meta">' +
          '<span class="pay-order-item__pack">' + esc(packLabel(o)) + '</span>' +
          '<span class="pay-order-item__sub">' + esc(o.id) + ' · ' + esc(shortDate(o.createdAt)) + '</span>' +
        '</div>' +
        '<div class="pay-order-item__side">' +
          '<span class="' + statusClass(o.status) + '">' + esc(statusLabel(o.status)) + '</span>' +
          '<span class="btn btn--ghost btn--sm">التفاصيل</span>' +
        '</div>' +
      '</a>';
    }).join('');
  }

  /* يحدّث حالة الطلبات المفتوحة المحفوظة من السيرفر */
  function refreshStoredOrders() {
    var list = readOrders().filter(isOpen).slice(0, 10);
    list.forEach(function (o) {
      fetch(API + '/api/order/' + encodeURIComponent(o.id))
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d || !d.ok || !d.order) {
            /* الطلب مش موجود على السيرفر (اتحذف أو انتهى) — منسيبوش معلّق على الجهاز */
            setStoredStatus(o.id, 'expired');
            paintOrders();
            return;
          }
          setStoredStatus(d.order.id, d.order.status);
          paintOrders();
        })
        .catch(function () {});
    });
  }

  /* ---------- مراجعة البيانات قبل الإنشاء ---------- */
  function showConfirm(f) {
    var pack = null;
    state.packs.forEach(function (p) { if (String(p.uc) === String(state.selected)) pack = p; });
    var packText = pack ? (pack.uc + ' UC' + (pack.name ? ' — ' + pack.name : '') + ' — ' + fmtMoney(pack.price) + ' ' + CURRENCY) : (state.selected + ' UC');
    $('cf-pack').textContent = packText;
    $('cf-player').textContent = f.pid;
    $('cf-phone').textContent = f.phone;
    $('cf-phone-inline').textContent = f.phone;
    show($('pay-confirm'));
    hide($('submit-btn'));
    showError('');
  }

  function hideConfirm() {
    var box = $('pay-confirm');
    if (box && !box.hidden) { hide(box); show($('submit-btn')); refreshForm(); }
  }

  /* ---------- إنشاء الطلب ---------- */
  function createOrder(ev) {
    ev.preventDefault();
    showError('');

    if (!state.selected) return showError('اختر باقة أولًا.');
    var f = refreshForm();
    if (!f.pidOk || !f.phoneOk) return showError('راجع البيانات المكتوبة قبل تأكيد الطلب.');
    showConfirm(f);
  }

  function sendOrder() {
    var f = readFields();
    if (!f.pidOk || !f.phoneOk) { hideConfirm(); return showError('راجع البيانات المكتوبة قبل تأكيد الطلب.'); }
    var playerId = f.pid;
    var phone = f.phone;

    var btn = $('submit-btn');
    btn.disabled = true;
    var go = $('cf-go');
    var oldGo = go ? go.innerHTML : '';
    if (go) { go.disabled = true; go.textContent = 'جارٍ تجهيز الطلب…'; }

    fetch(API + '/api/order', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uc: state.selected, playerId: playerId, customerPhone: phone })
    })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, data: d }; }); })
      .then(function (res) {
        if (go) { go.disabled = false; go.innerHTML = oldGo; }
        if (btn) btn.disabled = false;
        if (!res.data || !res.data.ok) {
          showError((res.data && res.data.message) || 'حدثت مشكلة، حاول مرة أخرى أو اطلب عبر تليجرام.');
          return;
        }
        state.order = res.data.order;
        try { sessionStorage.setItem('besoo_order', JSON.stringify(state.order)); } catch (e) {}
        rememberOrder(state.order);
        paintOrders();
        showPanel(state.order);
        askNotify();
      })
      .catch(function () {
        if (go) { go.disabled = false; go.innerHTML = oldGo; }
        if (btn) btn.disabled = false;
        showError('لا يوجد اتصال بالسيرفر. حاول مرة أخرى أو اطلب عبر تليجرام.');
      });
  }

  /* ---------- تعليمات الدفع ---------- */
  function showPanel(order) {
    hide($('pay-form-card'));
    hide($('pay-offline'));
    hide($('track-card'));
    show($('pay-panel'));

    $('pay-amount').innerHTML = fmtMoney(order.amount || order.amountText) + ' <small>' + CURRENCY + '</small>';
    $('pay-to').textContent = order.payTo || state.payTo || '—';
    $('row-pack').textContent = (order.name ? order.name + ' — ' : '') + order.uc + ' UC';
    $('row-player').textContent = order.playerId || '—';
    $('row-phone').textContent = order.phone || '—';
    $('row-id').textContent = order.id || '—';
    var trackLink = $('track-link');
    if (trackLink && order.id) {
      trackLink.dataset.url = location.origin + location.pathname + '?id=' + encodeURIComponent(order.id);
    }

    var statusBox = $('pay-status');
    var statusText = $('pay-status-text');
    statusBox.className = 'pay-status pay-status--wait';
    statusText.textContent = 'في انتظار التحويل… اترك الصفحة مفتوحة، يتم تحديث الحالة تلقائيًا.';

    window.scrollTo({ top: 0, behavior: 'smooth' });
    startPolling(order.id);
  }

  function startPolling(id) {
    if (state.timer) clearInterval(state.timer);
    var ticks = 0;
    state.timer = setInterval(function () {
      ticks++;
      if (ticks > 240) { clearInterval(state.timer); return; } // ~48 دقيقة
      fetch(API + '/api/order/' + encodeURIComponent(id))
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d || !d.ok || !d.order) return;
          /* نحدّث الحالة الظاهرة على الشاشة: كارت المتابعة أو لوحة الدفع */
          applyStatus(d.order, !$('track-card').hidden);
          /* الطلب اللي في المراجعة اليدوية بنفضل نتابعه بدل ما نوقف */
          if (d.order.status === 'review') ticks = 0;
        })
        .catch(function () {});
    }, 12000);
  }

  function applyStatus(order, isTrack) {
    var statusBox = isTrack ? $('track-status') : $('pay-status');
    var statusText = isTrack ? $('track-status-text') : $('pay-status-text');
    setStoredStatus(order.id, order.status);
    if (!statusBox) return;

    if (order.status === 'paid') {
      if (state.timer) clearInterval(state.timer);
      statusBox.className = 'pay-status pay-status--ok pay-status--paid';
      statusText.innerHTML =
        '<span class="pay-paid__title"><svg aria-hidden="true"><use href="#i-check"/></svg> تم تأكيد دفعك</span>' +
        '<span class="pay-paid__row">الباقة: <b>' + esc(order.uc) + ' UC' + (order.name ? ' — ' + esc(order.name) : '') + '</b></span>' +
        '<span class="pay-paid__row">المبلغ: <b>' + fmtMoney(order.amount) + ' ' + CURRENCY + '</b></span>' +
        '<span class="pay-paid__row">كود الطلب: <b class="ltr">' + esc(order.id) + '</b></span>' +
        '<span class="pay-paid__note">الشحن جاي على الآيدي اللي كتبته. الحالة محفوظة في «طلباتي» على نفس الجهاز.</span>';
      notifyPaid(order);
      try { sessionStorage.removeItem('besoo_order'); } catch (e) {}
    } else if (order.status === 'expired') {
      if (state.timer) clearInterval(state.timer);
      statusBox.className = 'pay-status pay-status--bad';
      statusText.textContent = 'انتهت مدة الطلب. أنشئ طلبًا جديدًا أو تواصل معنا على تليجرام إذا كنت قد حوّلت بالفعل.';
    } else if (order.status === 'cancelled') {
      if (state.timer) clearInterval(state.timer);
      statusBox.className = 'pay-status pay-status--bad';
      statusText.textContent = 'تم إلغاء الطلب. تواصل معنا على تليجرام إذا كنت تحتاج توضيحًا.';
    } else if (order.status === 'review') {
      statusBox.className = 'pay-status pay-status--wait';
      statusText.textContent = 'وصل التحويل ويحتاج مراجعة يدوية. الصفحة تتابع الحالة تلقائيًا وستتحدث هنا فور تأكيد الطلب. تواصل معنا على تليجرام إذا كان الأمر عاجلًا.';
    } else {
      statusBox.className = 'pay-status pay-status--wait';
      statusText.textContent = 'في انتظار التحويل… الحالة تُحدَّث تلقائيًا.';
    }
  }

  /* ---------- متابعة طلب بالكود ---------- */
  function showTrack(order) {
    hide($('pay-form-card'));
    hide($('pay-panel'));
    hide($('pay-offline'));
    show($('track-card'));

    /* رقم المحفظة اللي يحوّل عليه، بيظهر طول ما الطلب لسه مستني أو في المراجعة */
    var wrap = $('track-payto-wrap');
    var payTo = state.payTo;
    if (wrap && payTo && (order.status === 'pending' || order.status === 'review')) {
      var slot = $('track-payto');
      if (slot) slot.textContent = payTo;
      show(wrap);
    } else if (wrap) {
      hide(wrap);
    }

    var rows = $('track-rows');
    rows.innerHTML =
      '<div class="pay-row"><span>الباقة</span><span>' + order.uc + ' UC' + (order.name ? ' — ' + order.name : '') + '</span></div>' +
      '<div class="pay-row"><span>المبلغ</span><span>' + fmtMoney(order.amount) + ' ' + CURRENCY + '</span></div>' +
      '<div class="pay-row"><span>كود الطلب</span><span>' + order.id + '</span></div>';

    applyStatus(order, true);
    if (order.status === 'pending' || order.status === 'review') startPolling(order.id);
  }

  function loadTrack(id) {
    if (!API) { showOffline('متابعة الطلبات تحتاج الاتصال بالسيرفر.'); return; }
    /* بنجيب رقم المحفظة كمان عشان يبان في تفاصيل الطلب */
    var packsReq = fetch(API + '/api/packs')
      .then(function (r) { return r.json(); })
      .then(function (d) { if (d && d.ok && d.payTo) state.payTo = d.payTo; })
      .catch(function () {});
    Promise.all([packsReq, fetch(API + '/api/order/' + encodeURIComponent(id)).then(function (r) { return r.json(); })])
      .then(function (res) {
        var d = res[1];
        if (!d || !d.ok || !d.order) { showTrackMissing(id); return; }
        showTrack(d.order);
      })
      .catch(function () { showOffline('لا يمكن الوصول إلى السيرفر الآن.'); });
  }

  /* كود مش موجود: رسالة واضحة بدل بانر «الدفع غير مفعّل» */
  function showTrackMissing(id) {
    hide($('pay-form-card'));
    hide($('pay-panel'));
    hide($('pay-offline'));
    hide($('track-payto-wrap'));
    show($('track-card'));
    var rows = $('track-rows');
    if (rows) rows.innerHTML = '<div class="pay-row"><span>كود الطلب</span><span class="ltr">' + esc(id) + '</span></div>';
    var box = $('track-status');
    if (box) box.className = 'pay-status pay-status--bad';
    var txt = $('track-status-text');
    if (txt) txt.textContent = 'لا يوجد طلب بهذا الكود. تأكد من الرابط، أو ابدأ طلبًا جديدًا من صفحة الباقات.';
  }

  /* ---------- نسخ رقم المحفظة ---------- */
  var copyBtn = $('copy-payto');
  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      var txt = $('pay-to').textContent.trim();
      if (!txt || txt === '—') return;
      var done = function () {
        copyBtn.innerHTML = '<svg aria-hidden="true"><use href="#i-check"/></svg> اتنسخ';
        setTimeout(function () {
          copyBtn.innerHTML = '<svg aria-hidden="true"><use href="#i-copy"/></svg> نسخ الرقم';
        }, 1800);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(done).catch(function () {});
      } else {
        var ta = document.createElement('textarea');
        ta.value = txt; document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); done(); } catch (e) {}
        document.body.removeChild(ta);
      }
    });
  }

  /* ---------- نسخ رقم المحفظة من كارت المتابعة ---------- */
  var copyTrack = $('copy-track-payto');
  if (copyTrack) {
    copyTrack.addEventListener('click', function () {
      var txt = (($('track-payto') || {}).textContent || '').trim();
      if (!txt || txt === '—') return;
      var done = function () {
        copyTrack.innerHTML = '<svg aria-hidden="true"><use href="#i-check"/></svg> اتنسخ';
        setTimeout(function () {
          copyTrack.innerHTML = '<svg aria-hidden="true"><use href="#i-copy"/></svg> نسخ الرقم';
        }, 1800);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(done).catch(function () {});
      } else {
        var ta = document.createElement('textarea');
        ta.value = txt; document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); done(); } catch (e) {}
        document.body.removeChild(ta);
      }
    });
  }

  /* ---------- نسخ رابط المتابعة ---------- */
  var trackLink = $('track-link');
  if (trackLink) {
    trackLink.addEventListener('click', function () {
      var url = trackLink.dataset.url || '';
      if (!url) return;
      var done = function () {
        trackLink.innerHTML = '<svg aria-hidden="true"><use href="#i-check"/></svg> اتنسخ رابط المتابعة';
        setTimeout(function () {
          trackLink.innerHTML = '<svg aria-hidden="true"><use href="#i-copy"/></svg> انسخ رابط متابعة الطلب';
        }, 1800);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done).catch(function () {});
    });
  }

  /* ---------- البداية ---------- */
  var form = $('order-form');
  if (form) form.addEventListener('submit', createOrder);
  bindField('playerId');
  bindField('customerPhone');
  var cfBack = $('cf-back');
  if (cfBack) cfBack.addEventListener('click', function () { hideConfirm(); refreshForm(); });
  var cfGo = $('cf-go');
  if (cfGo) cfGo.addEventListener('click', sendOrder);

  /* ---------- استعادة الطلبات من السيرفر ---------- */
  function myoError(msg) {
    var e = $('myo-error');
    if (!e) return;
    e.textContent = msg || '';
    e.hidden = !msg;
  }

  function packLabel(o) {
    if (o && o.uc && Number(o.uc) > 0) return o.uc + ' UC' + (o.name ? ' — ' + o.name : '');
    return (o && o.name) || 'طلب';
  }

  function orderItem(o) {
    return '<a class="pay-order-item" href="order.html?id=' + encodeURIComponent(o.id) + '">' +
      '<div class="pay-order-item__meta">' +
        '<span class="pay-order-item__pack">' + esc(packLabel(o)) + '</span>' +
        '<span class="pay-order-item__sub">' + esc(o.id) + ' · ' + esc(shortDate(o.createdAt)) + '</span>' +
      '</div>' +
      '<div class="pay-order-item__side">' +
        '<span class="' + statusClass(o.status) + '">' + esc(statusLabel(o.status)) + '</span>' +
        '<span class="btn btn--ghost btn--sm">التفاصيل</span>' +
      '</div>' +
    '</a>';
  }

  var SAVED_KEY = 'besoo_my_lookup_v1';

  function readSaved() {
    try {
      var o = JSON.parse(localStorage.getItem(SAVED_KEY) || 'null');
      if (o && o.phone && o.last4) return o;
    } catch (e) {}
    return null;
  }
  function saveSaved(phone, last4) {
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify({ phone: phone, last4: last4, at: Date.now() }));
    } catch (e) {}
  }
  function clearSaved() {
    try { localStorage.removeItem(SAVED_KEY); } catch (e) {}
  }
  function paintSavedBar(on) {
    var bar = $('myo-saved');
    if (bar) bar.hidden = !on;
  }

  function lookupOrders(auto) {
    var phoneEl = $('myo-phone');
    var last4El = $('myo-last4');
    var btn = $('myo-btn');
    var host = $('myo-results');
    if (!phoneEl || !last4El) return;

    var phone = String(phoneEl.value || '').replace(/[^0-9]/g, '');
    var ref = String(last4El.value || '').toLowerCase().replace(/[@\s\-_.:\/]+/g, '').slice(-4);
    myoError('');

    if (!/^01[0125][0-9]{8}$/.test(phone)) {
      if (!auto) {
        myoError('اكتب رقم المحفظة صح: 11 رقم يبدأ بـ 010 أو 011 أو 012 أو 015.');
        phoneEl.focus();
      }
      return;
    }
    if (ref.length !== 4) {
      if (!auto) {
        myoError('اكتب آخر ٤ حروف أو أرقام من اللي كتبته في الطلب (آيدي اللاعب، أو اسم المستخدم، أو كود الطلب).');
        last4El.focus();
      }
      return;
    }
    if (!OAPI) {
      myoError('استعادة الطلبات من السيرفر غير متاحة الآن. استخدم كود الطلب من صفحة تتبع الطلب.');
      return;
    }

    if (btn) { btn.disabled = true; btn.textContent = 'جاري البحث…'; }
    fetch(OAPI + '/api/my-orders?phone=' + encodeURIComponent(phone) + '&ref=' + encodeURIComponent(ref))
      .then(function (r) {
        return r.json().then(function (d) { return { code: r.status, data: d }; });
      })
      .then(function (res) {
        var d = res.data || {};
        if (res.code === 429) {
          myoError('محاولات كثيرة في وقت قصير. جرّب بعد شوية.');
          return;
        }
        if (!d.ok) {
          if (!auto) myoError('استعادة الطلبات من السيرفر غير متاحة الآن. استخدم كود الطلب من صفحة تتبع الطلب.');
          if (host) hide(host);
          return;
        }
        var list = d.orders || [];
        saveSaved(phone, ref);
        paintSavedBar(true);
        if (!list.length) {
          myoError('لا توجد طلبات مطابقة. راجع رقم المحفظة وآخر ٤ حروف أو أرقام من اللي كتبته في الطلب.');
          if (host) hide(host);
          return;
        }
        myoError('');
        if (host) {
          host.innerHTML = list.map(orderItem).join('');
          show(host);
        }
      })
      .catch(function () {
        myoError('تعذّر الوصول إلى السيرفر. جرّب مرة أخرى.');
      })
      .then(function () {
        if (btn) { btn.disabled = false; btn.textContent = 'اعرض طلباتي'; }
      });
  }

  var myoBtn = $('myo-btn');
  if (myoBtn) myoBtn.addEventListener('click', function () { lookupOrders(false); });
  var myoLast4 = $('myo-last4');
  if (myoLast4) {
    myoLast4.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') lookupOrders(false);
    });
  }
  var myoPhone = $('myo-phone');
  if (myoPhone) {
    myoPhone.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') lookupOrders(false);
    });
  }

  var myoForget = $('myo-forget');
  if (myoForget) {
    myoForget.addEventListener('click', function () {
      clearSaved();
      paintSavedBar(false);
      myoError('');
      var host = $('myo-results');
      if (host) { hide(host); host.innerHTML = ''; }
      if (myoPhone) myoPhone.value = '';
      if (myoLast4) myoLast4.value = '';
      if (myoPhone) myoPhone.focus();
    });
  }

  /* الزيارة اللي بعد أول بحث ناجح: نعرض طلباته لوحده */
  (function autoLookup() {
    var phoneEl = $('myo-phone');
    if (!phoneEl) return;
    var saved = readSaved();
    if (saved) {
      phoneEl.value = saved.phone;
      if ($('myo-last4')) $('myo-last4').value = saved.last4;
      paintSavedBar(true);
      lookupOrders(true);
      return;
    }
    /* أول زيارة أو بعد «مش أنا»: نجهّز الخانات ونركّز على رقم المحفظة */
    if (location.hash === '#my-orders') {
      setTimeout(function () {
        try { phoneEl.focus({ preventScroll: true }); } catch (e) { phoneEl.focus(); }
      }, 250);
    }
  })();

  paintOrders();

  if (!API) {
    showOffline('الدفع الإلكتروني يحتاج تفعيل السيرفر أولًا.');
    if (trackId) loadTrack(trackId);
    return;
  }

  if (trackId) {
    /* لو داخل على رابط متابعة، نطلب إذن الإشعارات مع أول لمسة مش أول ما الصفحة تفتح */
    document.addEventListener('pointerdown', function () { askNotify(); }, { once: true });
    loadTrack(trackId);
    return;
  }

  fetch(API + '/api/packs')
    .then(function (r) { return r.json(); })
    .then(function (d) {
      if (!d || !d.ok || !d.enabled) {
        showOffline('الدفع الإلكتروني غير مفعّل بعد.');
        return;
      }
      var hid = C.hiddenPacks || [];
      state.packs = (d.packs || []).filter(function (p) {
        for (var i = 0; i < hid.length; i++) {
          if (String(hid[i]) === String(p.uc) && String(p.uc) !== String(wantUc)) return false;
        }
        return true;
      });
      state.payTo = d.payTo;
      var priced = state.packs.filter(function (p) { return p.price > 0; });
      if (!priced.length) { showOffline('الأسعار قيد التحديد.'); return; }

      show($('pay-form-card'));
      paintPacks();
      applyChosenPack();
      paintPicked();
      paintOrders();
      /* جاي من صفحة ببجي بلينك باقة؟ ننزله على طول على خانة الآيدي بعد ما الصفحة ترسم */
      if (wantUc && String(state.selected) === String(wantUc)) {
        var y0 = window.pageYOffset || document.documentElement.scrollTop || 0;
        if (y0 < 40) {
          requestAnimationFrame(function () {
            requestAnimationFrame(function () { setTimeout(jumpToPay, 120); });
          });
        }
      }
      refreshStoredOrders();

      // لو رجع للصفحة وعنده طلب لسه مستني
      try {
        var saved = JSON.parse(sessionStorage.getItem('besoo_order') || 'null');
        if (saved && saved.id && Date.now() < saved.expiresAt) showPanel(saved);
      } catch (e) {}
    })
    .catch(function () {
      showOffline('لا يمكن الوصول إلى السيرفر الآن.');
    });
})();
