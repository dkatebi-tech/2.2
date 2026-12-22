# DAKPM 2.2 — إعداد Supabase محليًا على Windows

## حدود الأمان

- هذا الإعداد محلي فقط. لا تستخدم `supabase link` أو `supabase db push`، ولا تدخل بيانات أي مشروع سحابي.
- لا تقرأ `.env` الحالي ولا تستبدله. عناوين ومفاتيح Supabase المحلية ستُؤخذ من مخرجات CLI بعد تشغيل local stack، وتُستخدم محليًا فقط.
- عُثر على الملف `supabase/.temp/project-ref`. لم تُقرأ قيمته؛ اعتبر مجلد Supabase الحالي مرتبطًا أو محتويًا على بيانات ربط سحابي إلى أن يراجعه مالك المشروع. لا تشغّل أوامر CLI من هذا المجلد. أُنشئت مساحة محلية منفصلة (`supabase-local`) وأُبقي المجلد الحالي كما هو.
- أُنشئت مساحة معزولة بالفعل في `supabase-local/supabase` بواسطة `supabase init`؛ تحتوي إعدادًا جديدًا بمعرّف محلي `supabase-local` ولا يوجد فيها marker ربط. لا تحتوي هذه المساحة على migrations للتطبيق حتى الآن.
- لم يُشغّل `supabase start` بعد؛ Docker/WSL غير جاهزين على الجهاز. لا توجد قاعدة محلية عاملة حتى الآن.

## نتيجة فحص الجهاز

| الفحص | النتيجة |
|---|---|
| Windows | Windows 11 Pro Insider Preview، build `26320` |
| المعمارية | 64-bit، x64 |
| الذاكرة | 31.8 GiB؛ تتجاوز حد 8 GiB المذكور لمتطلبات Docker Desktop |
| WSL | غير مثبت؛ `wsl.exe` أفاد بأن Windows Subsystem for Linux غير مثبت |
| Docker Desktop / Engine | غير مثبت؛ لا يوجد executable أو خدمة أو أمر `docker` |
| الافتراضية التي أبلغ عنها النظام | `HypervisorPresent=True`، لكن `VirtualizationFirmwareEnabled=False` و`VMMonitorModeExtensions=False` و`SecondLevelAddressTranslationExtensions=False` |
| خدمات Windows | `LanmanServer` يعمل وبدء التشغيل تلقائي |
| صلاحية الجلسة | ليست Administrator. استعلامات ميزات Windows أعادت `Error 740`، لذلك حالة optional features لم تُقرأ بصلاحية كافية |
| Node.js / npm | يعملان: Node `v26.15.0` وnpm `11.21.3` |
| Supabase CLI | ثُبّت محليًا في المشروع كـdevDependency؛ الإصدار `3.7.0`. استخدم `npm exec -- supabase ...` |

إصدار Windows والمعمارية والذاكرة مناسبة اسميًا، لكن لا يمكن تأكيد توافق Docker الحالي: WSL غير مثبت، وتقارير المعالج لا تعرض SLAT أو امتدادات الافتراضية. إذا كان Windows يعمل داخل VM، فعلى مسؤول المضيف التحقق من nested virtualization. **لم تُعدّل إعدادات BIOS/UEFI ولم يُطلب restart تلقائيًا.**

راجع متطلبات Docker الرسمية الحالية قبل التثبيت؛ Windows Insider Preview قد لا يكون ضمن منصة Windows المدعومة رسميًا حتى لو كان رقم build أعلى من الحد المذكور.

## ما تم تغييره محليًا

- أضيف `supabase` كاعتماد تطوير محلي إلى `package.json` وملف القفل. لم يُثبت عالميًا.
- التحقق من النسخة: `npm exec -- supabase --version` أعاد `3.7.0`.
- أُنشئت مساحة CLI محلية منفصلة `supabase-local/supabase/config.jsonc` باستخدام `supabase init`؛ معرّفها المحلي `supabase-local`. فُحص وجود ملفات الربط فقط ولم تُقرأ محتويات ملفات الربط الموجودة في المسار الآخر.
- لم يُعدّل `supabase/config.toml`؛ يحتوي الآن على `[functions.invite-employee]` و`verify_jwt = true` فقط. لم يُستخدم `supabase init --force` لأنه يستبدل `config.toml` ويحذفه.
- وُجدت علامة `supabase/.temp/project-ref`، ولم يُقرأ محتواها أو يُستخدم أي أمر يصل لمشروع مستضاف. لذلك يجب عزل الإعداد المحلي بمجلد مستقل بدل إعادة استخدام إعدادات Supabase الموجودة.
- migrations الحالية هما `20261219143600_report_workflow.sql` و`20261219143700_report_attachments.sql`. لا توجد migration محلية أساسية تنشئ جداول `profiles`, `projects`, `project_members`, `reports` أو دوال `dakpm_*` التي تعتمد عليها migrations التقارير. يلزم اعتماد مخطط محلي أساسي متوافق قبل تشغيلهما أو اختبار RLS؛ لا ينبغي اختراع مخطط ثم اعتبار نتائجه تحققًا من قاعدة الإنتاج.

## الإجراء المطلوب من المستخدم/مسؤول الجهاز

1. لا تغيّر إعدادات BIOS/UEFI بنفسك. اطلب من مسؤول الجهاز/المضيف التحقق مما إذا كان الجهاز فعليًا أو VM، وهل المعالج/المضيف يدعم ويعرض SLAT وhardware virtualization. إذا لزم تغيير firmware أو nested virtualization، يجب أن يقرره وينفذه المسؤول؛ أوقف الإعداد إلى أن يؤكد توفر المتطلب.
2. بعد تأكيد الدعم، اطلب من مسؤول Windows فتح PowerShell بصلاحية Administrator وتشغيل الأمر الرسمي:

   ```powershell
   wsl --install
   ```

   يفعّل هذا المتطلبات اللازمة ويثبت Ubuntu افتراضيًا. إذا طلب Windows إعادة تشغيل، أعد التشغيل يدويًا في وقت مناسب. لم ينفذ المساعد هذا الأمر أو يعِد تشغيل Windows.
3. بعد تسجيل الدخول مجددًا، تحقق:

   ```powershell
   wsl --status
   wsl --version
   wsl --list --verbose
   ```

   يجب أن يكون التوزيع على WSL 2، وإصدار WSL يحقق متطلبات Docker الرسمية (حاليًا 2.1.5 أو أحدث).
4. نزّل Docker Desktop فقط من [صفحة Docker الرسمية لويندوز](https://docs.docker.com/desktop/setup/install/windows-install/). اختر تثبيت per-user الموصى به إذا سمحت سياسة المؤسسة، واختر WSL 2 backend. ابدأ Docker Desktop يدويًا واقبل اتفاقية الاستخدام إن كانت مناسبة لترخيص مؤسستك.
5. تحقق في PowerShell:

   ```powershell
   docker info
   ```

   لا تتابع حتى يستجيب Docker Engine محليًا. إذا طُلب admin أو restart، أوقف وتابع فقط بعد تدخل المسؤول/المستخدم.

## إعداد Supabase المحلي بعد جاهزية Docker

يبني `npm run build:staging` التطبيق فقط عند ضبط `VITE_SUPABASE_URL` على `https://nxlsdfhyutohodstmnem.supabase.co` وضبط مفتاح anon/publishable الخاص بـstaging. يرفض البناء غياب الإعداد أو أي مشروع آخر، ولا تقرأ `.env` لتجاوز الحارس. لا يُستخدم مفتاح `service_role` في الواجهة.

1. بعد تثبيت Docker والتحقق من `docker info`، أبقِ علامة الربط الموجودة في `supabase/.temp/project-ref` كما هي ولا تشغّل CLI من ذلك المسار.
2. أضف/انسخ migrations المعتمدة للمحلي إلى `supabase-local/supabase/migrations` بعد مراجعة schema الأساسي، ثم ابدأ الخدمات من مساحة العمل المعزولة فقط:

   ```powershell
   npm exec -- supabase --workdir .\supabase-local start
   ```

   المسار `supabase-local` يحتوي أصلًا على مجلد `supabase` الذي أنشأه CLI. لا تستخدم `supabase link` أو `db push`.
3. تحقق أن مخرجات CLI تعرض عناوين loopback محلية مثل `127.0.0.1` للخدمات، ولا تنسخ المخرجات التي تحتوي مفاتيح إلى Git أو تقارير.
4. إعداد `supabase/config.toml` الحالي minimal. لا تستخدمه للمحلي ولا تستبدله؛ `supabase init --force` سيزيل TOML الحالي.
5. قبل تطبيق migrations، أضف/تحقق من migration أساسية متوافقة محليًا للجداول ودوال التفويض المطلوبة. بعد مراجعة مخططها:

   ```powershell
   npm exec -- supabase migration list
   npm exec -- supabase migration up
   ```

   نفّذها من مساحة Supabase المحلية بعد التأكد أن CLI يعمل على local stack فقط. لا تستخدم أوامر ربط مشروع أو أوامر دفع إلى hosted project.
6. بعد تهيئة Auth والمخطط، أنشئ حسابات وأدوارًا ومشاريع اصطناعية محلية فقط. لا تستورد بيانات إنتاج ولا تستخدم كلمات مرور مستخدمين حقيقية.
7. اضبط متغيرات Vite في عملية محلية مؤقتة فقط (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) من مخرجات local CLI. لا تكتبها فوق `.env` الحالي. بعد التأكد من أنها تشير إلى loopback، شغّل التطبيق واختبارات RLS الحية.

### التسلسل المقترح للاختبار

1. تشغيل local Supabase والتحقق من `supabase status`.
2. تأسيس schema الأساسي المحلي ودوال `dakpm_*`.
3. تطبيق workflow migration ثم attachments migration.
4. إنشاء مستخدمين محليين بأدوار admin وmanager وengineer وviewer، ومشروعين اصطناعيين (واحد غير مصرح للviewer).
5. اختبار تقرير draft، الحفظ، الإرسال، الاعتماد، الرفض، عدم تعديل المعتمد، فتح المرفق وتنزيله/رفض تنزيل غير المصرح.
6. تشغيل `npm run test:rls` بمتغيرات local loopback منفصلة عن أي إعداد سحابي.
7. تشغيل `npm test` و`npm run build`.

## الروابط الرسمية

- [Supabase CLI: إعداد مشروع محلي وتثبيت CLI كاعتماد تطوير](https://supabase.com/docs/guides/local-development/cli/getting-started)
- [Docker Desktop على Windows: المتطلبات والتثبيت](https://docs.docker.com/desktop/setup/install/windows-install/)
- [Microsoft: تثبيت WSL](https://learn.microsoft.com/windows/wsl/install)

