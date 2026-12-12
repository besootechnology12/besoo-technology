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
 *    (تغيير حالة) و /api/admin/delete (حذف من اللوحة) — كلهم
 *    محتاجين هيدر x-admin-key مطابق للسر ADMIN_KEY. مفيش أي كتابة
 *    من غير المفتاح ده.
 *  - الحذف من اللوحة بيخفي الطلب من لوحة الأدمن بس (adminHidden)،
 *    والطلب بيفضل زي ما هو للعميل في «طلباتي». الاسترجاع بنفس
 *    المسار مع { restore: true }.
 *  - العميل يقدر يلغي طلبه بنفسه من «طلباتي»: /api/my-orders/cancel
 *    (POST) برقم المحفظة + رقم الطلب، وبس والطلب لسه «pending» ومش
 *    منتهي. الطلب بيتقفل «cancelled» في السيرفر، ومحدش يقدر يلغي
 *    طلب حد تاني لأن رقم المحفظة لازم يطابق صاحب الطلب.
 *  - رسايل فودافون كاش: /api/sms/ingest (POST، محمي بمفتاح SMS_KEY)
 *    بيستقبل نص الرسالة من تطبيق تحويل SMS، يفكها (مبلغ + محفظة +
 *    رقم مرجعي)، ويطابقها مع طلب «قيد المراجعة» بنفس رقم المحفظة
 *    ونفس المبلغ فيعلّمه مدفوع. كل رسالة بتتخزن خام مع حالتها
 *    (matched / unmatched / duplicate)، والتكرار بيتفلتر برقم
 *    المرجع وببصمة النص. الأدمن يقدر يربط رسالة يدوي.
 *  - حد للمحاولات: 30 طلب في الساعة لكل IP، و60 لكل رقم، وطلبات
 *    نفس الرقم من نفس الـ IP خلال 40 ثانية مش بتتحسب (تحديث تلقائي).
 * ============================================================
 */

const VERSION = '1.7.0';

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
    hidden: Boolean(o.adminHidden),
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

/**
 * إلغاء العميل لطلبه بنفسه.
 * لازم رقم المحفظة اللي على الطلب نفسه — فمفيش عميل يلغي طلب حد تاني.
 * مسموح بس والطلب «pending» ولسه ما انتهاش.
 */
async function handleMyOrderCancel(env, request, url) {
  const h = cors(env, request);

  let body = {};
  const raw = await request.text();
  if (raw) {
    try { body = JSON.parse(raw) || {}; } catch (e) { return jsonOut({ ok: false, error: 'bad_request' }, 400, h); }
  }

  const id = String(body.id || url.searchParams.get('id') || '').trim();
  const phone = digits(body.phone || url.searchParams.get('phone') || '');
  if (!/^[a-z0-9]{8,40}$/.test(id)) return jsonOut({ ok: false, error: 'bad_id' }, 400, h);
  if (!PHONE_RE.test(phone)) return jsonOut({ ok: false, error: 'bad_phone' }, 400, h);

  const now = Date.now();
  const b = bucket(now);
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const okIp = await bump(env, `rl:cancel:ip:${ip}:${b}`, 30);
  const okPhone = okIp ? await bump(env, `rl:cancel:ph:${phone}:${b}`, 15) : false;
  if (!okIp || !okPhone) return jsonOut({ ok: false, error: 'too_many' }, 429, h);

  const orderRaw = await env.ORDERS.get(`order:${id}`);
  if (!orderRaw) return jsonOut({ ok: false, error: 'not_found' }, 404, h);

  let order;
  try { order = JSON.parse(orderRaw); } catch (e) { return jsonOut({ ok: false, error: 'not_found' }, 404, h); }

  /* مش صاحب الطلب: نفس رد «مش موجود» عشان مايتسربش أي معلومة */
  if (digits(order.phone) !== phone) return jsonOut({ ok: false, error: 'not_found' }, 404, h);

  const st = statusOf(order, now);
  if (st !== 'pending') return jsonOut({ ok: false, error: 'not_pending', status: st }, 409, h);

  order.status = 'cancelled';
  order.cancelledAt = now;
  order.cancelledBy = 'customer';
  await env.ORDERS.put(`order:${id}`, JSON.stringify(order));

  return jsonOut({ ok: true, order: publicView(order, now) }, 200, h);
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
  let hidden = 0;
  orders.forEach((o) => {
    if (o.hidden) { hidden += 1; return; }
    if (counts[o.status] == null) counts[o.status] = 0;
    counts[o.status] += 1;
  });

  return jsonOut({ ok: true, count: orders.length - hidden, hidden, counts, orders }, 200, h);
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

/**
 * حذف الطلب من لوحة الأدمن فقط.
 * مبيتمسحش من التخزين: بيتحط عليه علامة adminHidden فيختفي من اللوحة،
 * والعميل بيفضل شايفه في «طلباتي» زي ما هو.
 * { restore: true } بترجّع الطلب للوحة.
 */
async function handleAdminDelete(env, request) {
  const h = cors(env, request);
  if (!(await adminOk(env, request))) return jsonOut({ ok: false, error: 'unauthorized' }, 401, h);

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonOut({ ok: false, error: 'bad_request' }, 400, h);
  }

  const id = String(body.id || '').trim();
  if (!/^[a-z0-9]{8,40}$/.test(id)) return jsonOut({ ok: false, error: 'bad_id' }, 400, h);

  const raw = await env.ORDERS.get(`order:${id}`);
  if (!raw) return jsonOut({ ok: false, error: 'not_found' }, 404, h);

  let order;
  try {
    order = JSON.parse(raw);
  } catch (e) {
    return jsonOut({ ok: false, error: 'not_found' }, 404, h);
  }

  const restore = body.restore === true;
  if (restore) {
    delete order.adminHidden;
    delete order.adminHiddenAt;
  } else {
    order.adminHidden = true;
    order.adminHiddenAt = Date.now();
  }

  await env.ORDERS.put(`order:${id}`, JSON.stringify(order));

  return jsonOut({ ok: true, id, hidden: !restore, order: adminView(order, Date.now()) }, 200, h);
}


/* ============================================================
   5b) إشعارات الموقع (Web Push + VAPID)
   ============================================================ */

const b64uEncode = (buf) => {
  const bytes = new Uint8Array(buf);
  let str = '';
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64uDecode = (s) => {
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
};
const concatBytes = (...arrs) => {
  const len = arrs.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
};
const utf8 = (s) => new TextEncoder().encode(s);

async function hkdf(salt, ikm, info, bits) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const out = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    bits
  );
  return new Uint8Array(out);
}

/** تشفير الرسالة حسب RFC 8291 (aes128gcm) */
async function encryptPush(p256dhB64, authB64, payloadStr) {
  const uaPublic = b64uDecode(p256dhB64);
  const authSecret = b64uDecode(authB64);
  const asKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asKeys.privateKey, 256)
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hkdf(authSecret, ecdh, concatBytes(utf8('WebPush: info'), new Uint8Array([0]), uaPublic, asPublic), 256);
  const cek = await hkdf(salt, prk, concatBytes(utf8('Content-Encoding: aes128gcm'), new Uint8Array([0])), 128);
  const nonce = await hkdf(salt, prk, concatBytes(utf8('Content-Encoding: nonce'), new Uint8Array([0])), 96);
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const plaintext = concatBytes(utf8(payloadStr), new Uint8Array([2]));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext)
  );
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return concatBytes(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

async function vapidHeaders(env, endpoint) {
  const jwk = JSON.parse(String(env.VAPID_PRIVATE_JWK || '{}'));
  const pub = String(env.VAPID_PUBLIC_KEY || '');
  if (!jwk.d || !pub) return null;
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const header = b64uEncode(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64uEncode(
    utf8(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(Date.now() / 1000) + 12 * 3600,
        sub: 'https://besootechnology12.github.io/besoo-technology/',
      })
    )
  );
  const unsigned = header + '.' + claims;
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(unsigned))
  );
  return {
    Authorization: 'vapid t=' + unsigned + '.' + b64uEncode(sig) + ', k=' + pub,
    TTL: '86400',
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    Urgency: 'high',
  };
}

async function sendPush(env, sub, payload) {
  const headers = await vapidHeaders(env, sub.endpoint);
  if (!headers) return { ok: false, error: 'no_vapid' };
  let body;
  try {
    body = await encryptPush(sub.keys.p256dh, sub.keys.auth, JSON.stringify(payload));
  } catch (e) {
    return { ok: false, error: 'encrypt' };
  }
  const res = await fetch(sub.endpoint, { method: 'POST', headers, body });
  return { ok: res.ok, status: res.status };
}

async function listSubs(env) {
  const out = [];
  let cursor = null;
  do {
    const page = await env.ORDERS.list({ prefix: 'push:sub:', limit: 200, cursor });
    for (const k of page.keys) {
      const raw = await env.ORDERS.get(k.name);
      if (!raw) continue;
      try {
        out.push({ key: k.name, ...JSON.parse(raw) });
      } catch (e) {}
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return out;
}

async function broadcast(env, payload) {
  const subs = await listSubs(env);
  let sent = 0;
  for (const s of subs) {
    const r = await sendPush(env, s, payload);
    if (r.ok) sent++;
    else if (r.status === 404 || r.status === 410) await env.ORDERS.delete(s.key);
  }
  return { total: subs.length, sent };
}

async function handlePushSubscribe(env, request) {
  const h = cors(env, request);
  if (!(await adminOk(env, request))) return jsonOut({ ok: false, error: 'unauthorized' }, 401, h);
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonOut({ ok: false, error: 'bad_request' }, 400, h);
  }
  const sub = body && body.subscription ? body.subscription : body;
  const endpoint = String((sub && sub.endpoint) || '');
  const p256dh = String((sub && sub.keys && sub.keys.p256dh) || '');
  const auth = String((sub && sub.keys && sub.keys.auth) || '');
  if (!/^https:\/\//.test(endpoint) || !p256dh || !auth) {
    return jsonOut({ ok: false, error: 'bad_subscription' }, 400, h);
  }
  const id = b64uEncode(utf8(endpoint)).slice(-80);
  await env.ORDERS.put(
    'push:sub:' + id,
    JSON.stringify({ endpoint, keys: { p256dh, auth }, at: Date.now() })
  );
  const subs = await listSubs(env);
  return jsonOut({ ok: true, count: subs.length }, 200, h);
}

async function handlePushStatus(env, request) {
  const h = cors(env, request);
  if (!(await adminOk(env, request))) return jsonOut({ ok: false, error: 'unauthorized' }, 401, h);
  const subs = await listSubs(env);
  const vapid = Boolean(env.VAPID_PRIVATE_JWK && env.VAPID_PUBLIC_KEY);
  return jsonOut({ ok: true, count: subs.length, vapid }, 200, h);
}

async function handlePushTest(env, request) {
  const h = cors(env, request);
  if (!(await adminOk(env, request))) return jsonOut({ ok: false, error: 'unauthorized' }, 401, h);
  const r = await broadcast(env, {
    title: 'إشعار تجريبي',
    body: 'الإشعارات شغالة على الجهاز ده.',
    url: '/besoo-technology/admin.html',
    tag: 'besoo-test',
  });
  return jsonOut({ ok: true, ...r }, 200, h);
}

/** كل دقيقة: أي طلب جديد يوصل إشعار */
async function pushNewOrders(env, now) {
  const lastRaw = await env.ORDERS.get('push:last');
  const last = Number(lastRaw || 0);
  if (!last) {
    await env.ORDERS.put('push:last', String(now));
    return { skipped: true };
  }
  const fresh = await scanOrders(env, (o) => o && Number(o.createdAt) > last, now, {
    maxScan: 2000,
    maxResults: 10,
    map: (o) => ({ id: o.id, name: o.name || '', amount: o.amountCents / 100, createdAt: o.createdAt }),
  });
  if (!fresh.length) return { sent: 0 };
  let newest = last;
  for (const o of fresh) {
    if (o.createdAt > newest) newest = o.createdAt;
    await broadcast(env, {
      title: 'طلب جديد',
      body: (o.name || 'طلب') + ' — ' + Number(o.amount).toLocaleString('en-US', { minimumFractionDigits: 2 }) + ' ج.م',
      url: '/besoo-technology/admin.html',
      tag: 'order-' + o.id,
    });
  }
  await env.ORDERS.put('push:last', String(newest));
  return { sent: fresh.length };
}

/* ============================================================
   5c) رسايل فودافون كاش (SMS Forwarder)
   ============================================================ */

const SMS_RAW_MAX = 2000;
const SMS_LIST_MAX = 200;
const SMS_KEY_MAX = 200;

const normalizeDigits = (s) =>
  String(s == null ? '' : s)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.')
    .replace(/\u066C/g, ',');

const WALLET_RE = /0(?:10|11|12|15)[0-9]{8}/g;

/**
 * فك رسالة فودافون كاش (عربي أو إنجليزي).
 * بيرجع { amount, amountCents, wallets, ref }.
 * المبلغ من كلمة «مبلغ/amount» أو من رقم قبل «جنيه/ج.م/EGP/LE».
 * المحافظ: كل رقم مصري 11 رقم موجود في الرسالة.
 * المرجع: بعد «رقم/كود العملية» أو «Transaction ID/Ref»، وإلا أطول
 * رقم مش محفظة ومش المبلغ.
 */
function parseVodafoneCash(input) {
  const text = normalizeDigits(String(input == null ? '' : input)).replace(/\s+/g, ' ');
  const wallets = [];
  let m;
  WALLET_RE.lastIndex = 0;
  while ((m = WALLET_RE.exec(text))) {
    if (wallets.indexOf(m[0]) === -1) wallets.push(m[0]);
  }

  let amount = null;
  const amountPatterns = [
    /(?:مبلغ|بمبلغ|بقيمة|قيمة|amount|value|sum)\s*[:\-]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
    /([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:جنيه|ج\.?\s*م|egp|le\b|l\.e)/i,
    /(?:egp|le\b|l\.e|جنيه|ج\.?\s*م)\s*[:\-]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  ];
  for (const re of amountPatterns) {
    const mm = text.match(re);
    if (!mm) continue;
    const v = Number(String(mm[1]).replace(/,/g, ''));
    if (isFinite(v) && v > 0) { amount = v; break; }
  }

  let ref = null;
  const refRe =
    /(?:رقم\s*العملية|كود\s*العملية|رقم\s*المرجع|المرجع|transaction\s*(?:id|no\.?|number)?|trx\s*(?:id|no\.?)?|ref(?:erence)?(?:\s*(?:no\.?|number))?)\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\-]{3,31})/i;
  const rm = text.match(refRe);
  if (rm) ref = rm[1];
  if (!ref) {
    const nums = text.match(/[0-9]{6,32}/g) || [];
    for (const n of nums) {
      if (wallets.indexOf(n) !== -1) continue;
      if (amount != null && Number(n) === Math.round(amount)) continue;
      ref = n;
      break;
    }
  }

  return { amount, amountCents: amount == null ? null : Math.round(amount * 100), wallets, ref };
}

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function keyOk(given, want) {
  if (!given || !want || given.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= given.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

function toMs(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'number' && isFinite(v)) return v < 1e12 ? Math.round(v * 1000) : Math.round(v);
  const n = Number(v);
  if (isFinite(n) && n > 0) return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
  const d = Date.parse(String(v));
  return isFinite(d) ? d : 0;
}

async function getPayTo(env) {
  const v = await env.ORDERS.get('config:payTo');
  const d = digits(v || '');
  return phoneOk(d) ? d : '';
}

/** كل الطلبات الخام (مش الـ views) — للمطابقة */
async function scanRawOrders(env, max = MAX_SCAN) {
  const out = [];
  let cursor = null;
  let scanned = 0;
  do {
    const page = await env.ORDERS.list({ prefix: 'order:', limit: SCAN_PAGE, cursor });
    for (const k of page.keys) {
      if (scanned >= max) break;
      scanned += 1;
      const raw = await env.ORDERS.get(k.name);
      if (!raw) continue;
      try { out.push(JSON.parse(raw)); } catch (e) {}
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor && scanned < max);
  return out;
}

/**
 * المطابقة: طلب «pending» لسه ما انتهاش، بنفس رقم محفظة العميل ونفس
 * المبلغ بالقرش. المطابقة برقم المحفظة أولًا، والمبلغ شرط إضافي —
 * مش بالمبلغ لوحده عشان مايحصلش خلط بين طلبين بنفس السعر.
 * لو فيه أكتر من طلب مطابق: الأقدم الأول.
 */
async function findPendingMatch(env, parsed, payTo) {
  if (!parsed.amountCents) return null;
  const candidates = parsed.wallets.filter((w) => !payTo || w !== payTo);
  const wallets = candidates.length ? candidates : parsed.wallets;
  if (!wallets.length) return null;

  const now = Date.now();
  const orders = await scanRawOrders(env);
  const hits = orders.filter(
    (o) =>
      o &&
      o.status === 'pending' &&
      !(now > o.expiresAt) &&
      wallets.indexOf(digits(o.phone)) !== -1 &&
      Number(o.amountCents) === parsed.amountCents
  );
  if (!hits.length) return null;
  hits.sort((a, b) => a.createdAt - b.createdAt);
  return hits[0];
}

function markPaid(order, now, ref, smsId) {
  order.status = 'paid';
  if (!order.paidAt) order.paidAt = now;
  if (ref) order.paymentRef = String(ref);
  order.paidBySms = smsId;
  order.paidAt = order.paidAt || now;
  return order;
}

async function handleSmsIngest(env, request, url) {
  const h = cors(env, request);
  const want = String(env.SMS_KEY || '');
  if (!want) return jsonOut({ ok: false, error: 'sms_disabled' }, 503, h);
  const given = String(request.headers.get('x-sms-key') || url.searchParams.get('key') || '');
  if (!keyOk(given, want)) return jsonOut({ ok: false, error: 'unauthorized' }, 401, h);

  const raw = await request.text();
  if (raw.length > 8192) return jsonOut({ ok: false, error: 'too_large' }, 413, h);

  let body = {};
  const ctype = String(request.headers.get('content-type') || '');
  if (ctype.indexOf('application/json') !== -1) {
    try { body = JSON.parse(raw || '{}') || {}; } catch (e) { return jsonOut({ ok: false, error: 'bad_json' }, 400, h); }
  } else if (ctype.indexOf('application/x-www-form-urlencoded') !== -1) {
    const sp = new URLSearchParams(raw);
    body = { text: sp.get('text') || sp.get('message') || sp.get('body') || '', from: sp.get('from') || sp.get('sender') || '', receivedAt: sp.get('receivedAt') || sp.get('ts') || '' };
  } else {
    body = { text: raw };
  }

  const text = String(body.text || body.message || body.body || body.msg || '').trim().slice(0, SMS_RAW_MAX);
  if (!text) return jsonOut({ ok: false, error: 'empty' }, 400, h);

  const from = digits(body.from || body.sender || url.searchParams.get('from') || '').slice(0, 20);
  const now = Date.now();
  const receivedAt = toMs(body.receivedAt || body.ts || body.time) || now;
  const parsed = parseVodafoneCash(text);
  const hash = await sha256Hex(from + '|' + text);

  const smsId = `sms-${String(receivedAt).padStart(15, '0')}-${(await sha256Hex(text + from)).slice(0, 6)}`;

  /* تكرار: نفس النص، أو نفس رقم العملية */
  let dupOf = await env.ORDERS.get('smshash:' + hash);
  if (!dupOf && parsed.ref) dupOf = await env.ORDERS.get('smsref:' + parsed.ref);
  if (!dupOf && parsed.ref) {
    const legacy = await env.ORDERS.get('ref:' + parsed.ref);
    if (legacy && /^[a-z0-9]{8,40}$/.test(legacy)) dupOf = legacy;
  }

  const record = {
    id: smsId,
    raw: text,
    from,
    receivedAt,
    gotAt: now,
    parsed,
    status: 'unmatched',
    orderId: null,
    matchMode: null,
    matchedAt: null,
    dupOf: dupOf || null,
  };

  if (dupOf) {
    record.status = 'duplicate';
    await env.ORDERS.put('sms:' + smsId, JSON.stringify(record));
    return jsonOut({ ok: true, id: smsId, status: 'duplicate', duplicate: true, dupOf }, 200, h);
  }

  const payTo = await getPayTo(env);
  const order = await findPendingMatch(env, parsed, payTo);
  if (order) {
    markPaid(order, now, parsed.ref, smsId);
    await env.ORDERS.put('order:' + order.id, JSON.stringify(order));
    record.status = 'matched';
    record.orderId = order.id;
    record.matchMode = 'auto';
    record.matchedAt = now;
  }

  await env.ORDERS.put('sms:' + smsId, JSON.stringify(record));
  await env.ORDERS.put('smshash:' + hash, smsId);
  if (parsed.ref) {
    await env.ORDERS.put('smsref:' + parsed.ref, smsId);
    await env.ORDERS.put('ref:' + parsed.ref, record.orderId || 'unmatched', { expirationTtl: 180 * 86400 });
  }

  return jsonOut(
    {
      ok: true,
      id: smsId,
      status: record.status,
      orderId: record.orderId,
      amount: parsed.amount,
      wallet: parsed.wallets.filter((w) => !payTo || w !== payTo)[0] || parsed.wallets[0] || null,
      ref: parsed.ref,
    },
    200,
    h
  );
}

async function listSms(env, limit) {
  const keys = [];
  let cursor = null;
  do {
    const page = await env.ORDERS.list({ prefix: 'sms:', limit: SCAN_PAGE, cursor });
    for (const k of page.keys) keys.push(k.name);
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor && keys.length < 5000);
  keys.sort().reverse();
  const slice = keys.slice(0, limit);
  const out = [];
  for (const name of slice) {
    const raw = await env.ORDERS.get(name);
    if (!raw) continue;
    try { out.push(JSON.parse(raw)); } catch (e) {}
  }
  out.sort((a, b) => b.receivedAt - a.receivedAt);
  return out;
}

/**
 * سجل الرسايل اللي سيرفر الدفع (besoo-payments) بيكتبه تحت smslog:.
 * بنعرضه في نفس القسم عشان أي رسالة وصلت من أي مسار تبان في مكان واحد.
 */
async function listLegacySms(env, limit) {
  const keys = [];
  let cursor = null;
  do {
    const page = await env.ORDERS.list({ prefix: 'smslog:', limit: SCAN_PAGE, cursor });
    for (const k of page.keys) keys.push(k.name);
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor && keys.length < 5000);
  keys.sort().reverse();
  const out = [];
  for (const name of keys.slice(0, limit)) {
    const raw = await env.ORDERS.get(name);
    if (!raw) continue;
    let e;
    try { e = JSON.parse(raw); } catch (err) { continue; }
    const p = e.parsed || {};
    const status =
      e.verdict === 'paid' || e.verdict === 'paid_manual' ? 'matched'
        : e.verdict === 'duplicate_reference' ? 'duplicate'
          : 'unmatched';
    let text = String(e.content || '');
    if (!text && e.orderId) {
      const oRaw = await env.ORDERS.get('order:' + e.orderId);
      if (oRaw) {
        try { text = String(((JSON.parse(oRaw) || {}).sms || {}).raw || ''); } catch (err) {}
      }
    }
    out.push({
      id: name,
      raw: text,
      from: e.from || '',
      receivedAt: e.at || 0,
      gotAt: e.at || 0,
      parsed: {
        amount: p.amountCents != null ? p.amountCents / 100 : null,
        wallets: p.senderPhone ? [p.senderPhone] : [],
        ref: p.reference || null,
      },
      status,
      orderId: e.orderId || null,
      matchMode: e.verdict === 'paid_manual' ? 'manual' : status === 'matched' ? 'auto' : null,
      matchedAt: e.at || 0,
      verdict: e.verdict || '',
      source: 'payments',
    });
  }
  return out;
}

async function handleAdminSms(env, request) {
  const h = cors(env, request);
  if (!(await adminOk(env, request))) return jsonOut({ ok: false, error: 'unauthorized' }, 401, h);
  const mine = await listSms(env, SMS_LIST_MAX);
  const legacy = await listLegacySms(env, SMS_LIST_MAX);
  const messages = mine.concat(legacy).sort((a, b) => b.receivedAt - a.receivedAt).slice(0, SMS_LIST_MAX);
  const counts = { matched: 0, unmatched: 0, duplicate: 0 };
  messages.forEach((m) => { counts[m.status] = (counts[m.status] || 0) + 1; });
  const payTo = await getPayTo(env);
  return jsonOut({ ok: true, count: messages.length, counts, payTo: payTo || null, messages }, 200, h);
}

async function handleAdminSmsLink(env, request) {
  const h = cors(env, request);
  if (!(await adminOk(env, request))) return jsonOut({ ok: false, error: 'unauthorized' }, 401, h);

  let body;
  try { body = await request.json(); } catch (e) { return jsonOut({ ok: false, error: 'bad_request' }, 400, h); }

  const smsId = String(body.smsId || '').trim();
  const orderId = String(body.orderId || '').trim();
  if (!/^[a-z0-9:\-]{6,90}$/.test(smsId)) return jsonOut({ ok: false, error: 'bad_sms_id' }, 400, h);
  if (!/^[a-z0-9]{8,40}$/.test(orderId)) return jsonOut({ ok: false, error: 'bad_id' }, 400, h);

  const isLegacy = smsId.indexOf('smslog:') === 0;
  const smsKey = isLegacy ? smsId : 'sms:' + smsId;
  const smsRaw = await env.ORDERS.get(smsKey);
  if (!smsRaw) return jsonOut({ ok: false, error: 'sms_not_found' }, 404, h);
  const orderRaw = await env.ORDERS.get('order:' + orderId);
  if (!orderRaw) return jsonOut({ ok: false, error: 'not_found' }, 404, h);

  let sms;
  let order;
  try { sms = JSON.parse(smsRaw); order = JSON.parse(orderRaw); } catch (e) { return jsonOut({ ok: false, error: 'not_found' }, 404, h); }

  const now = Date.now();
  const ref = (sms.parsed && sms.parsed.ref) || (isLegacy ? null : null);
  markPaid(order, now, ref, smsId);
  await env.ORDERS.put('order:' + order.id, JSON.stringify(order));
  if (ref) await env.ORDERS.put('ref:' + ref, order.id, { expirationTtl: 180 * 86400 });

  if (isLegacy) {
    sms.verdict = 'paid_manual';
    sms.orderId = order.id;
    sms.at = sms.at || now;
    await env.ORDERS.put(smsKey, JSON.stringify(sms), { expirationTtl: 30 * 86400 });
  } else {
    sms.status = 'matched';
    sms.orderId = order.id;
    sms.matchMode = 'manual';
    sms.matchedAt = now;
    await env.ORDERS.put(smsKey, JSON.stringify(sms));
  }

  return jsonOut({ ok: true, message: sms, order: adminView(order, now) }, 200, h);
}

async function handlePublicConfig(env, request) {
  const h = cors(env, request);
  const payTo = await getPayTo(env);
  return jsonOut({ ok: true, payTo: payTo || null }, 200, h);
}

async function handleAdminConfig(env, request) {
  const h = cors(env, request);
  if (!(await adminOk(env, request))) return jsonOut({ ok: false, error: 'unauthorized' }, 401, h);

  if (request.method.toUpperCase() === 'GET') {
    return jsonOut({ ok: true, payTo: (await getPayTo(env)) || null }, 200, h);
  }

  let body;
  try { body = await request.json(); } catch (e) { return jsonOut({ ok: false, error: 'bad_request' }, 400, h); }

  const value = digits(body.payTo || '');
  if (!value) {
    await env.ORDERS.delete('config:payTo');
    return jsonOut({ ok: true, payTo: null }, 200, h);
  }
  if (!phoneOk(value)) return jsonOut({ ok: false, error: 'bad_phone' }, 400, h);

  await env.ORDERS.put('config:payTo', value);
  return jsonOut({ ok: true, payTo: value }, 200, h);
}

/* ============================================================
   6) الراوتر
   ============================================================ */

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(pushNewOrders(env, Date.now()));
  },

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
            push: Boolean(env.VAPID_PRIVATE_JWK && env.VAPID_PUBLIC_KEY),
            sms: Boolean(env.SMS_KEY),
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
      if (path === '/api/my-orders/cancel') {
        if (method !== 'POST') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handleMyOrderCancel(env, request, url);
      }
      if (path === '/api/sms/ingest') {
        if (method !== 'POST') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handleSmsIngest(env, request, url);
      }
      if (path === '/api/config') {
        if (method !== 'GET') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handlePublicConfig(env, request);
      }
      if (path === '/api/admin/config') {
        if (method !== 'GET' && method !== 'POST') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handleAdminConfig(env, request);
      }
      if (path === '/api/admin/sms') {
        if (method !== 'GET') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handleAdminSms(env, request);
      }
      if (path === '/api/admin/sms/link') {
        if (method !== 'POST') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handleAdminSmsLink(env, request);
      }
      if (path === '/api/admin/delete') {
        if (method !== 'POST') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handleAdminDelete(env, request);
      }
      if (path === '/api/push/subscribe') {
        if (method !== 'POST') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handlePushSubscribe(env, request);
      }
      if (path === '/api/push/status') {
        if (method !== 'GET') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handlePushStatus(env, request);
      }
      if (path === '/api/push/test') {
        if (method !== 'POST') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handlePushTest(env, request);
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

export { phoneOk, publicView, adminView, statusOf, targetOf, parseVodafoneCash };
