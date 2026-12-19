/* ===== customer v8 ===== */
Object.assign(I,{
 back:ic('<path d="M5 12h14M13 6l6 6-6 6"/>'),
 pin:ic('<path d="M12 21s6.5-5.6 6.5-11A6.5 6.5 0 0 0 5.5 10C5.5 15.4 12 21 12 21z"/><circle cx="12" cy="10" r="2.3"/>'),
 plus:ic('<path d="M12 5v14M5 12h14"/>'),
 pill:ic('<path d="M9 4l11 11a4 4 0 0 1-6 6L3 10a4 4 0 0 1 6-6z"/><path d="M8 9l7 7"/>'),
});
const ILL=ILLUSTRATIONS;
const PHARM=`<svg class="il-svg" viewBox="0 0 112 112" fill="none" aria-hidden="true"><ellipse cx="56" cy="102" rx="40" ry="6" fill="#14171C" opacity=".16"/><rect x="68" y="14" width="26" height="40" rx="6" fill="#D9964B"/><rect x="68" y="8" width="26" height="12" rx="3" fill="#0F5C5C"/><rect x="72" y="30" width="18" height="14" rx="2" fill="#FFFFFF"/><rect x="18" y="44" width="68" height="56" rx="10" fill="#FFFFFF"/><path d="M18 54a10 10 0 0 1 10-10h8v56h-8a10 10 0 0 1-10-10z" fill="#E3DCCB"/><path d="M58 56h8v11h11v8H66v11h-8V75H47v-8h11z" fill="#0F5C5C"/></svg>`;
const AV=`<div class="av"><svg viewBox="0 0 48 48"><path d="M2 48c1-11 10-15 22-15s21 4 22 15z" fill="#0F5C5C"/><rect x="20" y="26" width="8" height="9" rx="3" fill="#C98F55"/><circle cx="24" cy="21" r="9" fill="#D9A066"/><path d="M14.5 20c-1-7 4-12 9.500-12s10.500 5 9 12c-2-4-5-5.500-9-5.500s-7 1.500-9.500 5.500z" fill="#1F262E"/><circle cx="20.500" cy="22" r="1.200" fill="#14171C"/><circle cx="27.500" cy="22" r="1.200" fill="#14171C"/></svg></div>`;
const bd=(h)=>`<bdi dir="rtl">${h}</bdi>`;
const star=on=>`<svg viewBox="0 0 24 24"><path d="M12 2.5l2.9 6 6.600.9-4.800 4.600 1.200 6.500L12 17.400l-5.900 3.100 1.200-6.500L2.500 9.400l6.600-.9z" fill="${on?'#FFC629':'var(--paper-press)'}"/></svg>`;
const icb={
 bag:'<svg viewBox="0 0 24 24"><path d="M6 8h12l1 12H5z"/><path d="M9 8V7a3 3 0 0 1 6 0v1"/></svg>',
 list:'<svg viewBox="0 0 24 24"><path d="M5 6h14M5 12h14M5 18h9"/></svg>',
 me:'<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4.500 20c1-4 4-6 7.500-6s6.500 2 7.500 6"/></svg>',
 bell:'<svg viewBox="0 0 24 24"><path d="M12 4c-3.500 0-5.500 2.500-5.500 6v3L5 16h14l-1.500-3v-3c0-3.500-2-6-5.500-6z"/><path d="M10 19a2 2 0 0 0 4 0"/></svg>'};
const status2='<div class="status"><span>11:20</span><span class="sys"><i></i><i></i><b></b></span></div>';

/* ---- form skeleton ---- */
const fy=(n,art)=>`<div class="fy">${status2}<div class="tp"><span>${I.back.replace('class="i"','class="i" style="vertical-align:-4px;margin-inline-end:6px"')}رجوع</span><small>${n} من ${bd('4')}</small></div><div class="rd0"></div><div class="rdr">${ILL.riderMotoSide}</div><div class="tile">${art}</div></div>`;
const sbar=n=>`<div class="sb">${[1,2,3,4].map(i=>`<i class="${i===n?'on':''}"></i>`).join('')}</div>`;
const fm=(o)=>`<div class="phone fm${o.night?' night':''}">${fy(o.n,o.art)}<div class="bd"><div class="q">${o.q}</div>${o.body}</div><div class="ft">${sbar(o.n)}<button class="btn${o.dis?' dis':''}">${o.btn||'التالي'}</button></div><div class="nv"><i></i></div></div>`;
const inp=(t,cls='')=>`<div class="inp ${cls}">${t}</div>`;
const line=(a,q,ph)=>`<div class="ln2">${inp(a,ph?'ph':'')}${inp(q,'qt'+(ph?' ph':''))}</div>`;
const grp=(label,inner,s)=>`<div class="grp${s?' s':''}">${label?`<div class="gl">${label}</div>`:''}${inner}</div>`;
const chips=(arr,on)=>`<div class="cps">${arr.map((t,i)=>`<span class="cp${on.includes(i)?' on':''}">${on.includes(i)?I.tick:''}${t}</span>`).join('')}</div>`;
const tl=(t)=>`<button class="tl">${I.plus}${t}</button>`;
const photoTile=(t,s,ic2)=>`<button class="pht"><span class="ct">${ic2||I.camera}</span><span><b>${t}</b><span class="s">${s}</span></span></button>`;
const MISS=['هات بديل','كلّمني','سيبه'];

const S1={
 food:o=>fm({...o,n:1,art:ILL.food,q:'عايز تاكل إيه؟',body:
  grp('من أنهي مطعم؟',inp(I.store+'كشري التحرير'),0)+
  grp('الأصناف',line('كشري وسط','2')+line('طاجن أرز معمر','1')+tl('صنف كمان'),0)}),
 pharm:o=>fm({...o,n:1,art:PHARM,q:'محتاج إيه من الصيدلية؟',body:
  grp('',photoTile('صوّر الروشتة','المندوب هيقرأها من الصورة'),1)+
  grp('أو اكتب الأدوية',line('بنادول إكسترا','2')+tl('دوا كمان'),1)+
  grp('لو مش موجود',chips(MISS,[0]),1)}),
 groc:o=>fm({...o,n:1,art:ILL.grocery,q:'محتاج إيه من السوبر ماركت؟',body:
  grp('الأصناف',line('لبن','2 كيلو')+line('سكر','1 كيلو')+line('زيت','1 لتر')+tl('صنف كمان'),1)+
  grp('لو حاجة مش موجودة',chips(MISS,[0]),0)}),
 shop:o=>fm({...o,n:1,art:ILL.parts,q:'عايز إيه، ومن أي محل؟',body:
  grp('عايز إيه؟',inp('سلك كهربا 2.5 مم، 20 متر','ta'),1)+
  grp('نوع المحل',chips(['كهربا','قطع غيار','حيوانات','أدوات','تاني'],[0]),0)}),
 parts:o=>fm({...o,n:1,art:ILL.parts,q:'عايز إيه، ومن أي محل؟',body:
  grp('نوع المحل',chips(['كهربا','قطع غيار','حيوانات','أدوات','تاني'],[1]),1)+
  grp('',photoTile('صوّر القطعة','المندوب يجيب زيها بالظبط'),0)+
  grp('عايز إيه؟',inp('فلتر زيت موتور'),0)+
  grp('العربية أو الموتوسيكل',inp('موتوسيكل حلاوة 150'),0)}),
 trip:o=>fm({...o,n:1,art:ILL.papers,q:'المشوار إيه؟',body:
  grp('',chips(['توصيل حاجة','قضا مصلحة'],[0]),1)+
  grp('هتبعت إيه، أو عايز يعمل إيه؟',inp('ملف أوراق من مكتبي لشركة الكهربا، ويرجّع الإيصال','ta'),0)+
  `<div class="note15">هتحدد المكان اللي هياخد منه واللي هيوصّل له في الخطوات الجاية.</div>`}),
};

/* ---- home ---- */
const home=night=>`<div class="phone fm${night?' night':''}"><div class="hy">${status2}<div class="bl">${icb.bell}</div><div class="hi">أهلاً يا سلمى</div><div class="hq">عايز إيه؟</div><div class="rd0"></div><div class="rdr">${ILL.riderMotoSide}</div></div>
<div class="cats">
 <button class="hc">${ILL.food}<b>أكل</b><span>مطاعم وكافيهات</span></button>
 <button class="hc">${PHARM}<b>صيدلية</b><span>دوا وروشتة وعناية</span></button>
 <button class="hc">${ILL.grocery}<b>سوبر ماركت</b><span>بقالة وحاجات البيت</span></button>
 <button class="hc">${ILL.parts}<b>من أي محل</b><span>كهربا وقطع غيار</span></button>
 <button class="hc w">${ILL.papers}<span><b>مشوار</b><span>وصّل حاجة أو اقضي مصلحة</span></span></button>
</div>
<div class="tb"><div class="on">${icb.bag}اطلب</div><div>${icb.list}طلباتي</div><div>${icb.me}حسابي</div></div><div class="nv"><i></i></div></div>`;

/* ---- map screens ---- */
const A={x:430,y:330},B={x:560,y:470},C={x:250,y:470},HOME={x:700,y:600};
const shopPin=(P,s,t,sel)=>`<div class="pin${sel?' sl':''}" style="transform:${P(s.x,s.y)}"><div class="dm">${I.store.replace('class="i"','')}</div><div class="tag">${t}</div></div>`;
const meM=(P,t)=>`<div class="cm me" style="transform:${P(HOME.x,HOME.y)}"><i></i><div class="tag">${t}</div></div>`;
const riderM=(P,r)=>{const k=[0,90,180,270].reduce((a,b)=>{const d=v=>Math.min(Math.abs(v-r.h),360-Math.abs(v-r.h));return d(b)<d(a)?b:a});return `<div class="rd" style="transform:${P(r.x,r.y)}"><img alt="" src="${RID[k]}"></div>`};
function mapH(f,night){
 const c=cam(f.fit,f.h,f.max),tx=180-c.s*c.x,ty=c.ay-c.s*c.y;
 const P=(x,y)=>`translate(${(tx+c.s*x).toFixed(1)}px,${(ty+c.s*y).toFixed(1)}px)`;
 const mk=(f.mk||[]).map(g=>g(P)).join('');
 return `<div class="map"><svg width="360" height="780"><g transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)}) scale(${c.s.toFixed(4)})">${worldSVG(night)}${routeSVG(f,night)}</g></svg><div class="mk">${mk}</div></div>`}
const card=(h,inner,strip)=>`<div class="card" style="height:${h}px">${strip||''}<div class="in">${inner}</div></div>`;
const attr=h=>`<div class="attr" style="bottom:${h}px">© OpenStreetMap contributors</div>`;
const mphone=(f,h,cardHtml,night)=>`<div class="phone${night?' night':''}">${mapH({...f,h},night)}${status2}<div class="bk">${I.back}</div>${attr(h)}${cardHtml}</div>`;
const sb2=n=>`<div class="sb2">${[1,2,3,4].map(i=>`<i class="${i===n?'on':''}"></i>`).join('')}</div>`;
const lk=(arr)=>`<div class="links">${arr.map(a=>`<button>${a[1]?I[a[1]]:''}${a[0]}</button>`).join('<i class="sep"></i>')}</div>`;
const btn=(t,dis)=>`<button class="btn${dis?' dis':''}">${t}</button>`;

const step2=()=>{const h=300;return mphone({fit:[[360,290],[620,520]],max:1.1,mk:[P=>shopPin(P,A,'محل قطع غيار الترعة',true),P=>shopPin(P,B,'ورشة الأمل'),P=>shopPin(P,C,'ورشة النور')]},h,
 card(h,`${sb2(2)}<div class="cardh">منين هنجيب الطلب؟</div><div class="shr"><span class="ct">${I.store}</span><span><b>محل قطع غيار الترعة</b><span class="s">على بعد <span class="num">1.2</span> كم من بيتك</span></span></div><div class="sp"></div>${btn('التالي')}${lk([['أي محل قريب']])}`))};
const step3=()=>{const h=316;return mphone({fit:[[HOME.x,HOME.y]],max:1.2,mk:[P=>meM(P,'هنوصّل هنا')]},h,
 card(h,`${sb2(3)}<div class="cardh">التوصيل فين؟</div><div class="adr">${I.pin}<span><b>شارع الجيش، جنب المسجد</b><span class="s">حي الشهيد</span></span></div><div class="grp s" style="margin-top:8px">${inp('علامة مميزة أو الدور (اختياري)','ph')}</div><div class="sp"></div>${btn('التالي')}${lk([['اختار من عناويني']])}`))};
const step4=o=>fm({...o,n:4,art:ILL.parts,q:'راجع طلبك',btn:'ابعت الطلب',body:
 grp('',`<div class="rv"><div class="r"><span class="k">الطلب</span><span class="v"><b>فلتر زيت موتور + بوجيهين</b><br>لموتوسيكل حلاوة 150</span></div><div class="r"><span class="k">منين</span><span class="v">محل قطع غيار الترعة</span></div><div class="r"><span class="k">فين</span><span class="v">شارع الجيش، حي الشهيد</span></div><div class="r"><span class="k">التوصيل</span><span class="v">${n(30)} ج · كاش للمندوب</span></div></div>`,1)+
 `<div class="note15">سعر الطلب هيوصلك من المندوب بعد ما يشتري، وإنت اللي توافق عليه.</div>`});

/* ---- tracking ---- */
const ST=['اتبعت','المندوب جاي','في المحل','السعر','في الطريق','اتسلّم'];
const trk=(cur)=>`<div class="trk" style="--p:${Math.min(cur,5)}"><div class="ln"><i></i></div>${ST.map((nm,i)=>`<div class="stp ${i<cur?'done':i===cur?'cur':''}"><div class="d"><b></b>${tickS}</div><span class="lb">${nm}</span></div>`).join('')}</div>`;
const crow=()=>`<div class="crw">${AV}<div><b>محمود سيد</b><span class="s">المندوب بتاعك</span></div></div>`;
const live=(t)=>`<div class="lv"><span class="pulse"></span>${t}</div>`;
const rid1=R1.at(240),ridC=RC.at(90),shopSpot={x:430,y:376,h:0};
const fCome={fit:[[rid1.x,rid1.y],[SHOP.x,SHOP.y]],route:R1.sl(240,R1.len),trail:R1.sl(0,240),mk:[P=>shopPin(P,SHOP,'محل قطع غيار الترعة'),P=>riderM(P,rid1)]};
const fShop={fit:[[SHOP.x,SHOP.y]],max:1.15,leg2:RC.p,mk:[P=>shopPin(P,SHOP,'محل قطع غيار الترعة'),P=>riderM(P,shopSpot)]};
const fWay={fit:[[ridC.x,ridC.y],[CUST.x,CUST.y]],route:RC.sl(90,RC.len),trail:RC.sl(0,90),mk:[P=>meM(P,'بيتك'),P=>riderM(P,ridC)]};
const fDone={fit:[[CUST.x,CUST.y-20]],max:1.1,mk:[P=>meM(P,'بيتك'),P=>riderM(P,{x:700,y:650,h:0})]};
const comeCard=()=>card(292,`${trk(1)}<div class="foc2">محمود جاي للمحل</div>${live('يوصل المحل خلال '+bd(n(4)+' د')+' · '+bd(n('11:24')))}<div class="sp"></div>${lk([['اتصل بمحمود','phone'],['فيه مشكلة؟']])}`);
const shopCard=()=>card(292,`${trk(2)}<div class="foc2">محمود في المحل</div><div class="sub15">بيجهّز طلبك، وهيبعتلك السعر أول ما يشتري</div><div class="sp"></div>${lk([['اتصل بمحمود','phone'],['فيه مشكلة؟']])}`);
const priceUnder=()=>card(292,`${trk(3)}<div class="foc2">السعر جاهز</div><div class="sp"></div>`);
const wayCard=()=>card(344,`${trk(4)}<div class="foc2">${bd('يوصلك خلال '+n(6)+' د')} · ${bd(n('11:26'))}</div>${live('بيتحدّث دلوقتي · على بعد '+bd(n('1.1')+' كم'))}${crow()}<div class="sp"></div>${lk([['اتصل بمحمود','phone'],['فيه مشكلة؟']])}`);
const doneCard=()=>card(420,`${trk(6)}<div class="hdk" style="margin-top:24px"><span class="tk">${I.tick}</span><h2 class="cardh">طلبك اتسلّم</h2></div><div class="sub15">محمود سلّمك الطلب ${bd(n(215)+' ج')} اتدفعت كاش</div>${crow()}<div class="gl" style="margin-top:24px;margin-bottom:0">قيّم محمود</div><div class="stars">${[1,2,3,4,5].map(()=>star(false)).join('')}</div><div class="sp"></div><button class="cn">لو مستلمتش بلّغنا</button>`);
const scrim='<div class="scrim"></div>';
const priceSheet=()=>`${scrim}<div class="sheet" style="padding-bottom:20px"><h3>محمود اشترى طلبك</h3><div class="sub15" style="margin-top:0">${bd('المندوب اشترى بـ '+n(185)+' ج + '+n(30)+' توصيل')}</div><div class="gl" style="margin:24px 0 0">هتدفع للمندوب</div><div class="bg2">${n(215)} ج</div><div class="pn2"><button class="btn">وافق</button><button class="btn no">مش موافق</button></div><button class="cn" style="margin-top:8px">شوف صورة الفاتورة</button></div>`;
const missSheet=()=>`${scrim}<div class="sheet" style="padding-bottom:20px"><h3>مستلمتش الطلب؟</h3><div class="sub15" style="margin-top:0">قولّنا إيه اللي حصل، والمكتب هيتصل بيك ويتابع مع المندوب.</div><div class="rows" style="margin-top:8px"><button class="row"><i class="rd2"></i>المندوب مجاش</button><button class="row sel"><i class="rd2"></i>المندوب قال إنه سلّم وأنا مستلمتش</button><button class="row"><i class="rd2"></i>الطلب ناقص</button></div><div style="margin-top:12px">${btn('بلّغنا')}</div><button class="cn" style="margin-top:4px">لا، استلمته</button></div>`;

const waitS=()=>`<div class="phone pn${''}"><div class="fy tall">${status2}<div class="tp"><span>${I.back.replace('class="i"','class="i" style="vertical-align:-4px;margin-inline-end:6px"')}رجوع</span><span></span></div><div class="rd0" style="bottom:22px"></div><div class="rdr">${ILL.riderMotoSide}</div><div style="position:absolute;right:44px;top:110px;width:96px;height:96px"><svg viewBox="0 0 96 96" width="96" height="96"><circle cx="48" cy="48" r="46" fill="none" stroke="#14171C" stroke-opacity=".12" stroke-width="2"/><circle cx="48" cy="48" r="30" fill="#14171C" fill-opacity=".08"/><path d="M48 24c-9 0-16 7-16 16 0 12 16 28 16 28s16-16 16-28c0-9-7-16-16-16z" fill="#0F5C5C"/><circle cx="48" cy="40" r="6" fill="#fff"/></svg></div></div><div class="bd" style="padding-top:20px">${trk(0)}<div class="wy"><div class="q">بندوّر على أقرب مندوب</div><div class="sub15" style="margin-top:8px">هيوصلك إشعار أول ما حد يقبل طلبك.</div></div><div class="sp"></div></div><div class="ft"><button class="cn red">إلغاء الطلب</button></div><div class="nv"><i></i></div></div>`;
const lockS=()=>`<div class="phone lock">${status2}<div class="clk">11:24</div><div class="dt">الأحد 20 ديسمبر</div><div class="nt"><div class="tp2"><span class="ai">${ILL.riderMotoSide}</span><span>مشوار · دلوقتي</span></div><div class="tx"><b>${bd('المندوب اشترى بـ '+n(185)+' ج + '+n(30)+' توصيل = '+n(215)+' ج')}</b><span>وافق عشان محمود يكمّل التوصيل</span></div><div class="ac"><button>وافق</button><button>مش موافق</button></div></div></div>`;

/* ---- frames ---- */
const FR=[];const add=(id,cap,html,sec)=>FR.push({id,cap,html,sec});
add('00-home','١ · الرئيسية: خمس أنواع بس',home(false),'الأساس');
add('01-food','٢ · الخطوة ١ أكل: المطعم والأصناف',S1.food({}));
add('02-pharm','٣ · الخطوة ١ صيدلية: صورة روشتة أو أدوية',S1.pharm({}));
add('03-grocery','٤ · الخطوة ١ سوبر ماركت: قايمة وبديل',S1.groc({}));
add('04-shop','٥ · الخطوة ١ من أي محل: الطلب ونوع المحل',S1.shop({}));
add('05-parts','٦ · من أي محل · قطع غيار: صورة القطعة ونوع العربية',S1.parts({}));
add('06-trip','٧ · الخطوة ١ مشوار: توصيل أو قضا مصلحة',S1.trip({}));
add('07-step2','٨ · الخطوة ٢ منين: المحل على الخريطة',step2());
add('08-step3','٩ · الخطوة ٣ فين: عنوان التوصيل',step3());
add('09-review','١٠ · الخطوة ٤ المراجعة والإرسال',step4({}));
add('10-wait','١١ · مستني مندوب',waitS(),'بعد الإرسال');
add('11-come','١٢ · المندوب جاي',mphone(fCome,292,comeCard()));
add('12-shop','١٣ · المندوب في المحل',mphone(fShop,292,shopCard()));
add('13-price','١٤ · موافقة على السعر',mphone(fShop,292,priceUnder()+priceSheet()));
add('14-push','١٥ · إشعار السعر بزرارين',lockS());
add('15-way','١٦ · في الطريق مع الوقت المتبقي',mphone(fWay,344,wayCard()));
add('16-done','١٧ · اتسلّم والتقييم',mphone(fDone,420,doneCard()));
add('17-miss','١٨ · لو مستلمتش',mphone(fDone,420,doneCard()+missSheet()));
add('18-n-home','الرئيسية بالليل',home(true),'الليل');
add('19-n-way','في الطريق بالليل',mphone(fWay,344,wayCard(),true));
add('20-n-review','المراجعة بالليل',step4({night:true}));
const grid=document.getElementById('grid');
for(const o of FR){
 if(o.sec)grid.append($e(`<div class="sec">${o.sec}</div>`));
 grid.append($e(`<figure class="fr" id="f-${o.id}">${o.html.replace('<div class="phone','<div class="phone')}<figcaption>${o.cap}</figcaption></figure>`));
}

document.fonts.ready.then(()=>{document.querySelectorAll('.trk').forEach(t=>{const s=[...t.querySelectorAll('.stp')],tr=t.getBoundingClientRect(),c=e=>{const r=e.querySelector('.d').getBoundingClientRect();return r.left+r.width/2};
 const first=c(s[0]),last=c(s[s.length-1]),ln=t.querySelector('.ln');ln.style.right=(tr.right-first)+'px';ln.style.left=(last-tr.left)+'px';
 let k=s.findIndex(x=>x.classList.contains('cur'));if(k<0)k=s.length-1;ln.querySelector('i').style.setProperty('--w',(first-c(s[k]))+'px')})});
