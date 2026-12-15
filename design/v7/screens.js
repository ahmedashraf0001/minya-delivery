// v7 (2026-12-15): logo options, "بنراجع طلبك" rebuilt, and a step 1 of its own for each category.
// Spliced into design/v6/index.html by build.mjs (it reuses v6's styles, illustrations and helpers).
document.head.insertAdjacentHTML('beforeend', `<style>
.logos { padding: 20px 16px; display: flex; flex-direction: column; gap: 18px; }
.logos .big { width: 132px; height: 132px; border-radius: 30px; overflow: hidden; margin: 0 auto; box-shadow: 0 6px 18px rgba(20,23,28,.18); }
.logos .big svg, .logos .ic svg { width: 100%; height: 100%; display: block; }
.wall { border-radius: 22px; padding: 18px 10px 14px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px 6px; }
.wall.day { background: linear-gradient(160deg, #9BB7C9, #D9C9B0); }
.wall.night { background: linear-gradient(160deg, #1B2330, #3A3340); }
.wall .app { display: flex; flex-direction: column; align-items: center; gap: 5px; font-size: 11px; color: #fff; text-shadow: 0 1px 2px rgba(0,0,0,.4); }
.wall .ic { width: 52px; height: 52px; border-radius: 50%; overflow: hidden; }
.wall .ph { width: 52px; height: 52px; border-radius: 50%; background: rgba(255,255,255,.35); }
.pair { display: flex; gap: 14px; justify-content: center; align-items: center; }
.pair .ic { width: 64px; height: 64px; border-radius: 16px; overflow: hidden; }
.timeline > div { display: flex; gap: 12px; align-items: flex-start; position: relative; padding-bottom: 14px; }
.timeline > div:not(:last-child)::after { content: ''; position: absolute; right: 13px; top: 28px; bottom: 0; width: 2px; background: var(--paper-press); }
.timeline > div.done:not(:last-child)::after { background: var(--teal); }
.timeline i { flex: none; width: 28px; height: 28px; border-radius: 10px; background: var(--paper); display: grid; place-items: center; font-style: normal; font-size: 14px; font-weight: 700; color: var(--ink-2); }
.timeline .done i { background: var(--teal); color: var(--on-teal); }
.timeline .now i { background: var(--yellow); color: #14171C; box-shadow: 0 0 0 4px rgba(255,198,41,.35); }
.timeline .t { font-size: 16px; font-weight: 600; line-height: 1.4; }
.timeline .d { font-size: 14px; color: var(--ink-2); }
.timeline .later .t { color: var(--ink-2); font-weight: 500; }
.ordercard { background: var(--surface); border-radius: 22px; padding: 16px; }
.ordercard .head { display: flex; gap: 10px; align-items: center; margin-bottom: 8px; }
.ordercard .head svg { width: 40px; height: 40px; }
.ordercard .thumbs { display: flex; gap: 8px; margin-top: 10px; }
.ordercard .thumbs span { width: 56px; height: 56px; border-radius: 12px; background: var(--paper-press); }
.facts { margin-top: 12px; display: grid; grid-template-columns: auto 1fr; gap: 6px 12px; font-size: 14px; }
.facts .k { color: var(--ink-2); }
.mag { position: absolute; width: 34px; height: 34px; border-radius: 50%; border: 5px solid #14171C; animation: scan 3s ease-in-out infinite; }
.mag::after { content: ''; position: absolute; width: 5px; height: 16px; background: #14171C; border-radius: 3px; left: 26px; top: 24px; transform: rotate(-45deg); }
@keyframes scan { 0%, 100% { transform: translate(0, 0) } 30% { transform: translate(-46px, 20px) } 60% { transform: translate(-16px, 42px) } }
.since { display: inline-flex; align-items: center; gap: 8px; height: 30px; padding: 0 12px; border-radius: 10px; background: rgba(20,23,28,.1); font-size: 14px; font-weight: 600; }
.since b { width: 8px; height: 8px; border-radius: 4px; background: #0F5C5C; animation: blink 1.4s ease-in-out infinite; }
@keyframes blink { 50% { opacity: .25 } }
.catchip { display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 10px 0 12px; border-radius: 10px; background: rgba(20,23,28,.1); font-size: 14px; font-weight: 600; }
.catchip svg { width: 22px; height: 22px; }
.input1 { height: 52px; border-radius: 16px; background: var(--paper); display: flex; align-items: center; padding: 0 14px; font-size: 16px; color: var(--ink-2); }
.input1.filled { color: var(--ink); }
.lines .ln { display: flex; gap: 8px; align-items: center; }
.lines .ln + .ln { margin-top: 8px; }
.lines .ln .a { flex: 1; height: 48px; border-radius: 14px; background: var(--paper); display: flex; align-items: center; padding: 0 12px; font-size: 16px; }
.lines .ln .q { width: 92px; height: 48px; border-radius: 14px; background: var(--paper); display: flex; align-items: center; justify-content: center; font-size: 15px; }
.lines .ln .x { width: 32px; text-align: center; color: var(--ink-2); font-size: 18px; }
.lines .add { margin-top: 10px; height: 48px; border-radius: 14px; border: 2px dashed var(--paper-press); display: flex; align-items: center; justify-content: center; color: var(--teal); font-weight: 600; font-size: 15px; }
.seg { display: flex; gap: 8px; }
.seg span { flex: 1; min-height: 48px; border-radius: 14px; background: var(--paper); display: flex; align-items: center; justify-content: center; text-align: center; font-size: 14px; padding: 6px 8px; line-height: 1.35; }
.seg span.on { background: var(--teal); color: var(--on-teal); font-weight: 600; }
.bigphoto { border-radius: 22px; background: var(--teal-soft); padding: 16px; display: flex; gap: 14px; align-items: center; }
.bigphoto .cam { width: 64px; height: 64px; border-radius: 18px; background: var(--teal); display: grid; place-items: center; flex: none; }
.bigphoto .cam svg { width: 34px; height: 34px; }
.offices { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.offices span { min-height: 56px; border-radius: 16px; background: var(--paper); display: flex; align-items: center; gap: 8px; padding: 0 12px; font-size: 15px; }
.offices span.on { background: var(--teal); color: var(--on-teal); font-weight: 600; }
.offices span.on::before { content: '✓'; }
.lbl2 { font-size: 14px; color: var(--ink-2); margin-bottom: 6px; }
</style>`);

// Logo marks, 108 viewBox (Android adaptive icon; the mark stays inside the 66 safe circle).
const L = {
  box: (bg = '#FFC629') => `<svg viewBox="0 0 108 108"><rect width="108" height="108" fill="${bg}"/>
    <path d="M70 47h12M72 56h14M70 65h10" stroke="#14171C" stroke-width="4.5" stroke-linecap="round" opacity=".35"/>
    <rect x="30" y="38" width="38" height="34" rx="8" fill="#14171C"/>
    <rect x="30" y="49" width="38" height="5" fill="${bg}"/>
    <rect x="45" y="46" width="8" height="10" rx="2" fill="${bg === '#FFC629' ? '#FFFFFF' : '#FFC629'}"/>
    <rect x="28" y="76" width="16" height="4" rx="2" fill="#14171C" opacity=".35"/><rect x="50" y="76" width="16" height="4" rx="2" fill="#14171C" opacity=".35"/></svg>`,
  pin: (bg = '#0F5C5C') => `<svg viewBox="0 0 108 108"><rect width="108" height="108" fill="${bg}"/>
    <ellipse cx="54" cy="82" rx="14" ry="3.5" fill="#000" opacity=".22"/>
    <path d="M54 22c-14 0-24 10-24 23 0 17 24 37 24 37s24-20 24-37c0-13-10-23-24-23z" fill="#FFC629"/>
    <rect x="43" y="34" width="22" height="19" rx="4" fill="#14171C"/><rect x="43" y="40" width="22" height="3" fill="#FFC629"/></svg>`,
  road: (bg = '#FFC629') => `<svg viewBox="0 0 108 108"><rect width="108" height="108" fill="${bg}"/>
    <path d="M30 76c18 0 14-22 30-22s14-20 22-20" stroke="#14171C" stroke-width="11" fill="none" stroke-linecap="round"/>
    <path d="M30 76c18 0 14-22 30-22s14-20 22-20" stroke="#FFFFFF" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-dasharray="5 6"/>
    <circle cx="30" cy="76" r="7" fill="#0F5C5C"/>
    <rect x="72" y="22" width="20" height="17" rx="4" fill="#FFFFFF"/><rect x="72" y="28" width="20" height="3" fill="#14171C"/></svg>`,
};
const wall = (cls, mark) => `<div class="wall ${cls}">
  ${['', '', mark, ''].map((m) => m ? `<div class="app"><span class="ic">${m}</span>مشوار</div>` : `<div class="app"><span class="ph"></span>&nbsp;</div>`).join('')}
  ${['', '', '', ''].map(() => `<div class="app"><span class="ph"></span>&nbsp;</div>`).join('')}</div>`;
const logo = (name, mark, courier, line) => `<div class="phone"><div class="logos">
  <div class="q28 center">${name}</div>
  <div class="big">${mark}</div>
  <div class="s14 center">${line}</div>
  ${wall('day', mark)}${wall('night', mark)}
  <div class="pair"><span class="ic">${mark}</span><span class="ic">${courier}</span></div>
  <div class="s14 center">الزبون · المندوب</div>
</div></div>`;

const camW = `<svg viewBox="0 0 24 24" fill="#fff"><path d="M9 4h6l1.5 2H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3.5z"/><circle cx="12" cy="13" r="4" fill="#0F5C5C"/></svg>`;
const backTop = (n) => `<span class="skip">→ رجوع</span><span class="s14" style="color:rgba(20,23,28,.78)">${n} من 3</span>`;
const catScene = (art) => `<div class="prop" style="right:44px;bottom:30px"><div class="item" style="position:relative;width:76px;height:76px">${art.replace('<svg', '<svg style="width:58px;height:58px"')}</div></div>${road()}<div class="rid" style="left:20px">${rider()}</div>`;
const catField = (n, art) => field({ top: backTop(n), h: 150, scene: catScene(art) });

const screens7 = [
  ['logo-a', 'أ · الصندوق الماشي: صندوق المندوب بخطوط سرعة. أبسط واحد، بيتقري حتى صغير جدًا', logo('الصندوق الماشي', L.box(), L.box('#5CC2B8'), 'نفس صندوق المندوب اللي في كل مشهد')],
  ['logo-b', 'ب · دبوس فيه صندوق: «هنجيبه لحد عندك». على أخضر الترعة، يبان وسط الأيقونات الصفرا', logo('دبوس فيه صندوق', L.pin(), L.pin('#14171C'), 'مكانك على الخريطة + الطلب')],
  ['logo-c', 'ج · المشوار: طريق من نقطة لصندوق. فكرته أوضح بس أزحم وهو صغير', logo('المشوار', L.road(), L.road('#5CC2B8'), 'من مكانك للحاجة ورجوع')],

  ['review7', '١ · بنراجع طلبك (جديدة) · المشهد بيتحرك، من إمتى اتبعت، الخطوات الجاية، والطلب كامل', phone6(`
    ${field({ top: `<span class="skip">→ رجوع</span><span class="since"><b></b>اتبعت من <span class="num">3</span> دقايق</span>`, h: 170,
      scene: `<div class="prop" style="left:50%;margin-left:-52px;bottom:30px"><div class="clip"><i></i><i></i><i></i><i></i><em></em><em></em><em></em></div></div><div class="prop" style="left:50%;margin-left:10px;bottom:96px"><span class="mag"></span></div>${road(true)}` })}
    <div class="body gap16" style="padding-top:18px;overflow:hidden">
      <div><div class="q28">بنراجع طلبك</div><div class="b16">بنتأكد إن كل حاجة واضحة قبل ما نبعته لمندوب. لو عندنا سؤال هيوصلك إشعار.</div></div>
      <div class="timeline">
        <div class="done"><i>✓</i><div><div class="t">طلبك وصلنا</div><div class="d"><span class="num">11:20</span></div></div></div>
        <div class="now"><i>2</i><div><div class="t">بنراجعه</div><div class="d">دلوقتي</div></div></div>
        <div class="later"><i>3</i><div><div class="t">مندوب ياخده ويشتري</div></div></div>
        <div class="later"><i>4</i><div><div class="t">يوصل لحد عندك</div></div></div>
      </div>
    </div>
    <div class="foot"><button class="link red">الغي الطلب · من غير ما تدفع حاجة</button></div>
    ${tabs('bag')}`)],

  ['review7-more', '١ب · نفس الصفحة بعد ما تنزل: الطلب كامل بصوره، مش سطر واحد', phone6(`
    ${status()}
    <div class="body gap16" style="padding-top:8px">
      <div class="ordercard">
        <div class="head">${I.food}<div><div class="b16 ink" style="font-weight:600">أكل</div><div class="s14">من أي مكان قريب</div></div></div>
        <div class="b16 ink">عيش بلدي 10 أرغفة، ربع جبنة رومي، ونص كيلو فول من عند أي عربية</div>
        <div class="thumbs"><span></span><span></span></div>
        <div class="facts">
          <span class="k">ميزانيتك</span><span><span class="num">150</span> ج.م · كاش للمندوب</span>
          <span class="k">التوصيل</span><span><span class="num">20</span> ج.م</span>
          <span class="k">لـ</span><span>شارع الجيش، جنب المسجد</span>
          <span class="k">رقم الطلب</span><span class="num">A3F9-21C0</span>
        </div>
      </div>
    </div>
    <div class="foot"><button class="link red">الغي الطلب · من غير ما تدفع حاجة</button></div>
    ${tabs('bag')}`)],

  ['cat-food', '٢ · أكل: اسم المطعم لوحده، والأصناف تحته. النوع بيتبعت مع الطلب للإدارة والمندوب', phone6(`
    ${catField(1, I.food)}
    <div class="body gap16" style="padding-top:18px">
      <div class="q28">عايز تاكل إيه؟</div>
      <div><div class="lbl2">من مطعم معيّن؟ (اختياري)</div><div class="input1 filled">كشري التحرير</div></div>
      <div class="input" style="height:96px;align-items:flex-start;padding-top:14px;direction:rtl;color:var(--ink)">2 كشري وسط، واحد من غير بصل</div>
    </div>
    <div class="foot">${track(1, 3)}<button class="btn">التالي</button></div>`)],

  ['cat-grocery', '٣ · بقالة: قايمة سطر بسطر بالكمية، ولو حاجة مش موجودة تختار إيه يحصل', phone6(`
    ${catField(1, I.grocery)}
    <div class="body gap16" style="padding-top:18px">
      <div class="q28">محتاج إيه من البقالة؟</div>
      <div class="lines">
        <div class="ln"><span class="a">لبن</span><span class="q">2 كيلو</span><span class="x">✕</span></div>
        <div class="ln"><span class="a">سكر</span><span class="q">1 كيلو</span><span class="x">✕</span></div>
        <div class="ln"><span class="a" style="color:var(--ink-2)">الصنف</span><span class="q" style="color:var(--ink-2)">الكمية</span><span class="x"></span></div>
        <div class="add">+ صنف كمان</div>
      </div>
      <div><div class="lbl2">لو حاجة مش موجودة</div><div class="seg"><span class="on">هات أقرب بديل</span><span>كلّمني الأول</span></div></div>
    </div>
    <div class="foot">${track(1, 3)}<button class="btn">التالي</button></div>`)],

  ['cat-parts', '٤ · قطع غيار: الصورة أول حاجة (أهم من الكلام)، وبعدين العربية إيه', phone6(`
    ${catField(1, I.parts)}
    <div class="body gap16" style="padding-top:18px">
      <div class="q28">محتاج قطعة إيه؟</div>
      <div class="bigphoto"><span class="cam">${camW}</span><div><div class="t20" style="font-size:18px">صوّر القطعة القديمة</div><div class="s14">المندوب يجيب نفسها بالظبط</div></div></div>
      <div><div class="lbl2">العربية أو الموتوسيكل</div><div class="input1 filled">موتوسيكل حلاوة 150</div></div>
      <div class="input1">اسم القطعة لو تعرفه</div>
    </div>
    <div class="foot">${track(1, 3)}<button class="btn">التالي</button></div>`)],

  ['cat-papers', '٥ · ورق ومصالح: المشوار لفين الأول، وبعدين المطلوب بالظبط', phone6(`
    ${catField(1, I.papers)}
    <div class="body gap16" style="padding-top:18px">
      <div class="q28">المشوار لفين؟</div>
      <div class="offices"><span class="on">مكتبة وتصوير</span><span>بريد</span><span>مكتب شحن</span><span>مكان تاني</span></div>
      <div class="input" style="height:96px;align-items:flex-start;padding-top:14px;direction:rtl;color:var(--ink)">تصوير 20 ورقة وش وضهر، وتجليد سلك</div>
      <div class="rowlink">${icon.photo.replace('width="64" height="64"', 'width="36" height="36"')}صوّر الورق<span class="end">اختياري</span></div>
    </div>
    <div class="foot">${track(1, 3)}<button class="btn">التالي</button></div>`)],
];
