/* =======================================================================
   إعدادات الموقع — كل حاجة بتتغير من هنا
   (المتغير عالمي باسم BESOO عشان site.js يقراه)
   ======================================================================= */

window.BESOO = {

  /* ---------------------------------------------------------------
     1) الأسعار
     حط سعر الباقة بالجنيه مكان null  →  مثال:  price: 95
     سيبها null وهتظهر "السعر يتحدد قريبًا"
     --------------------------------------------------------------- */
  currency: 'ج.م',

  /* باقات مخفية عن الزوار: مش بتظهر في شبكة صفحة الطلب ولا في البحث،
     لكن لينك order.html?uc=<الرقم> بيفضل شغال (للتجربة) */
  hiddenPacks: [5],

  packs: [
    { uc: 60,   price: 55, name: 'باقة البداية',  hot: false },
    { uc: 325,  price: 279, name: 'باقة صغيرة',   hot: false },
    { uc: 660,  price: 549, name: 'باقة شائعة',   hot: true  },
    { uc: 1800, price: 1399, name: 'باقة متوسطة',  hot: false },
    { uc: 3850, price: 2750, name: 'باقة كبيرة',   hot: false },
    { uc: 8100, price: 5499, name: 'أكبر باقة',    hot: false }
  ],

  /* ---------------------------------------------------------------
     2) لينكات التواصل
     --------------------------------------------------------------- */
  links: {
    telegram:        'https://t.me/BesooSocial',
    telegramChannel: 'https://t.me/besootechnology12',
    support:         'https://t.me/BesooSocial',
    youtube:         'https://youtube.com/@besootechnology12',
    /* تيك توك: حط الهاندل هنا بالشكل https://www.tiktok.com/@handle
       لو سبتها فاضية، الزرار مش هيظهر على الموقع */
    tiktok:          'https://www.tiktok.com/@besoo_technology',
  },


  /* الألعاب: أي لعبة جديدة = بلوك واحد هنا، مفيش أي تعديل في الكود */
  /* الخدمات: كل خدمة بلوك هنا. packs فاضية = كارت «تواصل معنا للطلب» بدون أسعار */
  services: [
    {
      id: 'pubg',
      name: 'PUBG MOBILE',
      tagline: 'شحن شدات UC مباشرة على حسابك',
      logo: 'assets/img/pubg-icon.webp',
      unit: 'UC',
      packs: [
    { uc: 60,   price: 55, name: 'باقة البداية',  hot: false },
    { uc: 325,  price: 279, name: 'باقة صغيرة',   hot: false },
    { uc: 660,  price: 549, name: 'باقة شائعة',   hot: true  },
    { uc: 1800, price: 1399, name: 'باقة متوسطة',  hot: false },
    { uc: 3850, price: 2750, name: 'باقة كبيرة',   hot: false },
    { uc: 8100, price: 5499, name: 'أكبر باقة',    hot: false }
      ]
    },
    {
      id: 'social',
      name: 'متابعون ولايكات',
      tagline: 'متابعون، لايكات، ومشاهدات لمنصات التواصل',
      logo: '',
      icon: 'i-people',
      unit: '',
      contactOnly: true,
      packs: []
    },
    {
      id: 'other-games',
      name: 'ألعاب أخرى',
      tagline: 'شحن ألعاب وباقات داخل التطبيقات حسب الطلب',
      logo: '',
      icon: 'i-gamepad',
      unit: '',
      contactOnly: true,
      packs: []
    },
    /* خدمة تجريبية للتأكد من التحويل — مخفية عن الزوار (hidden: true)،
       وباقتها مخفية من شبكة صفحة الطلب، لكن order.html?uc=5 لسه شغال للتجربة */
    {
      id: 'test-service',
      hidden: true,
      name: 'خدمة تجريبية',
      tagline: 'خدمة تجريبية بسعر 5 جنيه للتأكد من التحويل — للتجربة فقط',
      logo: '',
      icon: 'i-bolt',
      unit: 'جنيه',
      packs: [
        { uc: 5, price: 5, name: 'خدمة تجريبية', hot: false }
      ]
    }
  ],
  /* الدفع الأونلاين — apiBase فاضي = الدفع مقفول والطلب بيرجع لتليجرام */
  payment: {
    apiBase: 'https://besoo-payments.besootechnology.workers.dev',              /* رابط الـ Worker بعد النشر، مثال: https://besoo-payments.<account>.workers.dev */
    /* رابط سيرفر استرجاع الطلبات (worker مستقل، قراءة فقط).
       سيبها فاضية وهيستخدم apiBase، ولو السيرفر مش منشور بتظهر رسالة
       «غير متاحة الآن» وتفضل صفحة طلباتي محتاجة السيرفر. */
    ordersApi: 'https://besoo-orders.besootechnology.workers.dev',
    ordersPage: 'orders.html',
    /* مفتاح VAPID العام لإشعارات الموقع (الخاص محفوظ كسر على سيرفر الطلبات) */
    vapidPublicKey: 'BOCY_g_fApav-383-CnuSOB4XAqGPzngJPoJyZ2fW-Y3QZsIoeLZVcAzUMJRd05CbTz145v41kYjZ6f1tYpieLA'
  }

};
