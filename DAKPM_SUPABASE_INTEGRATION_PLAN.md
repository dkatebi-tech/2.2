# DAKPM 2.2 — خطة تكامل Supabase في staging

## الحالة والحدود

- **متحقق محليًا:** التطبيق يستخدم Supabase من `src/main.js` و`src/reportWorkflow.js` و`src/reportStorage.js`. أسماء إعدادات الواجهة هي `VITE_SUPABASE_URL` و`VITE_SUPABASE_ANON_KEY`.
- **متحقق محليًا:** ملفات الترحيل المجهزة هي `supabase/migrations/20261219143600_report_workflow.sql` ثم `supabase/migrations/20261219143700_report_attachments.sql`. تم إعطاؤهما نسختين فريدتين لتجنب تصادم رقم migration.
- **متحقق محليًا:** `STORAGE_SETUP.sql` ملف توضيحي قديم comment-only؛ لا تشغّله.
- **متحقق محليًا:** يوجد ملف `.env` في مجلد التطبيق. لم تُقرأ محتوياته ولم تُنسخ أي قيمة منه؛ لا تستخدمه لإعداد staging.
- **متحقق محليًا:** الاختبارات المحلية الحالية لا تثبت سلوك RLS الحي. لم يُتصل بقاعدة Supabase ولم تُطبق أي ترحيلات.
- **غير متحقق:** بنية قاعدة الإنتاج وسياسات RLS الفعلية ودوال التفويض وقيود حالات التقارير وسياسات Storage. لا يُستنتج أي منها من واجهة التطبيق أو من ملفات migration وحدها.

## جرد متطلبات قاعدة البيانات

| المصدر/الجدول | الاستخدام أو الأعمدة المطلوبة محليًا |
|---|---|
| `profiles` | قراءة `id`, `full_name`, `role`, `active`. تستخدم الواجهة `role` لعرض الأدوات فقط؛ هذا ليس تفويضًا أمنيًا. |
| `projects` | قراءة `id`, `name`, `code`; المسؤول يدرج `name`, `code`. |
| `project_members` | قراءة `project_id`, `user_id` في صفحة إدارة الفريق. |
| `reports` | قراءة `id`, `project_id`, `report_date`, `status`, `details`, `created_by`, `created_at`; إنشاء مسودة وقراءة التقرير وتعديل `report_date`/`details` بشرط `status='draft'`. `details` مطلوب JSONB. |
| `report_review_history` | قراءة `report_id`, `action`, `from_status`, `to_status`, `comment`, `actor_id`, `created_at`. ينشئه ترحيل workflow. |
| `clients`, `contracts` | ضمن الجداول المعروفة، لكن لم يظهر لهما استخدام في مصدر التطبيق الحالي الذي جرى فحصه. |
| `auth.users` | يستخدمه Supabase Auth؛ ويُشار إليه في FK جديد لـ`report_review_history.actor_id`. |
| `storage.buckets`, `storage.objects` | يستهلك التطبيق Storage API؛ ترحيل المرفقات يعرّف bucket وسياسات على `storage.objects`. |

الأعمدة المعروفة حاليًا في `reports`: `id`, `project_id`, `report_date`, `details`, `status`, `created_by`, `created_at`. يلزم التحقق من أنواعها وقيمها الافتراضية والقيود الفعلية في staging قبل أي تطبيق.

## مراجعة ملفات SQL المحلية

### `20261219143600_report_workflow.sql`

- لا يحذف صفوف تقارير. ينشئ جدول سجل المراجعة وفهرسًا، سياسات RLS، trigger، وثلاث دوال workflow. يستبدل الدوال/trigger والسياسات ذات الأسماء المحددة فقط.
- يضيف `report_review_history.report_id → reports.id ON DELETE RESTRICT`, `project_id → projects.id ON DELETE RESTRICT`, و`actor_id → auth.users.id`، مع تحقق لقيم انتقال سجل المراجعة وطول التعليق.
- انتقالات الحالة المسموحة: `draft → submitted`, `submitted → approved|rejected`, `rejected → draft`. يمنع تحرير `details` و`report_date` لغير المسودة ويمنع تعديل المحتوى المعتمد.
- دوال `SECURITY DEFINER` تضبط `search_path`، وتؤهل مراجعها، وتتحقق من هوية المستخدم والدور/المشروع، وتسحب التنفيذ من `PUBLIC` و`anon` قبل منحه لـ`authenticated`.
- يفعّل RLS على `reports` ويضيف سياسات permissive أساسية وسياسات restrictive لنطاق القراءة/الإنشاء/التعديل، مع منع حذف التقارير من أدوار Postgres العادية. السياسات restrictive تقلل أثر سياسات permissive قديمة أوسع على الأوامر التي تغطيها.
- trigger إنشاء/تعديل المسودة يتحقق أيضًا من الحساب النشط، المنشئ، ودور المشروع. RPC تتحقق من صلاحيات الانتقال ولا تسمح للمؤلف بمراجعة تقريره.
- **حد مهم:** سلوك دوال التفويض الحية وأدوار مالكي جداول/دوال `SECURITY DEFINER` ما زال غير متحقق. `service_role` ومالكو الجداول المميزون يتجاوزون RLS بحسب سلوك Supabase/PostgreSQL المعتاد؛ لا تستخدم هذه الأدوار في اختبار المستخدم.
- يعتمد على `dakpm_active()`, `dakpm_is_admin()`, `dakpm_can_project(uuid)`, `dakpm_can_write_project(uuid)` وعلى توافق `profiles.role`. يجب مراجعة تعريفاتها وامتيازاتها قبل التطبيق.
- يتحقق من الأعمدة المتوقعة، بما فيها `details JSONB` و`report_date DATE`. لا يغير قيود `status` الموجودة؛ تحقق يدويًا أنها تسمح بالحالات المطلوبة ولا توجد قيم قديمة تحتاج معالجة.

### `20261219143700_report_attachments.sql`

- ينشئ bucket `report-attachments` خاصًا بحد 10 MiB وأنواع MIME محددة. إذا كان bucket موجودًا بإعدادات مختلفة، يفشل الترحيل ليتطلب مراجعة يدوية؛ لا يغيّر metadata القائمة تلقائيًا.
- يحذف ويعيد إنشاء سياستي `dakpm_report_attachments_read` و`dakpm_report_attachments_insert` فقط، ويضيف restrictive guards للقراءة/الرفع تمنع السياسات permissive الأخرى من توسيع الوصول إلى هذا bucket. يمنع التعديل والحذف المعتادين لأشياء هذا bucket.
- التحقق من المسار يربط الملف بمعرّف مشروع، لكن لا يثبت وحده أن معرّف التقرير داخل اسم الملف موجود أو يخص المشروع. لا تعالج سياسات القراءة/الرفع هذه العلاقة.
- `reportStorage.js` يتعرف على مراجع buckets قديمة مثل `dakpm-attachments` و`dakpm-files`، كما يحاول عرض ملفات قديمة من `dakpm-attachments`. هذا الترحيل لا ينشئ سياسات لهذه buckets القديمة؛ توافقها غير متحقق.

### `STORAGE_SETUP.sql`

ملف إرشادي comment-only بحسب المراجعة المحلية، وليس migration للتنفيذ. لا تشغّله.

### نتائج مراجعة الأمان

- لم تثبت مراجعة الملفات المحلية ثغرة قابلة للاستغلال بشكل مؤكد.
- تمت معالجة مخاطر محلية بإضافة نطاقات restrictive لجدول `reports` وbucket `report-attachments`، والتحقق من هوية الكاتب داخل trigger، ومنع الكتابة إلى bucket قائم بإعدادات مختلفة، وإضافة قيود مرجعية لسجل المراجعة. هذه تغييرات محضرة وليست مطبقة.
- ما زالت تعريفات/امتيازات دوال `dakpm_*` ومالك الدوال ذات `SECURITY DEFINER` وسياسات legacy buckets غير متحققة. لا تعتمد على migration وحدها قبل فحصها واختبارها.

## إعداد staging معزول

1. أنشئ مشروع Supabase **مستقلًا** مخصصًا للتكامل، في مساحة/مشروع منفصل عن الإنتاج، بلا استيراد بيانات إنتاجية قابلة للكتابة. استخدم بيانات اصطناعية فقط.
2. أنشئ مستخدمين منفصلين للاختبار: admin، manager، engineer، وviewer غير عضو في المشروع التجريبي. فعّل حساباتهم واضبط `profiles` و`project_members` يدويًا في staging.
3. لا تستخدم مفاتيح أو كلمة مرور أو `DATABASE_URL` الإنتاج. لا تقرأ `.env` الحالي ولا تنسخ قيمه. احفظ كلمات مرور الاختبار في مدير أسرار أو متغيرات بيئة مؤقتة؛ لا تضفها إلى Git أو تقارير.
4. جهّز `VITE_SUPABASE_URL` و`VITE_SUPABASE_ANON_KEY` بقيم staging فقط عند تشغيل الواجهة. مفتاح الاختبار البرمجي كذلك يجب أن يكون anon/publishable الخاص بـstaging، وليس `service_role`.
5. قبل migration، نفّذ استعلامات الفحص أدناه في SQL Editor الخاص بـstaging بوضع القراءة فقط، واحفظ النتائج للمراجعة.
6. راجع قيود `reports.status` وجميع سياسات `reports` و`storage.objects` وتعريفات دوال التفويض، وقارنها بالمطلوب. أوقف التنفيذ إن وجدت سياسات إضافية غير مفهومة أو أنواع/حالات غير متوافقة.
7. بعد مراجعة واعتماد بشرية صريحة، طبّق migrations يدويًا على staging فقط وبالترتيب التالي:
   1. `20261219143600_report_workflow.sql`
   2. `20261219143700_report_attachments.sql`
8. شغّل [اختبارات RLS الحية](./DAKPM_RLS_SECURITY_TESTS.md) بحسابات staging، ثم اختبر الواجهة على staging. لا ترفع التغييرات إلى الإنتاج بناءً على نجاح build أو اختبارات mocks.

لا تشغّل `supabase db push` على مشروع مرتبط بالإنتاج. أي تطبيق migration آلي غير مصرح به ضمن هذه المهمة.

## استعلامات تحقق للقراءة فقط

نفّذها يدويًا على staging قبل وبعد التطبيق؛ لا تتضمن `INSERT`, `UPDATE`, `DELETE`, أو `ALTER`.

### الأعمدة والأنواع

```sql
select table_name, column_name, data_type, udt_name, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in ('profiles', 'project_members', 'projects', 'reports', 'report_review_history')
order by table_name, ordinal_position;
```

### المفاتيح والقيود وقيود الحالة

```sql
select conrelid::regclass as table_name, conname, contype, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid in (
  'public.profiles'::regclass,
  'public.project_members'::regclass,
  'public.projects'::regclass,
  'public.reports'::regclass
)
order by conrelid::regclass::text, conname;
```

```sql
select status, count(*) as row_count
from public.reports
group by status
order by status;
```

### RLS والسياسات

```sql
select n.nspname as schema_name, c.relname as table_name, c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where (n.nspname = 'public' and c.relname in ('profiles','project_members','projects','reports','report_review_history'))
   or (n.nspname = 'storage' and c.relname = 'objects')
order by schema_name, table_name;
```

```sql
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where (schemaname = 'public' and tablename in ('profiles','project_members','projects','reports','report_review_history'))
   or (schemaname = 'storage' and tablename = 'objects')
order by schemaname, tablename, policyname;
```

### الدوال الأمنية والمشغلات

```sql
select n.nspname as schema_name, p.proname, pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer, p.proconfig as function_settings,
       has_function_privilege('anon', p.oid, 'execute') as anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_can_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'dakpm_is_admin','dakpm_active','dakpm_can_project','dakpm_can_write_project',
    'dakpm_submit_report','dakpm_review_report','dakpm_reopen_rejected_report',
    'dakpm_guard_report_workflow'
  )
order by p.proname;
```

```sql
select event_object_schema, event_object_table, trigger_name, action_timing, event_manipulation, action_statement
from information_schema.triggers
where event_object_schema = 'public' and event_object_table = 'reports'
order by trigger_name, event_manipulation;
```

### Storage

```sql
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('report-attachments','dakpm-attachments','dakpm-files')
order by id;
```

## التراجع

- خذ snapshot/نسخة احتياطية لقاعدة **staging** قبل التطبيق، واحفظ ناتج استعلامات الفحص.
- إذا فشل migration، أوقف بقية الترتيب ولا تكرر التنفيذ قبل مراجعة حالة migration والسجل. أصلح سبب الفشل بتعديل جديد مُراجع.
- الأفضل التراجع عبر إصلاح forward migration. لا تحذف جدول `report_review_history` بعد أن يحتوي أحداثًا، ولا تحذف buckets أو objects ولا تعِد جعل bucket عامًا.
- يمكن أن يؤثر تغيير إعدادات bucket وسياساتها في ملفات staging الموجودة؛ لا تفترض أن حذف policy أو bucket يعيد الحالة السابقة. وثّق إعدادات bucket والسياسات القديمة قبل التطبيق.
- أي rollback بإزالة trigger أو functions أو سياسات يحتاج migration تعويضي وموافقة، ولا يُنفذ على الإنتاج ضمن هذه الخطة.

## متطلبات غير متحققة / حواجز قبل الإنتاج

- نسخة فعلية من تعريفات RLS وgrants ودوال المساعدة وسياسات Storage في البيئة المستهدفة.
- توافق أنواع الأعمدة والـFK وقيود `status` والقيم الحالية.
- اختبار workflow كامل بحسابات منفصلة في staging.
- تحقق ألا توجد سياسات permissive قديمة أو إعدادات bucket مشتركة توسع الوصول.
- فصل أسرار staging عن `.env` المحلي وعن أي مفاتيح إنتاج.

لا يوجد في هذه الخطة ادعاء بأن أمان الإنتاج أو RLS قد تم التحقق منه.
