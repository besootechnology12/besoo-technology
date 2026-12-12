/* اختبار محلي لسيرفر استرجاع الطلبات — من غير Cloudflare
   التشغيل: node orders-api.test.mjs   (Node 18+) */
import worker, { parseVodafoneCash } from './orders-api.js';

class MockKV {
  constructor() { this.map = new Map(); }
  async get(k) { return this.map.has(k) ? this.map.get(k) : null; }
  async put(k, v) { this.map.set(k, String(v)); }
  async delete(k) { this.map.delete(k); }
  async list({ prefix = '', limit = 1000, cursor = null } = {}) {
    const all = [...this.map.keys()].filter((k) => k.startsWith(prefix)).sort();
    const start = cursor ? Number(cursor) : 0;
    const slice = all.slice(start, start + limit);
    const complete = start + limit >= all.length;
    return { keys: slice.map((name) => ({ name })), list_complete: complete, cursor: complete ? undefined : String(start + limit) };
  }
}

const ADMIN_KEY = 'test-admin-key-123';
const env = {
  ORDERS: new MockKV(),
  ALLOWED_ORIGINS: 'https://besootechnology12.github.io',
  ADMIN_KEY,
  SMS_KEY: 'test-sms-key-abc123',
};

function order(id, phone, playerId, uc, price, createdAt, status = 'paid') {
  return {
    id,
    uc,
    name: 'باقة اختبار',
    amountCents: price * 100,
    status,
    createdAt,
    expiresAt: createdAt + 60 * 60 * 1000,
    paidAt: status === 'paid' ? createdAt + 1000 : null,
    playerId,
    phone,
  };
}

const now = Date.now();
const rows = [
  order('aaaa1111bbbb2222cccc', '01012345678', '512345678', 660, 549, now - 5000),
  order('dddd3333eeee4444ffff', '01012345678', '519995678', 60, 55, now - 9000, 'pending'),
  order('gggg5555hhhh6666iiii', '01198765432', '517777777', 1800, 1399, now - 1000),
];
const social = {
  id: 'jjjj7777kkkk8888llll',
  uc: 0,
  name: 'متابعين تيك توك',
  amountCents: 15000,
  status: 'review',
  createdAt: now - 2000,
  expiresAt: now + 3600000,
  playerId: '',
  target: '@Besoo_Social',
  phone: '01234567890',
};
rows.push(social);
for (const o of rows) await env.ORDERS.put(`order:${o.id}`, JSON.stringify(o));

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  -> ' + extra : '')); }
}
const call = (path, ip = '1.2.3.4', headers = {}) =>
  worker.fetch(new Request('https://x.workers.dev' + path, { headers: { 'cf-connecting-ip': ip, ...headers } }), env);
const post = (path, body, headers = {}) =>
  worker.fetch(new Request('https://x.workers.dev' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4', ...headers },
    body: JSON.stringify(body),
  }), env);

const ALLOWED = ['id', 'name', 'amount', 'status', 'createdAt'];

/* 1) health */
let r = await call('/api/health');
let d = await r.json();
check('health ok + kv bound', r.status === 200 && d.ok === true && d.kv === true, JSON.stringify(d));
check('version is 1.7.0', d.version === '1.7.0', String(d.version));
check('admin key is configured', d.adminKeySet === true);

/* 2) رقم لوحده بيرجّع كل طلبات الرقم */
r = await call('/api/my-orders?phone=01012345678', '9.9.9.1');
d = await r.json();
check('phone alone returns both orders', r.status === 200 && d.ok && d.count === 2, JSON.stringify(d).slice(0, 200));
check('statuses computed (paid + pending)', d.orders.some((o) => o.status === 'paid') && d.orders.some((o) => o.status === 'pending'));

/* 3) مفيش أي بيانات زيادة في رد العميل */
const keys = new Set();
d.orders.forEach((o) => Object.keys(o).forEach((k) => keys.add(k)));
check('response only has allowed fields', [...keys].every((k) => ALLOWED.includes(k)), [...keys].join(','));
check('no playerId / phone / uc in customer response', d.orders.every((o) => o.playerId === undefined && o.phone === undefined && o.uc === undefined));

/* 4) كل الخدمات */
r = await call('/api/my-orders?phone=01234567890', '9.9.9.2');
d = await r.json();
check('social service order returned by phone', r.status === 200 && d.count === 1 && d.orders[0].name === 'متابعين تيك توك');

/* 5) رقم مفيش عليه طلبات */
r = await call('/api/my-orders?phone=01000000000', '9.9.9.3');
d = await r.json();
check('phone with no orders -> empty list', r.status === 200 && d.ok && d.count === 0);

/* 6) أرقام غلط */
for (const bad of ['0100000009', '010000000999', '01312345678', '12345', '', '201012345678']) {
  const rr = await call('/api/my-orders?phone=' + encodeURIComponent(bad), '9.9.9.4');
  check('bad phone rejected: "' + bad + '"', rr.status === 400);
}

/* 7) رقم تاني مبيشوفش طلبات غيره */
r = await call('/api/my-orders?phone=01198765432', '7.7.7.7');
d = await r.json();
check('other phone sees only its own order', d.ok && d.count === 1 && d.orders[0].id === 'gggg5555hhhh6666iiii');

/* 8) تحديث تلقائي لنفس الرقم مش بيستهلك الحد */
let okRepeats = true;
for (let i = 0; i < 40; i++) {
  const rr = await call('/api/my-orders?phone=01012345678', '5.5.5.5');
  if (rr.status !== 200) { okRepeats = false; break; }
}
check('repeated refresh of same phone is free', okRepeats);

/* 9) حد المحاولات لكل IP = 30 رقم مختلف */
let limited = false;
let seen = 0;
for (let i = 0; i < 45; i++) {
  const phone = '0100000' + String(1000 + i);
  const rr = await call('/api/my-orders?phone=' + phone, '8.8.8.8');
  if (rr.status === 429) { limited = true; break; }
  seen++;
}
check('rate limit per IP at 30 distinct phones', limited && seen === 30, 'passed ' + seen);

/* 10) لوحة الأدمن: من غير مفتاح → 401 */
r = await call('/api/admin/orders', '4.4.4.1');
check('admin list without key -> 401', r.status === 401);
r = await call('/api/admin/orders', '4.4.4.2', { 'x-admin-key': 'wrong-key' });
check('admin list with wrong key -> 401', r.status === 401);

/* 11) لوحة الأدمن: بالمفتاح → كل الطلبات مع بيانات الشحن */
r = await call('/api/admin/orders', '4.4.4.3', { 'x-admin-key': ADMIN_KEY });
d = await r.json();
check('admin list ok with key', r.status === 200 && d.ok && d.count === 4, JSON.stringify(d).slice(0, 120));
check('admin list newest first', d.orders[0].createdAt >= d.orders[d.orders.length - 1].createdAt);
check('admin list has phone + target', d.orders.every((o) => typeof o.phone === 'string') && d.orders.some((o) => o.target === '512345678') && d.orders.some((o) => o.target === '@Besoo_Social'));
check('admin counts present', d.counts && typeof d.counts.paid === 'number');

/* 12) تغيير الحالة: من غير مفتاح → 401 */
r = await post('/api/admin/order', { id: 'dddd3333eeee4444ffff', status: 'paid' });
check('admin set without key -> 401', r.status === 401);

/* 13) تغيير الحالة: مفتاح غلط → 401 */
r = await post('/api/admin/order', { id: 'dddd3333eeee4444ffff', status: 'paid' }, { 'x-admin-key': 'nope' });
check('admin set with wrong key -> 401', r.status === 401);

/* 14) تغيير الحالة: حالة غير مسموحة → 400 */
r = await post('/api/admin/order', { id: 'dddd3333eeee4444ffff', status: 'shipped' }, { 'x-admin-key': ADMIN_KEY });
check('admin set bad status -> 400', r.status === 400);

/* 15) تغيير الحالة: مدفوع → جاري التنفيذ → تم التسليم */
r = await post('/api/admin/order', { id: 'dddd3333eeee4444ffff', status: 'paid' }, { 'x-admin-key': ADMIN_KEY });
d = await r.json();
check('admin set paid ok', r.status === 200 && d.ok && d.order.status === 'paid' && d.order.paidAt > 0, JSON.stringify(d).slice(0, 160));

r = await post('/api/admin/order', { id: 'dddd3333eeee4444ffff', status: 'executing' }, { 'x-admin-key': ADMIN_KEY });
d = await r.json();
check('admin set executing ok', d.ok && d.order.status === 'executing');

r = await post('/api/admin/order', { id: 'dddd3333eeee4444ffff', status: 'delivered' }, { 'x-admin-key': ADMIN_KEY });
d = await r.json();
check('admin set delivered ok + deliveredAt', d.ok && d.order.status === 'delivered' && d.order.deliveredAt > 0);

/* 16) العميل بيشوف الحالة الجديدة فورًا */
r = await call('/api/my-orders?phone=01012345678', '9.9.9.9');
d = await r.json();
check('customer sees new status', d.orders.some((o) => o.id === 'dddd3333eeee4444ffff' && o.status === 'delivered'), JSON.stringify(d).slice(0, 200));

/* 17) رجوع الحالة لانتظار التحويل بيمسح التواريخ */
r = await post('/api/admin/order', { id: 'dddd3333eeee4444ffff', status: 'pending' }, { 'x-admin-key': ADMIN_KEY });
d = await r.json();
check('reset to pending clears dates', d.ok && d.order.status === 'pending' && d.order.paidAt === null && d.order.deliveredAt === null);

/* 18) طلب مش موجود */
r = await post('/api/admin/order', { id: 'zzzz9999zzzz9999zzzz', status: 'paid' }, { 'x-admin-key': ADMIN_KEY });
check('admin set unknown id -> 404', r.status === 404);

/* 19) طرق غير مسموحة */
r = await worker.fetch(new Request('https://x.workers.dev/api/my-orders', { method: 'POST' }), env);
check('POST my-orders -> 405', r.status === 405);
r = await call('/api/admin/order', '4.4.4.4', { 'x-admin-key': ADMIN_KEY });
check('GET admin/order -> 405', r.status === 405);

/* 22) حذف من لوحة الأدمن فقط */
r = await post('/api/admin/delete', { id: 'aaaa1111bbbb2222cccc' }, { 'x-admin-key': ADMIN_KEY });
d = await r.json();
check('admin delete -> ok + hidden', r.status === 200 && d.ok === true && d.hidden === true, JSON.stringify(d).slice(0, 160));

r = await call('/api/admin/orders', '4.4.4.9', { 'x-admin-key': ADMIN_KEY });
d = await r.json();
const hiddenRow = d.orders.find((o) => o.id === 'aaaa1111bbbb2222cccc');
check('hidden order flagged in board payload', Boolean(hiddenRow && hiddenRow.hidden === true));
check('board count excludes hidden order', d.count === d.orders.filter((o) => !o.hidden).length, 'count=' + d.count);
check('board hidden counter is 1', d.hidden === 1, String(d.hidden));
check('hidden order not counted in statuses', d.counts.paid === 1, JSON.stringify(d.counts));

/* 23) العميل لسه شايف طلبه بعد الحذف من اللوحة */
r = await call('/api/my-orders?phone=01012345678', '9.9.9.7');
d = await r.json();
check('customer still sees the hidden order', d.ok && d.orders.some((o) => o.id === 'aaaa1111bbbb2222cccc'), JSON.stringify(d).slice(0, 160));

/* 24) الاسترجاع */
r = await post('/api/admin/delete', { id: 'aaaa1111bbbb2222cccc', restore: true }, { 'x-admin-key': ADMIN_KEY });
d = await r.json();
check('restore -> hidden false', r.status === 200 && d.ok === true && d.hidden === false);
r = await call('/api/admin/orders', '4.4.4.10', { 'x-admin-key': ADMIN_KEY });
d = await r.json();
check('restored order counted again', d.hidden === 0 && d.counts.paid === 2, JSON.stringify(d.counts));

/* 25) الحذف محتاج المفتاح + آيدي صح */
r = await post('/api/admin/delete', { id: 'aaaa1111bbbb2222cccc' });
check('delete without key -> 401', r.status === 401);
r = await post('/api/admin/delete', { id: 'bad id' }, { 'x-admin-key': ADMIN_KEY });
check('delete with bad id -> 400', r.status === 400);
r = await post('/api/admin/delete', { id: 'zzzz9999zzzz9999zzzz' }, { 'x-admin-key': ADMIN_KEY });
check('delete unknown id -> 404', r.status === 404);
r = await call('/api/admin/delete', '4.4.4.11', { 'x-admin-key': ADMIN_KEY });
check('GET admin/delete -> 405', r.status === 405);

/* ===== رسايل فودافون كاش ===== */

/* 26) فك الرسالة: عربي وإنجليزي وأرقام عربية */
let pv = parseVodafoneCash('تم تحويل مبلغ 549.00 جنيه من محفظة 01277778888 إلى محفظة 01099999999. رقم العملية 111222333');
check('parse ar: amount 549', pv.amount === 549 && pv.amountCents === 54900, JSON.stringify(pv));
check('parse ar: wallet + ref', pv.wallets.indexOf('01277778888') !== -1 && pv.ref === '111222333');

pv = parseVodafoneCash('You have received EGP 55.00 from 01012345678. Transaction ID: 987654321.');
check('parse en: amount 55 + wallet + ref', pv.amount === 55 && pv.wallets[0] === '01012345678' && pv.ref === '987654321', JSON.stringify(pv));

pv = parseVodafoneCash('تم تحويل مبلغ ٥٤٩ جنيه من ٠١٢٧٧٧٧٨٨٨٨');
check('parse arabic-indic digits', pv.amount === 549 && pv.wallets[0] === '01277778888', JSON.stringify(pv));

/* 27) الإرسال من غير مفتاح أو بمفتاح غلط → 401 */
let rsms = await worker.fetch(new Request('https://x.workers.dev/api/sms/ingest', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'x' }),
}), env);
check('sms ingest without key -> 401', rsms.status === 401);
rsms = await worker.fetch(new Request('https://x.workers.dev/api/sms/ingest?key=wrong', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'x' }),
}), env);
check('sms ingest wrong key -> 401', rsms.status === 401);
rsms = await worker.fetch(new Request('https://x.workers.dev/api/sms/ingest', { method: 'GET' }), env);
check('GET sms ingest -> 405', rsms.status === 405);

const smsPost = (body, key = env.SMS_KEY) =>
  worker.fetch(new Request('https://x.workers.dev/api/sms/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-sms-key': key },
    body: JSON.stringify(body),
  }), env);

/* 28) رسالة مطابقة → الطلب يتعلّم مدفوع */
const smsOrder = order('ssss1111tttt2222uuuu', '01277778888', '511122233', 660, 549, now - 60000, 'pending');
await env.ORDERS.put(`order:${smsOrder.id}`, JSON.stringify(smsOrder));
const arMsg = 'تم تحويل مبلغ 549.00 جنيه من محفظة 01277778888 إلى محفظة 01099999999. رقم العملية 111222333';
rsms = await smsPost({ text: arMsg, from: 'VF-CASH', receivedAt: now });
let dsms = await rsms.json();
check('matching sms -> matched', rsms.status === 200 && dsms.ok && dsms.status === 'matched', JSON.stringify(dsms));
check('matching sms -> linked order', dsms.orderId === smsOrder.id, String(dsms.orderId));
let stored = JSON.parse(await env.ORDERS.get(`order:${smsOrder.id}`));
check('order marked paid by sms', stored.status === 'paid' && stored.paidBySms === dsms.id && stored.paymentRef === '111222333', JSON.stringify(stored).slice(0, 200));
const firstPaidAt = stored.paidAt;

/* 29) نفس الرسالة تاني → duplicate ومش بيعلّم تاني */
rsms = await smsPost({ text: arMsg, from: 'VF-CASH', receivedAt: now + 1000 });
dsms = await rsms.json();
check('same text again -> duplicate', rsms.status === 200 && dsms.status === 'duplicate', JSON.stringify(dsms));
stored = JSON.parse(await env.ORDERS.get(`order:${smsOrder.id}`));
check('duplicate did not touch the order', stored.paidAt === firstPaidAt);

/* 30) نفس رقم العملية بنص مختلف → duplicate كمان */
rsms = await smsPost({ text: 'Vodafone Cash: received EGP 549.00 from 01277778888, transaction id 111222333', from: 'VF-CASH' });
dsms = await rsms.json();
check('same ref different text -> duplicate', dsms.status === 'duplicate', JSON.stringify(dsms));

/* 31) رسالة مش متطابقة → unmatched ومفيش أي طلب اتغير */
rsms = await smsPost({ text: 'تم تحويل مبلغ 999.00 جنيه من محفظة 01277778888. رقم العملية 555666777', from: 'VF-CASH' });
dsms = await rsms.json();
check('unmatched sms -> unmatched', dsms.status === 'unmatched' && dsms.orderId === null, JSON.stringify(dsms));
const unmatchedId = dsms.id;

/* 32) لوحة الأدمن: كل الرسايل بحالتها */
rsms = await call('/api/admin/sms', '4.5.5.1', { 'x-admin-key': ADMIN_KEY });
dsms = await rsms.json();
check('admin sms list ok', rsms.status === 200 && dsms.ok && dsms.count >= 4, String(dsms.count));
check('admin sms counts', dsms.counts.matched >= 1 && dsms.counts.unmatched >= 1 && dsms.counts.duplicate >= 2, JSON.stringify(dsms.counts));
check('admin sms keeps raw text', dsms.messages.some((m) => String(m.raw).indexOf('549') !== -1));
rsms = await call('/api/admin/sms', '4.5.5.2');
check('admin sms without key -> 401', rsms.status === 401);

/* 33) ربط يدوي لرسالة unmatched بطلب */
const manualOrder = order('mmmm1111nnnn2222oooo', '01288889999', '514455667', 60, 55, now - 30000, 'pending');
await env.ORDERS.put(`order:${manualOrder.id}`, JSON.stringify(manualOrder));
rsms = await post('/api/admin/sms/link', { smsId: unmatchedId, orderId: manualOrder.id }, { 'x-admin-key': ADMIN_KEY });
dsms = await rsms.json();
check('manual link ok', rsms.status === 200 && dsms.ok && dsms.message.status === 'matched' && dsms.message.matchMode === 'manual', JSON.stringify(dsms).slice(0, 200));
stored = JSON.parse(await env.ORDERS.get(`order:${manualOrder.id}`));
check('manual link marks order paid', stored.status === 'paid' && stored.paidBySms === unmatchedId);
rsms = await post('/api/admin/sms/link', { smsId: 'sms-000000000000000-nope', orderId: manualOrder.id }, { 'x-admin-key': ADMIN_KEY });
check('manual link unknown sms -> 404', rsms.status === 404);

/* 34) رقم المحفظة بتاع صاحب المتجر: إعداد من الأدمن وظهوره للعميل */
rsms = await post('/api/admin/config', { payTo: '012 7777 8888' }, { 'x-admin-key': ADMIN_KEY });
dsms = await rsms.json();
check('admin sets payTo', rsms.status === 200 && dsms.ok && dsms.payTo === '01277778888', JSON.stringify(dsms));
rsms = await call('/api/config', '4.5.5.3');
dsms = await rsms.json();
check('public config exposes payTo', dsms.ok && dsms.payTo === '01277778888', JSON.stringify(dsms));
rsms = await post('/api/admin/config', { payTo: '12345' }, { 'x-admin-key': ADMIN_KEY });
check('admin bad payTo -> 400', rsms.status === 400);
rsms = await post('/api/admin/config', { payTo: '01277778888' });
check('admin config without key -> 401', rsms.status === 401);

/* 35) رسالة بمبلغ 55 من نفس الرقم بتطابق الطلب المعلق التاني */
await env.ORDERS.delete('config:payTo');
rsms = await smsPost({ text: 'تم استلام مبلغ 55 جنيه من 01012345678 رقم العملية 999888777', from: 'VF-CASH' });
dsms = await rsms.json();
check('sms matches the pending 55 order', dsms.status === 'matched' && dsms.orderId === 'dddd3333eeee4444ffff', JSON.stringify(dsms));

/* 36) سجل الرسايل القديم من سيرفر الدفع (smslog:) بيظهر في نفس القسم */
await env.ORDERS.put('smslog:000000000000001:abcd', JSON.stringify({
  verdict: 'no_matching_order', from: 'VF-CASH', at: now - 5000,
  parsed: { ok: true, amountCents: 275000, senderPhone: '01299998888', reference: '777000111' },
}));
await env.ORDERS.put('smslog:000000000000002:efgh', JSON.stringify({
  verdict: 'paid', orderId: 'ssss1111tttt2222uuuu', from: 'VF-CASH', at: now - 9000,
  parsed: { ok: true, amountCents: 54900, senderPhone: '01277778888', reference: '111222333' },
}));
rsms = await call('/api/admin/sms', '4.5.6.1', { 'x-admin-key': ADMIN_KEY });
dsms = await rsms.json();
check('legacy smslog rows merged into admin list', dsms.messages.some((m) => m.id.indexOf('smslog:') === 0), String(dsms.count));
check('legacy paid row shows as matched', dsms.messages.some((m) => m.id.indexOf('smslog:') === 0 && m.status === 'matched' && m.orderId === 'ssss1111tttt2222uuuu'));
check('legacy row keeps amount + wallet', dsms.messages.some((m) => m.parsed && m.parsed.amount === 2750 && (m.parsed.wallets || []).indexOf('01299998888') !== -1));

/* 37) ربط يدوي لسجل قديم */
const legacyOrder = order('llll1111kkkk2222jjjj', '01299998888', '516677889', 3850, 2750, now - 20000, 'pending');
await env.ORDERS.put(`order:${legacyOrder.id}`, JSON.stringify(legacyOrder));
rsms = await post('/api/admin/sms/link', { smsId: 'smslog:000000000000001:abcd', orderId: legacyOrder.id }, { 'x-admin-key': ADMIN_KEY });
dsms = await rsms.json();
check('manual link on legacy row ok', rsms.status === 200 && dsms.ok && dsms.message.verdict === 'paid_manual', JSON.stringify(dsms).slice(0, 160));
stored = JSON.parse(await env.ORDERS.get(`order:${legacyOrder.id}`));
check('legacy manual link marks order paid', stored.status === 'paid');
rsms = await call('/api/admin/sms', '4.5.6.2', { 'x-admin-key': ADMIN_KEY });
dsms = await rsms.json();
check('linked legacy row now shows matched', dsms.messages.some((m) => m.id === 'smslog:000000000000001:abcd' && m.status === 'matched' && m.matchMode === 'manual'));

/* 38) التكرار عبر المسارين: رقم عملية اتسجل من سيرفر الدفع قبل كده */
await env.ORDERS.put('ref:333444555', 'unmatched', { expirationTtl: 3600 });
rsms = await smsPost({ text: 'تم تحويل مبلغ 55 جنيه من محفظة 01012345678 رقم العملية 333444555', from: 'VF-CASH' });
dsms = await rsms.json();
check('ref already seen on the payments worker -> duplicate', dsms.status === 'duplicate', JSON.stringify(dsms));

/* ===== إلغاء العميل لطلبه ===== */

/* 39) إلغاء طلب pending برقم المحفظة الصح */
const cancelOrder = order('cccc1111dddd2222eeee', '01233334444', '518899001', 60, 55, now - 10000, 'pending');
await env.ORDERS.put(`order:${cancelOrder.id}`, JSON.stringify(cancelOrder));
let rc = await post('/api/my-orders/cancel', { id: cancelOrder.id, phone: '01233334444' });
let dc = await rc.json();
check('customer cancels own pending order', rc.status === 200 && dc.ok && dc.order.status === 'cancelled', JSON.stringify(dc));
let cstored = JSON.parse(await env.ORDERS.get(`order:${cancelOrder.id}`));
check('cancelled on the server with who/when', cstored.status === 'cancelled' && cstored.cancelledBy === 'customer' && cstored.cancelledAt > 0);

/* 40) إلغاء تاني لنفس الطلب → مرفوض */
rc = await post('/api/my-orders/cancel', { id: cancelOrder.id, phone: '01233334444' });
dc = await rc.json();
check('second cancel -> 409 not_pending', rc.status === 409 && dc.error === 'not_pending', JSON.stringify(dc));

/* 41) عميل تاني بنفس رقم الطلب → 404 ومفيش تغيير */
const otherOrder = order('ffff1111gggg2222hhhh', '01255556666', '519900112', 660, 549, now - 9000, 'pending');
await env.ORDERS.put(`order:${otherOrder.id}`, JSON.stringify(otherOrder));
rc = await post('/api/my-orders/cancel', { id: otherOrder.id, phone: '01299998888' });
dc = await rc.json();
check('someone else cannot cancel (404)', rc.status === 404 && dc.error === 'not_found', JSON.stringify(dc));
let ostored = JSON.parse(await env.ORDERS.get(`order:${otherOrder.id}`));
check('other order untouched', ostored.status === 'pending');

/* 42) طلب مدفوع ميتلغيش */
rc = await post('/api/my-orders/cancel', { id: otherOrder.id, phone: '01255556666' });
check('own pending order cancel works', rc.status === 200);
rc = await post('/api/my-orders/cancel', { id: 'gggg5555hhhh6666iiii', phone: '01198765432' });
dc = await rc.json();
check('paid order cannot be cancelled', rc.status === 409 && dc.status === 'paid', JSON.stringify(dc));

/* 43) مدخلات غلط + طريقة غلط */
rc = await post('/api/my-orders/cancel', { id: 'zzzz9999zzzz9999zzzz', phone: '01233334444' });
check('cancel unknown order -> 404', rc.status === 404);
rc = await post('/api/my-orders/cancel', { id: 'cccc1111dddd2222eeee', phone: '12345' });
check('cancel bad phone -> 400', rc.status === 400);
rc = await post('/api/my-orders/cancel', { id: 'bad id', phone: '01233334444' });
check('cancel bad id -> 400', rc.status === 400);
rc = await call('/api/my-orders/cancel?id=cccc1111dddd2222eeee&phone=01233334444', '6.6.6.1');
check('GET cancel -> 405', rc.status === 405);

/* 44) العميل بيشوف حالته الجديدة في «طلباتي» */
rc = await call('/api/my-orders?phone=01233334444', '6.6.6.2');
dc = await rc.json();
check('customer sees the cancelled status', dc.ok && dc.orders[0].status === 'cancelled', JSON.stringify(dc).slice(0, 160));

/* 20) تتبع بكود الطلب اتشال خالص */
r = await call('/api/my-order?id=aaaa1111bbbb2222cccc', '5.5.5.5');
check('my-order endpoint removed -> 404', r.status === 404);


/* 21) مسار التحقق من سيرفر الدفع (ADMIN_VERIFY_URL) */
const env2 = { ...env, ADMIN_KEY: '', ADMIN_VERIFY_URL: 'https://pay.example' };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  const k = (opts && opts.headers && opts.headers['x-admin-key']) || '';
  return new Response('{}', { status: k === 'real-key' ? 200 : 401 });
};
let r2 = await worker.fetch(new Request('https://x.workers.dev/api/admin/orders', { headers: { 'x-admin-key': 'real-key' } }), env2);
check('verify url accepts the real admin key', r2.status === 200);
r2 = await worker.fetch(new Request('https://x.workers.dev/api/admin/orders', { headers: { 'x-admin-key': 'bad-key' } }), env2);
check('verify url rejects a wrong key', r2.status === 401);
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
