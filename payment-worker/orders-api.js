/**
 * ============================================================
 *  بيسو تكنولوجي — سيرفر استرجاع الطلبات (Cloudflare Worker مستقل)
 *  ------------------------------------------------------------
 *  الغرض: العميل يعرض طلباته من أي جهاز، من غير ما حد يقدر يشوف
 *  طلبات حد تاني بتخمين رقم.
 *
 *  - قراءة فقط: بيقرأ من نفس مخزن الطلبات (KV binding اسمه ORDERS)
 *    اللي بيستخدمه worker الدفع. مفيش أي كتابة في الطلبات.
 *  - التحقق المطلوب قبل عرض أي بيانات:
 *        رقم المحفظة  +  آخر ٤ أرقام من آيدي اللاعب
 *    أو: كود الطلب  +  آخر ٤ أرقام من آيدي اللاعب.
 *  - الرد فيه بيانات الطلب الأساسية بس (الباقة، المبلغ، الحالة،
 *    التواريخ). مفيش آيدي كامل، ومفيش رقم محفظة، ومفيش أي بيانات
 *    تخص عميل تاني.
 *  - حد للمحاولات لكل IP ولكل رقم، عشان التخمين يبقى بلا فايدة.
 * ============================================================
 */

const VERSION = '1.1.0';

const RL_WINDOW_MIN = 60;      // نافذة حد المحاولات (دقيقة)
const RL_MAX_PER_IP = 120;     // أقصى محاولات من نفس الـ IP في النافذة
const RL_MAX_PER_PHONE = 60;   // أقصى محاولات لنفس الرقم في النافذة (كل فتح للصفحة محاولة)
const MAX_SCAN = 3000;         // أقصى عدد طلبات يتم فحصها في المرة
const SCAN_PAGE = 1000;        // حجم صفحة KV list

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
    'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}

const digits = (s) => String(s == null ? '' : s).replace(/[^0-9]/g, '');

/** توحيد أي قيمة كتبها العميل (آيدي أرقام، يوزرنيم، لينك) قبل المقارنة */
const normRef = (v) =>
  String(v == null ? '' : v)
    .toLowerCase()
    .replace(/[@\s\-_.:\/]+/g, '');

/** آخر ٤ حروف/أرقام من القيمة */
const tail4 = (v) => {
  const t = normRef(v);
  return t.length >= 4 ? t.slice(-4) : '';
};

/** الحقول اللي ممكن يكون فيها تعريف الطلب في أي خدمة */
const REF_FIELDS = ['playerId', 'target', 'handle', 'username', 'account', 'link', 'playerName'];

function orderMatchesRef(o, ref) {
  if (!ref) return false;
  for (const f of REF_FIELDS) {
    if (tail4(o[f]) === ref) return true;
  }
  return false;
}

/** 010/011/012/015 + 8 أرقام، ويقبل صيغة 20... */
function normalizePhone(v) {
  let d = digits(v);
  if (/^20[0-9]{10}$/.test(d)) d = '0' + d.slice(2);
  if (/^01[0125][0-9]{8}$/.test(d)) return d;
  return null;
}

function money(cents) {
  return Number(cents / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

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

/* ============================================================
   3) قراءة الطلبات
   ============================================================ */

async function scanOrders(env, match, now) {
  const found = [];
  let cursor = null;
  let scanned = 0;
  do {
    const page = await env.ORDERS.list({ prefix: 'order:', limit: SCAN_PAGE, cursor });
    for (const k of page.keys) {
      if (scanned >= MAX_SCAN) break;
      scanned += 1;
      const raw = await env.ORDERS.get(k.name);
      if (!raw) continue;
      let o;
      try {
        o = JSON.parse(raw);
      } catch (e) {
        continue;
      }
      if (match(o)) found.push(publicView(o, now));
      if (found.length >= 50) break;
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor && scanned < MAX_SCAN && found.length < 50);
  found.sort((a, b) => b.createdAt - a.createdAt);
  return found;
}

function statusOf(o, now) {
  if (o.status === 'pending' && now > o.expiresAt) return 'expired';
  return o.status;
}

/** اللي بيتعرض للعميل — من غير آيدي كامل ولا رقم محفظة */
function publicView(o, now) {
  return {
    id: o.id,
    uc: o.uc,
    name: o.name || '',
    amount: o.amountCents / 100,
    amountText: money(o.amountCents),
    status: statusOf(o, now),
    createdAt: o.createdAt,
    paidAt: o.paidAt || null,
  };
}

/* ============================================================
   4) المسارات
   ============================================================ */

async function handleMyOrders(env, request, url) {
  const h = cors(env, request);
  const phone = normalizePhone(url.searchParams.get('phone'));
  const raw = url.searchParams.get('ref') || url.searchParams.get('last4') || '';
  const ref = normRef(raw).slice(-4);

  if (!phone || ref.length !== 4) {
    return jsonOut({ ok: false, error: 'bad_input' }, 400, h);
  }

  const now = Date.now();
  const b = bucket(now);
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';

  const okIp = await bump(env, `rl:ip:${ip}:${b}`, RL_MAX_PER_IP);
  const okPhone = okIp ? await bump(env, `rl:ph:${phone}:${b}`, RL_MAX_PER_PHONE) : false;
  if (!okIp || !okPhone) {
    return jsonOut({ ok: false, error: 'too_many' }, 429, h);
  }

  const orders = await scanOrders(
    env,
    (o) => o && o.phone === phone && orderMatchesRef(o, ref),
    now
  );

  /* لو اللي كتبه كود طلب كامل، نرجّعه كمان لو الرقم مطابق */
  if (!orders.length) {
    const code = String(raw).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (/^[a-z0-9]{8,40}$/.test(code)) {
      const one = await env.ORDERS.get(`order:${code}`);
      if (one) {
        try {
          const o = JSON.parse(one);
          if (o && o.phone === phone) orders.push(publicView(o, now));
        } catch (e) {}
      }
    }
  }

  return jsonOut({ ok: true, count: orders.length, orders }, 200, h);
}

async function handleMyOrder(env, request, url) {
  const h = cors(env, request);
  const id = String(url.searchParams.get('id') || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const ref = normRef(url.searchParams.get('ref') || url.searchParams.get('last4') || '').slice(-4);

  if (!/^[a-z0-9]{8,40}$/.test(id) || ref.length !== 4) {
    return jsonOut({ ok: false, error: 'bad_input' }, 400, h);
  }

  const now = Date.now();
  const b = bucket(now);
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const okIp = await bump(env, `rl:ip:${ip}:${b}`, RL_MAX_PER_IP);
  if (!okIp) return jsonOut({ ok: false, error: 'too_many' }, 429, h);

  const raw = await env.ORDERS.get(`order:${id}`);
  if (!raw) return jsonOut({ ok: false, error: 'not_found' }, 404, h);

  let o;
  try {
    o = JSON.parse(raw);
  } catch (e) {
    return jsonOut({ ok: false, error: 'not_found' }, 404, h);
  }
  if (!orderMatchesRef(o, ref)) {
    return jsonOut({ ok: false, error: 'not_found' }, 404, h);
  }
  return jsonOut({ ok: true, order: publicView(o, now) }, 200, h);
}

/* ============================================================
   5) الراوتر
   ============================================================ */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = request.method.toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors(env, request) });
    }
    if (method !== 'GET') {
      return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
    }

    try {
      if (path === '/' || path === '/api/health') {
        return jsonOut(
          {
            ok: true,
            service: 'besoo-orders',
            version: VERSION,
            kv: Boolean(env.ORDERS),
          },
          200,
          cors(env, request)
        );
      }
      if (path === '/api/my-orders') return handleMyOrders(env, request, url);
      if (path === '/api/my-order') return handleMyOrder(env, request, url);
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

export { normalizePhone, publicView, statusOf, orderMatchesRef, tail4 };
