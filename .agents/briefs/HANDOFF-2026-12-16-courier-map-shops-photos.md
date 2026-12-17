# Handoff: خريطة المندوب، اقتراح المحلات، صور العملاء (2026-12-16)

الفرع: `claude/pensive-feynman-lslxjl`. فيه commitين فوق `main`: `445809c` (الشغل كله) و`6865662` (تحديث `.agents/HANDOFF.md`). مفيش PR لسه.

## الحالة باختصار

| الجزء | الحالة |
|---|---|
| تحديث الداتابيز `20261216000001_shops_avatars.sql` | **متطبّق على السيرفر الحقيقي** ومسجّل بنفس رقمه في `supabase_migrations` |
| الـ Worker (`edge/`) | **لسه متطلعش على Cloudflare**: محتاج `wrangler deploy` من جهازك |
| مفتاح OpenRouter | **لسه متحطش**: اختياري |
| تطبيق المندوب وتطبيق العميل | بيتبنوا، والاختبارات عدّت، وملفات APK الـ debug اتبنت. **متجرّبوش على موبايل حقيقي** |
| حسابات التجربة على السيرفر الحقيقي | الحساب التاني بتاعك بقى مندوب في منيا القمح تحت شريك «شريك تجريبي»، والحساب الأساسي فضل عميل |

## اللي اتعمل

### الداتابيز (`supabase/migrations/20261216000001_shops_avatars.sql`)
- `app.shops`: المحلات اللي المندوب يشتري منها. فيه 17 نوع (`bakery`, `pharmacy`, `grocery`, ...).
  - `api.courier_shops()` و`api.add_shop(...)` للمندوب والمكتب.
  - المحل اللي بنفس الاسم في حدود 40 متر بيتحسب نفس المحل.
  - أقصى حاجة 40 محل للشخص في اليوم.
  - المكان لازم يكون جوه البلد.
- `api.set_shop_active(...)`: المكتب بس، عشان يقفل محل غلط أو مقفول.
- صور البروفايل:
  - عمود `profiles.avatar_path`، ومكان تخزين خاص اسمه `avatars` (أقصى حجم 1 ميجا، jpeg/webp).
  - `api.set_my_avatar(path|null)` و`api.my_face()`.
  - عمود `profiles.photo_hidden`: لو العميل شال صورته، صورة جوجل كمان مبتظهرش.
- اللي المندوب بيشوفه في العرض قبل ما يقبل:
  - `rough_point`: باب العميل متقرّب على شبكة 0.0015° (حوالي 150 متر).
  - `purchase_point` و`customer_face` (الصورة والاسم الأول).
  - الطلب بعد القبول فيه `customer_face`.
- `api.courier_order_brief(order_id)`: الـ Worker بيستخدمها عشان يقترح المحلات.

### الـ Worker (`edge/src/modules/places/`)
- `GET /v1/courier/orders/:id/shops`: المحلات المقترحة للطلب، الأحسن الأول، 8 بالكتير.
  - لو `OPENROUTER_API_KEY` موجود: نداء واحد لكل طلب لـ `openrouter/free`، بيختار من أقرب 60 محل. الرد بيتحفظ 6 ساعات في كاش الـ Worker.
  - لو مفيش مفتاح أو النداء فشل أو أخد أكتر من 12 ثانية: قراءة بكلمات مصري لكل نوع، والمحل المذكور بالاسم في الطلب بيطلع الأول.
- `GET/POST /v1/courier/shops`: قايمة المحلات، وإضافة محل.
- `POST /v1/me/avatar/upload` ثم `PUT /v1/me/avatar {path|null}` ثم `GET /v1/me/avatar`، والرد فيه `source` قيمته uploaded أو google أو none.
- `/v1/courier/current` بقى بيبعت `customer_photo_url` (لينك موقّع لمدة 6 ساعات، أو صورة جوجل) و`customer_first_name`. الـ `customer_face` الخام مبيطلعش من الـ Worker.
- إعدادات جديدة في `env.ts`: `OPENROUTER_API_KEY` و`OPENROUTER_MODEL`.
- كل المسارات وأشكال الردود في `docs/COURIER_API.md`.

### تطبيق المندوب
- الخريطة مفتوحة طول الوردية، والعرض بقى لوحة فوق الخريطة. أسماء عناصر الاختبار زي ما هي: `courier_offer`، `offer_accept`، ...
- الطلب بيظهر فقاعة فيها صورة العميل وأجرة التوصيل، في المكان التقريبي.
- المحلات بتظهر نقط على الخريطة، والمقترحة منها معيّنات صفرا بأرقام، والقايمة في اللوحة فيها السبب والمسافة.
- زرار «+ محل»: يسجّل المحل في المكان اللي المندوب واقف فيه.
- الاقتراحات بتتجاب تاني بس لو النت كان فاصل. لو فشلت بسبب تاني (زي Worker قديم بيرجّع 404) مش بتتجاب تاني.
- الملفات:
  - `feature/courier/.../CourierWorkScreen.kt`
  - `CourierWorkViewModel.kt`
  - `core/map/.../LiveTripMap.kt`
  - `core/map/.../LiveTripPainter.kt`
  - `core/network/.../MinyaCourierClient.kt`

### تطبيق العميل
- في «حسابي» العميل يقدر يضيف صورة أو يغيّرها أو يشيلها، ويشوف نفس الصورة اللي المندوب بيشوفها.
- الملفات:
  - `ProfilePhotoViewModel.kt`
  - `AccountScreen.kt`
  - `MinyaOrderClient.kt`
- الصورة بتتقص مربع من النص 512 بكسل بجودة JPEG 88، وحجمها حوالي 40 لـ 90 كيلوبايت (`PhotoProcessor.processAvatar`).
- ضغط صور الطلبات:
  - الجودة مبتنزلش تحت 74. قبل كده كانت بتنزل لحد 45.
  - لو الصورة لسه كبيرة، بتتصغّر 85% في كل مرة لحد 960 بكسل.
  - الحجم المستهدف 1.2 ميجا.
  - الطريقة دي في `core/media/.../CompressionLadder.kt`، وعليها اختبار.

## الاختبارات
- الـ Worker:
  - `npm run typecheck` عدّى.
  - `vitest` عدّى 114/114، منهم 10 في `test/places.test.ts`.
  - `depcruise` مطلّعش أي مخالفة.
- الأندرويد:
  - `testDebugUnitTest` عدّى كله.
  - اختبارات جديدة:
    - `CourierShopsClientTest`
    - `CompressionLadderTest`
    - `ProfilePhotoViewModelTest`
    - اختبارين في `CourierWorkViewModelTest`
  - `assembleDebug` اشتغل للتطبيقين.
  - اختبارات الواجهة (androidTest) بتتبني، بس متشغّلتش.
- lint: فيه خطأ واحد كان موجود قبل كده: `AppLinkUrlError` في `app-courier/src/main/AndroidManifest.xml:54`. مش من الشغل ده.
- الداتابيز: اختبارات pgTAP محتاجة Docker، فمتشغّلتش. بدلها جرّبت التحديث على السيرفر الحقيقي جوه transaction واتراجعت عنه، وبعدين طبّقته وتأكدت منه.

## الخطوات الجاية (على جهازك)
1. هات الفرع:
```bash
git fetch origin claude/pensive-feynman-lslxjl
```
```bash
git checkout claude/pensive-feynman-lslxjl
```
2. اختياري: مفتاح OpenRouter من غيره الاقتراحات هتشتغل بطريقة الكلمات.
```bash
cd edge && npx wrangler secret put OPENROUTER_API_KEY
```
3. ارفع الـ Worker:
```bash
cd edge && npx wrangler deploy
```
4. ابني التطبيقين وسطّبهم على الموبايل. اعمل pair بالـ wireless debugging الأول، لأن البورت والكود بيتغيروا كل مرة.
5. جرّب:
   - المندوب يبدأ وردية ويسجّل كام محل بـ «+ محل».
   - العميل يضيف صورة في «حسابي» ويعمل طلب.
   - المندوب المفروض يشوف فقاعة فيها الصورة، والمحلات المقترحة بأرقام.

## حاجات لازم تتعرف
- حدود OpenRouter المجاني:
  - 20 طلب في الدقيقة و50 في اليوم، و1000 في اليوم بعد شراء رصيد بـ 10 دولار.
  - المحاولات اللي بتفشل بتتحسب.
  - المصادر: https://openrouter.ai/pricing و https://openrouter.ai/docs/faq
- قايمة المحلات فاضية في الأول. مفيش استيراد من جوجل مابس لأن شروطها بتمنع نسخ الأماكن، وOpenStreetMap مفيهاش محلات في البلد تقريبًا.
- لحد ما الـ Worker الجديد يطلع، القديم بيبعت الأعمدة الجديدة للمندوب زي ما هي، ومنها `customer_face` الخام. التطبيق المنشور حاليًا بيتجاهلها. بعد الـ deploy، الـ Worker الجديد بيحوّلها للينك موقّع.
- لو حصل ونفس الاقتراحات طلعت تاني، فده الكاش: مفتاحه نص الطلب وقايمة المحلات.
