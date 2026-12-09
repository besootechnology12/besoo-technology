/* ===========================================================
   بيسو تكنولوجي — صفحة الطلب والدفع بفودافون كاش
   بيقرا إعدادات الدفع من config.js (payment.apiBase)
   =========================================================== */
(function () {
  var C = window.BESOO || {};
  var P = C.payment || {};
  var L = C.links || {};
  var CURRENCY = C.currency || 'ج.م';
  var API = String(P.apiBase || '').replace(/\/+$/, '');

  var $ = function (id) { return document.getElementById(id); };
  var qs = new URLSearchParams(location.search);
  var wantUc = qs.get('uc');
  var trackId = qs.get('id');

  var state = { packs: [], payTo: null, selected: null, order: null, timer: null };

  /* ---------- لينكات احتياطية ---------- */
  function setHref(id, url) { var el = $(id); if (el && url) el.href = url; }
  setHref('offline-wa', L.whatsapp);
  setHref('offline-tg', L.telegram);
  setHref('panel-wa', L.whatsapp);
  setHref('track-wa', L.whatsapp);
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
        '<div class="pay-pack__price">' + (hasPrice ? fmtMoney(p.price) + ' ' + CURRENCY : 'قريبًا') + '</div>' +
        '<div class="pay-pack__name">' + (p.name || '') + '</div>';
      label.addEventListener('click', function () {
        if (!hasPrice) return;
        selectPack(p.uc);
      });
      wrap.appendChild(label);
    });

    var preselect = wantUc || state.selected;
    if (preselect) selectPack(preselect, true);
    else {
      var firstOn = state.packs.filter(function (p) { return p.price > 0; })[0];
      if (firstOn) selectPack(firstOn.uc, true);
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
  }

  /* ---------- إنشاء الطلب ---------- */
  function createOrder(ev) {
    ev.preventDefault();
    showError('');

    if (!state.selected) return showError('اختار باقة الأول.');
    var playerId = ($('playerId').value || '').replace(/[^0-9]/g, '');
    if (!/^[0-9]{8,14}$/.test(playerId)) return showError('اكتب آيدي اللاعب صح — أرقام بس (8 لـ 14 رقم).');
    var phone = ($('customerPhone').value || '').replace(/[^0-9]/g, '');
    if (!/^01[0-9]{9}$/.test(phone)) return showError('اكتب رقم فودافون كاش صح — 11 رقم ويبدأ بـ 01.');

    var btn = $('submit-btn');
    btn.disabled = true;
    var oldText = btn.innerHTML;
    btn.textContent = 'جارٍ تجهيز الطلب…';

    fetch(API + '/api/order', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uc: state.selected, playerId: playerId, customerPhone: phone })
    })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, data: d }; }); })
      .then(function (res) {
        btn.disabled = false;
        btn.innerHTML = oldText;
        if (!res.data || !res.data.ok) {
          showError((res.data && res.data.message) || 'حصلت مشكلة، جرّب تاني أو اطلب على تليجرام.');
          return;
        }
        state.order = res.data.order;
        try { sessionStorage.setItem('besoo_order', JSON.stringify(state.order)); } catch (e) {}
        showPanel(state.order);
      })
      .catch(function () {
        btn.disabled = false;
        btn.innerHTML = oldText;
        showError('مفيش اتصال بالسيرفر. جرّب تاني أو اطلب على تليجرام.');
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
          applyStatus(d.order, false);
        })
        .catch(function () {});
    }, 12000);
  }

  function applyStatus(order, isTrack) {
    var statusBox = isTrack ? $('track-status') : $('pay-status');
    var statusText = isTrack ? $('track-status-text') : $('pay-status-text');
    if (!statusBox) return;

    if (order.status === 'paid') {
      if (state.timer) clearInterval(state.timer);
      statusBox.className = 'pay-status pay-status--ok';
      statusText.textContent = 'تم استلام الدفع ✅ تم تأكيد طلبك وسنشحن الشدات إلى الآيدي الذي كتبته.';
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
      statusText.textContent = 'وصل التحويل لكنه يحتاج مراجعة يدوية. تواصل معنا على تليجرام إذا كان الأمر عاجلًا.';
    } else {
      statusBox.className = 'pay-status pay-status--wait';
      statusText.textContent = 'مستني التحويل… الحالة بتتحدث لوحدها كل شوية.';
    }
  }

  /* ---------- متابعة طلب بالكود ---------- */
  function showTrack(order) {
    hide($('pay-form-card'));
    hide($('pay-panel'));
    hide($('pay-offline'));
    show($('track-card'));

    var rows = $('track-rows');
    rows.innerHTML =
      '<div class="pay-row"><span>الباقة</span><span>' + order.uc + ' UC' + (order.name ? ' — ' + order.name : '') + '</span></div>' +
      '<div class="pay-row"><span>المبلغ</span><span>' + fmtMoney(order.amount) + ' ' + CURRENCY + '</span></div>' +
      '<div class="pay-row"><span>كود الطلب</span><span>' + order.id + '</span></div>';

    applyStatus(order, true);
    if (order.status === 'pending') startPolling(order.id);
  }

  function loadTrack(id) {
    if (!API) { showOffline('متابعة الطلبات محتاجة الاتصال بالسيرفر.'); return; }
    fetch(API + '/api/order/' + encodeURIComponent(id))
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || !d.ok || !d.order) { showOffline('مفيش طلب بالكود ده.'); return; }
        showTrack(d.order);
      })
      .catch(function () { showOffline('مش قادرين نوصل للسيرفر دلوقتي.'); });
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

  if (!API) {
    showOffline('الدفع الأونلاين محتاج تفعيل السيرفر الأول.');
    if (trackId) loadTrack(trackId);
    return;
  }

  if (trackId) { loadTrack(trackId); return; }

  fetch(API + '/api/packs')
    .then(function (r) { return r.json(); })
    .then(function (d) {
      if (!d || !d.ok || !d.enabled) {
        showOffline('الدفع الأونلاين لسه مش متفعّل.');
        return;
      }
      state.packs = d.packs || [];
      state.payTo = d.payTo;
      var priced = state.packs.filter(function (p) { return p.price > 0; });
      if (!priced.length) { showOffline('الأسعار لسه بتتحدد.'); return; }

      show($('pay-form-card'));
      paintPacks();

      // لو رجع للصفحة وعنده طلب لسه مستني
      try {
        var saved = JSON.parse(sessionStorage.getItem('besoo_order') || 'null');
        if (saved && saved.id && Date.now() < saved.expiresAt) showPanel(saved);
      } catch (e) {}
    })
    .catch(function () {
      showOffline('مش قادرين نوصل للسيرفر دلوقتي.');
    });
})();
