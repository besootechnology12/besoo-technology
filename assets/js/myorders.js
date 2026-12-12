/* ===========================================================
   بيسو تكنولوجي — صفحة «طلباتي»
   بتيجي الطلبات من سيرفر الاسترجاع برقم المحفظة بس (كل الخدمات).
   =========================================================== */
(function () {
  var C = window.BESOO || {};
  var P = C.payment || {};
  var OAPI = String(P.ordersApi || P.apiBase || '').replace(/\/+$/, '');
  var SAVED_KEY = 'besoo_my_lookup_v1';
  var LOCAL_KEY = 'besoo_orders_v1';

  var lastPhone = '';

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
  /* رسالة التسليم حسب نوع الخدمة */
  function deliveryWords(o) {
    var uc = Number((o && o.uc) || 0);
    var n = String((o && o.name) || '').toLowerCase();
    if (uc > 0 || /باقة|شدات/.test(n)) return { doing: 'جاري إرسال الشدات', done: 'تم إرسال الشدات' };
    if (/لايك|like/.test(n)) return { doing: 'جاري إرسال اللايكات', done: 'تم إرسال اللايكات' };
    if (/متابع|follower/.test(n)) return { doing: 'جاري إرسال المتابعين', done: 'تم إرسال المتابعين' };
    if (/مشاهد|view/.test(n)) return { doing: 'جاري إرسال المشاهدات', done: 'تم إرسال المشاهدات' };
    if (/تعليق|comment/.test(n)) return { doing: 'جاري إرسال التعليقات', done: 'تم إرسال التعليقات' };
    if (/مشترك|subscriber/.test(n)) return { doing: 'جاري إرسال المشتركين', done: 'تم إرسال المشتركين' };
    return { doing: 'جاري تنفيذ طلبك', done: 'تم تنفيذ طلبك' };
  }
  function statusLabel(st, o) {
    if (st === 'delivered') return deliveryWords(o).done;
    if (st === 'paid' || st === 'executing') return deliveryWords(o).doing;
    if (st === 'review') return 'قيد المراجعة';
    if (st === 'expired') return 'انتهى';
    if (st === 'cancelled') return 'ملغي';
    return 'في انتظار التحويل';
  }
  function statusClass(st) {
    if (st === 'paid' || st === 'delivered' || st === 'executing') return 'pay-badge pay-badge--ok';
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
    var card = '<a class="pay-order-item" href="order.html?id=' + encodeURIComponent(o.id) + '">' +
      '<div class="pay-order-item__meta">' +
        '<span class="pay-order-item__pack">' + esc(packLabel(o)) + '</span>' +
        '<span class="pay-order-item__sub">' +
          (amount ? esc(amount) + ' · ' : '') +
          esc(shortDate(o.createdAt)) +
        '</span>' +
      '</div>' +
      '<div class="pay-order-item__side">' +
        '<span class="' + statusClass(o.status) + '">' + esc(statusLabel(o.status, o)) + '</span>' +
        '<span class="btn btn--ghost btn--sm">التفاصيل</span>' +
      '</div>' +
    '</a>';
    /* الإلغاء للطلب اللي لسه في انتظار التحويل بس */
    if (o.status !== 'pending') return card;
    return '<div class="pay-order-wrap">' + card +
      '<button type="button" class="mini-btn myo-cancel" data-cancel="' + esc(o.id) + '">إلغاء الطلب</button>' +
    '</div>';
  }

  /* ---------- إلغاء الطلب من عند العميل ---------- */
  function cancelOrder(id, btn) {
    if (!window.confirm('إلغاء الطلب؟ هيتقفل خلاص ومش هينفع تدفع عليه بعد كده.')) return;
    if (!lastPhone) { myoError('اكتب رقم المحفظة الأول.'); return; }
    if (btn) { btn.disabled = true; btn.textContent = '...'; }
    fetch(OAPI + '/api/my-orders/cancel', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: id, phone: lastPhone })
    })
      .then(function (r) { return r.json().then(function (d) { return { code: r.status, data: d }; }); })
      .then(function (res) {
        var d = res.data || {};
        if (!d.ok) {
          if (d.error === 'not_pending') myoError('الطلب مش في انتظار التحويل دلوقتي، فمش هينفع يتلغي من هنا.');
          else if (res.code === 429) myoError('محاولات كثيرة في وقت قصير. حاول بعد قليل.');
          else myoError('تعذّر إلغاء الطلب. حدّث الصفحة وحاول تاني.');
          lookup(true);
          return;
        }
        myoError('');
        lookup(true);
      })
      .catch(function () {
        myoError('تعذّر الوصول للسيرفر. حاول مرة أخرى.');
        if (btn) { btn.disabled = false; btn.textContent = 'إلغاء الطلب'; }
      });
  }

  /* ---------- الحفظ على الجهاز ---------- */
  function readSaved() {
    try {
      var o = JSON.parse(localStorage.getItem(SAVED_KEY) || 'null');
      if (o && o.phone) return { phone: String(o.phone), at: o.at };
    } catch (e) {}
    return null;
  }
  function saveSaved(phone) {
    try { localStorage.setItem(SAVED_KEY, JSON.stringify({ phone: phone, at: Date.now() })); } catch (e) {}
  }

  function myoError(msg) {
    var e = $('myo-error');
    if (!e) return;
    e.textContent = msg || '';
    e.hidden = !msg;
  }
  function paintReset(on) {
    var row = $('myo-reset-row');
    if (row) row.hidden = !on;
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

  /* ---------- البحث برقم المحفظة ---------- */
  function lookup(auto) {
    var phoneEl = $('myo-phone');
    var btn = $('myo-btn');
    var host = $('myo-results');
    var empty = $('myo-empty');
    if (!phoneEl) return;

    var phone = String(phoneEl.value || '').replace(/[^0-9]/g, '');
    myoError('');
    hide(empty);

    if (!/^01[0125][0-9]{8}$/.test(phone)) {
      if (!auto) {
        myoError('اكتب رقم المحفظة كامل: 11 رقم يبدأ بـ 010 أو 011 أو 012 أو 015.');
        phoneEl.focus();
      }
      return;
    }
    if (!OAPI) {
      myoError('استرجاع الطلبات غير متاح الآن. حاول بعد قليل.');
      return;
    }

    if (btn) { btn.disabled = true; btn.textContent = 'جاري البحث…'; }
    fetch(OAPI + '/api/my-orders?phone=' + encodeURIComponent(phone))
      .then(function (r) { return r.json().then(function (d) { return { code: r.status, data: d }; }); })
      .then(function (res) {
        var d = res.data || {};
        if (res.code === 429) {
          myoError('محاولات كثيرة في وقت قصير. حاول بعد قليل.');
          return;
        }
        if (!d.ok) {
          if (!auto) myoError('استرجاع الطلبات غير متاح الآن. حاول بعد قليل.');
          hide(host);
          return;
        }
        var list = d.orders || [];
        saveSaved(phone);
        lastPhone = phone;
        paintReset(true);
        if (!list.length) {
          hide(host);
          if (empty) {
            empty.textContent = 'لا توجد طلبات على هذا الرقم. راجع رقم المحفظة الذي استخدمته في الطلب.';
            show(empty);
          }
          return;
        }
        /* نتايج السيرفر هي الصح: بنخفي قائمة «طلبات هذا الجهاز» عشان مايبانش
           نفس الطلب مرتين بحالة قديمة */
        var local = $('my-orders-list');
        var localTitle = $('myo-local-title');
        if (local) { hide(local); local.innerHTML = ''; }
        if (localTitle) hide(localTitle);
        if (host) { host.innerHTML = list.map(itemRow).join(''); show(host); }
      })
      .catch(function () { myoError('تعذّر الوصول للسيرفر. حاول مرة أخرى.'); })
      .then(function () {
        if (btn) { btn.disabled = false; btn.textContent = 'اعرض طلباتي'; }
      });
  }

  document.addEventListener('click', function (ev) {
    var cb = ev.target && ev.target.closest ? ev.target.closest('[data-cancel]') : null;
    if (!cb) return;
    ev.preventDefault();
    cancelOrder(cb.getAttribute('data-cancel'), cb);
  });

  var btn = $('myo-btn');
  if (btn) btn.addEventListener('click', function () { lookup(false); });
  var phoneInput = $('myo-phone');
  if (phoneInput) phoneInput.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') lookup(false); });

  var reset = $('myo-reset');
  if (reset) {
    reset.addEventListener('click', function () {
      myoError('');
      var host = $('myo-results');
      var empty = $('myo-empty');
      if (host) { hide(host); host.innerHTML = ''; }
      hide(empty);
      paintReset(false);
      lastPhone = '';
      if (phoneInput) { phoneInput.value = ''; phoneInput.focus(); }
    });
  }

  paintLocal();

  /* تحديث تلقائي: أي تغيير من لوحة الأدمن يبان من غير ما العميل يعمل حاجة */
  setInterval(function () {
    if (document.hidden || !lastPhone) return;
    lookup(true);
  }, 30000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && lastPhone) lookup(true);
  });

  /* زيارة جديدة: نعرض طلباته لوحده لو الجهاز فاكره */
  (function () {
    var saved = readSaved();
    if (!phoneInput) return;
    if (saved) {
      phoneInput.value = saved.phone;
      paintReset(true);
      lookup(true);
      return;
    }
    setTimeout(function () {
      try { phoneInput.focus({ preventScroll: true }); } catch (e) { phoneInput.focus(); }
    }, 250);
  })();
})();
