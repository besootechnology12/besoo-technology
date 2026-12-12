/**
 * ============================================================
 *  بيسو تكنولوجي — سيرفر تأكيد الدفع (Cloudflare Worker)
 *  ------------------------------------------------------------
 *  بيستقبل رسالة فودافون كاش من تطبيق 短信转发器 (SmsForwarder)،
 *  يتأكد إنها رسالة استلام حقيقية، يطابقها مع طلب مستني الدفع،
 *  ويعلّم الطلب مدفوع + يبعت إشعار تليجرام.
 *
 *  مفيش أي سر في كود الموقع العام. كل الأسرار هنا في متغيرات
 *  الـ Worker (Settings → Variables and Secrets).
 * ============================================================
 */

/* ملاحظة: النسخة المنشورة فعلاً على Cloudflare أحدث من الملف ده (v1.6.1).
   متعملش نشر من الملف ده قبل ما تتأكد إنه محدَّث، وإلا هترجع ميزات ناقصة. */
const VERSION = '1.0.0';

const ORDER_TTL_MINUTES = 60;          // مدة صلاحية الطلب قبل الدفع
const REF_TTL_DAYS = 180;              // مدة الاحتفاظ برقم العملية لمنع تكراره
const SMSLOG_TTL_DAYS = 30;            // مدة الاحتفاظ بسجل الرسائل
const SIGN_WINDOW_MS = 15 * 60 * 1000; // أقصى فرق مسموح بين وقت الرسالة والسيرفر
const MAX_PENDING = 800;               // حد أمان لعدد الطلبات المستنية

/* ============================================================
   1) أدوات عامة
   ============================================================ */

const enc = new TextEncoder();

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
  if (allowed.length === 0) {
    allowOrigin = origin || '*';
  } else if (origin && allowed.includes(origin)) {
    allowOrigin = origin;
  } else if (allowed.includes('*')) {
    allowOrigin = '*';
  }
  return {
    'access-control-allow-origin': allowOrigin || allowed[0] || '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-admin-key, authorization',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}

/** مقارنة ثابتة الزمن (تمنع تسريب السر بالحرف) */
function safeEqual(a, b) {
  const x = String(a || '');
  const y = String(b || '');
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

function b64encode(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s);
}

async function hmacB64(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return b64encode(sig);
}

async function sha256Hex(text) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomId(len = 20) {
  const bytes = new Uint8Array(len / 2);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function nowMs() {
  return Date.now();
}

function money(cents) {
  return (Number(cents) / 100).toFixed(2);
}

function egpDate(ms) {
  // توقيت القاهرة
  return new Date(ms).toLocaleString('ar-EG', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/* ============================================================
   2) الباقات (من إعدادات الـ Worker — مش من الموقع العام)
   ============================================================ */

/* الأسماء المعروضة للعميل — «باقة» اتغيّرت لـ«خدمة» في الموقع، فبنوحّدها هنا كمان */
const PACK_NAME_MAP = {
  'باقة البداية': 'خدمة البداية',
  'باقة صغيرة': 'خدمة صغيرة',
  'باقة شائعة': 'خدمة شائعة',
  'باقة متوسطة': 'خدمة متوسطة',
  'باقة كبيرة': 'خدمة كبيرة',
  'أكبر باقة': 'أكبر خدمة',
};

function packName(name) {
  const n = String(name || '').trim();
  return PACK_NAME_MAP[n] || n;
}

function loadPacks(env) {
  let raw = env.PACKS_JSON;
  if (!raw) return [];
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(arr)) return [];
    return arr
      .map((p) => ({
        uc: Number(p.uc),
        name: packName(p.name),
        priceCents: Math.round(Number(p.price) * 100),
      }))
      .filter((p) => Number.isFinite(p.uc) && Number.isFinite(p.priceCents) && p.priceCents > 0);
  } catch (e) {
    return [];
  }
}

function findPack(env, uc) {
  return loadPacks(env).find((p) => String(p.uc) === String(uc)) || null;
}

/* ============================================================
   3) قراءة رسالة فودافون كاش
   ============================================================ */

const AR_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;

function normalizeAr(input) {
  let s = String(input == null ? '' : input);
  s = s.replace(AR_DIGITS, (d) => {
    const code = d.charCodeAt(0);
    if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
    return String(code - 0x06f0);
  });
  s = s.replace(/[\u064B-\u0652\u0670\u0640]/g, ''); // تشكيل + تطويل
  s = s.replace(/[إأآٱ]/g, 'ا');
  s = s.replace(/ى/g, 'ي');
  s = s.replace(/ة/g, 'ه');
  s = s.replace(/\u060C/g, ' '); // الفاصلة العربية
  s = s.replace(/[ \t\u00A0]+/g, ' ');
  return s;
}

const RECEIVE_WORDS = [
  'استلام',
  'استلمت',
  'اضافه مبلغ',
  'ايداع',
  'وصلك',
  'تم اضافة',
  'received',
  'credited',
  'cash-in',
];

const OUTGOING_WORDS = [
  'تم تحويل',
  'تم ارسال',
  'ارسلت',
  'تم سحب',
  'تم دفع',
  'تم خصم',
  'تم شراء',
  'you sent',
  'you paid',
  'transferred to',
  'sent to',
];

function toCents(numStr) {
  const clean = String(numStr).replace(/,/g, '');
  const v = Number(clean);
  if (!Number.isFinite(v)) return null;
  return Math.round(v * 100);
}

function firstMatch(text, patterns) {
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return m;
  }
  return null;
}

/**
 * بيرجع {ok:true, amountCents, senderPhone, senderName, reference, balanceCents, txDate}
 * أو {ok:false, reason}
 */
function parseVodafoneCashSms(body) {
  const text = normalizeAr(body);
  const lower = text.toLowerCase();

  const hasReceive = RECEIVE_WORDS.some((w) => lower.includes(w));
  const hasOutgoing = OUTGOING_WORDS.some((w) => lower.includes(w));
  if (hasOutgoing) return { ok: false, reason: 'outgoing_transfer' };
  if (!hasReceive) return { ok: false, reason: 'not_incoming' };

  const amountMatch = firstMatch(text, [
    /مبلغ\s*([0-9][0-9.,]*)\s*(?:جنيه|ج\.?\s?م|جم|egp|le)\b/i,
    /مبلغ\s*([0-9][0-9.,]*)(?=\s|$)/i,
    /([0-9][0-9.,]*)\s*(?:جنيه|ج\.?\s?م|جم|egp|le)\b/i,
    /(?:amount|مبلغ)\s*[:：]?\s*([0-9][0-9.,]*)/i,
  ]);
  if (!amountMatch) return { ok: false, reason: 'no_amount' };
  const amountCents = toCents(amountMatch[1]);
  if (!amountCents || amountCents <= 0) return { ok: false, reason: 'bad_amount' };

  const refMatch = firstMatch(text, [
    /رقم\s*(?:العمليه|المعامله|المرجع|التحويل)\s*[:：]?\s*([0-9]{6,})/i,
    /(?:transaction|trx|ref)\s*(?:id|no|number)?\s*[:：#]?\s*([0-9]{6,})/i,
  ]);

  const bodyForSender = refMatch ? text.replace(refMatch[1], ' ') : text;

  const senderMatch = firstMatch(bodyForSender, [
    /من\s*(?:رقم|الرقم)?\s*(?:حساب|محفظه|محفظ)?\s*((?:\+?2|002)?0?1[0-9]{9})/i,
    /from\s*(?:number|wallet)?\s*[:：]?\s*((?:\+?2|002)?0?1[0-9]{9})/i,
  ]);
  if (!senderMatch) return { ok: false, reason: 'no_sender' };
  const senderPhone = normalizeEgPhone(senderMatch[1]);
  if (!senderPhone) return { ok: false, reason: 'bad_sender' };

  const nameMatch = firstMatch(text, [
    /المسجل\s*(?:باسم|بإسم)\s*([^\n.]{2,80}?)(?=\s*(?:علي|على|رقم|رصيد|تاريخ|$|\n))/i,
    /باسم\s*([^\n.]{2,80}?)(?=\s*(?:علي|على|رقم|رصيد|تاريخ|بنجاح|$|\n))/i,
    /name\s*[:：]\s*([^\n.]{2,80})/i,
  ]);

  const balanceMatch = firstMatch(text, [
    /رصيد[^0-9]{0,40}?([0-9][0-9.,]*)\s*(?:جنيه|ج\.?\s?م|جم|egp|le)/i,
    /balance[^0-9]{0,40}?([0-9][0-9.,]*)/i,
  ]);

  const dateMatch = firstMatch(text, [
    /تاريخ\s*(?:العمليه|المعامله)\s*[:：]?\s*([0-9]{1,2}:[0-9]{2}\s+[0-9]{1,2}[-/][0-9]{1,2}[-/][0-9]{2,4})/i,
    /date\s*[:：]?\s*([0-9]{1,2}[-/][0-9]{1,2}[-/][0-9]{2,4}[ T][0-9]{1,2}:[0-9]{2})/i,
  ]);

  return {
    ok: true,
    amountCents,
    senderPhone,
    senderName: nameMatch ? nameMatch[1].trim().slice(0, 80) : null,
    reference: refMatch ? refMatch[1] : null,
    balanceCents: balanceMatch ? toCents(balanceMatch[1]) : null,
    txDate: dateMatch ? dateMatch[1] : null,
  };
}

function normalizeEgPhone(raw) {
  let s = String(raw || '').replace(/[^0-9]/g, '');
  if (s.startsWith('0020')) s = s.slice(4);
  else if (s.startsWith('20') && s.length === 12) s = s.slice(2);
  if (s.startsWith('0')) s = s.slice(1);
  if (!/^1[0125][0-9]{8}$/.test(s)) return null;
  return '0' + s;
}

/* ============================================================
   4) تخزين الطلبات (KV)
   ============================================================ */

async function putOrder(env, order) {
  await env.ORDERS.put(`order:${order.id}`, JSON.stringify(order));
}

async function getOrder(env, id) {
  const raw = await env.ORDERS.get(`order:${id}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function pendingKey(order) {
  return `p:${order.amountCents}:${order.createdAt}:${order.id}`;
}

async function indexPending(env, order) {
  await env.ORDERS.put(pendingKey(order), '1');
}

async function unindexPending(env, order) {
  try {
    await env.ORDERS.delete(pendingKey(order));
  } catch (e) {
    /* مش مشكلة */
  }
}

async function unindexPhone(env, order) {
  try {
    await env.ORDERS.delete(`ph:${order.phone}:${order.createdAt}:${order.id}`);
  } catch (e) {
    /* مش مشكلة */
  }
}

async function pendingByAmount(env, amountCents) {
  const list = await env.ORDERS.list({ prefix: `p:${amountCents}:`, limit: 100 });
  const orders = [];
  for (const k of list.keys) {
    const id = k.name.split(':').pop();
    const o = await getOrder(env, id);
    if (o && o.status === 'pending') orders.push(o);
  }
  orders.sort((a, b) => a.createdAt - b.createdAt);
  return orders;
}

async function countPending(env) {
  const list = await env.ORDERS.list({ prefix: 'p:', limit: 1000 });
  return list.keys.length;
}

async function logSms(env, entry) {
  try {
    const key = `smslog:${String(1e15 - nowMs())}:${randomId(4)}`;
    await env.ORDERS.put(key, JSON.stringify({ ...entry, at: nowMs() }), {
      expirationTtl: SMSLOG_TTL_DAYS * 86400,
    });
  } catch (e) {
    /* السجل مش حرج */
  }
}

async function recentSmsLog(env, limit = 30) {
  const list = await env.ORDERS.list({ prefix: 'smslog:', limit: 100 });
  const out = [];
  for (const k of list.keys.slice(0, limit)) {
    const raw = await env.ORDERS.get(k.name);
    if (raw) {
      try {
        out.push(JSON.parse(raw));
      } catch (e) {}
    }
  }
  return out;
}

/* ============================================================
   5) تليجرام
   ============================================================ */

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function notify(env, text) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chat = env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return { ok: false, skipped: true };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chat,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });
    return { ok: res.ok, status: res.status };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

/* ============================================================
   6) المصادقة
   ============================================================ */

/** توقيع تطبيق SmsForwarder: base64(HMAC_SHA256(key=secret, msg=timestamp + "\n" + secret)) */
async function verifyForwarder(env, url, fields, request) {
  const secret = env.FORWARDER_SECRET;
  if (!secret) return { ok: false, reason: 'no_secret_configured' };

  const ts = String(fields.timestamp || '').trim();
  const sign = String(fields.sign || '').trim();

  if (ts && sign) {
    const tsNum = Number(ts);
    if (Number.isFinite(tsNum)) {
      const age = Math.abs(nowMs() - (tsNum > 1e12 ? tsNum : tsNum * 1000));
      if (age <= SIGN_WINDOW_MS) {
        const expected = await hmacB64(secret, `${ts}\n${secret}`);
        let got = sign;
        try {
          got = decodeURIComponent(sign);
        } catch (e) {}
        if (safeEqual(got, expected) || safeEqual(got.replace(/=+$/, ''), expected.replace(/=+$/, ''))) {
          return { ok: true, via: 'sign' };
        }
        return { ok: false, reason: 'bad_sign' };
      }
      return { ok: false, reason: 'stale_timestamp' };
    }
  }

  // بديل: توكن في مسار الرابط /api/sms/<secret>
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length >= 3 && parts[0] === 'api' && parts[1] === 'sms') {
    const token = parts.slice(2).join('/');
    if (safeEqual(token, secret)) return { ok: true, via: 'path_token' };
  }

  // بديل تاني: هيدر
  const auth = request.headers.get('authorization') || '';
  const xauth = request.headers.get('x-auth') || '';
  if (safeEqual(auth.replace(/^Bearer\s+/i, ''), secret) || safeEqual(xauth, secret)) {
    return { ok: true, via: 'header' };
  }

  return { ok: false, reason: 'missing_signature' };
}

async function isAdmin(env, request) {
  const key = env.ADMIN_KEY;
  if (!key) return false;
  const given =
    request.headers.get('x-admin-key') ||
    (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return safeEqual(given, key);
}

/* ============================================================
   7) المسارات
   ============================================================ */

async function handlePacks(env, request) {
  const packs = loadPacks(env);
  const payTo = String(env.VODAFONE_CASH_NUMBER || '').replace(/[^0-9]/g, '');
  return jsonOut(
    {
      ok: true,
      currency: env.CURRENCY || 'EGP',
      payTo: payTo || null,
      packs: packs.map((p) => ({ uc: p.uc, name: p.name, price: p.priceCents / 100 })),
      enabled: Boolean(payTo && packs.length),
      ttlMinutes: ORDER_TTL_MINUTES,
    },
    200,
    cors(env, request)
  );
}

async function handleCreateOrder(env, request) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonOut({ ok: false, error: 'bad_request' }, 400, cors(env, request));
  }

  const pack = findPack(env, body.uc);
  if (!pack) {
    return jsonOut({ ok: false, error: 'pack_unavailable', message: 'الخدمة دي مش متاحة للدفع الأونلاين' }, 400, cors(env, request));
  }
  const payTo = String(env.VODAFONE_CASH_NUMBER || '').replace(/[^0-9]/g, '');
  if (!payTo) {
    return jsonOut({ ok: false, error: 'pay_to_missing' }, 503, cors(env, request));
  }

  const playerId = String(body.playerId || '').replace(/[^0-9]/g, '');
  if (!/^[0-9]{8,14}$/.test(playerId)) {
    return jsonOut({ ok: false, error: 'bad_player_id', message: 'اكتب آيدي اللاعب صح (أرقام فقط)' }, 400, cors(env, request));
  }

  const phone = normalizeEgPhone(body.customerPhone);
  if (!phone) {
    return jsonOut({ ok: false, error: 'bad_phone', message: 'اكتب رقم فودافون كاش اللي هتحوّل منه (11 رقم)' }, 400, cors(env, request));
  }
  if (phone === payTo) {
    return jsonOut({ ok: false, error: 'own_number', message: 'الرقم ده رقم المحفظة نفسها' }, 400, cors(env, request));
  }

  if ((await countPending(env)) > MAX_PENDING) {
    return jsonOut({ ok: false, error: 'busy', message: 'في طلبات كتير مستنية، جرّب بعد شوية' }, 429, cors(env, request));
  }

  // مش أكتر من 3 طلبات مستنية من نفس الرقم
  const existing = await env.ORDERS.list({ prefix: `ph:${phone}:`, limit: 10 });
  if (existing.keys.length >= 3) {
    return jsonOut(
      { ok: false, error: 'too_many_pending', message: 'عندك طلبات لسه مستنية الدفع. حوّل على واحد منهم أو كلّمنا على واتساب' },
      429,
      cors(env, request)
    );
  }

  const id = randomId(20);
  const t = nowMs();
  const order = {
    id,
    uc: pack.uc,
    name: pack.name,
    amountCents: pack.priceCents,
    playerId,
    phone,
    status: 'pending',
    createdAt: t,
    expiresAt: t + ORDER_TTL_MINUTES * 60000,
  };

  await putOrder(env, order);
  await indexPending(env, order);
  await env.ORDERS.put(`ph:${phone}:${t}:${id}`, '1', { expirationTtl: 86400 });

  await notify(
    env,
    [
      '🆕 <b>طلب جديد</b>',
      `الخدمة: ${esc(order.uc)} UC (${esc(order.name)})`,
      `المبلغ: <b>${money(order.amountCents)} ج.م</b>`,
      `آيدي اللاعب: <code>${esc(order.playerId)}</code>`,
      `رقم العميل: <code>${esc(order.phone)}</code>`,
      `رقم الطلب: <code>${esc(order.id)}</code>`,
      '',
      '⏳ مستني تحويل فودافون كاش — هيتأكد لوحده أول ما الرسالة توصل.',
    ].join('\n')
  );

  return jsonOut(
    {
      ok: true,
      order: {
        id: order.id,
        uc: order.uc,
        name: order.name,
        amount: order.amountCents / 100,
        amountText: money(order.amountCents),
        currency: env.CURRENCY || 'EGP',
        payTo,
        playerId: order.playerId,
        phone: order.phone,
        status: order.status,
        createdAt: order.createdAt,
        expiresAt: order.expiresAt,
      },
    },
    200,
    cors(env, request)
  );
}

async function handleOrderStatus(env, request, id) {
  const order = await getOrder(env, id);
  if (!order) return jsonOut({ ok: false, error: 'not_found' }, 404, cors(env, request));
  const expired = order.status === 'pending' && nowMs() > order.expiresAt;
  return jsonOut(
    {
      ok: true,
      order: {
        id: order.id,
        uc: order.uc,
        name: order.name,
        amount: order.amountCents / 100,
        amountText: money(order.amountCents),
        status: expired ? 'expired' : order.status,
        createdAt: order.createdAt,
        expiresAt: order.expiresAt,
        paidAt: order.paidAt || null,
      },
    },
    200,
    cors(env, request)
  );
}

/** يعلّم الطلب مدفوع + يبعت الإشعار */
async function markPaid(env, order, parsed, rawBody, extraNote) {
  const t = nowMs();
  order.status = 'paid';
  order.paidAt = t;
  order.ref = parsed.reference || null;
  order.sms = {
    sender: parsed.senderPhone,
    senderName: parsed.senderName || null,
    balance: parsed.balanceCents != null ? parsed.balanceCents / 100 : null,
    txDate: parsed.txDate || null,
    raw: String(rawBody || '').slice(0, 600),
  };
  if (extraNote) order.note = extraNote;
  await putOrder(env, order);
  await unindexPending(env, order);
  await unindexPhone(env, order);

  await notify(
    env,
    [
      '✅ <b>تم تأكيد الدفع</b>',
      `الخدمة: ${esc(order.uc)} UC (${esc(order.name)})`,
      `المبلغ: <b>${money(order.amountCents)} ج.م</b>`,
      `آيدي اللاعب: <code>${esc(order.playerId)}</code>`,
      `اللي حوّل: <code>${esc(parsed.senderPhone)}</code>${parsed.senderName ? ' — ' + esc(parsed.senderName) : ''}`,
      parsed.reference ? `رقم العملية: <code>${esc(parsed.reference)}</code>` : '',
      `رقم الطلب: <code>${esc(order.id)}</code>`,
      '',
      '📦 الشحن لسه بإيدك على ميدسباي.',
      extraNote ? `⚠️ ${esc(extraNote)}` : '',
    ]
      .filter(Boolean)
      .join('\n')
  );
}

async function handleSms(env, request, url) {
  const raw = await request.text();
  let fields = {};
  const ct = (request.headers.get('content-type') || '').toLowerCase();
  const trimmed = raw.trim();
  if (ct.includes('json') || trimmed.startsWith('{')) {
    try {
      fields = JSON.parse(trimmed || '{}');
    } catch (e) {
      fields = {};
    }
  } else {
    try {
      fields = Object.fromEntries(new URLSearchParams(trimmed));
    } catch (e) {
      fields = {};
    }
  }

  const from = String(fields.from || '').trim();
  const content = String(fields.content || fields.msg || '').trim();

  const auth = await verifyForwarder(env, url, fields, request);
  if (!auth.ok) {
    await logSms(env, { verdict: 'auth_failed', reason: auth.reason, from, content: content.slice(0, 300) });
    return jsonOut({ ok: false, error: 'unauthorized', reason: auth.reason }, 401);
  }

  const allow = String(env.ALLOWED_SENDERS || 'vf-cash,vodafone cash,vodafonecash,vfcash,vf cash,vodafone')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (!allow.includes(from.toLowerCase())) {
    await logSms(env, { verdict: 'unknown_sender', from, content: content.slice(0, 300) });
    await notify(
      env,
      [
        '⚠️ <b>رسالة من مرسل مش معروف</b>',
        `المرسل: <code>${esc(from || '(فاضي)')}</code>`,
        'لو ده مرسل فودافون كاش الحقيقي، ضيفه في ALLOWED_SENDERS في إعدادات الـ Worker.',
        '',
        `<i>${esc(content.slice(0, 300))}</i>`,
      ].join('\n')
    );
    return jsonOut({ ok: true, ignored: 'unknown_sender', from });
  }

  const parsed = parseVodafoneCashSms(content);
  if (!parsed.ok) {
    await logSms(env, { verdict: 'unparsed', reason: parsed.reason, from, content: content.slice(0, 300) });
    return jsonOut({ ok: true, ignored: parsed.reason });
  }

  // رقم المحفظة نفسه مش ممكن يكون هو اللي حوّل
  const payTo = String(env.VODAFONE_CASH_NUMBER || '').replace(/[^0-9]/g, '');
  if (payTo && parsed.senderPhone === payTo) {
    await logSms(env, { verdict: 'self_number', parsed });
    return jsonOut({ ok: true, ignored: 'self_number' });
  }

  // رقم عملية اتقبل قبل كده؟ مرفوض
  if (parsed.reference) {
    const seen = await env.ORDERS.get(`ref:${parsed.reference}`);
    if (seen) {
      await logSms(env, { verdict: 'duplicate_reference', parsed, seen });
      await notify(
        env,
        [
          '🚫 <b>رقم عملية مكرر</b>',
          `رقم العملية <code>${esc(parsed.reference)}</code> اتقبل قبل كده (طلب <code>${esc(seen)}</code>).`,
          `مبلغ: ${money(parsed.amountCents)} ج.م — من <code>${esc(parsed.senderPhone)}</code>`,
          'مش هيتحسب تاني.',
        ].join('\n')
      );
      return jsonOut({ ok: true, ignored: 'duplicate_reference' });
    }
  }

  const candidates = await pendingByAmount(env, parsed.amountCents);

  if (candidates.length === 0) {
    await logSms(env, { verdict: 'no_matching_order', parsed });
    await notify(
      env,
      [
        '💰 <b>تحويل وصل من غير طلب مطابق</b>',
        `المبلغ: <b>${money(parsed.amountCents)} ج.م</b>`,
        `من: <code>${esc(parsed.senderPhone)}</code>${parsed.senderName ? ' — ' + esc(parsed.senderName) : ''}`,
        parsed.reference ? `رقم العملية: <code>${esc(parsed.reference)}</code>` : '',
        '',
        'مفيش طلب مستني نفس المبلغ. راجعه من صفحة الطلبات أو كلّم العميل.',
      ]
        .filter(Boolean)
        .join('\n')
    );
    if (parsed.reference) {
      await env.ORDERS.put(`ref:${parsed.reference}`, 'unmatched', { expirationTtl: REF_TTL_DAYS * 86400 });
    }
    return jsonOut({ ok: true, result: 'no_matching_order' });
  }

  const exact = candidates.filter((o) => o.phone === parsed.senderPhone);

  if (exact.length === 0) {
    await logSms(env, { verdict: 'amount_only', parsed, candidates: candidates.map((o) => o.id) });
    await notify(
      env,
      [
        '🟡 <b>تحويل محتاج مراجعة</b>',
        `المبلغ: <b>${money(parsed.amountCents)} ج.م</b> — من <code>${esc(parsed.senderPhone)}</code>`,
        `في طلب مستني نفس المبلغ بس من رقم تاني: <code>${esc(candidates[0].id)}</code> (${esc(candidates[0].phone)} — آيدي ${esc(candidates[0].playerId)})`,
        '',
        'مش هيتأكد لوحده. لو التحويل صح، أكّده من صفحة الطلبات.',
      ].join('\n')
    );
    if (parsed.reference) {
      await env.ORDERS.put(`ref:${parsed.reference}`, 'review', { expirationTtl: REF_TTL_DAYS * 86400 });
    }
    return jsonOut({ ok: true, result: 'needs_review' });
  }

  const order = exact[0];
  const note =
    exact.length > 1
      ? `في ${exact.length} طلبات بنفس المبلغ والرقم — اتأكد أقدم واحد. راجع الباقي.`
      : null;

  if (parsed.reference) {
    await env.ORDERS.put(`ref:${parsed.reference}`, order.id, { expirationTtl: REF_TTL_DAYS * 86400 });
  }

  await markPaid(env, order, parsed, content, note);
  await logSms(env, { verdict: 'paid', orderId: order.id, parsed });

  return jsonOut({ ok: true, result: 'paid', orderId: order.id });
}

async function handleAdminOrders(env, request) {
  if (!(await isAdmin(env, request))) {
    return jsonOut({ ok: false, error: 'unauthorized' }, 401, cors(env, request));
  }
  const list = await env.ORDERS.list({ prefix: 'order:', limit: 1000 });
  const orders = [];
  for (const k of list.keys) {
    const raw = await env.ORDERS.get(k.name);
    if (!raw) continue;
    try {
      orders.push(JSON.parse(raw));
    } catch (e) {}
  }
  orders.sort((a, b) => b.createdAt - a.createdAt);

  const counts = { pending: 0, paid: 0, review: 0, cancelled: 0, expired: 0 };
  const t = nowMs();
  for (const o of orders) {
    const s = o.status === 'pending' && t > o.expiresAt ? 'expired' : o.status;
    counts[s] = (counts[s] || 0) + 1;
  }

  const log = await recentSmsLog(env, 30);

  return jsonOut(
    {
      ok: true,
      counts,
      truncated: list.list_complete === false,
      orders: orders.slice(0, 200).map((o) => ({
        id: o.id,
        uc: o.uc,
        name: o.name,
        amount: o.amountCents / 100,
        amountText: money(o.amountCents),
        playerId: o.playerId,
        phone: o.phone,
        status: o.status === 'pending' && t > o.expiresAt ? 'expired' : o.status,
        createdAt: o.createdAt,
        createdAtText: egpDate(o.createdAt),
        paidAt: o.paidAt || null,
        paidAtText: o.paidAt ? egpDate(o.paidAt) : null,
        ref: o.ref || null,
        note: o.note || null,
        sms: o.sms || null,
      })),
      smsLog: log,
      payTo: String(env.VODAFONE_CASH_NUMBER || '') || null,
      telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
      version: VERSION,
    },
    200,
    cors(env, request)
  );
}

async function handleAdminSet(env, request) {
  if (!(await isAdmin(env, request))) {
    return jsonOut({ ok: false, error: 'unauthorized' }, 401, cors(env, request));
  }
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonOut({ ok: false, error: 'bad_request' }, 400, cors(env, request));
  }
  const order = await getOrder(env, String(body.id || ''));
  if (!order) return jsonOut({ ok: false, error: 'not_found' }, 404, cors(env, request));

  const status = String(body.status || '');
  if (!['paid', 'cancelled', 'pending'].includes(status)) {
    return jsonOut({ ok: false, error: 'bad_status' }, 400, cors(env, request));
  }

  if (status === 'paid' && order.status !== 'paid') {
    order.status = 'paid';
    order.paidAt = nowMs();
    order.note = 'تأكيد يدوي من صفحة الطلبات';
    await putOrder(env, order);
    await unindexPending(env, order);
    await unindexPhone(env, order);
    await notify(
      env,
      [
        '✅ <b>تأكيد دفع يدوي</b>',
        `الخدمة: ${esc(order.uc)} UC — ${money(order.amountCents)} ج.م`,
        `آيدي اللاعب: <code>${esc(order.playerId)}</code>`,
        `رقم الطلب: <code>${esc(order.id)}</code>`,
        '📦 اشحن على ميدسباي.',
      ].join('\n')
    );
  } else if (status === 'cancelled') {
    order.status = 'cancelled';
    order.note = 'ملغي من صفحة الطلبات';
    await putOrder(env, order);
    await unindexPending(env, order);
    await unindexPhone(env, order);
  } else if (status === 'pending') {
    order.status = 'pending';
    order.paidAt = null;
    await putOrder(env, order);
    await indexPending(env, order);
  }

  return jsonOut({ ok: true, order: { id: order.id, status: order.status } }, 200, cors(env, request));
}

async function handleHealth(env, request) {
  return jsonOut(
    {
      ok: true,
      version: VERSION,
      packs: loadPacks(env).length,
      payToSet: Boolean(env.VODAFONE_CASH_NUMBER),
      telegram: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
      forwarderSecretSet: Boolean(env.FORWARDER_SECRET),
      adminKeySet: Boolean(env.ADMIN_KEY),
      kv: Boolean(env.ORDERS),
    },
    200,
    cors(env, request)
  );
}

/* ============================================================
   8) الراوتر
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
        if (method !== 'GET') return jsonOut({ ok: false, error: 'method' }, 405);
        return handleHealth(env, request);
      }

      if (path === '/api/packs') {
        if (method !== 'GET') return jsonOut({ ok: false, error: 'method' }, 405);
        return handlePacks(env, request);
      }

      if (path === '/api/order') {
        if (method !== 'POST') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handleCreateOrder(env, request);
      }

      if (path.startsWith('/api/order/')) {
        if (method !== 'GET') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handleOrderStatus(env, request, path.slice('/api/order/'.length));
      }

      if (path === '/api/sms' || path.startsWith('/api/sms/')) {
        if (method !== 'POST') return jsonOut({ ok: false, error: 'method' }, 405);
        return handleSms(env, request, url);
      }

      if (path === '/api/admin/orders') {
        if (method !== 'GET') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handleAdminOrders(env, request);
      }

      if (path === '/api/admin/set') {
        if (method !== 'POST') return jsonOut({ ok: false, error: 'method' }, 405, cors(env, request));
        return handleAdminSet(env, request);
      }

      return jsonOut({ ok: false, error: 'not_found' }, 404, cors(env, request));
    } catch (e) {
      return jsonOut({ ok: false, error: 'server_error', detail: String(e && e.message ? e.message : e) }, 500, cors(env, request));
    }
  },
};

/* للاختبار المحلي */
export { parseVodafoneCashSms, normalizeAr, normalizeEgPhone, verifyForwarder, hmacB64 };
