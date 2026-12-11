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

const env = {
  ORDERS: new MockKV(),
  ALLOWED_ORIGINS: 'https://besootechnology12.github.io',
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
const call = (path, ip = '1.2.3.4') =>
  worker.fetch(new Request('https://x.workers.dev' + path, { headers: { 'cf-connecting-ip': ip } }), env);

/* 1) health */
let r = await call('/api/health');
let d = await r.json();
check('health ok + kv bound', r.status === 200 && d.ok === true && d.kv === true, JSON.stringify(d));

/* 2) بحث صحيح: رقم + آخر ٤ من الآيدي */
r = await call('/api/my-orders?phone=01012345678&last4=5678', '9.9.9.1');
d = await r.json();
check('my-orders returns 2 orders for owner', r.status === 200 && d.ok && d.count === 2, JSON.stringify(d).slice(0, 200));
check('my-orders hides playerId and phone', d.orders.every((o) => o.playerId === undefined && o.phone === undefined));
check('my-orders statuses computed', d.orders.some((o) => o.status === 'paid') && d.orders.some((o) => o.status === 'pending'));

/* 3) آخر ٤ غلط → صفر نتايج */
r = await call('/api/my-orders?phone=01012345678&last4=0000', '9.9.9.2');
d = await r.json();
check('wrong last4 -> empty list', r.status === 200 && d.ok && d.count === 0);

/* 4) رقم غلط → 400 */
r = await call('/api/my-orders?phone=12345&last4=5678', '9.9.9.3');
check('bad phone -> 400', r.status === 400);

/* 5) رقم بصيغة 20.. يتقبل */
r = await call('/api/my-orders?phone=201012345678&last4=5678', '9.9.9.4');
d = await r.json();
check('+20 phone format accepted', r.status === 200 && d.count === 2);

/* 6) كود الطلب + آخر ٤ */
r = await call('/api/my-order?id=aaaa1111bbbb2222cccc&last4=5678', '9.9.9.5');
d = await r.json();
check('my-order by code ok', r.status === 200 && d.ok && d.order.id === 'aaaa1111bbbb2222cccc');

/* 7) كود الطلب بكود آخر ٤ غلط */
r = await call('/api/my-order?id=aaaa1111bbbb2222cccc&last4=1234', '9.9.9.6');
check('my-order wrong last4 -> 404', r.status === 404);

/* 8) حد المحاولات لكل IP */
let limited = false;
for (let i = 0; i < 130; i++) {
  const rr = await call('/api/my-orders?phone=01012345678&last4=5678', '8.8.8.8');
  if (rr.status === 429) { limited = true; break; }
}
check('rate limit kicks in per IP', limited);

/* 9) مفيش تسريب لأرقام تانية */
r = await call('/api/my-orders?phone=01198765432&last4=7777', '7.7.7.7');
d = await r.json();
check('other phone sees only its own order', d.ok && d.count === 1 && d.orders[0].id === 'gggg5555hhhh6666iiii', JSON.stringify(d).slice(0, 200));

/* 10) طريقة غير GET */
r = await worker.fetch(new Request('https://x.workers.dev/api/my-orders', { method: 'POST' }), env);
check('POST -> 405', r.status === 405);

/* 11) خدمة سوشيال: آخر ٤ من اليوزرنيم (مع @ و _ ) */
r = await call('/api/my-orders?phone=01234567890&ref=cial', '6.6.6.1');
d = await r.json();
check('social order found by username tail', r.status === 200 && d.count === 1 && d.orders[0].id === social.id, JSON.stringify(d).slice(0, 160));

/* 12) نفس البحث بحروف كابيتال و @ */
r = await call('/api/my-orders?phone=01234567890&ref=%40CIAL', '6.6.6.2');
d = await r.json();
check('username match ignores case and @', d.ok && d.count === 1);

/* 13) البحث بكود الطلب مع رقم المحفظة */
r = await call('/api/my-orders?phone=01234567890&ref=jjjj7777kkkk8888llll', '6.6.6.3');
d = await r.json();
check('order code lookup with phone', d.ok && d.count === 1 && d.orders[0].id === social.id, JSON.stringify(d).slice(0, 160));

/* 14) كود الطلب مع رقم غلط */
r = await call('/api/my-orders?phone=01198765432&ref=jjjj7777kkkk8888llll', '6.6.6.4');
d = await r.json();
check('order code with wrong phone -> empty', d.ok && d.count === 0);

/* 15) كود الطلب + آخر ٤ من اليوزرنيم */
r = await call('/api/my-order?id=jjjj7777kkkk8888llll&ref=CIAL', '6.6.6.5');
d = await r.json();
check('my-order by code with username tail', r.status === 200 && d.ok && d.order.id === social.id);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
