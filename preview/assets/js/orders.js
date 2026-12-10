/* ===========================================================
   بيسو تكنولوجي — لوحة الطلبات
   =========================================================== */
(function () {
  var C = window.BESOO || {};
  var P = C.payment || {};
  var API = String(P.apiBase || '').replace(/\/+$/, '');
  var KEY_STORE = 'besoo_admin_key';

  var $ = function (id) { return document.getElementById(id); };
  var key = '';
  var serverPayTo = '';

  var y = $('year'); if (y) y.textContent = new Date().getFullYear();

  function fmtMoney(n) {
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function gateError(msg) {
    var e = $('gate-error');
    e.textContent = msg || '';
    e.hidden = !msg;
  }

  function enter() {
    $('gate-section').hidden = true;
    $('board-section').hidden = false;
    $('logout-btn').hidden = false;
    load();
    checkPrices();
    if (!window.__besooTimer) {
      window.__besooTimer = setInterval(load, 60000);
    }
  }

  function leave(msg) {
    key = '';
    try { sessionStorage.removeItem(KEY_STORE); } catch (e) {}
    $('gate-section').hidden = false;
    $('board-section').hidden = true;
    $('logout-btn').hidden = true;
    if (window.__besooTimer) { clearInterval(window.__besooTimer); window.__besooTimer = null; }
    if (msg) gateError(msg);
  }

  /* ---------- تحميل البيانات ---------- */
  function load() {
    if (!API) { leave('إعدادات السيرفر ناقصة (payment.apiBase في config.js).'); return; }
    fetch(API + '/api/admin/orders', { headers: { 'x-admin-key': key } })
      .then(function (r) {
        if (r.status === 401) { leave('كلمة السر غير صحيحة.'); return null; }
        return r.json();
      })
      .then(function (d) {
        if (!d || !d.ok) return;
        render(d);
      })
      .catch(function () {
        $('server-info').textContent = 'لا يوجد اتصال بالسيرفر';
      });
  }

  function render(d) {
    // إحصائيات
    var c = d.counts || {};
    $('stats').innerHTML =
      '<div class="stat stat--wait">في انتظار الدفع<b>' + (c.pending || 0) + '</b></div>' +
      '<div class="stat stat--ok">مدفوع<b>' + (c.paid || 0) + '</b></div>' +
      '<div class="stat">مراجعة<b>' + (c.review || 0) + '</b></div>' +
      '<div class="stat">ملغى/منتهٍ<b>' + ((c.cancelled || 0) + (c.expired || 0)) + '</b></div>';

    $('server-info').textContent =
      'السيرفر v' + (d.version || '?') +
      ' · تليجرام: ' + (d.telegramConfigured ? 'مطابق' : 'ناقص') +
      ' · المحفظة: ' + (d.payTo || 'ناقصة');

    serverPayTo = d.payTo || '';

    // الطلبات
    var body = $('orders-body');
    body.innerHTML = '';
    var orders = d.orders || [];
    $('orders-empty').hidden = orders.length > 0;

    orders.forEach(function (o) {
      var tr = document.createElement('tr');
      var pill = 'pill--' + (o.status || 'pending');
      var label = { pending: 'في انتظار', paid: 'مدفوع', review: 'مراجعة', cancelled: 'ملغى', expired: 'منتهٍ' }[o.status] || o.status;
      var transfer = o.ref ? '<span class="mono">' + esc(o.ref) + '</span>' : '<span style="color:var(--muted)">—</span>';
      if (o.sms && o.sms.sender) {
        transfer += '<span class="cell-sub mono">من ' + esc(o.sms.sender) + '</span>';
      }
      var actions = '';
      if (o.status !== 'paid') {
        actions += '<button class="mini-btn mini-btn--ok" data-act="paid" data-id="' + esc(o.id) + '">تأكيد يدوي</button>';
      }
      if (o.status !== 'cancelled') {
        actions += '<button class="mini-btn mini-btn--no" data-act="cancelled" data-id="' + esc(o.id) + '">إلغاء</button>';
      }
      actions += '<button class="mini-btn" data-act="copy" data-player="' + esc(o.playerId) + '">نسخ الآيدي</button>';

      tr.innerHTML =
        '<td>' + esc(o.createdAtText || '') + '<span class="cell-sub mono">' + esc((o.id || '').slice(0, 8)) + '</span></td>' +
        '<td>' + esc(o.uc) + ' UC<span class="cell-sub">' + esc(o.name || '') + '</span></td>' +
        '<td><b>' + fmtMoney(o.amount) + '</b></td>' +
        '<td class="mono">' + esc(o.playerId) + '</td>' +
        '<td class="mono">' + esc(o.phone) + '</td>' +
        '<td><span class="pill ' + pill + '">' + label + '</span></td>' +
        '<td>' + transfer + '</td>' +
        '<td>' + actions + '</td>';
      body.appendChild(tr);
    });

    // سجل الرسائل
    var log = d.smsLog || [];
    $('smslog-empty').hidden = log.length > 0;
    var wrap = $('smslog');
    wrap.innerHTML = '';
    log.forEach(function (s) {
      var div = document.createElement('div');
      div.className = 'smslog__item';
      var when = s.at ? new Date(s.at).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' }) : '';
      var verdict = s.verdict || '';
      var extra = '';
      if (s.reason) extra += ' — ' + s.reason;
      if (s.parsed && s.parsed.amountCents != null) extra += ' — ' + fmtMoney(s.parsed.amountCents / 100) + ' ج.م من ' + s.parsed.senderPhone;
      if (s.from) extra += ' — مرسل: ' + s.from;
      div.innerHTML =
        '<div class="smslog__head"><span class="smslog__verdict">' + esc(verdict) + '</span>' +
        '<span class="smslog__time">' + esc(when) + '</span>' +
        '<span class="smslog__time">' + esc(extra) + '</span></div>' +
        (s.content ? '<div class="smslog__body">' + esc(s.content) + '</div>' : '');
      wrap.appendChild(div);
    });
  }

  /* ---------- تحذير اختلاف الأسعار ---------- */
  function checkPrices() {
    var banner = $('mismatch-banner');
    banner.hidden = true;
    if (!API) return;
    var local = (C.packs || []).filter(function (p) { return typeof p.price === 'number' && isFinite(p.price); });
    if (!local.length) return;

    fetch(API + '/api/packs')
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || !d.ok) return;
        var server = {};
        (d.packs || []).forEach(function (p) { server[String(p.uc)] = p.price; });
        var diffs = [];
        local.forEach(function (p) {
          var amt = server[String(p.uc)];
          if (amt != null && Math.abs(Number(amt) - Number(p.price)) > 0.001) {
            diffs.push(p.uc + ' UC: الموقع ' + p.price + ' / السيرفر ' + amt);
          }
        });
        var missing = local.filter(function (p) { return server[String(p.uc)] == null; });
        if (missing.length) diffs.push('في السيرفر ناقص: ' + missing.map(function (p) { return p.uc + ' UC'; }).join('، '));
        if (diffs.length) {
          $('mismatch-text').textContent = diffs.join(' · ');
          banner.hidden = false;
        }
      })
      .catch(function () {});
  }

  /* ---------- الأحداث ---------- */
  function doAction(act, id, player) {
    if (act === 'copy') {
      if (navigator.clipboard) navigator.clipboard.writeText(player || '').catch(function () {});
      return;
    }
    if (!confirm(act === 'paid' ? 'تأكيد الدفع يدويًا؟ سيتم تعليم الطلب مدفوعًا.' : 'إلغاء الطلب؟')) return;
    fetch(API + '/api/admin/set', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-key': key },
      body: JSON.stringify({ id: id, status: act })
    })
      .then(function (r) { return r.json(); })
      .then(function () { load(); })
      .catch(function () { alert('تعذّر الوصول إلى السيرفر.'); });
  }

  document.addEventListener('click', function (ev) {
    var btn = ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (!btn) return;
    doAction(btn.getAttribute('data-act'), btn.getAttribute('data-id'), btn.getAttribute('data-player'));
  });

  $('gate-btn').addEventListener('click', function () {
    var v = ($('admin-key').value || '').trim();
    if (!v) return gateError('اكتب كلمة السر.');
    key = v;
    try { sessionStorage.setItem(KEY_STORE, v); } catch (e) {}
    gateError('');
    enter();
  });

  $('admin-key').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') $('gate-btn').click();
  });

  $('logout-btn').addEventListener('click', function () { leave(''); });

  $('refresh-btn').addEventListener('click', load);

  $('copy-payto-btn').addEventListener('click', function () {
    if (serverPayTo && navigator.clipboard) navigator.clipboard.writeText(serverPayTo).catch(function () {});
  });

  /* ---------- استرجاع الجلسة ---------- */
  try {
    var saved = sessionStorage.getItem(KEY_STORE);
    if (saved) { key = saved; enter(); }
  } catch (e) {}

  if (!API) leave('إعدادات السيرفر ناقصة (payment.apiBase في config.js).');
})();
