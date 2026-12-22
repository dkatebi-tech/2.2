import {createClient} from '@supabase/supabase-js'
import './style.css'
import {parsePrivateStorageReference,uploadReportAttachments} from './reportStorage.js'
import {DEFAULT_REPORT_DETAILS,REPORT_SECTIONS,appendReportRevision,createDebouncedAutosave,normalizeReportDetails,validateReport} from './reportModel.js'
import {createReportDraft,saveReportDraft,transitionReport} from './reportWorkflow.js'
import {fetchWeatherSnapshot} from './weather.js'
import {parseBoqWorkbook,parseMasterDataWorkbook} from './boqImport.js'
import {createReportShareUrl,reportShareMessage} from './reportShare.js'
const $=id=>document.getElementById(id),app=$('app')
const supabase=createClient(import.meta.env.VITE_SUPABASE_URL,import.meta.env.VITE_SUPABASE_ANON_KEY)
let user=null,profile=null,projects=[],reports=[],boqItems=[],boqLoadError='',masterData=[],masterDataLoadError=''
let reportEditorController=null
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))
const role={admin:'مدير النظام',manager:'مدير مشروع',engineer:'مهندس موقع',viewer:'مشاهد'}
const reportLanguageLabels={ar:'العربية',en:'English',bilingual:'العربية + English'}
const reportEntrySchemas={
 workEntries:{title:'عمل يومي',fields:[
  {key:'workType',label:'نوع العمل',type:'select',options:[['boq','بند BOQ'],['additional_unapproved','عمل إضافي غير معتمد']]},
  {key:'boqItemCode',label:'رمز بند BOQ',type:'text'},
  {key:'description',label:'وصف العمل',type:'textarea'},
  {key:'location',label:'موقع العمل',type:'text'},
  {key:'quantity',label:'الكمية المنفذة',type:'number',step:'0.01'},
  {key:'unit',label:'الوحدة',type:'text'},
  {key:'notes',label:'ملاحظات',type:'text'},
 ]},
 laborEntries:{title:'عمالة',fields:[
  {key:'category',label:'فئة العمالة',type:'text'},
  {key:'workers',label:'عدد العمال',type:'number',step:'1'},
  {key:'hours',label:'ساعات العمل',type:'number',step:'0.5'},
 ]},
 equipmentEntries:{title:'معدات',fields:[
  {key:'name',label:'المعدة',type:'text'},
  {key:'quantity',label:'العدد',type:'number',step:'0.01'},
  {key:'operatingHours',label:'ساعات التشغيل',type:'number',step:'0.5'},
 ]},
 materialEntries:{title:'مواد',fields:[
  {key:'name',label:'المادة',type:'text'},
  {key:'quantity',label:'الكمية',type:'number',step:'0.01'},
  {key:'unit',label:'الوحدة',type:'text'},
 ]},
 subcontractorEntries:{title:'مقاول باطن',fields:[
  {key:'name',label:'المقاول',type:'text'},
  {key:'workPerformed',label:'العمل المنفذ',type:'textarea'},
  {key:'laborCount',label:'عدد العمال',type:'number',step:'1'},
 ]},
}
const brandKey='dakpm2-brand'
const brand=()=>{try{return JSON.parse(localStorage.getItem(brandKey)||'{}')}catch{return {}}}
const setMsg=(s)=>{const x=$('msg');if(x)x.textContent=s}
function renderEntryRow(collection,index,entry={},disabled=false){
 const schema=reportEntrySchemas[collection]
 const fields=schema.fields.map(field=>{
  const value=entry[field.key]??''
  const disabledAttr=disabled?'disabled':''
  const metadata=`data-entry-collection="${collection}" data-entry-index="${index}" data-entry-field="${field.key}"`
  if(field.type==='select'){
   return `<label>${field.label}<select ${metadata} ${disabledAttr}>${field.options.map(([value,label])=>`<option value="${value}" ${entry[field.key]===value?'selected':''}>${label}</option>`).join('')}</select></label>`
  }
  if(field.type==='textarea'){
   return `<label>${field.label}<textarea ${metadata} ${disabledAttr}>${esc(value)}</textarea></label>`
  }
  if(collection==='workEntries'&&field.key==='boqItemCode'){
   return `<label>${field.label}<input ${metadata} list="reportBoqItemCodes" maxlength="100" value="${esc(value)}" ${disabledAttr}></label>`
  }
  const masterCategory={equipmentEntries:'equipment',materialEntries:'material',subcontractorEntries:'subcontractor'}[collection]
  if(field.key==='name'&&masterCategory){
   const listId=`reportMasterData-${masterCategory}`
   return `<label>${field.label}<input ${metadata} list="${listId}" maxlength="160" value="${esc(value)}" ${disabledAttr}></label>`
  }
  return `<label>${field.label}<input ${metadata} type="${field.type}" ${field.type==='number'?'min="0"':''} ${field.step?`step="${field.step}"`:''} value="${esc(value)}" ${disabledAttr}></label>`
 }).join('')
 return `<fieldset class="report-entry"><legend>${schema.title} ${index+1}</legend>${fields}${disabled?'':`<button type="button" class="secondary" data-remove-entry="${collection}" data-entry-index="${index}">حذف البند</button>`}</fieldset>`
}
function renderEntrySection(collection,entries,mayEdit){
 const schema=reportEntrySchemas[collection]
 return `<h4>${schema.title}</h4><div data-entry-list="${collection}">${entries.map((entry,index)=>renderEntryRow(collection,index,entry,!mayEdit)).join('')}</div>${mayEdit?`<button type="button" class="secondary" data-add-entry="${collection}">إضافة ${schema.title}</button>`:''}`
}
function renderMasterDataList(category){
 return `<datalist id="reportMasterData-${category}">${masterData.filter(item=>item.active&&item.category===category).map(item=>`<option value="${esc(item.name)}" label="${esc(item.unit||'')}"></option>`).join('')}</datalist>`
}
function weatherSnapshotSummary(weather){
 if(!weather)return 'لا توجد لقطة طقس محفوظة لهذا التقرير.'
 return `لقطة الطقس ${esc(weather.reportDate)}: العظمى ${esc(weather.temperatureMaxC??'—')}°C، الصغرى ${esc(weather.temperatureMinC??'—')}°C، الأمطار ${esc(weather.precipitationMm??'—')} مم، سرعة الرياح ${esc(weather.windSpeedMaxKmh??'—')} كم/س.`
}
async function invitationErrorMessage(error){
 const response=error?.context
 if(response instanceof Response){
  try{
   const body=await response.clone().json()
   const messages={
    EMAIL_ALREADY_REGISTERED:'يوجد حساب مسجل بهذا البريد الإلكتروني. استخدم بريدًا آخر أو راجع مدير النظام.',
    INVITATION_EMAIL_FAILED:'تعذر إرسال رسالة الدعوة. تحقق من إعدادات البريد وSMTP في Supabase.',
    INVITATION_RATE_LIMITED:'تم إرسال عدد كبير من الدعوات مؤخرًا. حاول مرة أخرى لاحقًا.',
    INVALID_EMAIL:'عنوان البريد الإلكتروني غير صالح.',
    REQUIRED_FIELDS:'الاسم والبريد الإلكتروني والدور حقول مطلوبة.',
    INVALID_ROLE:'الدور المحدد غير مسموح به.',
    INVALID_PROJECT:'المشروع المحدد غير صالح.',
    PROJECT_NOT_FOUND:'المشروع المحدد غير موجود.',
    FORBIDDEN:'لا تملك صلاحية دعوة الموظفين.',
   }
   if(messages[body?.code])return messages[body.code]
  }catch(parseError){if(import.meta.env.DEV)console.error('Could not read invitation error',parseError)}
 }
 return 'تعذر إرسال الدعوة. تحقق من البيانات والصلاحيات وإعدادات البريد.'
}
async function invokeUserManagement(payload){
 const {data,error}=await supabase.functions.invoke('manage-user',{body:payload})
 if(error){
  let code=''
  const response=error.context
  if(response instanceof Response){
   try{code=(await response.clone().json())?.code||''}
   catch(parseError){if(import.meta.env.DEV)console.error('Could not read user management error',parseError)}
  }
  const messages={
   UNAUTHORIZED:'انتهت صلاحية تسجيل الدخول. سجّل الدخول مجددًا.',
   FORBIDDEN:'إدارة الموظفين متاحة لمدير النظام فقط.',
   ADMIN_CHECK_FAILED:'تعذر التحقق من صلاحيات مدير النظام.',
   LAST_ACTIVE_ADMIN:'لا يمكن تعطيل أو حذف آخر مدير نظام نشط.',
   USER_HAS_HISTORY:'للموظف سجلات تاريخية؛ عطّل الحساب بدلًا من حذفه.',
   USER_NOT_FOUND:'الموظف المحدد غير موجود.',
   PROJECT_NOT_FOUND:'أحد المشاريع المحددة غير موجود.',
   INVALID_USER:'بيانات الموظف غير صالحة.',
   INVALID_NAME:'يجب أن يتراوح الاسم بين حرف واحد و120 حرفًا.',
   INVALID_ROLE:'الدور المحدد غير صالح.',
   INVALID_PROJECTS:'قائمة المشاريع المحددة غير صالحة.',
   CONFIRMATION_REQUIRED:'يجب تأكيد حذف الموظف.',
   USER_LIST_FAILED:'تعذر تحميل بيانات الموظفين وسجل الإدارة.',
   USER_LIST_LIMIT:'عدد الموظفين يتجاوز الحد المدعوم حاليًا.',
   USER_MANAGEMENT_FAILED:'تعذر إكمال عملية إدارة الموظفين.',
   SERVER_NOT_CONFIGURED:'خدمة إدارة الموظفين غير مهيأة.',
  }
  throw new Error(messages[code]||'تعذر إكمال عملية إدارة الموظفين.')
 }
 if(!data?.ok)throw new Error(data?.error||'تعذر إكمال عملية إدارة الموظفين.')
 return data
}
function login(){app.innerHTML=`<main><div class="card"><h1>DAKPM | نظام إدارة المشاريع والشركة</h1><h2>تسجيل الدخول</h2><form id="login"><label>البريد الإلكتروني<input id="email" type="email" required autocomplete="username"></label><label>كلمة المرور<input id="pass" type="password" required autocomplete="current-password"></label><button>دخول</button></form><p id="msg" role="status"></p></div></main>`;$('login').onsubmit=async e=>{e.preventDefault();setMsg('جارٍ التحقق...');const {error}=await supabase.auth.signInWithPassword({email:$('email').value.trim(),password:$('pass').value});if(error){setMsg('تعذر تسجيل الدخول. تحقق من بيانات الحساب.');return}await boot()}}
async function boot(){const {data:{user:u}}=await supabase.auth.getUser();if(!u){user=null;return login()}user=u;const {data:p,error}=await supabase.from('profiles').select('full_name,role,active').eq('id',u.id).single();if(error||!p?.active){app.innerHTML='<main><div class="card">الحساب غير مفعل. راجع مدير النظام.<br><button id="logout">خروج</button></div></main>';$('logout').onclick=signout;return}profile=p;renderShell();await load();const sharedReport=new URLSearchParams(location.search).get('report');if(sharedReport)await openReportEditor(sharedReport)}
async function signout(){await supabase.auth.signOut();user=null;login()}
function renderShell(){const b=brand();app.innerHTML=`<header><h1>DAKPM | نظام إدارة المشاريع والشركة</h1><p>${esc(b.name||'إدارة المشاريع')} · ${esc(profile.full_name)} (${role[profile.role]||profile.role})</p></header><main><nav class="no-print"><button data-tab="projects">المشاريع</button><button data-tab="reports">التقارير اليومية</button><button data-tab="brand">هوية الشركة</button><button data-tab="team">المستخدمون</button>${profile.role==='admin'?'<button data-tab="masterdata">القوائم المرجعية</button>':''}<button id="logout">خروج</button></nav><section id="view"></section></main>`;document.querySelectorAll('[data-tab]').forEach(x=>x.onclick=()=>navigateView(x.dataset.tab));$('logout').onclick=async()=>{await navigateView('projects');if(!reportEditorController)signout()}}
async function load(){const [p,r]=await Promise.all([supabase.from('projects').select('id,name,code,location,latitude,longitude,report_language').order('name'),supabase.from('reports').select('id,project_id,report_date,status,details,created_by').order('report_date',{ascending:false}).limit(200)]);if(p.error||r.error){$('view').innerHTML=`<div class="card">تعذر تحميل البيانات: ${esc(p.error?.message||r.error?.message)}</div>`;return}projects=p.data||[];reports=r.data||[];try{const result=await supabase.from('boq_progress').select('id,project_id,item_code,description,unit,contract_quantity,unit_price,total_value,approved_quantity,completion_percent').limit(5000);boqLoadError=result.error?.message||'';boqItems=result.data||[]}catch(error){boqLoadError=error.message||'تعذر تحميل بيانات BOQ';boqItems=[]}try{const result=await supabase.from('master_data').select('id,category,name,unit,active').order('category').order('name').limit(5000);masterDataLoadError=result.error?.message||'';masterData=result.data||[]}catch(error){masterDataLoadError=error.message||'تعذر تحميل القوائم المرجعية';masterData=[]}show('projects')}
async function refreshReports(){const {data,error}=await supabase.from('reports').select('id,project_id,report_date,status,details,created_by,created_at').order('report_date',{ascending:false}).limit(200);if(error)throw error;reports=data||[]}
function show(tab){if(tab==='projects')return showProjects();if(tab==='reports')return showReports();if(tab==='brand')return showBrand();if(tab==='masterdata')return showMasterData();showTeam()}
async function navigateView(tab){
 if(reportEditorController){
  try{await reportEditorController.flush()}
  catch(error){
   const state=$('reportSaveStatus')
   if(state)state.textContent=`تعذر الحفظ: ${error.message||'خطأ غير معروف'}`
   if(!window.confirm('تعذر حفظ التغييرات الأخيرة. هل تريد مغادرة المحرر رغم ذلك؟'))return
  }
  reportEditorController=null
 }
 show(tab)
}
function showProjects(){
 const languageOptions=[['ar','العربية'],['en','English'],['bilingual','العربية + English']]
 let h='<div class="card"><h2>المشاريع</h2>'
 if(projects.length){
  h+=projects.map(project=>`<div class="item"><b>${esc(project.name)}</b> · ${esc(project.code||'')} · ${esc(project.location||'الموقع غير محدد')}
   ${profile.role==='admin'?`<form class="projectSettingsForm no-print" data-project-id="${esc(project.id)}">
    <label>موقع المشروع<input name="location" value="${esc(project.location||'')}" maxlength="240"></label>
    <div class="row"><label>خط العرض<input name="latitude" type="number" min="-90" max="90" step="any" value="${esc(project.latitude??'')}"></label><label>خط الطول<input name="longitude" type="number" min="-180" max="180" step="any" value="${esc(project.longitude??'')}"></label></div>
    <label>لغة التقارير<select name="reportLanguage">${languageOptions.map(([value,label])=>`<option value="${value}" ${(project.report_language||'ar')===value?'selected':''}>${label}</option>`).join('')}</select></label>
    <button type="submit">حفظ إعدادات المشروع</button>
   </form>`:''}
   <details><summary>بنود BOQ والتقدم المعتمد</summary>
    ${boqLoadError?`<p class="notice">قائمة BOQ غير متاحة: ${esc(boqLoadError)}.</p>`:
     `<div class="boq-items">${boqItems.filter(item=>item.project_id===project.id).map(item=>`<div class="item"><b>${esc(item.item_code)}</b> · ${esc(item.description)} · ${esc(item.approved_quantity??0)} / ${esc(item.contract_quantity)} ${esc(item.unit)} (${esc(item.completion_percent??0)}%) · ${esc(item.total_value??0)}</div>`).join('')||'<p>لا توجد بنود BOQ مستوردة لهذا المشروع.</p>'}</div>`}
    ${['admin','manager'].includes(profile.role)?`<form class="boqImportForm no-print" data-project-id="${esc(project.id)}"><label>استيراد ملف BOQ بصيغة Excel (.xlsx)<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required></label><p class="muted">الحد الأقصى 10 ميجابايت و5000 بند. يلزم وجود أعمدة رمز البند والوصف والوحدة وكمية العقد وسعر الوحدة.</p><button type="submit">استيراد البنود</button><p class="boqImportStatus" role="status" aria-live="polite"></p></form>`:''}
   </details></div>`).join('')
 }else h+='<p>لا توجد مشاريع.</p>'
 if(profile.role==='admin')h+=`<form id="projectForm" class="no-print"><h3>إضافة مشروع</h3>
  <label>اسم المشروع<input id="pname" required maxlength="200"></label><label>رمز المشروع<input id="pcode" maxlength="60"></label>
  <label>الموقع<input id="plocation" maxlength="240"></label>
  <div class="row"><label>خط العرض<input id="platitude" type="number" min="-90" max="90" step="any"></label><label>خط الطول<input id="plongitude" type="number" min="-180" max="180" step="any"></label></div>
  <label>لغة التقارير<select id="preportLanguage">${languageOptions.map(([value,label])=>`<option value="${value}" ${value==='ar'?'selected':''}>${label}</option>`).join('')}</select></label>
  <button>حفظ المشروع</button></form>`
 h+='<p id="msg" role="status" aria-live="polite"></p></div>'
 $('view').innerHTML=h
 document.querySelectorAll('.projectSettingsForm').forEach(form=>form.onsubmit=async event=>{
  event.preventDefault()
  const latitude=form.elements.latitude.value.trim()
  const longitude=form.elements.longitude.value.trim()
  if(Boolean(latitude)!==Boolean(longitude)){setMsg('أدخل خط العرض والطول معًا أو اتركهما فارغين.');return}
  const {error}=await supabase.from('projects').update({
   location:form.elements.location.value.trim()||null,
   latitude:latitude?Number(latitude):null,
   longitude:longitude?Number(longitude):null,
   report_language:form.elements.reportLanguage.value,
  }).eq('id',form.dataset.projectId)
  if(error){setMsg(`تعذر حفظ إعدادات المشروع: ${error.message}`);return}
  await load()
 })
 document.querySelectorAll('.boqImportForm').forEach(form=>form.onsubmit=async event=>{
  event.preventDefault()
  const button=form.querySelector('button[type="submit"]')
  const status=form.querySelector('.boqImportStatus')
  const file=form.querySelector('input[type="file"]').files[0]
  button.disabled=true
  status.textContent='جارٍ فحص ملف BOQ...'
  try{
   const rows=await parseBoqWorkbook(file)
   const existingCodes=new Set(boqItems.filter(item=>item.project_id===form.dataset.projectId).map(item=>String(item.item_code).toLocaleLowerCase()))
   const duplicates=rows.filter(row=>existingCodes.has(row.itemCode.toLocaleLowerCase())).map(row=>row.itemCode)
   if(duplicates.length)throw new Error(`توجد بنود مستوردة مسبقًا بهذا الرمز: ${duplicates.slice(0,10).join('، ')}.`)
   const {error}=await supabase.from('boq_items').insert(rows.map(row=>({
    project_id:form.dataset.projectId,
    item_code:row.itemCode,
    description:row.description,
    unit:row.unit,
    contract_quantity:row.contractQuantity,
    unit_price:row.unitPrice,
    created_by:user.id,
   })))
   if(error){
    if(error.code==='23505')throw new Error('يوجد رمز بند مكرر في هذا المشروع؛ لم يتم استيراد الملف.')
    throw new Error(error.message||'تعذر استيراد بنود BOQ.')
   }
   await load()
   setMsg(`تم استيراد ${rows.length} بند BOQ.`)
  }catch(error){status.textContent=`تعذر الاستيراد: ${error.message||'خطأ غير معروف'}`;button.disabled=false}
 })
 if($('projectForm'))$('projectForm').onsubmit=async event=>{
  event.preventDefault()
  const latitude=$('platitude').value.trim()
  const longitude=$('plongitude').value.trim()
  if(Boolean(latitude)!==Boolean(longitude)){setMsg('أدخل خط العرض والطول معًا أو اتركهما فارغين.');return}
  const {error}=await supabase.from('projects').insert({
   name:$('pname').value.trim(),
   code:$('pcode').value.trim(),
   location:$('plocation').value.trim()||null,
   latitude:latitude?Number(latitude):null,
   longitude:longitude?Number(longitude):null,
   report_language:$('preportLanguage').value,
  })
  if(error)setMsg(`تعذر إضافة المشروع: ${error.message}`)
  else await load()
 }
}
function showReports(){
 reportEditorController=null
 let h='<div class="card"><h2>التقارير اليومية</h2><p class="muted">تُحفظ بيانات التقرير الموسعة داخل details JSONB للحفاظ على توافق السجلات السابقة.</p>'
 if(boqLoadError)h+=`<p class="notice">بيانات BOQ غير متاحة: ${esc(boqLoadError)}. يلزم تطبيق ترحيل BOQ في بيئة staging قبل استخدامها.</p>`
 const visibleBoq=boqItems.filter(item=>projects.some(project=>project.id===item.project_id))
 if(visibleBoq.length)h+=`<h3>تقدم بنود BOQ المعتمدة</h3><div class="table-wrap"><table><thead><tr><th>المشروع</th><th>البند</th><th>الوصف</th><th>المعتمد / العقد</th><th>الإنجاز</th></tr></thead><tbody>${visibleBoq.map(item=>`<tr><td>${esc(projects.find(project=>project.id===item.project_id)?.name||'')}</td><td>${esc(item.item_code)}</td><td>${esc(item.description)}</td><td>${esc(item.approved_quantity??0)} / ${esc(item.contract_quantity)} ${esc(item.unit)}</td><td>${esc(item.completion_percent??0)}%</td></tr>`).join('')}</tbody></table></div>`
 for(const r of reports){
  const p=projects.find(p=>p.id===r.project_id)
  const canEdit=r.status==='draft'&&(r.created_by===user.id||profile.role==='admin')
  const canReopen=r.status==='rejected'&&(r.created_by===user.id||profile.role==='admin')
  const canReview=['admin','manager'].includes(profile.role)&&r.status==='submitted'
  const canReviewAdditional=['admin','manager'].includes(profile.role)&&r.status==='approved'&&r.details?.workEntries?.some(entry=>entry.workType==='additional_unapproved')
  h+=`<div class="item"><b>${esc(p?.name||'مشروع')}</b> · ${esc(r.report_date)} · ${esc(reportStatusLabel(r.status))}<p>${esc(String(r.details?.work||r.details?.workEntries?.[0]?.description||'').slice(0,180))}</p>${r.status==='approved'?`<button class="secondary" data-print="${esc(r.id)}">PDF النهائي</button><button class="secondary" data-share-report="${esc(r.id)}">مشاركة عبر WhatsApp</button>`:'<button class="secondary" disabled title="يتاح PDF بعد الاعتماد">PDF بعد الاعتماد</button>'}${canEdit||canReopen?`<button data-edit="${esc(r.id)}">${canReopen?'مراجعة الرفض':'تحرير'}</button>`:''}${canReview?`<button data-edit="${esc(r.id)}">مراجعة</button>`:''}${canReviewAdditional?`<button data-edit="${esc(r.id)}">مراجعة العمل الإضافي</button>`:''}</div>`
 }
 if(['admin','manager','engineer'].includes(profile.role))h+=`<form id="reportForm" class="no-print"><h3>إنشاء مسودة تقرير</h3><label>المشروع<select id="rproject" required>${projects.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label><label>تاريخ التقرير<input id="rdate" type="date" required></label><button id="createReport" type="submit" ${projects.length?'':'disabled'}>إنشاء المسودة</button></form>`
 h+='<p id="msg" role="status" aria-live="polite"></p></div>'
 $('view').innerHTML=h
 document.querySelectorAll('[data-print]').forEach(b=>b.onclick=async()=>{
  try{await printReport(reports.find(r=>r.id===b.dataset.print))}
  catch(error){setMsg(`تعذر إنشاء PDF النهائي: ${error.message||'خطأ غير معروف'}`)}
 })
 document.querySelectorAll('[data-share-report]').forEach(button=>button.onclick=async()=>{
  try{await shareApprovedReport(reports.find(report=>report.id===button.dataset.shareReport))}
  catch(error){setMsg(`تعذرت المشاركة: ${error.message||'خطأ غير معروف'}`)}
 })
 const now=new Date()
 if($('rdate'))$('rdate').value=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`
 document.querySelectorAll('[data-edit]').forEach(button=>button.onclick=()=>openReportEditor(button.dataset.edit))
 if($('reportForm'))$('reportForm').onsubmit=async e=>{
  e.preventDefault()
  const button=$('createReport')
  button.disabled=true
  setMsg('جارٍ إنشاء المسودة...')
  try{
   const selectedProject=projects.find(project=>project.id===$('rproject').value)
   const reportDate=$('rdate').value
   const details={
    ...DEFAULT_REPORT_DETAILS,
    projectSnapshot:selectedProject?{
     id:selectedProject.id,
     name:selectedProject.name,
     code:selectedProject.code,
     location:selectedProject.location,
    }:null,
    responsibleEngineer:profile.full_name||'',
    reportLanguage:selectedProject?.report_language||'ar',
   }
   let weatherNotice=''
   if(Number.isFinite(selectedProject?.latitude)&&Number.isFinite(selectedProject?.longitude)){
    try{
     details.weatherSnapshot=await fetchWeatherSnapshot({
      latitude:selectedProject.latitude,
      longitude:selectedProject.longitude,
      reportDate,
     })
    }catch(error){weatherNotice=`تعذر جلب الطقس تلقائيًا: ${error.message}`}
   }else{
    weatherNotice='لم تُحمّل بيانات الطقس: أضف إحداثيات المشروع من إعداداته.'
   }
   const created=await createReportDraft(supabase,{projectId:$('rproject').value,reportDate,createdBy:user.id,details})
   await openReportEditor(created.id)
   if(weatherNotice&&$('reportSaveStatus'))$('reportSaveStatus').textContent=weatherNotice
  }catch(error){setMsg(`تعذر إنشاء المسودة: ${error.message||'خطأ غير معروف'}`);button.disabled=false}
 }
}

function reportStatusLabel(status){
 return ({draft:'مسودة',submitted:'مرسل للمراجعة',approved:'معتمد',rejected:'مرفوض'})[status]||status||'غير محدد'
}

async function openReportEditor(reportId){
 reportEditorController=null
 $('view').innerHTML='<div class="card">جارٍ تحميل التقرير...</div>'
 let result
 try{result=await supabase.from('reports').select('id,project_id,report_date,status,details,created_by,created_at').eq('id',reportId).single()}
 catch(error){$('view').innerHTML=`<div class="card" role="alert">تعذر تحميل التقرير: ${esc(error.message||'خطأ اتصال')}</div>`;return}
 const {data:report,error}=result
 if(error||!report){$('view').innerHTML=`<div class="card" role="alert">تعذر تحميل التقرير: ${esc(error?.message||'التقرير غير متاح حسب الصلاحيات.')}</div>`;return}
 await renderReportEditor(report)
}

async function renderReportEditor(initialReport){
 let report=initialReport
 let details=normalizeReportDetails(report.details)
 const project=projects.find(item=>item.id===report.project_id)
 const projectDetails=details.projectSnapshot||project||{}
 const reportBoqItems=boqItems.filter(item=>item.project_id===report.project_id)
 const weather=details.weatherSnapshot
 const isDraft=report.status==='draft'
 const mayEdit=isDraft&&(report.created_by===user.id||profile.role==='admin')
 const mayReview=['admin','manager'].includes(profile.role)&&report.status==='submitted'
 const inputsDisabled=mayEdit?'':'disabled'
 const field=(key,label,type='textarea')=>{
  const value=details[key]??''
  if(type==='select'){
   return `<label>${label}<select data-detail="${key}" ${inputsDisabled}><option ${value==='صحو'?'selected':''}>صحو</option><option ${value==='غائم'?'selected':''}>غائم</option><option ${value==='ممطر'?'selected':''}>ممطر</option><option ${value==='رياح'?'selected':''}>رياح</option></select></label>`
  }
  if(type==='number')return `<label>${label}<input data-detail="${key}" type="number" min="0" max="${key==='hours'?24:100000}" step="${key==='hours'?'0.5':'1'}" value="${esc(value)}" ${inputsDisabled}></label>`
  return `<label>${label}<textarea data-detail="${key}" ${inputsDisabled}>${esc(value)}</textarea></label>`
 }
 $('view').innerHTML=`<div class="card report-editor" dir="rtl">
  <div class="report-editor-header"><div><h2>${mayEdit?'تحرير مسودة التقرير':'تقرير يومي'}</h2><p>${esc(projectDetails.name||project?.name||'المشروع')} · ${esc(reportStatusLabel(report.status))} · ${esc(report.report_date)}</p></div><div><button id="backReports" class="secondary">العودة للتقارير</button><button id="printEditorReport" ${report.status==='approved'?'':'disabled title="يتاح PDF النهائي بعد الاعتماد"'}>PDF النهائي</button>${report.status==='approved'?'<button id="shareEditorReport" class="secondary">مشاركة عبر WhatsApp</button>':''}</div></div>
  <p id="reportSaveStatus" class="muted" role="status" aria-live="polite">${mayEdit?'التغييرات تحفظ تلقائيًا.':'وضع العرض فقط.'}</p>
  <div class="report-section-tabs" role="tablist">${REPORT_SECTIONS.map((section,index)=>`<button type="button" class="${index?'secondary':'active'}" data-report-section="${section.key}" role="tab" aria-selected="${index===0}">${section.label}</button>`).join('')}</div>
  <form id="reportEditorForm" novalidate>
   <section data-report-panel="general" class="report-panel"><h3>بيانات التقرير</h3><label>تاريخ التقرير<input id="editorReportDate" type="date" value="${esc(report.report_date||'')}" ${inputsDisabled}></label><p>المشروع: ${esc(projectDetails.name||project?.name||'')}</p><p>رمز المشروع: ${esc(projectDetails.code||project?.code||'')}</p><p>الموقع: ${esc(projectDetails.location||project?.location||'غير محدد')}</p><p>المهندس المسؤول: ${esc(details.responsibleEngineer||profile.full_name||'')}</p><p>لغة التقرير: ${esc(reportLanguageLabels[details.reportLanguage]||reportLanguageLabels.ar)}</p></section>
   <section data-report-panel="activities" class="report-panel" hidden><h3>الأعمال والتقدم</h3>${details.work?field('work','النشاط المحفوظ من تقرير سابق'):''}${boqLoadError?`<p class="notice">قائمة BOQ غير متاحة حاليًا: ${esc(boqLoadError)}</p>`:''}<datalist id="reportBoqItemCodes">${reportBoqItems.map(item=>`<option value="${esc(item.item_code)}" label="${esc(`${item.description} · ${item.unit}`)}"></option>`).join('')}</datalist>${renderEntrySection('workEntries',details.workEntries,mayEdit)}</section>
   <section data-report-panel="resources" class="report-panel" hidden><h3>العمالة والمعدات والمواد</h3><div class="row">${field('workers','إجمالي العمالة','number')}${field('hours','إجمالي ساعات العمل','number')}${field('weather','حالة الطقس','select')}</div><p id="weatherSnapshotSummary" class="notice">${weatherSnapshotSummary(weather)}</p>${masterDataLoadError?`<p class="notice">القوائم المرجعية غير متاحة: ${esc(masterDataLoadError)}</p>`:''}${renderEntrySection('laborEntries',details.laborEntries,mayEdit)}${renderMasterDataList('equipment')}${renderEntrySection('equipmentEntries',details.equipmentEntries,mayEdit)}${renderMasterDataList('material')}${renderEntrySection('materialEntries',details.materialEntries,mayEdit)}${details.equipment?field('equipment','معدات محفوظة من تقرير سابق'):''}${details.materials?field('materials','مواد محفوظة من تقرير سابق'):''}</section>
   <section data-report-panel="observations" class="report-panel" hidden><h3>الملاحظات والسلامة</h3>${details.siteObservations?field('siteObservations','ملاحظات موقع محفوظة'):''}${field('safetyObservations','ملاحظات السلامة')}${details.safety?field('safety','سلامة محفوظة من تقرير سابق'):''}${field('delays','التأخيرات')}${field('problems','المشكلات')}${details.issues?field('issues','معوقات محفوظة من تقرير سابق'):''}${field('engineerNotes','ملاحظات المهندس')}${details.notes?field('notes','ملاحظات إضافية محفوظة'):''}</section>
   <section data-report-panel="subcontractors" class="report-panel" hidden><h3>المقاولون من الباطن</h3>${masterDataLoadError?`<p class="notice">القوائم المرجعية غير متاحة: ${esc(masterDataLoadError)}</p>`:''}${renderMasterDataList('subcontractor')}${renderEntrySection('subcontractorEntries',details.subcontractorEntries,mayEdit)}</section>
   <section data-report-panel="attachments" class="report-panel" hidden><h3>المرفقات والخطة</h3>${field('tomorrow','خطة الغد')}<div id="reportAttachmentList" class="attachments"></div>${mayEdit?`<label>وصف الصور أو الملفات<input id="reportAttachmentCaption" maxlength="240"></label><div class="row"><label>ربط بنشاط<input id="reportAttachmentWorkEntry" list="reportAttachmentWorkOptions" placeholder="اختر نشاطًا (اختياري)"></label><datalist id="reportAttachmentWorkOptions">${details.workEntries.map((entry,index)=>`<option value="${index+1}" label="${esc(entry.description||'عمل')}"></option>`).join('')}</datalist><label>ربط ببند BOQ<select id="reportAttachmentBoqItem"><option value="">بدون بند BOQ</option>${reportBoqItems.map(item=>`<option value="${esc(item.item_code)}">${esc(item.item_code)} · ${esc(item.description)}</option>`).join('')}</select></label></div><label>التقاط صورة<input id="reportCameraCapture" type="file" accept="image/jpeg,image/png,image/webp" capture="environment"></label><label>رفع صور أو ملفات<input id="reportFiles" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple></label><p class="muted">حتى 10 ميجابايت لكل ملف. المسموح JPG وPNG وWebP وPDF.</p>`:''}</section>
  </form>
  <section class="report-history"><h3>سجل النسخ</h3><div id="revisionHistory"></div></section>
  <section id="reviewHistoryPanel" class="report-history"><h3>سجل المراجعة</h3><div id="reviewHistory"></div></section>
  ${report.status==='approved'&&details.workEntries.some(entry=>entry.workType==='additional_unapproved')?'<section id="additionalWorkReviewPanel" class="report-history"><h3>مراجعة العمل الإضافي والقرار التعاقدي المنفصل</h3><p class="notice">اعتماد التقرير اليومي لا يعني اعتمادًا ماليًا أو تعاقديًا.</p><div id="additionalWorkReviews">جارٍ تحميل سجل العمل الإضافي...</div></section>':''}
  ${mayReview?'<section class="review-actions"><h3>مراجعة المدير</h3><label>تعليق المراجعة (إلزامي عند الرفض)<textarea id="reviewComment" maxlength="4000"></textarea></label><button id="approveReport">اعتماد</button><button id="rejectReport" class="secondary">رفض</button></section>':''}
  ${report.status==='rejected'&&(report.created_by===user.id||profile.role==='admin')?'<p class="notice">رُفض التقرير ويمكن فتحه كمسودة للتعديل ثم إعادة إرساله.</p><button id="reopenReport">فتح للتعديل</button>':''}
  <div class="report-editor-actions">${mayEdit?'<button id="saveDraft">حفظ الآن</button><button id="submitReport">إرسال للمراجعة</button>':''}<p id="reportActionMessage" role="status" aria-live="polite"></p></div>
 </div>`

 $('backReports').onclick=()=>navigateView('reports')
 $('printEditorReport').onclick=async()=>{
  if(report.status!=='approved')return
  try{
   if(reportEditorController)await reportEditorController.flush()
   await printReport(report)
  }catch(error){
   const message=$('reportActionMessage')
   if(message)message.textContent=`تعذر الحفظ أو الطباعة: ${error.message||'خطأ غير معروف'}`
  }
 }
 if($('shareEditorReport'))$('shareEditorReport').onclick=async()=>{
  try{await shareApprovedReport(report)}
  catch(error){$('reportActionMessage').textContent=`تعذرت المشاركة: ${error.message||'خطأ غير معروف'}`}
 }
 document.querySelectorAll('[data-report-section]').forEach(button=>button.onclick=()=>{
  document.querySelectorAll('[data-report-section]').forEach(tab=>{tab.classList.toggle('active',tab===button);tab.setAttribute('aria-selected',String(tab===button))})
  document.querySelectorAll('[data-report-panel]').forEach(panel=>{panel.hidden=panel.dataset.reportPanel!==button.dataset.reportSection})
 })
 renderRevisionHistory(details.revisionHistory)
 renderSignedAttachments(details.attachments,details.attachmentMetadata)

 if(mayEdit){
  const readForm=()=>{
   const next={...details}
   for(const collection of Object.keys(reportEntrySchemas))next[collection]=[]
   document.querySelectorAll('#reportEditorForm [data-detail]').forEach(input=>{
    next[input.dataset.detail]=input.type==='number'?(input.value===''?'':Number(input.value)):input.value
   })
   document.querySelectorAll('#reportEditorForm [data-entry-collection]').forEach(input=>{
    const collection=input.dataset.entryCollection
    const index=Number(input.dataset.entryIndex)
    if(!next[collection][index])next[collection][index]={}
    next[collection][index][input.dataset.entryField]=input.type==='number'?(input.value===''?'':Number(input.value)):input.value
   })
   return {reportDate:$('editorReportDate').value,details:next}
  }
  const setSaveStatus=(message,isError=false)=>{
   const status=$('reportSaveStatus')
   if(status){status.textContent=message;status.classList.toggle('error',isError)}
  }
  const persist=async()=>{
   const values=readForm()
   const revised=appendReportRevision(values.details,report.details,user.id)
   setSaveStatus('جارٍ حفظ المسودة...')
   const saved=await saveReportDraft(supabase,{reportId:report.id,reportDate:values.reportDate,details:revised})
   report=saved
   details=normalizeReportDetails(saved.details)
   setSaveStatus(`تم الحفظ ${new Date().toLocaleTimeString()}`)
   renderRevisionHistory(details.revisionHistory)
  }
  const autosave=createDebouncedAutosave(persist,700,error=>setSaveStatus(`تعذر الحفظ: ${error.message||'خطأ غير معروف'}`,true))
  let weatherRefreshPromise=Promise.resolve()
  let weatherRequestVersion=0
  reportEditorController={flush:async()=>{await weatherRefreshPromise;await autosave.flush()}}
  const editorForm=$('reportEditorForm')
  const refreshWeatherForDate=async()=>{
   const requestVersion=++weatherRequestVersion
   const current=readForm()
   details={...current.details,weatherSnapshot:null}
   autosave.schedule()
   const summary=$('weatherSnapshotSummary')
   if(summary)summary.textContent='جارٍ تحديث لقطة الطقس للتاريخ الجديد...'
   try{
    if(!Number.isFinite(project?.latitude)||!Number.isFinite(project?.longitude)){
     throw new Error('أضف إحداثيات المشروع من إعداداته.')
    }
    const snapshot=await fetchWeatherSnapshot({
     latitude:project.latitude,
     longitude:project.longitude,
     reportDate:current.reportDate,
    })
    if(requestVersion===weatherRequestVersion){
     details={...details,weatherSnapshot:snapshot}
     if(summary)summary.innerHTML=weatherSnapshotSummary(details.weatherSnapshot)
    }
   }catch(error){
    if(requestVersion===weatherRequestVersion&&summary)summary.textContent=`تعذر تحديث الطقس: ${error.message}`
   }
   if(requestVersion===weatherRequestVersion)autosave.schedule()
  }
  editorForm.addEventListener('input',event=>{
   if(event.target.id!=='editorReportDate')autosave.schedule()
  })
  editorForm.addEventListener('change',event=>{
   if(event.target.id==='editorReportDate')weatherRefreshPromise=refreshWeatherForDate()
   else{
    if(event.target.dataset.entryCollection==='workEntries'&&event.target.dataset.entryField==='boqItemCode'){
     const item=reportBoqItems.find(candidate=>candidate.item_code===event.target.value)
     if(item){
      const row=event.target.closest('.report-entry')
      const unit=row?.querySelector('[data-entry-field="unit"]')
      if(unit)unit.value=item.unit
     }
    }else if(event.target.dataset.entryCollection==='materialEntries'&&event.target.dataset.entryField==='name'){
     const item=masterData.find(candidate=>candidate.active&&candidate.category==='material'&&candidate.name===event.target.value)
     const unit=event.target.closest('.report-entry')?.querySelector('[data-entry-field="unit"]')
     if(item?.unit&&unit)unit.value=item.unit
    }
    autosave.schedule()
   }
  })
  editorForm.addEventListener('click',event=>{
   const addButton=event.target.closest('[data-add-entry]')
   const removeButton=event.target.closest('[data-remove-entry]')
   if(addButton){
    const collection=addButton.dataset.addEntry
    const list=editorForm.querySelector(`[data-entry-list="${collection}"]`)
    list.insertAdjacentHTML('beforeend',renderEntryRow(collection,list.children.length,{},false))
    autosave.schedule()
   }else if(removeButton){
    const collection=removeButton.dataset.removeEntry
    const list=editorForm.querySelector(`[data-entry-list="${collection}"]`)
    removeButton.closest('.report-entry').remove()
    list.querySelectorAll('.report-entry').forEach((row,index)=>{
     row.querySelectorAll('[data-entry-index]').forEach(input=>{input.dataset.entryIndex=index})
     row.querySelector('legend').textContent=`${reportEntrySchemas[collection].title} ${index+1}`
    })
    autosave.schedule()
   }
  })
  $('saveDraft').onclick=async()=>{
   autosave.schedule()
   try{await autosave.flush()}catch(error){setSaveStatus(`تعذر الحفظ: ${error.message||'خطأ غير معروف'}`,true)}
  }
  const uploadSelectedAttachments=async event=>{
   const files=[...event.target.files]
   if(!files.length)return
   try{
    const result=await uploadReportAttachments(supabase.storage,report.project_id,report.id,files)
    const workEntryNumber=Number($('reportAttachmentWorkEntry').value)
    const workEntry=Number.isInteger(workEntryNumber)?details.workEntries[workEntryNumber-1]:null
    const itemCode=$('reportAttachmentBoqItem').value||workEntry?.boqItemCode||''
    const metadata={...details.attachmentMetadata}
    for(const reference of result.references){
     metadata[reference]={
      caption:$('reportAttachmentCaption').value.trim(),
      workEntryIndex:workEntry?workEntryNumber:null,
      workEntryDescription:workEntry?.description||'',
      boqItemCode:itemCode
     }
    }
    details={...details,attachments:[...details.attachments,...result.references],attachmentMetadata:metadata}
    if(result.failures.length)$('reportActionMessage').textContent=`تعذر رفع بعض الملفات: ${result.failures.join(' ؛ ')}`
    else $('reportActionMessage').textContent='تم رفع المرفقات؛ جارٍ حفظ مراجعها.'
    renderSignedAttachments(details.attachments,details.attachmentMetadata)
    autosave.schedule()
   }catch(error){$('reportActionMessage').textContent=`تعذر رفع المرفقات: ${error.message||'خطأ غير معروف'}`}
   finally{event.target.value=''}
  }
  $('reportFiles').onchange=uploadSelectedAttachments
  $('reportCameraCapture').onchange=uploadSelectedAttachments
  $('submitReport').onclick=async()=>{
   const values=readForm()
   const errors=validateReport(values.reportDate,values.details)
   if(errors.length){$('reportActionMessage').textContent=errors.join(' ');return}
   autosave.schedule()
   $('submitReport').disabled=true
   let submitted=false
   try{
    await autosave.flush()
    await transitionReport(supabase,{reportId:report.id,action:'submit'})
    submitted=true
    await refreshReports()
    await openReportEditor(report.id)
   }catch(error){$('reportActionMessage').textContent=submitted?`تم الإرسال، لكن تعذر تحديث العرض: ${error.message||'خطأ غير معروف'}`:`تعذر الإرسال: ${error.message||'تحقق من صلاحية الخادم وإعدادات migration.'}`;$('submitReport').disabled=false}
  }
 }

 if(mayReview){
  $('approveReport').onclick=()=>runReviewAction(report.id,'approve')
  $('rejectReport').onclick=()=>runReviewAction(report.id,'reject',$('reviewComment').value)
 }
 loadReviewHistory(report.id)
 loadAdditionalWorkReviews(report.id)
 if($('reopenReport'))$('reopenReport').onclick=async()=>{
  const button=$('reopenReport');button.disabled=true
  let reopened=false
  try{await transitionReport(supabase,{reportId:report.id,action:'reopen'});reopened=true;await refreshReports();await openReportEditor(report.id)}
  catch(error){$('reportActionMessage').textContent=reopened?`فُتحت المسودة، لكن تعذر تحديث العرض: ${error.message||'خطأ غير معروف'}`:`تعذر فتح المسودة: ${error.message||'خطأ غير معروف'}`;button.disabled=false}
 }
}

function renderRevisionHistory(revisions){
 const target=$('revisionHistory')
 if(!target)return
 if(!revisions.length){target.textContent='لا توجد تعديلات محفوظة بعد.';return}
 target.innerHTML=revisions.slice().reverse().map(revision=>{
  const fields=Object.keys(revision.changes||{}).map(key=>esc(key)).join('، ')
  return `<div class="item">${esc(revision.at)} · ${esc(revision.by||'')} · تغييرات: ${fields||'—'}</div>`
 }).join('')
}

async function renderSignedAttachments(references,metadata={}){
 const target=$('reportAttachmentList')
 if(!target)return
 target.textContent='جارٍ تحميل المرفقات...'
 if(!references.length){target.textContent='لا توجد مرفقات.';return}
 target.replaceChildren()
 for(const reference of references){
  const source=parsePrivateStorageReference(reference)
  if(!source){const line=document.createElement('p');line.textContent='مرجع مرفق غير صالح.';target.append(line);continue}
  let result
  try{result=await supabase.storage.from(source.bucket).createSignedUrl(source.path,600)}
  catch(error){const line=document.createElement('p');line.textContent=`تعذر فتح المرفق: ${error.message||source.path}`;target.append(line);continue}
  const {data,error}=result
  if(error||!data?.signedUrl){const line=document.createElement('p');line.textContent=`تعذر فتح المرفق: ${error?.message||source.path}`;target.append(line);continue}
  const filename=source.path.split('/').pop()
  const attachment=metadata[reference]||{}
  const description=[attachment.caption,attachment.workEntryDescription,attachment.boqItemCode].filter(Boolean).join(' · ')
  if(description){const caption=document.createElement('p');caption.textContent=description;target.append(caption)}
  const link=document.createElement('a');link.href=data.signedUrl;link.target='_blank';link.rel='noopener noreferrer';link.textContent=filename;target.append(link)
  if(/\.(png|jpg|jpeg|webp)$/i.test(filename)){const image=document.createElement('img');image.src=data.signedUrl;image.alt=`مرفق ${filename}`;target.append(image)}
 }
}

async function loadReviewHistory(reportId){
 const panel=$('reviewHistoryPanel'),target=$('reviewHistory')
 if(!panel||!target)return
 panel.hidden=false
 target.textContent='جارٍ تحميل سجل المراجعة...'
 let result
 try{result=await supabase.from('report_review_history').select('action,from_status,to_status,comment,actor_id,created_at').eq('report_id',reportId).order('created_at',{ascending:true})}
 catch(error){target.textContent=`تعذر تحميل سجل المراجعة: ${error.message||'خطأ اتصال'}`;return}
 const {data,error}=result
 if(error){target.textContent=`سجل المراجعة غير متاح: ${error.message}`;return}
 target.innerHTML=(data||[]).map(entry=>`<div class="item">${esc(entry.created_at)} · ${esc(reportStatusLabel(entry.to_status))} · ${esc(entry.comment||'')}</div>`).join('')||'لا توجد إجراءات مراجعة بعد.'
}

async function loadAdditionalWorkReviews(reportId){
 const panel=$('additionalWorkReviewPanel'),target=$('additionalWorkReviews')
 if(!panel||!target)return
 let result
 try{
  result=await supabase.from('report_additional_work')
   .select('report_entry_index,entry_snapshot,review_status,contract_status,manager_comment,management_comment,manager_actor_id,management_actor_id')
   .eq('report_id',reportId)
   .order('report_entry_index',{ascending:true})
 }catch(error){target.textContent=`تعذر تحميل سجل العمل الإضافي: ${error.message||'خطأ اتصال'}`;return}
 const {data:items,error}=result
 if(error){target.textContent=`سجل العمل الإضافي غير متاح: ${error.message}`;return}
 if(!items?.length){target.textContent='لا توجد عناصر عمل إضافي مسجلة لهذا التقرير.';return}
 let auditResult
 try{
  auditResult=await supabase.from('report_additional_work_audit')
   .select('report_entry_index,action,actor_id,comment,created_at')
   .eq('report_id',reportId)
   .order('created_at',{ascending:true})
 }catch(error){target.textContent=`تعذر تحميل سجل التدقيق: ${error.message||'خطأ اتصال'}`;return}
 if(auditResult.error){target.textContent=`سجل التدقيق غير متاح: ${auditResult.error.message}`;return}
 const reviewLabels={pending:'بانتظار مراجعة مدير المشروع',reviewed:'تمت مراجعة مدير المشروع',rejected:'رفض مدير المشروع'}
 const contractLabels={not_approved:'غير معتمد تعاقديًا',approved:'معتمد تعاقديًا',rejected:'مرفوض تعاقديًا'}
 target.innerHTML=`${items.map(item=>{
  const entry=item.entry_snapshot||{}
  const index=item.report_entry_index
  const actions=[]
  if(['admin','manager'].includes(profile.role)&&item.review_status==='pending'){
   actions.push(`<label>تعليق المراجعة<textarea data-additional-comment="${index}" maxlength="4000"></textarea></label><button type="button" data-additional-action="review" data-entry-index="${index}">تأكيد مراجعة العمل</button><button type="button" class="secondary" data-additional-action="reject_review" data-entry-index="${index}">رفض المراجعة</button>`)
  }
  if(profile.role==='admin'&&item.review_status==='reviewed'&&item.contract_status==='not_approved'){
   actions.push(`<label>قرار الإدارة التعاقدي (اختياري)<textarea data-additional-comment="${index}" maxlength="4000"></textarea></label><button type="button" data-additional-action="approve_contract" data-entry-index="${index}">اعتماد تعاقدي</button><button type="button" class="secondary" data-additional-action="reject_contract" data-entry-index="${index}">رفض تعاقدي</button>`)
  }
  return `<div class="item"><b>${esc(entry.description||'عمل إضافي')}</b> · ${esc(entry.location||'')} · ${esc(entry.quantity??'')} ${esc(entry.unit||'')}<p>${esc(reviewLabels[item.review_status]||item.review_status)} · ${esc(contractLabels[item.contract_status]||item.contract_status)}</p><p>${esc(item.manager_comment||'')}${item.management_comment?` · ${esc(item.management_comment)}`:''}</p>${actions.join('')}</div>`
 }).join('')}<h4>سجل القرارات</h4>${auditResult.data.map(entry=>`<div class="item">${esc(entry.created_at)} · ${esc(entry.action)} · ${esc(entry.actor_id)} · ${esc(entry.comment||'')}</div>`).join('')||'<p>لا توجد قرارات مسجلة بعد.</p>'}<p class="additionalWorkActionMessage" role="status" aria-live="polite"></p>`
 target.querySelectorAll('[data-additional-action]').forEach(button=>button.onclick=async()=>{
  const message=target.querySelector('.additionalWorkActionMessage')
  const entryIndex=Number(button.dataset.entryIndex)
  const comment=target.querySelector(`[data-additional-comment="${entryIndex}"]`)?.value.trim()||''
  if(['reject_review','reject_contract'].includes(button.dataset.additionalAction)&&!comment){
   message.textContent='اكتب سبب الرفض قبل المتابعة.'
   return
  }
  button.disabled=true
  message.textContent='جارٍ تسجيل القرار...'
  let result
  try{
   result=await supabase.rpc('dakpm_review_additional_work',{
    p_report_id:reportId,
    p_entry_index:entryIndex,
    p_action:button.dataset.additionalAction,
    p_comment:comment
   })
  }catch(error){
   message.textContent=`تعذر تسجيل القرار: ${error.message||'خطأ اتصال'}`
   button.disabled=false
   return
  }
  const {error}=result
  if(error){
   message.textContent=`تعذر تسجيل القرار: ${error.message}`
   button.disabled=false
   return
  }
  await loadAdditionalWorkReviews(reportId)
 })
}

async function shareApprovedReport(report){
 if(!report||report.status!=='approved')throw new Error('المشاركة متاحة للتقارير المعتمدة فقط.')
 const project=projects.find(item=>item.id===report.project_id)
 const message=reportShareMessage(report,project)
 const url=createReportShareUrl(location.origin,location.pathname,report.id)
 if(typeof navigator.share==='function'){
  try{await navigator.share({title:'تقرير DAKPM اليومي',text:message,url})}
  catch(error){if(error?.name!=='AbortError')throw error}
  return
 }
 const whatsappUrl=`https://wa.me/?text=${encodeURIComponent(`${message}\n${url}`)}`
 const popup=window.open(whatsappUrl,'_blank')
 if(!popup)throw new Error('اسمح بفتح WhatsApp من المتصفح ثم أعد المحاولة.')
 popup.opener=null
}

async function runReviewAction(reportId,action,comment=''){
 const approve=$('approveReport'),reject=$('rejectReport'),message=$('reportActionMessage')
 if(action==='reject'&&!String(comment).trim()){message.textContent='اكتب سبب الرفض قبل المتابعة.';return}
 approve.disabled=true;reject.disabled=true
 message.textContent='جارٍ تسجيل قرار المراجعة...'
 let reviewed=false
 try{await transitionReport(supabase,{reportId,action,comment});reviewed=true;await refreshReports();await openReportEditor(reportId)}
 catch(error){message.textContent=reviewed?`سُجل القرار، لكن تعذر تحديث العرض: ${error.message||'خطأ غير معروف'}`:`تعذر تسجيل القرار: ${error.message||'تحقق من صلاحية المدير وإعدادات migration.'}`;approve.disabled=false;reject.disabled=false}
}

async function showMasterData(){
 if(profile.role!=='admin'){$('view').innerHTML='<div class="card">إدارة القوائم المرجعية متاحة لمدير النظام فقط.</div>';return}
 const categoryLabels={equipment:'معدات',material:'مواد',subcontractor:'مقاولو باطن'}
 $('view').innerHTML=`<div class="card"><h2>القوائم المرجعية</h2><p>يمكن استيراد ملفات Excel لكل فئة. إزالة العناصر تتم بالتعطيل للحفاظ على استخدامها في التقارير التاريخية.</p>${masterDataLoadError?`<p class="notice">القوائم غير متاحة: ${esc(masterDataLoadError)}. يلزم تطبيق ترحيل القوائم المرجعية في staging.</p>`:''}
 <form id="masterDataImportForm" class="no-print"><label>الفئة<select id="masterDataCategory"><option value="equipment">معدات</option><option value="material">مواد</option><option value="subcontractor">مقاولو باطن</option></select></label><label>ملف Excel (.xlsx)<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required></label><p class="muted">يلزم عمود اسم. عمود الوحدة اختياري. الحد الأقصى 10 ميجابايت و5000 عنصر.</p><button id="masterDataImportButton">استيراد القائمة</button><p id="masterDataImportStatus" role="status" aria-live="polite"></p></form></div>
 <div class="card"><h2>العناصر</h2>${masterData.map(item=>`<form class="item masterDataEditForm" data-master-id="${esc(item.id)}"><b>${esc(categoryLabels[item.category]||item.category)}</b> · ${item.active?'نشط':'معطل'}<label>الاسم<input name="name" value="${esc(item.name)}" maxlength="160" required></label><label>الوحدة<input name="unit" value="${esc(item.unit||'')}" maxlength="40"></label><button type="submit">حفظ</button><button type="button" class="secondary" data-master-toggle="${esc(item.id)}" data-master-active="${item.active?'true':'false'}">${item.active?'تعطيل':'إعادة تفعيل'}</button></form>`).join('')||'<p>لا توجد عناصر مرجعية.</p>'}</div>
 <div class="card"><h2>سجل التغييرات</h2><div id="masterDataAudit">جارٍ تحميل السجل...</div></div><p id="msg" role="status" aria-live="polite"></p>`
 const importForm=$('masterDataImportForm')
 importForm.onsubmit=async event=>{
  event.preventDefault()
  const button=$('masterDataImportButton'),status=$('masterDataImportStatus')
  const category=$('masterDataCategory').value
  const file=importForm.querySelector('input[type="file"]').files[0]
  button.disabled=true
  status.textContent='جارٍ فحص ملف القائمة...'
  try{
   const rows=await parseMasterDataWorkbook(file)
   const existing=new Set(masterData.filter(item=>item.category===category).map(item=>item.name.toLocaleLowerCase()))
   const duplicates=rows.filter(row=>existing.has(row.name.toLocaleLowerCase())).map(row=>row.name)
   if(duplicates.length)throw new Error(`توجد عناصر مستوردة مسبقًا: ${duplicates.slice(0,10).join('، ')}.`)
   const {error}=await supabase.from('master_data').insert(rows.map(row=>({
    category,
    name:row.name,
    unit:row.unit||null,
    active:true,
    created_by:user.id,
   })))
   if(error){
    if(error.code==='23505')throw new Error('يوجد اسم عنصر مكرر في هذه الفئة؛ لم يتم استيراد الملف.')
    throw new Error(error.message||'تعذر استيراد القائمة المرجعية.')
   }
   await load()
   await showMasterData()
   setMsg(`تم استيراد ${rows.length} عنصر.`)
  }catch(error){status.textContent=`تعذر الاستيراد: ${error.message||'خطأ غير معروف'}`;button.disabled=false}
 }
 document.querySelectorAll('.masterDataEditForm').forEach(form=>form.onsubmit=async event=>{
  event.preventDefault()
  const button=form.querySelector('button[type="submit"]')
  button.disabled=true
  let result
  try{
   result=await supabase.from('master_data').update({
    name:form.elements.name.value.trim(),
    unit:form.elements.unit.value.trim()||null
   }).eq('id',form.dataset.masterId)
  }catch(error){setMsg(`تعذر تحديث العنصر: ${error.message||'خطأ اتصال'}`);button.disabled=false;return}
  const {error}=result
  if(error){
   setMsg(error.code==='23505'?'يوجد عنصر آخر بهذا الاسم في الفئة نفسها.':`تعذر تحديث العنصر: ${error.message}`)
   button.disabled=false
   return
  }
  await load()
  await showMasterData()
  setMsg('تم تحديث العنصر المرجعي.')
 })
 document.querySelectorAll('[data-master-toggle]').forEach(button=>button.onclick=async()=>{
  const active=button.dataset.masterActive==='true'
  if(active&&!window.confirm('سيبقى العنصر محفوظًا في التقارير السابقة لكنه لن يظهر في القوائم الجديدة. هل تريد تعطيله؟'))return
  button.disabled=true
  let result
  try{result=await supabase.from('master_data').update({active:!active}).eq('id',button.dataset.masterToggle)}
  catch(error){setMsg(`تعذر تحديث العنصر: ${error.message||'خطأ اتصال'}`);button.disabled=false;return}
  const {error}=result
  if(error){setMsg(`تعذر تحديث العنصر: ${error.message}`);button.disabled=false;return}
  await load()
  await showMasterData()
  setMsg(active?'تم تعطيل العنصر.':'تمت إعادة تفعيل العنصر.')
 })
 let auditResult
 try{auditResult=await supabase.from('master_data_audit').select('category,action,actor_id,before_state,after_state,created_at').order('created_at',{ascending:false}).limit(100)}
 catch(error){$('masterDataAudit').textContent=`تعذر تحميل سجل التغييرات: ${error.message||'خطأ اتصال'}`;return}
 if(auditResult.error){$('masterDataAudit').textContent=`سجل التغييرات غير متاح: ${auditResult.error.message}`;return}
 $('masterDataAudit').innerHTML=(auditResult.data||[]).map(entry=>`<div class="item">${esc(entry.created_at)} · ${esc(categoryLabels[entry.category]||entry.category)} · ${esc(entry.action)} · ${esc(entry.after_state?.name||entry.before_state?.name||'')} · ${esc(entry.actor_id)}</div>`).join('')||'<p>لا توجد تغييرات مسجلة.</p>'
}

async function printReport(r){
 if(!r)return
 if(r.status!=='approved')throw new Error('لا يتاح إنشاء PDF نهائي قبل اعتماد التقرير.')
 const p=projects.find(x=>x.id===r.project_id),b=brand()
 const d=normalizeReportDetails(r.details)
 const language=d.reportLanguage||p?.report_language||'ar'
 const direction=language==='en'?'ltr':'rtl'
 const label=(arabic,english)=>language==='en'?english:language==='bilingual'?`${arabic} / ${english}`:arabic
 const {data:reviews,error:reviewError}=await supabase.from('report_review_history')
  .select('action,from_status,to_status,actor_id,created_at,comment')
  .eq('report_id',r.id)
  .order('created_at',{ascending:true})
 if(reviewError)throw new Error(`تعذر تحميل سجل الاعتماد: ${reviewError.message}`)
 const approval=[...(reviews||[])].reverse().find(entry=>entry.action==='approved')
 if(!approval)throw new Error('لا يوجد إجراء اعتماد مسجل لهذا التقرير.')
 const projectDetails=d.projectSnapshot||p||{}
 let additionalWorkByIndex=new Map()
 if(d.workEntries.some(entry=>entry.workType==='additional_unapproved')){
  const {data:additionalWork,error:additionalError}=await supabase.from('report_additional_work')
   .select('report_entry_index,review_status,contract_status')
   .eq('report_id',r.id)
  if(additionalError)throw new Error(`تعذر تحميل القرار التعاقدي للعمل الإضافي: ${additionalError.message}`)
  additionalWorkByIndex=new Map((additionalWork||[]).map(entry=>[entry.report_entry_index,entry]))
 }
 let dailyBoqProgress=[]
 if(boqItems.some(item=>item.project_id===r.project_id)){
  const {data,error}=await supabase.from('boq_daily_progress')
   .select('boq_item_id,item_code,report_date,daily_quantity,previously_approved_quantity,cumulative_quantity')
   .eq('project_id',r.project_id)
   .eq('report_date',r.report_date)
  if(error)throw new Error(`تعذر تحميل تقدم BOQ المعتمد: ${error.message}`)
  dailyBoqProgress=data||[]
 }
 const dailyProgressByCode=new Map(dailyBoqProgress.map(item=>[item.item_code,item]))
 const workEntries=d.workEntries.length
  ? d.workEntries.map((entry,index)=>{
   const progress=entry.workType==='boq'?dailyProgressByCode.get(entry.boqItemCode):null
   const item=entry.workType==='boq'?boqItems.find(candidate=>candidate.project_id===r.project_id&&candidate.item_code===entry.boqItemCode):null
   const additionalDecision=entry.workType==='additional_unapproved'?additionalWorkByIndex.get(index+1):null
   const itemLabel=entry.workType==='additional_unapproved'
    ?`${label('عمل إضافي','Additional work')} · ${label(
      additionalDecision?.contract_status==='approved'?'معتمد تعاقديًا':additionalDecision?.contract_status==='rejected'?'مرفوض تعاقديًا':'غير معتمد تعاقديًا',
      additionalDecision?.contract_status==='approved'?'Contractually approved':additionalDecision?.contract_status==='rejected'?'Contractually rejected':'Not contractually approved'
     )}`
    :entry.boqItemCode||'—'
   const completion=progress&&item?.contract_quantity
    ?Math.min(100,Number(progress.cumulative_quantity)/Number(item.contract_quantity)*100).toFixed(1)
    :item?.completion_percent??'—'
   return `<tr><td>${index+1}</td><td>${esc(itemLabel)}</td><td>${esc(entry.description||'')}</td><td>${esc(entry.location||'')}</td><td>${esc(entry.quantity??'')}</td><td>${esc(entry.unit||'')}</td><td>${esc(progress?.previously_approved_quantity??'—')}</td><td>${esc(progress?.cumulative_quantity??'—')}</td><td>${esc(completion)}${completion==='—'?'':'%'}</td><td>${esc(entry.notes||'')}</td></tr>`
  }).join('')
  : `<tr><td colspan="10">${esc(d.work||'—')}</td></tr>`
 const renderRows=rows=>rows.length?rows.join(''):'<tr><td colspan="4">—</td></tr>'
 const laborRows=renderRows(d.laborEntries.map((entry,index)=>`<tr><td>${index+1}</td><td>${esc(entry.category||'')}</td><td>${esc(entry.workers??'')}</td><td>${esc(entry.hours??'')}</td></tr>`))
 const equipmentRows=renderRows(d.equipmentEntries.map((entry,index)=>`<tr><td>${index+1}</td><td>${esc(entry.name||'')}</td><td>${esc(entry.quantity??'')}</td><td>${esc(entry.operatingHours??'')}</td></tr>`))
 const materialRows=renderRows(d.materialEntries.map((entry,index)=>`<tr><td>${index+1}</td><td>${esc(entry.name||'')}</td><td>${esc(entry.quantity??'')}</td><td>${esc(entry.unit||'')}</td></tr>`))
 const subcontractorRows=renderRows(d.subcontractorEntries.map((entry,index)=>`<tr><td>${index+1}</td><td>${esc(entry.name||'')}</td><td>${esc(entry.workPerformed||'')}</td><td>${esc(entry.laborCount??'')}</td></tr>`))
 const weatherText=d.weatherSnapshot
  ? `${label('العظمى','Max')} ${esc(d.weatherSnapshot.temperatureMaxC??'—')}°C · ${label('الصغرى','Min')} ${esc(d.weatherSnapshot.temperatureMinC??'—')}°C · ${label('الأمطار','Precipitation')} ${esc(d.weatherSnapshot.precipitationMm??'—')} mm · ${label('الرياح','Wind')} ${esc(d.weatherSnapshot.windSpeedMaxKmh??'—')} km/h`
  : esc(d.weather||'—')
 const textSections=[
  [label('التأخيرات','Delays'),d.delays||''],
  [label('المشكلات','Problems'),d.problems||d.issues||''],
  [label('ملاحظات السلامة','Safety observations'),d.safetyObservations||d.safety||''],
  [label('ملاحظات المهندس','Engineer notes'),d.engineerNotes||d.notes||''],
  [label('خطة الغد','Next day plan'),d.tomorrow||''],
 ]
 $('view').innerHTML=`<article class="card final-report" dir="${direction}" lang="${language==='en'?'en':'ar'}">
  <header class="final-report-header">${b.logo?`<img src="${esc(b.logo)}" alt="Company logo" style="max-height:75px;max-width:140px">`:''}<h1>${esc(b.name||'DAKPM')} · ${label('التقرير اليومي','Daily report')}</h1><p>${esc(b.phone||'')} · ${esc(b.email||'')}</p></header>
  <h2>${esc(projectDetails.name||p?.name||'')}</h2><p>${label('رمز المشروع','Project code')}: ${esc(projectDetails.code||p?.code||'—')} · ${label('الموقع','Location')}: ${esc(projectDetails.location||p?.location||'—')}</p>
  <p>${label('التاريخ','Report date')}: ${esc(r.report_date)} · ${label('المهندس المسؤول','Responsible engineer')}: ${esc(d.responsibleEngineer||'—')}</p>
  <p>${label('الطقس','Weather')}: ${weatherText}</p>
  <h3>${label('الأعمال المنفذة','Daily work')}</h3><table><thead><tr>${[label('م','No.'),label('البند','BOQ item'),label('الوصف','Description'),label('الموقع','Location'),label('كمية اليوم','Daily quantity'),label('الوحدة','Unit'),label('المعتمد سابقًا','Previously approved'),label('التراكمي المعتمد','Cumulative approved'),label('نسبة الإنجاز','Completion'),label('ملاحظات','Notes')].map(text=>`<th>${text}</th>`).join('')}</tr></thead><tbody>${workEntries}</tbody></table>
  <h3>${label('العمالة','Labor')}</h3><table><thead><tr>${[label('م','No.'),label('الفئة','Category'),label('العمال','Workers'),label('الساعات','Hours')].map(text=>`<th>${text}</th>`).join('')}</tr></thead><tbody>${laborRows}</tbody></table>
  <h3>${label('المعدات','Equipment')}</h3><table><thead><tr>${[label('م','No.'),label('المعدة','Equipment'),label('العدد','Quantity'),label('ساعات التشغيل','Operating hours')].map(text=>`<th>${text}</th>`).join('')}</tr></thead><tbody>${equipmentRows}</tbody></table>
  <h3>${label('المواد','Materials')}</h3><table><thead><tr>${[label('م','No.'),label('المادة','Material'),label('الكمية','Quantity'),label('الوحدة','Unit')].map(text=>`<th>${text}</th>`).join('')}</tr></thead><tbody>${materialRows}</tbody></table>
  <h3>${label('المقاولون من الباطن','Subcontractors')}</h3><table><thead><tr>${[label('م','No.'),label('المقاول','Subcontractor'),label('العمل المنفذ','Work performed'),label('العمال','Workers')].map(text=>`<th>${text}</th>`).join('')}</tr></thead><tbody>${subcontractorRows}</tbody></table>
  ${textSections.map(([title,text])=>`<section><h3>${title}</h3><p class="report-text">${esc(text||'—')}</p></section>`).join('')}
  <h3>${label('الاعتماد','Approval')}</h3><p>${label('الحالة','Status')}: ${label('معتمد','Approved')} · ${label('تاريخ الاعتماد','Approved at')}: ${esc(approval.created_at)} · ${label('معتمد بواسطة','Approved by')}: ${esc(approval.actor_id)}</p>
  <h3>${label('الصور والمرفقات','Photo appendix and attachments')}</h3><div id="printAttachments" class="attachments"></div>
  <h3>${label('سجل المراجعة','Review history')}</h3><div>${(reviews||[]).map(entry=>`<p>${esc(entry.created_at)} · ${esc(reportStatusLabel(entry.action==='approved'?'approved':entry.action==='rejected'?'rejected':entry.to_status||''))} · ${esc(entry.comment||'')}</p>`).join('')||'—'}</div>
  <h3>${label('سجل التعديلات','Revision history')}</h3><div>${d.revisionHistory.map(revision=>`<p>${esc(revision.at)} · ${esc(revision.by||'')} · ${esc(Object.keys(revision.changes||{}).join('، '))}</p>`).join('')||'—'}</div>
  <button class="no-print" id="print">طباعة / حفظ PDF</button><button class="no-print secondary" id="shareFinalReport">مشاركة عبر WhatsApp</button><button class="no-print secondary" id="back">عودة</button>
 </article>`
 const wrap=document.createElement('div')
 wrap.className='attachments'
 $('printAttachments').replaceWith(wrap)
 let sources=[]
 const references=d.attachments
 for(const reference of references){
  const parsed=parsePrivateStorageReference(reference)
  if(parsed)sources.push(parsed)
  else{
   const error=document.createElement('p')
   error.textContent='تعذر قراءة مرجع مرفق محفوظ.'
   wrap.append(error)
  }
 }
 if(!references.length){
  let result
  try{result=await supabase.storage.from('dakpm-attachments').list(`${r.project_id}/${r.id}`)}
  catch(error){const message=document.createElement('p');message.textContent=`تعذر استرجاع المرفقات القديمة: ${error.message||'خطأ اتصال'}`;wrap.append(message)}
  const {data:objects,error}=result||{}
  if(error){
   const message=document.createElement('p')
   message.textContent=`تعذر استرجاع المرفقات القديمة: ${error.message}`
   wrap.append(message)
  }else{
   sources=(objects||[]).map(object=>({bucket:'dakpm-attachments',path:`${r.project_id}/${r.id}/${object.name}`}))
  }
 }
 for(const source of sources){
  let result
  try{result=await supabase.storage.from(source.bucket).createSignedUrl(source.path,600)}
  catch(error){const message=document.createElement('p');message.textContent=`تعذر فتح مرفق ${source.path.split('/').pop()}: ${error.message||'خطأ اتصال'}`;wrap.append(message);continue}
  const {data,error}=result
  if(error||!data?.signedUrl){
   const message=document.createElement('p')
   message.textContent=`تعذر فتح مرفق ${source.path.split('/').pop()}: ${error?.message||'تعذر إنشاء رابط آمن'}`
   wrap.append(message)
   continue
  }
  const filename=source.path.split('/').pop()
  const attachment=d.attachmentMetadata[reference]||{}
  const caption=[attachment.caption,attachment.workEntryDescription,attachment.boqItemCode].filter(Boolean).join(' · ')
  if(caption){const description=document.createElement('p');description.textContent=caption;wrap.append(description)}
  const link=document.createElement('a')
  link.href=data.signedUrl
  link.target='_blank'
  link.rel='noopener noreferrer'
  link.textContent=filename
  link.style.display='block'
  wrap.append(link)
  if(/\.(png|jpg|jpeg|webp)$/i.test(filename)){
   const image=document.createElement('img')
   image.src=data.signedUrl
   image.alt=`مرفق صورة ${filename}`
   image.style='max-width:280px;max-height:210px;object-fit:contain'
   wrap.append(image)
  }
 }
 $('print').onclick=()=>window.print()
 $('shareFinalReport').onclick=async()=>{
  try{await shareApprovedReport(r)}
  catch(error){setMsg(`تعذرت المشاركة: ${error.message||'خطأ غير معروف'}`)}
 }
 $('back').onclick=()=>navigateView('reports')
}
function showBrand(){const b=brand();$('view').innerHTML=`<div class="card"><h2>هوية الشركة</h2><p class="notice">تُحفظ الهوية في هذا المتصفح فقط في هذه المرحلة، ولا تتزامن بين الموظفين.</p><form id="brandForm"><label>اسم الشركة<input id="bname" value="${esc(b.name||'')}" maxlength="120"></label><label>شعار الشركة<input id="blogo" type="file" accept="image/png,image/jpeg,image/webp"></label><div id="logoArea"></div><label>الهاتف<input id="bphone" value="${esc(b.phone||'')}" maxlength="60"></label><label>البريد<input id="bemail" type="email" value="${esc(b.email||'')}" maxlength="120"></label><button>حفظ الهوية</button></form><p id="msg"></p></div>`;if(b.logo){const img=document.createElement('img');img.src=b.logo;img.alt='شعار الشركة';img.style='max-width:140px;max-height:100px';$('logoArea').append(img)}$('brandForm').onsubmit=async e=>{e.preventDefault();let logo=b.logo||'';const f=$('blogo').files[0];if(f){if(f.size>500000)return setMsg('حجم الشعار يجب أن يكون أقل من 500 كيلوبايت');logo=await new Promise((ok,no)=>{const reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=no;reader.readAsDataURL(f)})}localStorage.setItem(brandKey,JSON.stringify({name:$('bname').value,phone:$('bphone').value,email:$('bemail').value,logo}));setMsg('تم الحفظ محليًا')}}
async function showTeam(){
 if(profile.role!=='admin'){$('view').innerHTML='<div class="card">إدارة الموظفين متاحة لمدير النظام فقط.</div>';return}
 let data
 try{data=await invokeUserManagement({action:'list'})}
 catch(error){$('view').innerHTML=`<div class="card" role="alert">${esc(error.message)}</div>`;return}
 const users=data.users||[]
 const projectNames=new Map(projects.map(project=>[project.id,project.name]))
 const displayName=new Map(users.map(item=>[item.id,item.full_name]))
 const roleOptions=['admin','manager','engineer','viewer']
 $('view').innerHTML=`<div class="card"><h2>دعوة موظف جديد</h2><p class="notice">سيصل للموظف بريد دعوة لتعيين كلمة المرور بنفسه. لا تطلب منه كلمة مروره.</p>
 <form id="inviteForm"><label>الاسم الكامل<input id="inviteName" required maxlength="120"></label>
 <label>البريد الإلكتروني<input id="inviteEmail" type="email" required maxlength="180"></label>
 <label>الدور<select id="inviteRole"><option value="engineer">مهندس موقع</option><option value="manager">مدير مشروع</option><option value="viewer">مشاهد</option></select></label>
 <label>المشروع<select id="inviteProject"><option value="">بدون مشروع مؤقتًا</option>${projects.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
 <button id="inviteButton">إرسال الدعوة</button></form><p id="msg" role="status"></p></div>
 <div class="card"><h2>إدارة الموظفين</h2>${users.map(item=>{
  const selected=new Set(item.projectIds||[])
  return `<form class="item userManagementForm" data-user-id="${esc(item.id)}">
   <b>${esc(item.full_name)}</b> · ${esc(item.email||'بريد غير متاح')} · ${item.active?'نشط':'غير نشط'}
   <label>الاسم<input data-user-name value="${esc(item.full_name)}" maxlength="120" required></label>
   <label>الدور<select data-user-role>${roleOptions.map(value=>`<option value="${value}" ${item.role===value?'selected':''}>${esc(role[value])}</option>`).join('')}</select></label>
   <label>المشاريع (يمكن اختيار أكثر من مشروع)<select data-user-projects multiple size="4">${projects.map(project=>`<option value="${esc(project.id)}" ${selected.has(project.id)?'selected':''}>${esc(project.name)}</option>`).join('')}</select></label>
   <button type="submit">حفظ البيانات والتعيينات</button>
   <button type="button" class="secondary" data-toggle-user="${esc(item.id)}" data-active="${item.active?'true':'false'}">${item.active?'تعطيل الحساب':'إعادة تفعيل الحساب'}</button>
   <button type="button" class="secondary" data-delete-user="${esc(item.id)}">حذف الموظف</button>
  </form>`
 }).join('')||'<p>لا يوجد موظفون مسجلون.</p>'}</div>
 <div class="card"><h2>سجل إدارة الموظفين</h2>${(data.audit||[]).map(entry=>`<div class="item">${esc(new Date(entry.created_at).toLocaleString('ar'))} · ${esc(role[entry.action]||entry.action)} · ${esc(displayName.get(entry.subject_user_id)||entry.before_state?.full_name||entry.subject_user_id)}<p class="muted">${esc(displayName.get(entry.actor_id)||entry.actor_id)}</p></div>`).join('')||'<p>لا توجد تغييرات مسجلة.</p>'}</div>`;
 document.querySelectorAll('.userManagementForm').forEach(form=>form.onsubmit=async event=>{
  event.preventDefault()
  const button=form.querySelector('button[type="submit"]')
  button.disabled=true
  try{
   await invokeUserManagement({
    action:'update',
    userId:form.dataset.userId,
    fullName:form.querySelector('[data-user-name]').value.trim(),
    role:form.querySelector('[data-user-role]').value,
    projectIds:[...form.querySelector('[data-user-projects]').selectedOptions].map(option=>option.value),
   })
   await showTeam()
   setMsg('تم حفظ بيانات الموظف وتعييناته.')
  }catch(error){setMsg(error.message);button.disabled=false}
 })
 document.querySelectorAll('[data-toggle-user]').forEach(button=>button.onclick=async()=>{
  const action=button.dataset.active==='true'?'deactivate':'reactivate'
  if(action==='deactivate'&&!window.confirm('هل تريد تعطيل هذا الحساب؟'))return
  button.disabled=true
  try{
   await invokeUserManagement({action,userId:button.dataset.toggleUser})
   await showTeam()
   setMsg(action==='deactivate'?'تم تعطيل الحساب.':'تمت إعادة تفعيل الحساب.')
  }catch(error){setMsg(error.message);button.disabled=false}
 })
 document.querySelectorAll('[data-delete-user]').forEach(button=>button.onclick=async()=>{
  if(!window.confirm('سيُحذف الحساب نهائيًا إذا لم تكن له سجلات تاريخية. هل تريد المتابعة؟'))return
  button.disabled=true
  try{
   await invokeUserManagement({action:'delete',userId:button.dataset.deleteUser,confirmed:true})
   await showTeam()
   setMsg('تم حذف الحساب.')
  }catch(error){setMsg(error.message);button.disabled=false}
 })
 $('inviteForm').onsubmit=async e=>{e.preventDefault();const btn=$('inviteButton');btn.disabled=true;setMsg('جارٍ إرسال الدعوة...');try{
  const {data,error}=await supabase.functions.invoke('invite-employee',{body:{fullName:$('inviteName').value.trim(),email:$('inviteEmail').value.trim(),role:$('inviteRole').value,projectId:$('inviteProject').value||null}});
  if(error)throw error;if(!data?.ok)throw Error(data?.error||'تعذر إرسال الدعوة');setMsg('تم إنشاء الدعوة. سيتلقى الموظف رسالة بريد إلكتروني.');$('inviteForm').reset()
 }catch(err){setMsg(await invitationErrorMessage(err))}finally{btn.disabled=false}}
}

// Invite acceptance: capture URL markers before Supabase consumes the callback.
const inviteQuery = new URLSearchParams(location.search)
const inviteHash = new URLSearchParams(location.hash.replace(/^#/, ''))
const inviteCallback = ['invite', 'recovery'].includes(inviteQuery.get('type')) ||
  ['invite', 'recovery'].includes(inviteHash.get('type')) ||
  inviteQuery.get('dakpm_invite') === '1' ||
  (inviteHash.has('access_token') && inviteHash.has('refresh_token')) ||
  inviteQuery.has('code')

function passwordSetup() {
  app.innerHTML = `<main><div class="card" style="max-width:520px;margin:55px auto" dir="rtl">
    <h1>DAKPM | نظام إدارة المشاريع والشركة</h1>
    <h2>تعيين كلمة مرور الموظف</h2>
    <p>اختر كلمة مرور جديدة لحسابك لإكمال قبول الدعوة.</p>
    <form id="setupForm">
      <label>كلمة المرور الجديدة<input id="newPassword" type="password" minlength="12" required autocomplete="new-password"></label>
      <label>تأكيد كلمة المرور<input id="confirmPassword" type="password" minlength="12" required autocomplete="new-password"></label>
      <button id="setupButton" type="submit">حفظ كلمة المرور</button>
    </form><p id="msg" role="status"></p></div></main>`
  $('setupForm').onsubmit = async e => {
    e.preventDefault()
    const password = $('newPassword').value
    if (password !== $('confirmPassword').value) return setMsg('كلمتا المرور غير متطابقتين.')
    if (password.length < 12) return setMsg('يجب ألا تقل كلمة المرور عن 12 حرفًا.')
    $('setupButton').disabled = true
    setMsg('جارٍ حفظ كلمة المرور...')
    try {
      const { error } = await supabase.auth.updateUser({ password })
      if (error) throw error
      history.replaceState(null, '', location.pathname)
      await supabase.auth.signOut()
      login()
      setMsg('تم تعيين كلمة المرور. سجّل الدخول الآن ببريد الموظف وكلمة المرور الجديدة.')
    } catch (err) {
      setMsg('تعذر حفظ كلمة المرور: ' + (err.message || 'خطأ غير معروف'))
      $('setupButton').disabled = false
    }
  }
}

async function start() {
  if (!inviteCallback) return boot()
  // Supabase JS automatically exchanges PKCE codes and detects token fragments.
  let session = null
  for (let attempt = 0; attempt < 12; attempt++) {
    const result = await supabase.auth.getSession()
    session = result.data?.session
    if (session) break
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  if (session) return passwordSetup()
  app.innerHTML = `<main><div class="card" dir="rtl" style="max-width:560px;margin:55px auto">
    <h2>تعذّر إكمال الدعوة</h2>
    <p>لم تصل جلسة تفعيل صالحة إلى DAKPM. قد يكون رابط الدعوة منتهي الصلاحية، أو رابط إعادة التوجيه غير مطابق لعنوان البرنامج.</p>
    <p>اطلب دعوة جديدة وتأكد أن الرابط يفتح على نفس عنوان تشغيل DAKPM.</p>
    <button id="backLogin">العودة لتسجيل الدخول</button></div></main>`
  $('backLogin').onclick = () => { history.replaceState(null, '', location.pathname); login() }
}
start().catch(err => {
  console.error('DAKPM initialization failed', err)
  login()
  setMsg('تعذر إكمال التهيئة. حاول فتح رابط الدعوة مرة أخرى.')
})
