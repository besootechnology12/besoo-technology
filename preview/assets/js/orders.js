/* ===========================================================
   بيسو تكنولوجي — لوحة الطلبات (أدمن)
   قراءة الطلبات وتغيير حالتها عن طريق سيرفر الطلبات،
   وكل الاتنين محتاجين مفتاح الأدمن.
   =========================================================== */
(function () {
  var C = window.BESOO || {};
  var P = C.payment || {};
  var API = String(P.ordersApi || P.apiBase || '').replace(/\/+$/, '');
  var KEY_STORE = 'besoo_admin_key';

  var $ = function (id) { return document.getElementById(id); };
  var key = '';
  var orders = [];
  var timer = null;

  var y = $('year'); if (y) y.textContent = new Date().getFullYear();

  var STATUS_LABEL = {
    pending: 'في انتظار التحويل',
    paid: 'تم الدفع',
    executing: 'جاري التنفيذ',
    delivered: 'تم التسليم',
    cancelled: 'ملغي',
    expired: 'منتهي',
    review: 'قيد المراجعة'
  };

  function fmtMoney(n) {
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDate(ts) {
    try {
      var d = new Date(ts);
      var p = function (n) { return ('0' + n).slice(-2); };
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    } catch (e) { return ''; }
  }
  function gateError(msg) {
    var e = $('gate-error');
    if (!e) return;
    e.textContent = msg || '';
    e.hidden = !msg;
  }

  /* ---------- الدخول والخروج ---------- */
  function enter() {
    $('gate-section').hidden = true;
    $('board-section').hidden = false;
    gateError('');
    load();
    if (!timer) timer = setInterval(load, 60000);
  }
  function leave(msg) {
    key = '';
    try { sessionStorage.removeItem(KEY_STORE); } catch (e) {}
    $('gate-section').hidden = false;
    $('board-section').hidden = true;
    if (timer) { clearInterval(timer); timer = null; }
    if (msg) gateError(msg);
  }

  /* ---------- تحميل ---------- */
  function load() {
    if (!API) { leave('إعدادات السيرفر ناقصة (payment.ordersApi في config.js).'); return; }
    fetch(API + '/api/admin/orders', { headers: { 'x-admin-key': key } })
      .then(function (r) {
        if (r.status === 401) { leave('كلمة السر غير صحيحة.'); return null; }
        return r.json();
      })
      .then(function (d) {
        if (!d || !d.ok) return;
        orders = d.orders || [];
        paintStats(d.counts || {});
        paint();
        var info = $('server-info');
        if (info) info.textContent = 'السيرفر v' + (d.version || '?') + ' · ' + orders.length + ' طلب';
      })
      .catch(function () {
        var info = $('server-info');
        if (info) info.textContent = 'لا يوجد اتصال بالسيرفر';
      });
  }

  function paintStats(c) {
    var el = $('stats');
    if (!el) return;
    el.innerHTML =
      '<div class="stat stat--wait">في انتظار التحويل<b>' + (c.pending || 0) + '</b></div>' +
      '<div class="stat stat--ok">تم الدفع<b>' + (c.paid || 0) + '</b></div>' +
      '<div class="stat">جاري التنفيذ<b>' + (c.executing || 0) + '</b></div>' +
      '<div class="stat">تم التسليم<b>' + (c.delivered || 0) + '</b></div>' +
      '<div class="stat">ملغي/منتهي<b>' + ((c.cancelled || 0) + (c.expired || 0)) + '</b></div>';
  }

  function matches(o) {
    var q = String(($('adm-q') || {}).value || '').trim().toLowerCase().replace(/\s+/g, '');
    var st = String(($('adm-status') || {}).value || '');
    if (st && o.status !== st) return false;
    if (!q) return true;
    return String(o.phone || '').indexOf(q) > -1 || String(o.id || '').toLowerCase().indexOf(q) > -1;
  }

  function cardHTML(o) {
    var label = STATUS_LABEL[o.status] || o.status;
    var pack = (o.name ? esc(o.name) : 'طلب') + (Number(o.uc) > 0 ? ' · ' + esc(o.uc) + ' UC' : '');
    var target = o.target ? String(o.target) : '';
    var opts = ['pending', 'paid', 'executing', 'delivered', 'cancelled'].map(function (s) {
      return '<option value="' + s + '"' + (o.status === s ? ' selected' : '') + '>' + STATUS_LABEL[s] + '</option>';
    }).join('');
    return '<article class="adm-card" data-id="' + esc(o.id) + '">' +
      '<div class="adm-card__top">' +
        '<div class="adm-card__title">' + pack + '</div>' +
        '<div class="adm-card__amount">' + fmtMoney(o.amount) + ' ج.م</div>' +
      '</div>' +
      '<div class="adm-rows">' +
        '<div class="adm-row"><span>رقم المحفظة</span><b class="mono">' + esc(o.phone || '—') + '</b></div>' +
        '<div class="adm-row"><span>رقم الطلب</span><b class="mono">' + esc(o.id) + '</b>' +
          '<button type="button" class="mini-btn" data-copy="' + esc(o.id) + '">نسخ</button></div>' +
        '<div class="adm-row"><span>بيانات الشحن</span><b class="mono">' + (target ? esc(target) : '—') + '</b>' +
          (target ? '<button type="button" class="mini-btn" data-copy="' + esc(target) + '">نسخ</button>' : '') + '</div>' +
        '<div class="adm-row"><span>التاريخ</span><b>' + esc(fmtDate(o.createdAt)) + '</b></div>' +
      '</div>' +
      '<div class="adm-card__foot">' +
        '<span class="pill pill--' + esc(o.status) + '">' + esc(label) + '</span>' +
        '<select class="adm-status" data-id="' + esc(o.id) + '" aria-label="تغيير حالة الطلب">' + opts + '</select>' +
      '</div>' +
    '</article>';
  }

  function paint() {
    var host = $('adm-list');
    if (!host) return;
    var list = orders.filter(matches);
    host.innerHTML = list.map(cardHTML).join('');
    var empty = $('orders-empty');
    if (empty) empty.hidden = list.length > 0;
  }

  /* ---------- تغيير الحالة ---------- */
  function setStatus(id, status, selectEl) {
    if (selectEl) selectEl.disabled = true;
    fetch(API + '/api/admin/order', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-key': key },
      body: JSON.stringify({ id: id, status: status })
    })
      .then(function (r) {
        if (r.status === 401) { leave('كلمة السر غير صحيحة.'); return null; }
        return r.json();
      })
      .then(function (d) {
        if (!d || !d.ok) { alert('تعذّر تحديث الحالة. حاول مرة أخرى.'); load(); return; }
        for (var i = 0; i < orders.length; i++) {
          if (orders[i].id === id) {
            orders[i].status = d.order.status;
            orders[i].paidAt = d.order.paidAt;
            orders[i].deliveredAt = d.order.deliveredAt;
          }
        }
        paint();
      })
      .catch(function () { alert('تعذّر الوصول إلى السيرفر.'); load(); });
  }

  /* ---------- الأحداث ---------- */
  document.addEventListener('click', function (ev) {
    var btn = ev.target.closest ? ev.target.closest('[data-copy]') : null;
    if (!btn) return;
    var val = btn.getAttribute('data-copy') || '';
    var done = function () {
      var old = btn.textContent;
      btn.textContent = 'تم النسخ';
      setTimeout(function () { btn.textContent = old; }, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(val).then(done).catch(function () {});
    } else {
      var ta = document.createElement('textarea');
      ta.value = val; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) {}
      document.body.removeChild(ta);
    }
  });

  document.addEventListener('change', function (ev) {
    var sel = ev.target;
    if (!sel || !sel.classList || !sel.classList.contains('adm-status')) return;
    setStatus(sel.getAttribute('data-id'), sel.value, sel);
  });

  var q = $('adm-q');
  if (q) q.addEventListener('input', paint);
  var st = $('adm-status');
  if (st) st.addEventListener('change', paint);

  var gate = $('gate-btn');
  if (gate) {
    gate.addEventListener('click', function () {
      var v = ($('admin-key').value || '').trim();
      if (!v) { gateError('اكتب كلمة السر.'); return; }
      key = v;
      try { sessionStorage.setItem(KEY_STORE, v); } catch (e) {}
      enter();
    });
  }
  var keyInput = $('admin-key');
  if (keyInput) keyInput.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && gate) gate.click(); });

  var refresh = $('refresh-btn');
  if (refresh) refresh.addEventListener('click', load);
  var logout = $('logout-btn');
  if (logout) logout.addEventListener('click', function () { leave(''); });

  /* ---------- استرجاع الجلسة ---------- */
  try {
    var saved = sessionStorage.getItem(KEY_STORE);
    if (saved) { key = saved; enter(); }
  } catch (e) {}

  if (!API) leave('إعدادات السيرفر ناقصة (payment.ordersApi في config.js).');

  /* ---------- إشعارات الموقع ---------- */
  var VAPID = String(P.vapidPublicKey || '');
  function pushNote(msg) { var el = $('push-note'); if (el) el.textContent = msg; }
  function urlB64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - base64String.length % 4) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(base64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(function () {});
  }
  function enablePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      pushNote('هذا المتصفح لا يدعم الإشعارات. استخدم متصفح كروم على الهاتف.');
      return;
    }
    if (!VAPID) { pushNote('مفتاح الإشعارات غير مهيّأ.'); return; }
    Notification.requestPermission().then(function (perm) {
      if (perm !== 'granted') { pushNote('الإشعارات مرفوضة. فعّلها من إعدادات المتصفح.'); return; }
      return navigator.serviceWorker.ready.then(function (reg) {
        return reg.pushManager.getSubscription().then(function (sub) {
          if (sub) return sub;
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(VAPID) });
        });
      }).then(function (sub) {
        return fetch(API + '/api/push/subscribe', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-admin-key': key },
          body: JSON.stringify({ subscription: sub.toJSON ? sub.toJSON() : sub })
        }).then(function (r) { return r.json(); }).then(function (d) {
          if (d && d.ok) pushNote('الإشعارات تعمل على هذا الجهاز.');
          else pushNote('تعذّر تسجيل الإشعارات.');
        });
      });
    }).catch(function () { pushNote('تعذّر تشغيل الإشعارات.'); });
  }
  var pushBtn = $('push-enable');
  if (pushBtn) pushBtn.addEventListener('click', enablePush);
  var testBtn = $('push-test');
  if (testBtn) testBtn.addEventListener('click', function () {
    fetch(API + '/api/push/test', { method: 'POST', headers: { 'x-admin-key': key } })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        pushNote(d && d.ok ? ('تم إرسال إشعار تجريبي (' + d.sent + '/' + d.total + ').') : 'تعذّر إرسال الإشعار.');
      })
      .catch(function () { pushNote('تعذّر الوصول للسيرفر.'); });
  });

})();
