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

  packs: [
    { uc: 60,   price: null, name: 'باقة البداية',  hot: false },
    { uc: 325,  price: null, name: 'باقة صغيرة',   hot: false },
    { uc: 660,  price: null, name: 'باقة شائعة',   hot: true  },
    { uc: 1800, price: null, name: 'باقة متوسطة',  hot: false },
    { uc: 3850, price: null, name: 'باقة كبيرة',   hot: false },
    { uc: 8100, price: null, name: 'أكبر باقة',    hot: false }
  ],

  /* ---------------------------------------------------------------
     2) لينكات التواصل
     --------------------------------------------------------------- */
  links: {
    telegram:        'https://t.me/Besoo199',
    telegramChannel: 'https://t.me/besootechnology12',
    youtube:         'https://youtube.com/@besootechnology12',
    /* تيك توك: حط الهاندل هنا بالشكل https://www.tiktok.com/@handle
       لو سبتها فاضية، الزرار مش هيظهر على الموقع */
    tiktok:          'https://www.tiktok.com/@besoo_technology',
    whatsapp:        'https://wa.me/201212117683?text=%D8%B9%D8%A7%D9%8A%D8%B2+%D8%A3%D8%B4%D8%AD%D9%86+%D8%B4%D8%AF%D8%A7%D8%AA+%D8%A8%D8%A8%D8%AC%D9%8A+%D9%85%D9%88%D8%A8%D8%A7%D9%8A%D9%84',
    whatsappByUc: {
      60:   'https://wa.me/201212117683?text=%D8%B9%D8%A7%D9%8A%D8%B2+%D8%A3%D8%B4%D8%AD%D9%86+%D8%A8%D8%A7%D9%82%D8%A9+60+UC',
      325:  'https://wa.me/201212117683?text=%D8%B9%D8%A7%D9%8A%D8%B2+%D8%A3%D8%B4%D8%AD%D9%86+%D8%A8%D8%A7%D9%82%D8%A9+325+UC',
      660:  'https://wa.me/201212117683?text=%D8%B9%D8%A7%D9%8A%D8%B2+%D8%A3%D8%B4%D8%AD%D9%86+%D8%A8%D8%A7%D9%82%D8%A9+660+UC',
      1800: 'https://wa.me/201212117683?text=%D8%B9%D8%A7%D9%8A%D8%B2+%D8%A3%D8%B4%D8%AD%D9%86+%D8%A8%D8%A7%D9%82%D8%A9+1800+UC',
      3850: 'https://wa.me/201212117683?text=%D8%B9%D8%A7%D9%8A%D8%B2+%D8%A3%D8%B4%D8%AD%D9%86+%D8%A8%D8%A7%D9%82%D8%A9+3850+UC',
      8100: 'https://wa.me/201212117683?text=%D8%B9%D8%A7%D9%8A%D8%B2+%D8%A3%D8%B4%D8%AD%D9%86+%D8%A8%D8%A7%D9%82%D8%A9+8100+UC'
    }
  },


};
