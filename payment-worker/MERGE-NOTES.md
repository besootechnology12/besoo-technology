# ملاحظات دمج — تغييرات الدفع على الموقع

الملفات دي **جديدة** ومش بتلمس أي حاجة موجودة:

```
order.html
orders.html
assets/css/pay.css
assets/js/pay.js
assets/js/orders.js
payment-worker/            (worker.js, wrangler.toml, README-AR.md, test.mjs)
```

الملفات دي اتعدلت **بس بإضافات**:

## 1) `assets/js/config.js` — بلوك جديد في الآخر

جوه `window.BESOO`، بعد `links` وقبل القوس الأخير:

```js
  /* الدفع الأونلاين (فودافون كاش) — سيبها فاضية وهي مقفولة */
  payment: {
    apiBase: '',              // رابط الـ Worker بعد النشر
    ordersPage: 'orders.html'
  }
```

> ⚠️ الأسعار (`packs`) **متلمستش خالص**. أي تعديل في الأسعار من أي حد تاني
> بيتحط عادي، الملف ده مجرد إضافة بلوك جديد.

## 2) `assets/js/site.js` — فرع واحد جوه `paintLinks`

```js
      else if (key === 'pay-order') {
        var pk = findPack(uc);
        var hasPrice = pk && typeof pk.price === 'number' && isFinite(pk.price);
        if (C.payment && C.payment.apiBase && hasPrice) url = 'order.html?uc=' + uc;
      }
```

## 3) `index.html` — سطر واحد جوه كل كارت باقة

بعد لينك واتساب، لكل باقة (60 / 325 / 660 / 1800 / 3850 / 8100):

```html
<a class="pack__alt pack__alt--pay" href="order.html" data-link="pay-order" data-uc="660" hidden>
  <svg class="btn__ic" aria-hidden="true"><use href="#i-bolt"/></svg> أو ادفع أونلاين بفودافون كاش
</a>
```

اللينك `hidden` بشكل افتراضي، ومش بيظهر غير لما `payment.apiBase` يبقى فيه رابط
والباقة ليها سعر. يعني **نشر الملفات دي لوحدها مش بيغيّر أي حاجة بيشوفها العميل**.

> لو صفحة الهبوط اتعملها ريديزاين، السطر ده لازم يتضاف في الكارت الجديد بنفس
> الـ `data-uc`. لو اتنسي، الدفع الأونلاين مش هيظهر من الرئيسية، وصفحة
> `order.html` هتفضل شغالة لو حد وصلها بالرابط.

## أسعار لازم تتطابق

`PACKS_JSON` في الـ Worker لازم يساوي الأسعار اللي في `config.js`:

| UC | السعر |
|---|---|
| 60 | 55 |
| 325 | 279 |
| 660 | 549 |
| 1800 | 1399 |
| 3850 | 2750 |
| 8100 | 5499 |
