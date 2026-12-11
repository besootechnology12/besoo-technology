# استرجاع الطلبات من أي جهاز — خطوات النشر

الفكرة: العميل يفتح صفحة «طلباتي» ويكتب **رقم المحفظة** و**آخر ٤ أرقام من آيدي اللاعب**،
فيشوف كل طلباته حتى لو مسح بيانات المتصفح أو غيّر جهازه.

## إيه اللي بيحصل في السيرفر

- سيرفر مستقل (`besoo-orders`) **قراءة فقط** على نفس مخزن الطلبات اللي worker الدفع بيستخدمه.
- مفيش أي تعديل على worker الدفع ولا على طريقة الدفع، ومفيش أي كتابة في الطلبات.
- قبل عرض أي بيانات لازم يتحقق الطلبين:
  - رقم المحفظة **و** آخر ٤ أرقام من آيدي اللاعب، أو
  - كود الطلب **و** آخر ٤ أرقام من آيدي اللاعب.
- الرد فيه الباقة والمبلغ والحالة والتواريخ فقط. **مفيش آيدي كامل، مفيش رقم محفظة، ومفيش بيانات عميل تاني.**
- حد محاولات: ٢٠ محاولة في الساعة لكل IP، و١٠ محاولات في الساعة لكل رقم.
  مع ٤ أرقام بس للتخمين، التخمين بيبقى بلا فايدة عمليًا.
- في مسار بديل شغال من غير أي نشر: **كود الطلب** من صفحة «تتبع الطلب» بيعرض حالة الطلب على أي جهاز.

## النشر (٥ دقايق، مرة واحدة)

1. لوحة Cloudflare ← **Workers & Pages** ← **Create** ← **Worker**.
2. الاسم: `besoo-orders` ← **Deploy**.
3. **Edit code** ← امسح الكود اللي موجود ← الصق كل محتوى `orders-api.js` ← **Deploy**.
4. **Settings** ← **Bindings** ← **Add binding** ← **KV namespace**:
   - Variable name: `ORDERS`
   - KV namespace: نفس الـ namespace بتاع `besoo-payments` (اسمه عادة `besoo-orders`).
5. **Settings** ← **Variables** ← ضيف `ALLOWED_ORIGINS` = `https://besootechnology12.github.io`.
6. افتح `https://besoo-orders.<اسم-حسابك>.workers.dev/api/health` — لازم ترجع
   `{"ok":true,"service":"besoo-orders","version":"1.0.0","kv":true}`.
   لو `kv` طلعت `false`، الـ binding مش متضاف صح.
7. حط الرابط في `preview/assets/js/config.js` في `payment.ordersApi` (أو خليه فاضي لو
   حاطط المسارين على نفس الـ worker) وارفع.

### بالـ CLI (بديل)

```bash
cd payment-worker
# حط الـ KV namespace id في wrangler.orders.toml
npx wrangler deploy -c wrangler.orders.toml
```

## الاختبار

```bash
node orders-api.test.mjs      # 12 اختبار: التحقق، الإخفاء، الحد، عدم التسريب
```

## المسارات

| المسار | المدخلات | بيرجع |
| --- | --- | --- |
| `GET /api/health` | — | حالة السيرفر والـ KV |
| `GET /api/my-orders` | `phone`, `last4` | كل طلبات الرقم ده |
| `GET /api/my-order` | `id`, `last4` | طلب واحد بكوده |
