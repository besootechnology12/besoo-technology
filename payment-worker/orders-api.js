/**
 * ============================================================
 *  بيسو تكنولوجي — سيرفر استرجاع الطلبات (Cloudflare Worker مستقل)
 *  ------------------------------------------------------------
 *  الغرض: العميل يعرض طلباته من أي جهاز برقم المحفظة الذي استخدمه
 *  في الطلب. مفيش تتبع بكود طلب، ومفيش عامل تحقق تاني.
 *
 *  - قراءة فقط: بيقرأ من نفس مخزن الطلبات (KV binding اسمه ORDERS)
 *    اللي بيستخدمه worker الدفع. مفيش أي كتابة في الطلبات.
 *  - التحقق: رقم محفظة مصري صحيح بس (11 رقم يبدأ بـ 010/011/012/015).
 *    أي رقم تاني بيترفض بـ 400 من غير أي بحث في المخزن.
 *  - الرد فيه اسم الخدمة والمبلغ والتاريخ والحالة، وكود الطلب اللي
 *    بيستخدمه زرار «التفاصيل» بس. مفيش آيدي لاعب، ومفيش رقم محفظة،
 *    ومفيش أي بيانات تخص عميل تاني.
 *  - حد للمحاولات: 30 في الساعة لكل IP، و60 في الساعة لكل رقم.
 * ============================================================
 */

const VERSION = '1.2.0';

const RL_WINDOW_MIN = 60;      // نافذة حد المحاولات (دقيقة)
const RL_MAX_PER_IP = 30;      // أقصى محاولات من نفس الـ IP في النافذة
const RL_MAX_PER_PHONE = 60;   // أقصى محاولات لنفس الرقم في النافذة (كل فتح للصفحة محاولة)
const MAX_SCAN = 3000;         // أقصى عدد طلبات يتم فحصها في المرة
const SCAN_PAGE = 1000;        // حجم صفحة KV list
const MAX_RESULTS = 50;        // أقصى عدد طلبات في الرد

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

/** رقم المحفظة لازم 11 رقم بالضبط ويبدأ بـ 010 أو 011 أو 012 أو 015 */
const PHONE_RE = /^01[0125][0-9]{8}$/;
const phoneOk = (v) => PHONE_RE.test(digits(v));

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
      if (found.length >= MAX_RESULTS) break;
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor && scanned < MAX_SCAN && found.length < MAX_RESULTS);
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

/* ============================================================
   4) المسارات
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

  const okIp = await bump(env, `rl:ip:${ip}:${b}`, RL_MAX_PER_IP);
  const okPhone = okIp ? await bump(env, `rl:ph:${phone}:${b}`, RL_MAX_PER_PHONE) : false;
  if (!okIp || !okPhone) {
    return jsonOut({ ok: false, error: 'too_many' }, 429, h);
  }

  const orders = await scanOrders(env, (o) => o && o.phone === phone, now);

  return jsonOut({ ok: true, count: orders.length, orders }, 200, h);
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

export { phoneOk, publicView, statusOf };
