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
  var serverVersion = '';
  var MIN_DELETE_VERSION = '1.5.0';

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
        serverVersion = String(d.version || '');
        orders = d.orders || [];
        paintStats(d.counts || {}, Number(d.hidden) || 0);
        paint();
        var info = $('server-info');
        if (info) info.textContent = 'السيرفر v' + (d.version || '?') + ' · ' + orders.length + ' طلب';
        loadSms();
        loadConfig();
      })
      .catch(function () {
        var info = $('server-info');
        if (info) info.textContent = 'لا يوجد اتصال بالسيرفر';
      });
  }

  function paintStats(c, hidden) {
    var el = $('stats');
    if (!el) return;
    el.innerHTML =
      '<div class="stat stat--wait">في انتظار التحويل<b>' + (c.pending || 0) + '</b></div>' +
      '<div class="stat stat--ok">تم الدفع<b>' + (c.paid || 0) + '</b></div>' +
      '<div class="stat">جاري التنفيذ<b>' + (c.executing || 0) + '</b></div>' +
      '<div class="stat">تم التسليم<b>' + (c.delivered || 0) + '</b></div>' +
      '<div class="stat">ملغي/منتهي<b>' + ((c.cancelled || 0) + (c.expired || 0)) + '</b></div>' +
      (hidden > 0 ? '<div class="stat stat--muted">محذوفة<b>' + hidden + '</b></div>' : '');
  }

  function showHidden() {
    var cb = $('adm-show-hidden');
    return Boolean(cb && cb.checked);
  }

  function matches(o) {
    var q = String(($('adm-q') || {}).value || '').trim().toLowerCase().replace(/\s+/g, '');
    var st = String(($('adm-status') || {}).value || '');
    if (o.hidden && !showHidden()) return false;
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
    var act = o.hidden
      ? '<button type="button" class="mini-btn adm-restore" data-restore="' + esc(o.id) + '">استرجاع</button>'
      : '<button type="button" class="mini-btn adm-del" data-del="' + esc(o.id) + '">حذف</button>';
    return '<article class="adm-card' + (o.hidden ? ' adm-card--hidden' : '') + '" data-id="' + esc(o.id) + '">' +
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
        '<div class="adm-card__actions">' +
          '<select class="adm-status" data-id="' + esc(o.id) + '" aria-label="تغيير حالة الطلب">' + opts + '</select>' +
          act +
        '</div>' +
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

  /* ---------- رسايل فودافون كاش ---------- */
  var smsMessages = [];

  var SMS_LABEL = {
    matched: 'متطابقة',
    unmatched: 'مش متطابقة',
    duplicate: 'مكررة'
  };

  function pendingOrders() {
    return orders.filter(function (o) { return o.status === 'pending' && !o.hidden; });
  }

  function smsRowHTML(m) {
    var label = SMS_LABEL[m.status] || m.status;
    var p = m.parsed || {};
    var when = fmtDate(m.receivedAt);
    var linked = m.orderId ? esc(m.orderId) : '—';
    var linkUI = '';
    if (m.status !== 'matched') {
      var opts = pendingOrders().map(function (o) {
        return '<option value="' + esc(o.id) + '">' + esc(o.phone || '') + ' · ' + fmtMoney(o.amount) + ' ج.م · ' + esc(String(o.id).slice(-6)) + '</option>';
      }).join('');
      if (opts) {
        linkUI = '<div class="sms-link">' +
          '<select class="adm-status sms-link__select" data-sms-select="' + esc(m.id) + '" aria-label="اختار الطلب">' + opts + '</select>' +
          '<button type="button" class="mini-btn" data-sms-link="' + esc(m.id) + '">اربط بالطلب</button>' +
        '</div>';
      } else {
        linkUI = '<div class="sms-link"><span class="sms-note">مفيش طلبات قيد المراجعة دلوقتي.</span></div>';
      }
    }
    return '<article class="sms-row sms-row--' + esc(m.status) + '">' +
      '<div class="sms-row__top">' +
        '<span class="pill pill--sms-' + esc(m.status) + '">' + esc(label) + '</span>' +
        '<span class="sms-row__date">' + esc(when) + '</span>' +
      '</div>' +
      '<div class="sms-row__grid">' +
        '<span>المبلغ</span><b>' + (p.amount == null ? '—' : fmtMoney(p.amount) + ' ج.م') + '</b>' +
        '<span>المحفظة</span><b class="mono">' + esc((p.wallets || []).join(' / ') || '—') + '</b>' +
        '<span>المرجع</span><b class="mono">' + esc(p.ref || '—') + '</b>' +
        '<span>الطلب</span><b class="mono">' + linked + '</b>' +
      '</div>' +
      '<p class="sms-row__raw">' + esc(m.raw || '') + '</p>' +
      linkUI +
    '</article>';
  }

  function paintSms(payload) {
    var host = $('sms-list');
    if (!host) return;
    smsMessages = (payload && payload.messages) || [];
    var counts = (payload && payload.counts) || {};
    host.innerHTML = smsMessages.map(smsRowHTML).join('');
    var empty = $('sms-empty');
    if (empty) empty.hidden = smsMessages.length > 0;
    var stats = $('sms-stats');
    if (stats) {
      stats.textContent = smsMessages.length
        ? ('متطابقة ' + (counts.matched || 0) + ' · مش متطابقة ' + (counts.unmatched || 0) + ' · مكررة ' + (counts.duplicate || 0))
        : '';
    }
  }

  function loadSms() {
    if (!API) return;
    fetch(API + '/api/admin/sms', { headers: { 'x-admin-key': key } })
      .then(function (r) { return r.status === 401 ? null : r.json(); })
      .then(function (d) { if (d && d.ok) paintSms(d); })
      .catch(function () {});
  }

  function linkSms(smsId, btn) {
    var sel = document.querySelector('[data-sms-select="' + smsId + '"]');
    if (!sel || !sel.value) { alert('اختار الطلب الأول.'); return; }
    if (btn) { btn.disabled = true; btn.textContent = '...'; }
    fetch(API + '/api/admin/sms/link', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-key': key },
      body: JSON.stringify({ smsId: smsId, orderId: sel.value })
    })
      .then(function (r) {
        if (r.status === 401) { leave('كلمة السر غير صحيحة.'); return null; }
        return r.json().catch(function () { return { ok: false }; });
      })
      .then(function (d) {
        if (!d || !d.ok) { if (btn) { btn.disabled = false; btn.textContent = 'اربط بالطلب'; } alert('تعذّر الربط. حاول مرة أخرى.'); return; }
        load();
      })
      .catch(function () { if (btn) { btn.disabled = false; btn.textContent = 'اربط بالطلب'; } alert('تعذّر الوصول إلى السيرفر.'); });
  }

  /* ---------- رقم المحفظة اللي بيحوّل عليه ---------- */
  function payToNote(msg) {
    var el = $('adm-payto-note');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function loadConfig() {
    if (!API) return;
    fetch(API + '/api/admin/config', { headers: { 'x-admin-key': key } })
      .then(function (r) { return r.status === 401 ? null : r.json(); })
      .then(function (d) {
        if (!d || !d.ok) return;
        var inp = $('adm-payto');
        if (inp && document.activeElement !== inp) inp.value = d.payTo || '';
      })
      .catch(function () {});
  }

  function savePayTo() {
    var inp = $('adm-payto');
    var btn = $('adm-payto-save');
    if (!inp || !btn) return;
    btn.disabled = true;
    fetch(API + '/api/admin/config', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-key': key },
      body: JSON.stringify({ payTo: inp.value })
    })
      .then(function (r) {
        if (r.status === 401) { leave('كلمة السر غير صحيحة.'); return null; }
        return r.json().catch(function () { return { ok: false }; });
      })
      .then(function (d) {
        btn.disabled = false;
        if (!d || !d.ok) { payToNote(d && d.error === 'bad_phone' ? 'الرقم لازم 11 رقم ويبدأ بـ 010 أو 011 أو 012 أو 015.' : 'تعذّر الحفظ. حاول تاني.'); return; }
        payToNote(d.payTo ? ('اتحفظ: ' + d.payTo + ' هو اللي هيظهر للعملاء.') : 'اتمسح. هيظهر الرقم المضبوط على سيرفر الدفع.');
      })
      .catch(function () { btn.disabled = false; payToNote('تعذّر الوصول إلى السيرفر.'); });
  }

  /* ---------- الحذف من اللوحة فقط ---------- */
  function versionAtLeast(v, min) {
    var a = String(v || '').split('.');
    var b = String(min || '').split('.');
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      var x = Number(a[i] || 0);
      var y = Number(b[i] || 0);
      if (x > y) return true;
      if (x < y) return false;
    }
    return true;
  }

  function setBusy(btn, busy, text) {
    if (!btn) return;
    if (busy) {
      btn.setAttribute('data-old-text', btn.textContent);
      btn.textContent = text || '...';
      btn.disabled = true;
    } else {
      btn.textContent = btn.getAttribute('data-old-text') || 'حذف';
      btn.disabled = false;
    }
  }

  function adminDelete(id, restore, btn) {
    if (!restore && !window.confirm('حذف الطلب ' + id + ' من لوحة الأدمن؟\nهيختفي من اللوحة، وهيفضل ظاهر للعميل في «طلباتي».')) return;
    setBusy(btn, true, '...');
    fetch(API + '/api/admin/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-key': key },
      body: JSON.stringify(restore ? { id: id, restore: true } : { id: id })
    })
      .then(function (r) {
        if (r.status === 401) { leave('كلمة السر غير صحيحة.'); return null; }
        return r.json().catch(function () { return { ok: false, error: 'bad_response' }; });
      })
      .then(function (d) {
        if (!d) return;
        if (d.ok) {
          for (var i = 0; i < orders.length; i++) {
            if (orders[i].id === id) orders[i].hidden = Boolean(d.hidden);
          }
          paint();
          load();
          return;
        }
        setBusy(btn, false, restore ? 'استرجاع' : 'حذف');
        if (d.error === 'not_found' && !versionAtLeast(serverVersion, MIN_DELETE_VERSION)) {
          alert('الحذف محتاج تحديث سيرفر الطلبات (orders-api.js) على Cloudflare. الكود الجديد جاهز في المستودع.');
          return;
        }
        if (d.error === 'not_found') { alert('الطلب مش موجود على السيرفر. هحدّث اللوحة.'); load(); return; }
        alert('تعذّر تنفيذ الطلب. حاول مرة أخرى.');
      })
      .catch(function () {
        setBusy(btn, false, restore ? 'استرجاع' : 'حذف');
        alert('تعذّر الوصول إلى السيرفر.');
      });
  }

  /* ---------- الأحداث ---------- */
  document.addEventListener('click', function (ev) {
    var sl = ev.target.closest ? ev.target.closest('[data-sms-link]') : null;
    if (sl) { linkSms(sl.getAttribute('data-sms-link'), sl); return; }
    var del = ev.target.closest ? ev.target.closest('[data-del]') : null;
    if (del) { adminDelete(del.getAttribute('data-del'), false, del); return; }
    var res = ev.target.closest ? ev.target.closest('[data-restore]') : null;
    if (res) { adminDelete(res.getAttribute('data-restore'), true, res); return; }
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
  var showH = $('adm-show-hidden');
  if (showH) showH.addEventListener('change', paint);
  var payToBtn = $('adm-payto-save');
  if (payToBtn) payToBtn.addEventListener('click', savePayTo);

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
