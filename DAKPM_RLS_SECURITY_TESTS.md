# اختبارات أمان Supabase RLS الحية

## الحالة

- **مجهّزة للتنفيذ:** `scripts/rls-security-check.mjs` تستعمل Supabase JS وتنفذ طلبات Auth/PostgREST/Storage فعلية بمفتاح anon وحسابات staging منفصلة؛ لا تستخدم service-role key ولا mocks.
- **غير منفذة:** لا تتوفر بيانات اعتماد staging/اتصال قاعدة متصل بهذه المهمة. لا تدّعي هذه الوثيقة نجاح أي اختبار RLS حي. تم التحقق محليًا من صياغة السكربت ومن رفضه التشغيل دون تأكيد staging؛ هذا ليس اختبار RLS.
- `npm test` واختبارات وحدات `src` لا تثبت سياسات Supabase الحية. راجع [خطة التكامل](./DAKPM_SUPABASE_INTEGRATION_PLAN.md).

## شروط السلامة قبل التنفيذ

هذا السكربت **يكتب بيانات staging** عمدًا: ينشئ تقريرين، يحدّث أحدهما، يرسل/يعتمد تقريرًا ويرفض الآخر، ويرفع ملفًا. لا يحذف سجلات الاختبار أو الملف. شغّله فقط بعد:

1. إنشاء مشروع Supabase staging مستقل لا يشارك الإنتاج بيانات أو مفاتيح قابلة للكتابة.
2. تطبيق migrations يدويًا بعد المراجعة على staging فقط.
3. إنشاء حسابات نشطة بأدوار `admin`, `manager`, `engineer`, و`viewer`.
4. جعل manager وengineer أعضاء/مصرحًا لهما بالكتابة في المشروع التجريبي، والتأكد من أن viewer ليس عضوًا فيه.
5. تأكيد تهيئة bucket `report-attachments` وسياسات `reports` و`storage.objects`.
6. تهيئة المتغيرات التالية في نافذة طرفية مؤقتة أو مدير أسرار. لا تضفها إلى ملفات المشروع أو Git ولا تشارك قيمها في السجلات.

## المتغيرات المطلوبة

```text
DAKPM_RLS_TEST_ENV=staging
DAKPM_RLS_TEST_ACK=I_CONFIRM_STAGING_WRITES
DAKPM_STAGING_HOST_ALLOWLIST=<hostname, مع المنفذ إن وجد>
DAKPM_STAGING_SUPABASE_URL=<عنوان مشروع staging>
DAKPM_STAGING_SUPABASE_ANON_KEY=<مفتاح anon/publishable لـ staging>
DAKPM_STAGING_PROJECT_ID=<UUID مشروع staging>
DAKPM_STAGING_ADMIN_EMAIL
DAKPM_STAGING_ADMIN_PASSWORD
DAKPM_STAGING_MANAGER_EMAIL
DAKPM_STAGING_MANAGER_PASSWORD
DAKPM_STAGING_ENGINEER_EMAIL
DAKPM_STAGING_ENGINEER_PASSWORD
DAKPM_STAGING_OUTSIDER_EMAIL
DAKPM_STAGING_OUTSIDER_PASSWORD
```

يجب أن يساوي `DAKPM_STAGING_HOST_ALLOWLIST` قيمة `host` في عنوان staging تمامًا، بما في ذلك المنفذ إن وجد. تحقق بنفسك من أن العنوان ليس إنتاجيًا. المتغيران الخاصان بالتأكيد لا يثبتان أن المشروع staging؛ إنهما حاجز ضد التشغيل غير المقصود فقط.

لا تضبط `VITE_SUPABASE_URL` أو `VITE_SUPABASE_ANON_KEY` في هذه العملية إلا إلى staging أيضًا. ملف `.env` موجود في مجلد المشروع ولم تُقرأ محتوياته؛ لا تستخدمه لتعبئة هذه المتغيرات.

## التشغيل

```powershell
npm run test:rls
```

شغّل الأمر من مجلد التطبيق بعد ضبط المتغيرات في جلسة PowerShell نفسها. إذا غاب علم البيئة أو تأكيد الكتابة أو لم يطابق host، يرفض السكربت البدء. لا يتصل السكربت بقاعدة البيانات قبل فحص هذه الحواجز.

## الاختبارات التي يجريها

| المجال | السلوك الذي يتحقق منه |
|---|---|
| Admin | يقرأ تقرير staging عبر جلسة admin فعلية. |
| Manager | يقرأ تقريرًا في مشروعه. |
| Engineer | ينشئ مسودة ويقرأها ويحرر محتواها. |
| مشروع غير مصرح | viewer لا يستطيع قراءة تقرير المشروع أو إنشاء/تعديل مسودة فيه. |
| الإرسال | engineer يرسل المسودة عبر `dakpm_submit_report` وتتحول الحالة إلى `submitted`. |
| الاعتماد | manager يعتمد تقريرًا مرسلًا عبر `dakpm_review_report` وتتحول الحالة إلى `approved`. |
| الرفض | manager يرفض تقريرًا آخر مع سبب ويصبح `rejected`. |
| عدم قابلية تعديل المعتمد | محاولة تحديث JSONB للتقرير المعتمد تُرفض بواسطة RLS أو trigger. |
| رفع مرفق مصرح | engineer يرفع PNG إلى المسار الخاص بالمشروع في `report-attachments`. |
| تنزيل مرفق مصرح | manager ينزّل المرفق عبر Storage API. |
| مرفق غير مصرح | viewer لا يستطيع تنزيل المرفق ولا رفع ملف إلى مشروع ليس عضوًا فيه. |

الاختبار يقيس استجابة Supabase نفسها. فشل غير متعلق بالتفويض (مثل غياب جدول، migration، شبكة أو حساب) يظهر كفشل، ولا يُحتسب نجاح رفض صلاحية.

## تفسير النتائج والبيانات المتبقية

- لا تسجل نجاحًا إلا إذا انتهى الأمر برمز خروج صفر وظهرت أسطر `PASS`.
- أي فشل في صلاحية وصول أو تغيير حالة يمنع اعتبار RLS جاهزًا. أوقف التحقق ولا تجرّب بحساب admin بديل.
- ينشئ السكربت معرف تشغيل عشوائيًا ويحفظه في `details.integrationTestRun` لتمييز السجلات. التقريرين وملف PNG يبقون في staging بعد الاختبار؛ لا توجد عملية تنظيف تلقائية.
- إذا فشل اختبار الإدراج غير المصرح ونجح الإدراج فعليًا، اعتبر ذلك إخفاقًا أمنيًا. احتفظ ببيانات التشغيل للمراجعة ولا تحذفها آليًا.
- لا تعمم نتائج staging على الإنتاج. اختلاف السياسات أو الدوال أو bucket يعني ضرورة إعادة الاختبار في بيئة مطابقة بعد مراجعة مستقلة.

