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

const ALLOWED = ['id', 'name', 'amount', 'status', 'createdAt'];

/* 1) health */
let r = await call('/api/health');
let d = await r.json();
check('health ok + kv bound', r.status === 200 && d.ok === true && d.kv === true, JSON.stringify(d));
check('version is 1.2.0', d.version === '1.2.0', String(d.version));

/* 2) رقم لوحده بيرجّع كل طلبات الرقم */
r = await call('/api/my-orders?phone=01012345678', '9.9.9.1');
d = await r.json();
check('phone alone returns both orders', r.status === 200 && d.ok && d.count === 2, JSON.stringify(d).slice(0, 200));
check('statuses computed (paid + pending)', d.orders.some((o) => o.status === 'paid') && d.orders.some((o) => o.status === 'pending'));

/* 3) مفيش أي بيانات زيادة في الرد */
const keys = new Set();
d.orders.forEach((o) => Object.keys(o).forEach((k) => keys.add(k)));
check('response only has allowed fields', [...keys].every((k) => ALLOWED.includes(k)), [...keys].join(','));
check('no playerId / phone / uc / payTo', d.orders.every((o) => o.playerId === undefined && o.phone === undefined && o.uc === undefined));

/* 4) كل الخدمات: رقم طلب سوشيال بيرجّع طلبه */
r = await call('/api/my-orders?phone=01234567890', '9.9.9.2');
d = await r.json();
check('social service order returned by phone', r.status === 200 && d.count === 1 && d.orders[0].name === 'متابعين تيك توك', JSON.stringify(d).slice(0, 160));

/* 5) رقم مفيش عليه طلبات → لستة فاضية */
r = await call('/api/my-orders?phone=01000000000', '9.9.9.3');
d = await r.json();
check('phone with no orders -> empty list', r.status === 200 && d.ok && d.count === 0);

/* 6) أرقام غلط الطول أو الصيغة → 400 */
for (const bad of ['0100000009', '010000000999', '01312345678', '12345', '', '201012345678']) {
  const rr = await call('/api/my-orders?phone=' + encodeURIComponent(bad), '9.9.9.4');
  check('bad phone rejected: "' + bad + '"', rr.status === 400);
}

/* 7) رقم تاني مبيشوفش طلبات غيره */
r = await call('/api/my-orders?phone=01198765432', '7.7.7.7');
d = await r.json();
check('other phone sees only its own order', d.ok && d.count === 1 && d.orders[0].id === 'gggg5555hhhh6666iiii', JSON.stringify(d).slice(0, 200));

/* 8) حد المحاولات لكل IP = 30/ساعة */
let limited = false;
let seen = 0;
for (let i = 0; i < 40; i++) {
  const rr = await call('/api/my-orders?phone=01012345678', '8.8.8.8');
  if (rr.status === 429) { limited = true; break; }
  seen++;
}
check('rate limit per IP at 30', limited && seen === 30, 'passed ' + seen);

/* 9) طريقة غير GET */
r = await worker.fetch(new Request('https://x.workers.dev/api/my-orders', { method: 'POST' }), env);
check('POST -> 405', r.status === 405);

/* 10) تتبع بكود الطلب اتشال خالص */
r = await call('/api/my-order?id=aaaa1111bbbb2222cccc', '5.5.5.5');
check('my-order endpoint removed -> 404', r.status === 404);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
