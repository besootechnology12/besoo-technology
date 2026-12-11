/**
 * ============================================================
 *  بيسو تكنولوجي — سيرفر استرجاع الطلبات (Cloudflare Worker مستقل)
 *  ------------------------------------------------------------
 *  الغرض: العميل يعرض طلباته من أي جهاز برقم المحفظة الذي استخدمه
 *  في الطلب. مفيش تتبع بكود طلب، ومفيش عامل تحقق تاني.
 *
 *  - القراءة العامة: برقم محفظة مصري صحيح بس (11 رقم يبدأ بـ
 *    010/011/012/015). أي رقم تاني بيترفض بـ 400 من غير أي بحث.
 *    الرد فيه اسم الخدمة والمبلغ والتاريخ والحالة، وكود الطلب اللي
 *    بيستخدمه زرار «التفاصيل» بس.
 *  - لوحة الأدمن: /api/admin/orders (قراءة) و /api/admin/order
 *    (تغيير حالة) — الاتنين محتاجين هيدر x-admin-key مطابق للسر
 *    ADMIN_KEY. مفيش أي كتابة من غير المفتاح ده.
 *  - حد للمحاولات: 30 طلب في الساعة لكل IP، و60 لكل رقم، وطلبات
 *    نفس الرقم من نفس الـ IP خلال 40 ثانية مش بتتحسب (تحديث تلقائي).
 * ============================================================
 */

const VERSION = '1.3.1';

const RL_WINDOW_MIN = 60;      // نافذة حد المحاولات (دقيقة)
const RL_MAX_PER_IP = 30;      // أقصى محاولات من نفس الـ IP في النافذة
const RL_MAX_PER_PHONE = 60;   // أقصى محاولات لنفس الرقم في النافذة
const RL_GRACE_MS = 40 * 1000; // نفس الرقم من نفس الـ IP خلال المدة دي مش بيتحسب
const MAX_SCAN = 3000;         // أقصى عدد طلبات يتم فحصها في البحث العام
const ADMIN_MAX_SCAN = 5000;   // أقصى عدد طلبات في لوحة الأدمن
const SCAN_PAGE = 1000;        // حجم صفحة KV list
const MAX_RESULTS = 50;        // أقصى عدد طلبات في رد العميل
const ADMIN_MAX_RESULTS = 400; // أقصى عدد طلبات في رد لوحة الأدمن

/* ============================================================
   1) أدوات عامة
   ============================================================ */

function jsonOut(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

function cors(env, request) {
  const origin = request.headers.get('origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  let allowOrigin = '';
  if (allowed.length === 0) allowOrigin = origin || '*';
  else if (origin && allowed.includes(origin)) allowOrigin = origin;
  else if (allowed.includes('*')) allowOrigin = '*';
  return {
    'access-control-allow-origin': allowOrigin || allowed[0] || '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-admin-key',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}

const digits = (s) => String(s == null ? '' : s).replace(/[^0-9]/g, '');

/** رقم المحفظة لازم 11 رقم بالضبط ويبدأ بـ 010 أو 011 أو 012 أو 015 */
const PHONE_RE = /^01[0125][0-9]{8}$/;
const phoneOk = (v) => PHONE_RE.test(digits(v));

/**
 * التحقق من مفتاح الأدمن.
 * - لو فيه ADMIN_KEY متظبط على الـ Worker: مقارنة مباشرة (من غير تسريب الطول).
 * - وإلا (أو لو مش مطابق): بيتأكد من نفس المفتاح عند سيرفر الدفع
 *   (ADMIN_VERIFY_URL) — نفس كلمة السر اللي بيستخدمها باسل من زمان.
 * مفيش أي وصول من غير مفتاح صح.
 */
async function adminOk(env, request) {
  const given = String(request.headers.get('x-admin-key') || '');
  if (!given) return false;

  const want = String(env.ADMIN_KEY || '');
  if (want && given.length === want.length) {
    let diff = 0;
    for (let i = 0; i < want.length; i++) diff |= given.charCodeAt(i) ^ want.charCodeAt(i);
    if (diff === 0) return true;
  }

  const verify = String(env.ADMIN_VERIFY_URL || '').replace(/\/+$/, '');
  if (!verify) return false;
  try {
    const r = await fetch(verify + '/api/admin/orders', {
      method: 'GET',
      headers: { 'x-admin-key': given },
    });
    return r.status === 200;
  } catch (e) {
    return false;
  }
}

const STATUSES = ['pending', 'paid', 'executing', 'delivered', 'cancelled'];

/* ============================================================
   2) حد المحاولات
   ============================================================ */

async function bump(env, key, max) {
  const cur = Number((await env.ORDERS.get(key)) || 0);
  if (cur >= max) return false;
  await env.ORDERS.put(key, String(cur + 1), { expirationTtl: RL_WINDOW_MIN * 60 });
  return true;
}

function bucket(now) {
  return Math.floor(now / (RL_WINDOW_MIN * 60 * 1000));
}

/** نفس الرقم من نفس الـ IP: لو لسه فاضي طلب قريب، منحسبهوش تاني */
async function recentLookup(env, ip, phone, now) {
  const k = `rl:last:${ip}:${phone}`;
  const last = Number((await env.ORDERS.get(k)) || 0);
  await env.ORDERS.put(k, String(now), { expirationTtl: 600 });
  return last && now - last < RL_GRACE_MS;
}

/* ============================================================
   3) قراءة الطلبات
   ============================================================ */

async function scanOrders(env, match, now, opts = {}) {
  const maxScan = opts.maxScan || MAX_SCAN;
  const maxResults = opts.maxResults || MAX_RESULTS;
  const map = opts.map || ((o) => publicView(o, now));
  const found = [];
  let cursor = null;
  let scanned = 0;
  do {
    const page = await env.ORDERS.list({ prefix: 'order:', limit: SCAN_PAGE, cursor });
    for (const k of page.keys) {
      if (scanned >= maxScan) break;
      scanned += 1;
      const raw = await env.ORDERS.get(k.name);
      if (!raw) continue;
      let o;
      try {
        o = JSON.parse(raw);
      } catch (e) {
        continue;
      }
      if (match(o)) found.push(map(o));
      if (found.length >= maxResults) break;
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor && scanned < maxScan && found.length < maxResults);
  found.sort((a, b) => b.createdAt - a.createdAt);
  return found;
}

function statusOf(o, now) {
  if (o.status === 'pending' && now > o.expiresAt) return 'expired';
  return o.status;
}

/** اللي بيتعرض للعميل: اسم الخدمة، المبلغ، التاريخ، الحالة، وكود الطلب */
function publicView(o, now) {
  return {
    id: o.id,
    name: o.name || '',
    amount: o.amountCents / 100,
    status: statusOf(o, now),
    createdAt: o.createdAt,
  };
}

/** هدف الطلب حسب الخدمة: آيدي اللاعب أو اليوزرنيم أو اللينك */
function targetOf(o) {
  const fields = ['playerId', 'target', 'handle', 'username', 'account', 'link', 'playerName'];
  for (const f of fields) {
    const v = String(o[f] == null ? '' : o[f]).trim();
    if (v) return v;
  }
  return '';
}

/** اللي بيتعرض في لوحة الأدمن */
function adminView(o, now) {
  return {
    id: o.id,
    name: o.name || '',
    uc: o.uc || 0,
    amount: o.amountCents / 100,
    status: statusOf(o, now),
    createdAt: o.createdAt,
    phone: o.phone || '',
    target: targetOf(o),
    paidAt: o.paidAt || null,
    deliveredAt: o.deliveredAt || null,
    note: o.note || '',
  };
}

/* ============================================================
   4) مسارات العميل
   ============================================================ */

async function handleMyOrders(env, request, url) {
  const h = cors(env, request);
  const phone = digits(url.searchParams.get('phone'));

  /* رقم مش 11 رقم أو مش بالصيغة المصرية: رفض مباشر من غير بحث */
  if (!PHONE_RE.test(phone)) {
    return jsonOut({ ok: false, error: 'bad_input' }, 400, h);
  }

  const now = Date.now();
  const b = bucket(now);
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';

  /* تحديث تلقائي لنفس الرقم: مش بيتحسب في الحد */
  const recent = await recentLookup(env, ip, phone, now);
  if (!recent) {
    const okIp = await bump(env, `rl:ip:${ip}:${b}`, RL_MAX_PER_IP);
    const okPhone = okIp ? await bump(env, `rl:ph:${phone}:${b}`, RL_MAX_PER_PHONE) : false;
    if (!okIp || !okPhone) {
      return jsonOut({ ok: false, error: 'too_many' }, 429, h);
    }
  }

  const orders = await scanOrders(env, (o) => o && o.phone === phone, now);

  return jsonOut({ ok: true, count: orders.length, orders }, 200, h);
}

/* ============================================================
   5) مسارات الأدمن (محتاجة مفتاح)
   ============================================================ */

async function handleAdminOrders(env, request) {
  const h = cors(env, request);
  if (!(await adminOk(env, request))) return jsonOut({ ok: false, error: 'unauthorized' }, 401, h);

  const now = Date.now();
  const orders = await scanOrders(env, () => true, now, {
    maxScan: ADMIN_MAX_SCAN,
    maxResults: ADMIN_MAX_RESULTS,
    map: (o) => adminView(o, now),
  });

  const counts = { pending: 0, paid: 0, executing: 0, delivered: 0, cancelled: 0, expired: 0, review: 0 };
  orders.forEach((o) => {
    if (counts[o.status] == null) counts[o.status] = 0;
    counts[o.status] += 1;
  });

  return jsonOut({ ok: true, count: orders.length, counts, orders }, 200, h);
}

async function handleAdminSet(env, request) {
  const h = cors(env, request);
  if (!(await adminOk(env, request))) return jsonOut({ ok: false, error: 'unauthorized' }, 401, h);

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonOut({ ok: false, error: 'bad_request' }, 400, h);
  }

  const id = String(body.id || '').trim();
  const status = String(body.status || '');
  if (!/^[a-z0-9]{8,40}$/.test(id)) return jsonOut({ ok: false, error: 'bad_id' }, 400, h);
  if (!STATUSES.includes(status)) return jsonOut({ ok: false, error: 'bad_status' }, 400, h);

  const raw = await env.ORDERS.get(`order:${id}`);
  if (!raw) return jsonOut({ ok: false, error: 'not_found' }, 404, h);

  let order;
  try {
    order = JSON.parse(raw);
  } catch (e) {
    return jsonOut({ ok: false, error: 'not_found' }, 404, h);
  }

  const now = Date.now();
  order.status = status;
  if (status === 'paid' && !order.paidAt) order.paidAt = now;
  if (status === 'delivered') {
    if (!order.paidAt) order.paidAt = now;
    order.deliveredAt = now;
  }
  if (status === 'pending') {
    order.paidAt = null;
    order.deliveredAt = null;
  }

  await env.ORDERS.put(`order:${id}`, JSON.stringify(order));

  return jsonOut({ ok: true, order: adminView(order, now) }, 200, h);
}

/* ============================================================
   6) الراوتر
   ============================================================ */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = request.method.toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors(env, request) });
    }

    try {
      if (path === '/' || path === '/api/health') {
        return jsonOut(
          {
            ok: true,
            service: 'besoo-orders',
            version: VERSION,
            kv: Boolean(env.ORDERS),
            adminKeySet: Boolean(env.ADMIN_KEY),
            adminVerify: Boolean(env.ADMIN_VERIFY_URL),
          },
          200,
          cors(env, request)
        );
      }

      if (path === '/api/admin/orders') {
        if (method !== 'GET') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handleAdminOrders(env, request);
      }
      if (path === '/api/admin/order') {
        if (method !== 'POST') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handleAdminSet(env, request);
      }
      if (path === '/api/my-orders') {
        if (method !== 'GET') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handleMyOrders(env, request, url);
      }

      return jsonOut({ ok: false, error: 'not_found' }, 404, cors(env, request));
    } catch (e) {
      return jsonOut(
        { ok: false, error: 'server_error', detail: String((e && e.message) || e) },
        500,
        cors(env, request)
      );
    }
  },
};

export { phoneOk, publicView, adminView, statusOf, targetOf };
