// v5 screens. Rendered from strings: ?t=day|night for the theme, ?s=<id> for one screen alone (screenshots).
// ILLUSTRATIONS comes from design/explore/src/illustrations.js (bundled by build.mjs).

const icon = {
  pin: `<svg viewBox="0 0 120 120" class="il" width="120" height="120"><ellipse cx="60" cy="104" rx="30" ry="7" fill="#000" opacity=".12"/><path d="M60 14c-20 0-34 15-34 33 0 24 34 55 34 55s34-31 34-55c0-18-14-33-34-33z" fill="#0F5C5C"/><path d="M60 14c-20 0-34 15-34 33 0 6 2 12 5 18 6-20 18-36 41-48-4-2-8-3-12-3z" fill="#147272"/><circle cx="60" cy="46" r="13" fill="#FAF8F2"/></svg>`,
  bell: `<svg viewBox="0 0 120 120" class="il" width="120" height="120"><ellipse cx="60" cy="106" rx="28" ry="6" fill="#000" opacity=".12"/><circle cx="60" cy="92" r="10" fill="#E5AE18"/><path d="M60 18c-19 0-30 14-30 32v20l-10 14h80L90 70V50c0-18-11-32-30-32z" fill="#FFC629"/><path d="M60 18c-19 0-30 14-30 32v20l-10 14h22c-3-20 0-48 18-66z" fill="#FFD65C"/><rect x="54" y="10" width="12" height="12" rx="6" fill="#E5AE18"/><circle cx="92" cy="30" r="12" fill="#B91C1C"/></svg>`,
  receipt: `<svg viewBox="0 0 120 120" class="il" width="120" height="120"><ellipse cx="60" cy="108" rx="30" ry="6" fill="#000" opacity=".12"/><path d="M30 14h60v88l-10-7-10 7-10-7-10 7-10-7-10 7z" fill="#FFFFFF"/><path d="M30 14h14v88l-4-3-10 3z" fill="#EFEAE0"/><rect x="40" y="32" width="40" height="6" rx="3" fill="#3D464E"/><rect x="40" y="48" width="28" height="5" rx="2.5" fill="#C9C2B2"/><rect x="40" y="60" width="34" height="5" rx="2.5" fill="#C9C2B2"/><rect x="40" y="78" width="40" height="8" rx="4" fill="#0F5C5C"/></svg>`,
  battery: `<svg viewBox="0 0 120 120" class="il" width="120" height="120"><ellipse cx="60" cy="108" rx="26" ry="6" fill="#000" opacity=".12"/><rect x="48" y="10" width="24" height="10" rx="4" fill="#3D464E"/><rect x="34" y="18" width="52" height="84" rx="12" fill="#3D464E"/><rect x="40" y="24" width="40" height="72" rx="8" fill="#FAF8F2"/><rect x="40" y="52" width="40" height="44" rx="8" fill="#0F5C5C"/><path d="M64 34 50 60h10l-4 22 16-30H62z" fill="#FFC629"/></svg>`,
  moon: `<svg viewBox="0 0 120 120" class="il" width="120" height="120"><ellipse cx="60" cy="108" rx="30" ry="6" fill="#000" opacity=".12"/><path d="M74 16a40 40 0 1 0 30 56A34 34 0 0 1 74 16z" fill="#FFC629"/><path d="M74 16a40 40 0 0 0-46 40c0 6 1 11 3 16 2-30 20-50 43-56z" fill="#FFD65C"/><circle cx="96" cy="26" r="4" fill="#0F5C5C"/><circle cx="104" cy="44" r="2.5" fill="#0F5C5C"/></svg>`,
  away: `<svg viewBox="0 0 120 120" class="il" width="120" height="120"><ellipse cx="60" cy="106" rx="40" ry="8" fill="#000" opacity=".1"/><path d="M14 92c14-6 30-4 46 2s30 6 46 0" stroke="#0F5C5C" stroke-width="8" fill="none" stroke-linecap="round"/><path d="M78 16c-11 0-19 8-19 18 0 13 19 31 19 31s19-18 19-31c0-10-8-18-19-18z" fill="#B91C1C"/><circle cx="78" cy="34" r="7" fill="#FAF8F2"/><rect x="18" y="50" width="34" height="30" rx="6" fill="#E6DFCE"/><rect x="26" y="40" width="18" height="12" rx="3" fill="#C9C2B2"/></svg>`,
  wifi: `<svg viewBox="0 0 120 120" class="il" width="120" height="120"><ellipse cx="60" cy="106" rx="26" ry="6" fill="#000" opacity=".12"/><path d="M14 46a66 66 0 0 1 92 0" stroke="#C9C2B2" stroke-width="10" fill="none" stroke-linecap="round"/><path d="M30 62a42 42 0 0 1 60 0" stroke="#C9C2B2" stroke-width="10" fill="none" stroke-linecap="round"/><path d="M46 78a20 20 0 0 1 28 0" stroke="#3D464E" stroke-width="10" fill="none" stroke-linecap="round"/><circle cx="60" cy="94" r="7" fill="#3D464E"/><path d="M24 20 96 98" stroke="#B91C1C" stroke-width="9" stroke-linecap="round"/></svg>`,
  update: `<svg viewBox="0 0 120 120" class="il" width="120" height="120"><ellipse cx="60" cy="108" rx="24" ry="6" fill="#000" opacity=".12"/><rect x="34" y="8" width="52" height="96" rx="12" fill="#3D464E"/><rect x="40" y="18" width="40" height="76" rx="6" fill="#FFC629"/><path d="M60 36v34M46 56l14 14 14-14" stroke="#14171C" stroke-width="8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  bag: `<svg viewBox="0 0 120 120" class="il" width="120" height="120"><ellipse cx="60" cy="108" rx="34" ry="6" fill="#000" opacity=".12"/><path d="M42 34c0-12 8-20 18-20s18 8 18 20" stroke="#0A4040" stroke-width="7" fill="none" stroke-linecap="round"/><path d="M24 34h72l-6 70H30z" fill="#0F5C5C"/><path d="M24 34h22l-4 70H30z" fill="#147272"/><rect x="44" y="56" width="32" height="8" rx="4" fill="#FFC629"/><rect x="50" y="70" width="20" height="6" rx="3" fill="#E0EFED"/></svg>`,
  photo: `<svg viewBox="0 0 64 64" width="64" height="64"><rect width="64" height="64" rx="14" fill="#E6DFCE"/><path d="M14 16h36v34l-5-3-5 3-5-3-5 3-5-3-6 3z" fill="#fff"/><rect x="20" y="24" width="22" height="4" rx="2" fill="#3D464E"/><rect x="20" y="33" width="16" height="3" rx="1.5" fill="#C9C2B2"/><rect x="20" y="40" width="22" height="5" rx="2.5" fill="#0F5C5C"/></svg>`,
};

const ui = {
  pin: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6a2.5 2.5 0 0 1 0 5.5z"/></svg>`,
  list: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="5" width="16" height="3" rx="1.5"/><rect x="4" y="11" width="16" height="3" rx="1.5"/><rect x="4" y="17" width="10" height="3" rx="1.5"/></svg>`,
  chat: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3z"/></svg>`,
  moon: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M15 3a9 9 0 1 0 6 13A8 8 0 0 1 15 3z"/></svg>`,
  doc: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 2h9l5 5v15H6z"/></svg>`,
  out: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M10 4H5v16h5v-2H7V6h3zm6 3-1.4 1.4 2.6 2.6H9v2h8.2l-2.6 2.6L16 17l5-5z"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 3h6l1 2h4v2H4V5h4zM6 9h12l-1 12H7z"/></svg>`,
  phone: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1z"/></svg>`,
  star: (on) => `<svg viewBox="0 0 24 24"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z" fill="${on ? 'var(--yellow)' : 'var(--paper-press)'}"/></svg>`,
};

const status = (onYellow) => `<div class="status${onYellow ? ' on-yellow' : ''}"><span>11:20</span><span class="sys"><i></i><i></i><b></b></span></div>`;
const nav = `<div class="navbar"><i></i></div>`;
const rider = () => ILLUSTRATIONS.riderMotoSide;

// Every screen: [id, caption, html]. Text follows the app's voice: Egyptian Arabic, short, says what happens next.
const screens = [
  ['c-splash', 'الزبون · البداية', `
    <div class="phone" style="background:var(--yellow);color:var(--on-yellow)">
      ${status(true)}
      <div class="body" style="justify-content:center;align-items:center;text-align:center">
        <div style="font-size:52px;font-weight:700">مشوار</div>
        <div class="b16" style="color:rgba(20,23,28,.78)">منيا القمح</div>
      </div>
      <div style="display:flex;justify-content:center;padding-bottom:48px">${rider()}</div>
      ${nav}
    </div>`],

  ['c-onb-1', 'الزبون · تعريف ١ من ٣ (أول مرة بس)', onboarding(1, icon.bag, 'اكتب أي حاجة عايزها', 'عيش، دوا بروشتة، قطعة غيار، ورق من مصلحة. اكتبها زي ما بتقولها.', 'التالي')],
  ['c-onb-2', 'الزبون · تعريف ٢ من ٣', onboarding(2, icon.receipt, 'المندوب بيشتريها ويبعتلك السعر', 'لو السعر أعلى من ميزانيتك، مش هيشتري غير لما توافق.', 'التالي')],
  ['c-onb-3', 'الزبون · تعريف ٣ من ٣', onboarding(3, null, 'وتدفع لما توصلك', 'كاش للمندوب على الباب. تتابعه على الخريطة لحد ما يوصل.', 'يلا نبدأ')],

  ['c-perm-location', 'الزبون · قبل طلب إذن الموقع', permission(icon.pin, 'نوصلك فين؟', 'بنستخدم مكانك عشان نحدد عنوان التوصيل بس. مش بنتابعك وأنت مش طالب.', 'استخدم مكاني', 'هكتب العنوان بنفسي')],
  ['c-perm-notif', 'الزبون · قبل طلب إذن الإشعارات', permission(icon.bell, 'نقولك أول بأول', 'لما السعر يتسجل، ولما المندوب يقرّب منك. مفيش إعلانات.', 'شغّل الإشعارات', 'مش دلوقتي')],

  ['c-price', 'الزبون · السعر أعلى من الميزانية', `
    <div class="phone">
      ${status()}
      <div class="body gap16" style="padding-top:8px">
        <div class="s14">كريم في محل قطع غيار الترعة</div>
        <div class="q28">السعر أعلى من ميزانيتك</div>
        <div class="price-pair">
          <div><div class="s14">ميزانيتك</div><div class="t20"><span class="num">150</span> ج.م</div></div>
          <div class="over"><div class="s14">السعر في المحل</div><div class="t20"><span class="num">190</span> ج.م</div><div class="over-tag">أعلى بـ <span class="num">40</span> ج.م</div></div>
        </div>
        <div class="card row">${icon.photo}<div><div class="b16 ink">صورة الفاتورة</div><div class="s14">فلتر زيت موتور + بوجيهين</div></div></div>
        <div class="row between"><span class="b16">الإجمالي مع التوصيل</span><span class="t20"><span class="num">210</span> ج.م</span></div>
        <div class="s14">كريم مستني ردك في المحل. لو مش موافق، الطلب بيتلغي من غير ما تدفع حاجة.</div>
      </div>
      <div class="foot">
        <button class="btn">موافق على <span class="num">190</span> ج.م</button>
        <button class="btn decline">مش موافق، الغي الطلب</button>
        <button class="link">اتصل بكريم</button>
      </div>
      ${nav}
    </div>`],

  ['c-delivered', 'الزبون · بعد التسليم', `
    <div class="phone">
      <div class="field">${status(true)}
        <div class="q28" style="margin-top:8px">وصل طلبك</div>
        <div class="b16">كريم سلّم <span class="num">11:42</span> · خد <span class="num">34</span> دقيقة</div>
        <div style="display:flex;justify-content:flex-end;margin-top:-8px">${rider()}</div>
      </div>
      <div class="body gap16" style="padding-top:16px">
        <div class="card gap8">
          <div class="row between"><span class="b16">الطلب</span><span class="b16 ink"><span class="num">130</span> ج.م</span></div>
          <div class="row between"><span class="b16">التوصيل</span><span class="b16 ink"><span class="num">20</span> ج.م</span></div>
          <div class="row between"><span class="t20">دفعت كاش</span><span class="t20"><span class="num">150</span> ج.م</span></div>
        </div>
        <div class="center t20">إيه رأيك في المشوار؟</div>
        <div class="stars">${[1, 1, 1, 1, 0].map(ui.star).join('')}</div>
        <div class="chips" style="justify-content:center"><span class="chip on">سريع</span><span class="chip on">محترم</span><span class="chip">السعر مظبوط</span><span class="chip">حاجة غلط</span></div>
      </div>
      <div class="foot">
        <button class="btn">ابعت التقييم</button>
        <button class="link">اطلب نفس الطلب تاني</button>
      </div>
      ${nav}
    </div>`],

  ['c-account', 'الزبون · حسابي', `
    <div class="phone">
      ${status()}
      <div class="body gap16" style="padding-top:8px">
        <div class="q28">حسابي</div>
        <div class="card row"><div class="ico" style="width:52px;height:52px;border-radius:16px;background:var(--yellow);color:var(--on-yellow);font-weight:700;font-size:22px">س</div><div><div class="t20">سلمى</div><div class="s14 num">010 0000 0011</div></div></div>
        <div class="list">
          <div class="item"><span class="ico">${ui.pin}</span>عناويني<span class="end"><span class="num">2</span></span></div>
          <div class="item"><span class="ico">${ui.list}</span>طلباتي</div>
          <div class="item"><span class="ico">${ui.chat}</span>المساعدة على واتساب</div>
          <div class="item"><span class="ico">${ui.moon}</span>الوضع الليلي<span class="end">زي الموبايل</span></div>
        </div>
        <div class="list">
          <div class="item"><span class="ico">${ui.doc}</span>الخصوصية والشروط</div>
          <div class="item"><span class="ico">${ui.out}</span>تسجيل الخروج</div>
          <div class="item red"><span class="ico" style="color:var(--red)">${ui.trash}</span>حذف الحساب</div>
        </div>
      </div>
      ${nav}
    </div>`],

  ['c-delete', 'الزبون · تأكيد حذف الحساب', `
    <div class="phone">
      ${status()}
      <div class="body" style="padding-top:8px"><div class="q28">حسابي</div></div>
      <div class="scrim"></div>
      <div class="sheet gap16">
        <div class="grip"></div>
        <div class="q28">تحذف حسابك؟</div>
        <div class="b16">هنمسح اسمك وعناوينك وصورك. الفواتير بتفضل عندنا سنة عشان الحسابات، من غير اسمك.</div>
        <div class="b16 ink">مينفعش ترجّع الحساب بعد الحذف.</div>
        <div style="padding-bottom:8px" class="gap8">
          <button class="btn decline">احذف حسابي</button>
          <button class="btn paper">رجوع</button>
        </div>
        ${nav}
      </div>
    </div>`],

  ['c-closed', 'الزبون · مقفولين دلوقتي', emptyState(icon.moon, 'مقفولين دلوقتي', 'بنشتغل من <span class="num">9</span> الصبح لـ <span class="num">12</span> بالليل. نرجع بكرة الساعة <span class="num">9</span>.', 'فكّرني لما تفتحوا', null)],
  ['c-away', 'الزبون · العنوان برا منطقة التوصيل', emptyState(icon.away, 'لسه مش بنوصل هنا', 'بنوصل جوه منيا القمح بس دلوقتي. اختار عنوان جوه البلد.', 'غيّر العنوان', null)],
  ['c-offline', 'الزبون · مفيش إنترنت', emptyState(icon.wifi, 'مفيش إنترنت', 'طلبك متسجل على الموبايل، وهيتبعت لوحده أول ما النت يرجع.', 'جرّب تاني', null)],
  ['c-update', 'التطبيقين · لازم تحديث', emptyState(icon.update, 'فيه نسخة جديدة', 'النسخة اللي عندك مبقتش تشتغل. حدّث من Google Play وكمّل.', 'حدّث التطبيق', null)],
  ['c-empty', 'الزبون · طلباتي فاضية', `
    <div class="phone">
      ${status()}
      <div class="body" style="padding-top:8px"><div class="q28">طلباتي</div>
        <div class="grow" style="display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center" >
          ${icon.bag}<div class="t20" style="margin-top:16px">لسه مطلبتش حاجة</div><div class="b16">أول طلب هيظهر هنا، وتقدر تطلبه تاني بضغطة.</div>
        </div>
      </div>
      <div class="foot"><button class="btn">اطلب أول طلب</button></div>
      ${nav}
    </div>`],

  ['k-lock', 'المندوب · عرض والموبايل مقفول (إشعار ملء الشاشة بصوت)', `
    <div class="phone lock">
      ${status()}
      <div class="clock">11:20</div>
      <div class="lockdate">الجمعة <span class="num">11</span> ديسمبر</div>
      <div class="grow"></div>
      <div style="margin:0 12px 12px;border-radius:24px;overflow:hidden;background:var(--yellow);color:var(--on-yellow);padding:18px">
        <div class="row between"><span style="font-weight:600">طلب جديد · مشوار</span><span class="num" style="font-weight:600">38 ث</span></div>
        <div class="bar" style="margin:10px 0 14px"><i style="width:84%"></i></div>
        <div class="big"><span class="num">20</span> ج.م</div>
        <div class="t20" style="margin-top:6px">محل قطع غيار الترعة</div>
        <div class="s14" style="color:rgba(20,23,28,.78)">وسط البلد · كاش</div>
        <div class="row" style="margin-top:16px;gap:10px">
          <button class="btn" style="flex:2;background:#14171C;color:#fff">قبول</button>
          <button class="btn" style="flex:1;background:rgba(20,23,28,.12);color:#14171C;box-shadow:none">رفض</button>
        </div>
      </div>
      ${nav}
    </div>`],

  ['k-battery', 'المندوب · أول وردية: البطارية', permission(icon.battery, 'خلّي الوردية شغالة والشاشة مقفولة', 'موبايلات كتير بتقفل التطبيق عشان توفر بطارية، وساعتها الطلبات مش هتوصلك ومكانك مش هيتبعت. اسمح لمشوار يفضل شغال في الخلفية وأنت في الوردية بس.', 'اسمح', 'بعدين')],

  ['k-problem', 'المندوب · فيه مشكلة', `
    <div class="phone">
      ${status()}
      <div class="body" style="padding-top:8px"><div class="q28">في المحل</div></div>
      <div class="scrim"></div>
      <div class="sheet gap16">
        <div class="grip"></div>
        <div class="q28">فيه مشكلة؟</div>
        <div class="chips" style="flex-direction:column;align-items:stretch">
          <span class="chip on" style="height:52px;font-size:16px">المحل مقفول</span>
          <span class="chip" style="height:52px;font-size:16px">الحاجة مش موجودة</span>
          <span class="chip" style="height:52px;font-size:16px">الزبون مش بيرد</span>
          <span class="chip" style="height:52px;font-size:16px">العنوان مش واضح</span>
        </div>
        <div class="s14">الإدارة بتقرر: تستنى، تغيّر المحل، أو تلغي الطلب. الطلب مش بيتقفل من عندك.</div>
        <div style="padding-bottom:8px"><button class="btn">${ui.phone.replace('<svg', '<svg width="22" height="22"')} اتصل بالإدارة</button></div>
        ${nav}
      </div>
    </div>`],
];

function onboarding(step, art, title, body, cta) {
  return `
    <div class="phone">
      <div class="field" style="height:400px;display:flex;flex-direction:column">${status(true)}
        <div class="row between"><span></span><span class="b16" style="font-weight:600">تخطي</span></div>
        <div class="grow" style="display:flex;align-items:flex-end;justify-content:center">${art ? art.replace('width="120" height="120"', 'width="200" height="200"') : rider()}</div>
      </div>
      <div class="body gap16" style="padding-top:28px">
        <div class="q28">${title}</div>
        <div class="b16">${body}</div>
      </div>
      <div class="foot">
        <div class="dots" style="margin-bottom:18px">${[1, 2, 3].map((i) => `<i class="${i === step ? 'on' : ''}"></i>`).join('')}</div>
        <button class="btn">${cta}</button>
      </div>
      ${nav}
    </div>`;
}

function permission(art, title, body, cta, later) {
  return `
    <div class="phone">
      ${status()}
      <div class="body" style="justify-content:center">
        <div class="mx-auto">${art}</div>
        <div class="q28" style="margin-top:24px">${title}</div>
        <div class="b16" style="margin-top:10px">${body}</div>
      </div>
      <div class="foot">
        <button class="btn">${cta}</button>
        <button class="link">${later}</button>
      </div>
      ${nav}
    </div>`;
}

function emptyState(art, title, body, cta, later) {
  return `
    <div class="phone">
      ${status()}
      <div class="body" style="justify-content:center;align-items:center;text-align:center">
        ${art}
        <div class="q28" style="margin-top:20px">${title}</div>
        <div class="b16" style="margin-top:8px">${body}</div>
      </div>
      <div class="foot">
        <button class="btn">${cta}</button>
        ${later ? `<button class="link">${later}</button>` : ''}
      </div>
      ${nav}
    </div>`;
}

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get('t') === 'night' ? 'night' : 'day';
const only = params.get('s');
if (only) document.body.classList.add('single');
document.getElementById('root').innerHTML = `<div class="gallery">${screens
  .filter(([id]) => !only || id === only)
  .map(([id, cap, html]) => `<figure data-id="${id}">${html}<figcaption class="cap">${cap}</figcaption></figure>`)
  .join('')}</div>`;
window.SCREEN_IDS = screens.map(([id]) => id);
