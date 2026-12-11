/* ===========================================================
   بيسو تكنولوجي — صفحة «طلباتي»
   بتيجي الطلبات من سيرفر الاسترجاع برقم المحفظة + آخر ٤
   حروف/أرقام من اللي كتبه العميل في الطلب.
   =========================================================== */
(function () {
  var C = window.BESOO || {};
  var P = C.payment || {};
  var OAPI = String(P.ordersApi || P.apiBase || '').replace(/\/+$/, '');
  var SAVED_KEY = 'besoo_my_lookup_v1';
  var LOCAL_KEY = 'besoo_orders_v1';

  var $ = function (id) { return document.getElementById(id); };
  var y = $('year'); if (y) y.textContent = new Date().getFullYear();

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function hide(el) { if (el) el.hidden = true; }
  function show(el) { if (el) el.hidden = false; }
  function shortDate(ts) {
    try {
      var d = new Date(ts);
      return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    } catch (e) { return ''; }
  }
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
  function packLabel(o) {
    return (o && o.name) || 'طلب';
  }
  function money(o) {
    if (o && o.amount != null && Number(o.amount) > 0) {
      return Number(o.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ج.م';
    }
    return '';
  }
  function itemRow(o) {
    var amount = money(o);
    return '<a class="pay-order-item" href="order.html?id=' + encodeURIComponent(o.id) + '">' +
      '<div class="pay-order-item__meta">' +
        '<span class="pay-order-item__pack">' + esc(packLabel(o)) + '</span>' +
        '<span class="pay-order-item__sub">' +
          (amount ? esc(amount) + ' · ' : '') +
          esc(shortDate(o.createdAt)) +
          '<span class="myo-id"> · ' + esc(String(o.id || '').slice(0, 10)) + '</span>' +
        '</span>' +
      '</div>' +
      '<div class="pay-order-item__side">' +
        '<span class="' + statusClass(o.status) + '">' + esc(statusLabel(o.status)) + '</span>' +
        '<span class="btn btn--ghost btn--sm">التفاصيل</span>' +
      '</div>' +
    '</a>';
  }

  /* ---------- الحفظ على الجهاز ---------- */
  function readSaved() {
    try {
      var o = JSON.parse(localStorage.getItem(SAVED_KEY) || 'null');
      if (o && o.phone) {
        var ref = o.ref || o.last4 || '';
        if (ref) return { phone: o.phone, ref: ref, at: o.at };
      }
    } catch (e) {}
    return null;
  }
  function saveSaved(phone, ref) {
    try { localStorage.setItem(SAVED_KEY, JSON.stringify({ phone: phone, ref: ref, at: Date.now() })); } catch (e) {}
  }
  function clearSaved() {
    try { localStorage.removeItem(SAVED_KEY); } catch (e) {}
  }

  function myoError(msg) {
    var e = $('myo-error');
    if (!e) return;
    e.textContent = msg || '';
    e.hidden = !msg;
  }
  function paintSavedBar(on) {
    var bar = $('myo-saved');
    if (bar) bar.hidden = !on;
  }

  /* ---------- طلبات هذا الجهاز (لو الجهاز عنده طلبات محفوظة) ---------- */
  function paintLocal() {
    var host = $('my-orders-list');
    var title = $('myo-local-title');
    if (!host) return;
    var list = [];
    try { list = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]') || []; } catch (e) { list = []; }
    if (!list.length) { hide(host); if (title) hide(title); return; }
    host.innerHTML = list.slice(0, 10).map(itemRow).join('');
    show(host);
    if (title) show(title);
  }

  /* ---------- البحث ---------- */
  function lookup(auto) {
    var phoneEl = $('myo-phone');
    var refEl = $('myo-last4');
    var btn = $('myo-btn');
    var host = $('myo-results');
    var empty = $('myo-empty');
    if (!phoneEl || !refEl) return;

    var phone = String(phoneEl.value || '').replace(/[^0-9]/g, '');
    var ref = String(refEl.value || '').toLowerCase().replace(/[@\s\-_.:\/]+/g, '').slice(-4);
    myoError('');
    hide(empty);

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
        refEl.focus();
      }
      return;
    }
    if (!OAPI) {
      myoError('استرجاع الطلبات غير متاح الآن. استخدم كود الطلب من صفحة تتبع الطلب.');
      return;
    }

    if (btn) { btn.disabled = true; btn.textContent = 'جاري البحث…'; }
    fetch(OAPI + '/api/my-orders?phone=' + encodeURIComponent(phone) + '&ref=' + encodeURIComponent(ref))
      .then(function (r) { return r.json().then(function (d) { return { code: r.status, data: d }; }); })
      .then(function (res) {
        var d = res.data || {};
        if (res.code === 429) {
          myoError('محاولات كثيرة في وقت قصير. جرّب بعد شوية.');
          return;
        }
        if (!d.ok) {
          if (!auto) myoError('استرجاع الطلبات غير متاح الآن. استخدم كود الطلب من صفحة تتبع الطلب.');
          hide(host);
          return;
        }
        var list = d.orders || [];
        saveSaved(phone, ref);
        paintSavedBar(true);
        if (!list.length) {
          hide(host);
          if (empty) {
            empty.textContent = 'لا توجد طلبات مطابقة للبيانات دي. راجع رقم المحفظة وآخر ٤ حروف أو أرقام من اللي كتبته في الطلب.';
            show(empty);
          }
          return;
        }
        if (host) { host.innerHTML = list.map(itemRow).join(''); show(host); }
      })
      .catch(function () { myoError('تعذّر الوصول للسيرفر. جرّب تاني.'); })
      .then(function () {
        if (btn) { btn.disabled = false; btn.textContent = 'اعرض طلباتي'; }
      });
  }

  var btn = $('myo-btn');
  if (btn) btn.addEventListener('click', function () { lookup(false); });
  ['myo-phone', 'myo-last4'].forEach(function (id) {
    var el = $(id);
    if (el) el.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') lookup(false); });
  });

  var forget = $('myo-forget');
  if (forget) {
    forget.addEventListener('click', function () {
      clearSaved();
      paintSavedBar(false);
      myoError('');
      var host = $('myo-results');
      var empty = $('myo-empty');
      if (host) { hide(host); host.innerHTML = ''; }
      hide(empty);
      if ($('myo-phone')) $('myo-phone').value = '';
      if ($('myo-last4')) $('myo-last4').value = '';
      if ($('myo-phone')) $('myo-phone').focus();
    });
  }

  paintLocal();

  /* زيارة جديدة: نعرض طلباته لوحده لو الجهاز فاكره */
  (function () {
    var saved = readSaved();
    var phoneEl = $('myo-phone');
    if (!phoneEl) return;
    if (saved) {
      phoneEl.value = saved.phone;
      if ($('myo-last4')) $('myo-last4').value = saved.ref;
      paintSavedBar(true);
      lookup(true);
      return;
    }
    setTimeout(function () {
      try { phoneEl.focus({ preventScroll: true }); } catch (e) { phoneEl.focus(); }
    }, 250);
  })();
})();
