/* اختبار محلي لسيرفر استرجاع الطلبات — من غير Cloudflare
   التشغيل: node orders-api.test.mjs   (Node 18+) */
import worker from './orders-api.js';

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
check('version is 1.5.0', d.version === '1.5.0', String(d.version));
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
