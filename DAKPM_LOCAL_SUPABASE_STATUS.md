# DAKPM 2.2 — حالة بيئة Supabase المحلية

## نتيجة فحص البيئة

تاريخ الفحص: 2026-12-19. جذر التطبيق الفعلي:

`C:\Users\dkate\OneDrive\New Age\MGM\APP\New Build\DAKPM 2.2\DAKPM`

| المكوّن | النتيجة |
|---|---|
| Node.js | متاح، الإصدار `v26.15.0` |
| npm | متاح، الإصدار `11.21.3` |
| Docker CLI / Docker Engine | غير متاح؛ الأمر `docker` غير موجود |
| Docker Desktop | لم يُعثر على executable أو خدمة أو تسجيل تثبيت |
| Supabase CLI | غير متاح؛ الأمر `supabase` غير موجود |
| `supabase/config.toml` | موجود، ويحتوي حاليًا على `[functions.invite-employee]` و`verify_jwt = true` فقط؛ لا يحتوي إعدادات الخدمات المحلية المعتادة |
| migrations | `supabase/migrations/20261219143600_report_workflow.sql` و`supabase/migrations/20261219143700_report_attachments.sql` |
| SQL آخر | `STORAGE_SETUP.sql` ملف إرشادي لا يُشغّل |
| إعدادات البيئة | يوجد ملف `.env`؛ لم تُقرأ قيمه أو تُعرض. لا تستخدمه لبيئة الاختبار |
| اختبارات التطبيق | `npm test` نجح: 14/14 |
| اختبار RLS الحي | `npm run test:rls` يحتاج بيانات staging وتأكيدًا صريحًا؛ لم يُشغّل ضد قاعدة بيانات |

## حالة إنشاء وتشغيل Supabase المحلي

**متوقف بسبب الاعتماديات المفقودة.** لا يمكن تشغيل `supabase start` من دون Docker Engine وSupabase CLI. لم أهيئ مشروعًا محليًا يدويًا، ولم أثبت أو أنزل أدوات، ولم أتصل بأي من مشروعي Supabase السحابيين. لم تُنفذ `supabase db push`، ولم تتغير بيانات أي قاعدة.

## الخطوات الآمنة بعد توفير المتطلبات

1. ثبّت Docker Desktop وSupabase CLI عبر قناة التثبيت المعتمدة للمؤسسة. لا يلزم تغيير dependencies الخاصة بالتطبيق.
2. شغّل Docker Desktop وانتظر جاهزية المحرك.
3. من جذر التطبيق نفّذ:

   ```powershell
   docker info
   supabase --version
   ```

4. راجع `supabase/config.toml`. إذا لم تدعم نسخة CLI الإعدادات المحلية الافتراضية بوجود ملف config الحالي فقط، أكمل الإعداد المحلي عبر Supabase CLI في هذا المسار؛ لا تربط workspace بمشروع cloud.
5. ابدأ الخدمات المحلية فقط:

   ```powershell
   supabase start
   ```

6. تحقق أن عنوان API وDB المطبوعين من CLI محليان (`127.0.0.1` أو `localhost`) وأن project ref ليس لأي من المشروعين السحابيين.
7. طبّق migrations على البيئة المحلية فقط باستخدام CLI المحلي المناسب للنسخة المركبة. لا تستخدم `supabase link` ولا `supabase db push`، ولا تستخدم بيانات اعتماد الإنتاج.
8. أنشئ بيانات اختبار اصطناعية ومستخدمين منفصلين للأدوار المطلوبة. بعد فحص إعدادات RLS المحلية، شغّل اختبارات `scripts/rls-security-check.mjs` باستخدام مفاتيح/حسابات محلية فقط.

لا تنفذ الخطوات من 4 إلى 8 تلقائيًا قبل توفير Docker وCLI وفحص config؛ لم يتم تشغيل أي أمر يبدأ أو يغير قاعدة بيانات في هذه المهمة.

## ما بقي غير مكتمل

- بدء Supabase محليًا، وترحيل المخطط إلى Postgres محلي.
- إعداد Auth محلي ومستخدمين اصطناعيين للأدوار.
- اختبار workflow وStorage/RLS على الخدمات المحلية.
- بقية مراحل طلب المستخدم لم تكن ضمن النص المستلم؛ انتهى نص الطلب عند عنوان `PHASE` غير المكتمل.
