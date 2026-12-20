import {createClient} from '@supabase/supabase-js'
import './style.css'
import {parsePrivateStorageReference,uploadReportAttachments} from './reportStorage.js'
import {DEFAULT_REPORT_DETAILS,REPORT_SECTIONS,appendReportRevision,createDebouncedAutosave,normalizeReportDetails,validateReport} from './reportModel.js'
import {createReportDraft,saveReportDraft,transitionReport} from './reportWorkflow.js'
const $=id=>document.getElementById(id),app=$('app')
const supabase=createClient(import.meta.env.VITE_SUPABASE_URL,import.meta.env.VITE_SUPABASE_ANON_KEY)
let user=null,profile=null,projects=[],reports=[]
let reportEditorController=null
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))
const role={admin:'مدير النظام',manager:'مدير مشروع',engineer:'مهندس موقع',viewer:'مشاهد'}
const brandKey='dakpm2-brand'
const brand=()=>{try{return JSON.parse(localStorage.getItem(brandKey)||'{}')}catch{return {}}}
const setMsg=(s)=>{const x=$('msg');if(x)x.textContent=s}
function login(){app.innerHTML=`<main><div class="card"><h1>DAKPM | نظام إدارة المشاريع والشركة</h1><h2>تسجيل الدخول</h2><form id="login"><label>البريد الإلكتروني<input id="email" type="email" required autocomplete="username"></label><label>كلمة المرور<input id="pass" type="password" required autocomplete="current-password"></label><button>دخول</button></form><p id="msg" role="status"></p></div></main>`;$('login').onsubmit=async e=>{e.preventDefault();setMsg('جارٍ التحقق...');const {error}=await supabase.auth.signInWithPassword({email:$('email').value.trim(),password:$('pass').value});if(error){setMsg('تعذر تسجيل الدخول. تحقق من بيانات الحساب.');return}await boot()}}
async function boot(){const {data:{user:u}}=await supabase.auth.getUser();if(!u){user=null;return login()}user=u;const {data:p,error}=await supabase.from('profiles').select('full_name,role,active').eq('id',u.id).single();if(error||!p?.active){app.innerHTML='<main><div class="card">الحساب غير مفعل. راجع مدير النظام.<br><button id="logout">خروج</button></div></main>';$('logout').onclick=signout;return}profile=p;renderShell();await load()}
async function signout(){await supabase.auth.signOut();user=null;login()}
function renderShell(){const b=brand();app.innerHTML=`<header><h1>DAKPM | نظام إدارة المشاريع والشركة</h1><p>${esc(b.name||'إدارة المشاريع')} · ${esc(profile.full_name)} (${role[profile.role]||profile.role})</p></header><main><nav class="no-print"><button data-tab="projects">المشاريع</button><button data-tab="reports">التقارير اليومية</button><button data-tab="brand">هوية الشركة</button><button data-tab="team">المستخدمون</button><button id="logout">خروج</button></nav><section id="view"></section></main>`;document.querySelectorAll('[data-tab]').forEach(x=>x.onclick=()=>navigateView(x.dataset.tab));$('logout').onclick=async()=>{await navigateView('projects');if(!reportEditorController)signout()}}
async function load(){const [p,r]=await Promise.all([supabase.from('projects').select('id,name,code').order('name'),supabase.from('reports').select('id,project_id,report_date,status,details,created_by').order('report_date',{ascending:false}).limit(200)]);if(p.error||r.error){$('view').innerHTML=`<div class="card">تعذر تحميل البيانات: ${esc(p.error?.message||r.error?.message)}</div>`;return}projects=p.data||[];reports=r.data||[];show('projects')}
async function refreshReports(){const {data,error}=await supabase.from('reports').select('id,project_id,report_date,status,details,created_by,created_at').order('report_date',{ascending:false}).limit(200);if(error)throw error;reports=data||[]}
function show(tab){if(tab==='projects')return showProjects();if(tab==='reports')return showReports();if(tab==='brand')return showBrand();showTeam()}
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
function showProjects(){let h='<div class="card"><h2>المشاريع</h2>'+projects.map(p=>`<div class="item"><b>${esc(p.name)}</b> · ${esc(p.code)}</div>`).join('');if(!projects.length)h+='<p>لا توجد مشاريع.</p>';if(profile.role==='admin')h+=`<form id="projectForm" class="no-print"><h3>إضافة مشروع</h3><input id="pname" required maxlength="200" placeholder="اسم المشروع"><input id="pcode" maxlength="60" placeholder="رمز المشروع"><button>حفظ المشروع</button></form>`;h+='<p id="msg"></p></div>';$('view').innerHTML=h;if($('projectForm'))$('projectForm').onsubmit=async e=>{e.preventDefault();const {error}=await supabase.from('projects').insert({name:$('pname').value.trim(),code:$('pcode').value.trim()});if(error)setMsg(error.message);else await load()}}
function showReports(){
 reportEditorController=null
 let h='<div class="card"><h2>التقارير اليومية</h2><p class="muted">تُحفظ بيانات التقرير الموسعة داخل details JSONB للحفاظ على توافق السجلات السابقة.</p>'
 for(const r of reports){
  const p=projects.find(p=>p.id===r.project_id)
  const canEdit=r.status==='draft'&&(r.created_by===user.id||profile.role==='admin')
  const canReopen=r.status==='rejected'&&(r.created_by===user.id||profile.role==='admin')
  const canReview=['admin','manager'].includes(profile.role)&&r.status==='submitted'
  h+=`<div class="item"><b>${esc(p?.name||'مشروع')}</b> · ${esc(r.report_date)} · ${esc(reportStatusLabel(r.status))}<p>${esc(String(r.details?.work||'').slice(0,180))}</p><button class="secondary" data-print="${esc(r.id)}">معاينة / طباعة</button>${canEdit||canReopen?`<button data-edit="${esc(r.id)}">${canReopen?'مراجعة الرفض':'تحرير'}</button>`:''}${canReview?`<button data-edit="${esc(r.id)}">مراجعة</button>`:''}</div>`
 }
 if(['admin','manager','engineer'].includes(profile.role))h+=`<form id="reportForm" class="no-print"><h3>إنشاء مسودة تقرير</h3><label>المشروع<select id="rproject" required>${projects.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label><label>تاريخ التقرير<input id="rdate" type="date" required></label><button id="createReport" type="submit" ${projects.length?'':'disabled'}>إنشاء المسودة</button></form>`
 h+='<p id="msg" role="status" aria-live="polite"></p></div>'
 $('view').innerHTML=h
 document.querySelectorAll('[data-print]').forEach(b=>b.onclick=()=>printReport(reports.find(r=>r.id===b.dataset.print)))
 const now=new Date()
 if($('rdate'))$('rdate').value=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`
 document.querySelectorAll('[data-edit]').forEach(button=>button.onclick=()=>openReportEditor(button.dataset.edit))
 if($('reportForm'))$('reportForm').onsubmit=async e=>{
  e.preventDefault()
  const button=$('createReport')
  button.disabled=true
  setMsg('جارٍ إنشاء المسودة...')
  try{
   const created=await createReportDraft(supabase,{projectId:$('rproject').value,reportDate:$('rdate').value,createdBy:user.id,details:DEFAULT_REPORT_DETAILS})
   await openReportEditor(created.id)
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
  <div class="report-editor-header"><div><h2>${mayEdit?'تحرير مسودة التقرير':'تقرير يومي'}</h2><p>${esc(project?.name||'المشروع')} · ${esc(reportStatusLabel(report.status))} · ${esc(report.report_date)}</p></div><div><button id="backReports" class="secondary">العودة للتقارير</button><button id="printEditorReport">طباعة</button></div></div>
  <p id="reportSaveStatus" class="muted" role="status" aria-live="polite">${mayEdit?'التغييرات تحفظ تلقائيًا.':'وضع العرض فقط.'}</p>
  <div class="report-section-tabs" role="tablist">${REPORT_SECTIONS.map((section,index)=>`<button type="button" class="${index?'secondary':'active'}" data-report-section="${section.key}" role="tab" aria-selected="${index===0}">${section.label}</button>`).join('')}</div>
  <form id="reportEditorForm" novalidate>
   <section data-report-panel="general" class="report-panel"><h3>بيانات التقرير</h3><label>تاريخ التقرير<input id="editorReportDate" type="date" value="${esc(report.report_date||'')}" ${inputsDisabled}></label><p class="muted">معرّف المشروع والتقرير محفوظان في أعمدة الجدول الحالية.</p></section>
   <section data-report-panel="activities" class="report-panel" hidden><h3>الأعمال والتقدم</h3>${field('work','الأعمال المنفذة والتقدم')}</section>
   <section data-report-panel="resources" class="report-panel" hidden><h3>العمالة والمعدات والمواد</h3><div class="row">${field('workers','عدد العمالة','number')}${field('hours','ساعات العمل','number')}${field('weather','الطقس','select')}</div>${field('equipment','المعدات والآليات')}${field('materials','المواد الموردة والكميات')}</section>
   <section data-report-panel="observations" class="report-panel" hidden><h3>الملاحظات والسلامة</h3>${field('siteObservations','ملاحظات الموقع')}${field('safety','السلامة والصحة المهنية')}${field('issues','المعوقات والمشكلات')}${field('notes','ملاحظات إضافية')}</section>
   <section data-report-panel="attachments" class="report-panel" hidden><h3>المرفقات والخطة</h3>${field('tomorrow','خطة الغد')}<div id="reportAttachmentList" class="attachments"></div>${mayEdit?'<label>صور أو ملفات<input id="reportFiles" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple></label><p class="muted">حتى 10 ميجابايت لكل ملف. المسموح JPG وPNG وWebP وPDF.</p>':''}</section>
  </form>
  <section class="report-history"><h3>سجل النسخ</h3><div id="revisionHistory"></div></section>
  <section id="reviewHistoryPanel" class="report-history"><h3>سجل المراجعة</h3><div id="reviewHistory"></div></section>
  ${mayReview?'<section class="review-actions"><h3>مراجعة المدير</h3><label>تعليق المراجعة (إلزامي عند الرفض)<textarea id="reviewComment" maxlength="4000"></textarea></label><button id="approveReport">اعتماد</button><button id="rejectReport" class="secondary">رفض</button></section>':''}
  ${report.status==='rejected'&&(report.created_by===user.id||profile.role==='admin')?'<p class="notice">رُفض التقرير ويمكن فتحه كمسودة للتعديل ثم إعادة إرساله.</p><button id="reopenReport">فتح للتعديل</button>':''}
  <div class="report-editor-actions">${mayEdit?'<button id="saveDraft">حفظ الآن</button><button id="submitReport">إرسال للمراجعة</button>':''}<p id="reportActionMessage" role="status" aria-live="polite"></p></div>
 </div>`

 $('backReports').onclick=()=>navigateView('reports')
 $('printEditorReport').onclick=async()=>{
  try{
   if(reportEditorController)await reportEditorController.flush()
   await printReport(report)
  }catch(error){
   const message=$('reportActionMessage')
   if(message)message.textContent=`تعذر الحفظ أو الطباعة: ${error.message||'خطأ غير معروف'}`
  }
 }
 document.querySelectorAll('[data-report-section]').forEach(button=>button.onclick=()=>{
  document.querySelectorAll('[data-report-section]').forEach(tab=>{tab.classList.toggle('active',tab===button);tab.setAttribute('aria-selected',String(tab===button))})
  document.querySelectorAll('[data-report-panel]').forEach(panel=>{panel.hidden=panel.dataset.reportPanel!==button.dataset.reportSection})
 })
 renderRevisionHistory(details.revisionHistory)
 renderSignedAttachments(details.attachments)

 if(mayEdit){
  const readForm=()=>{
   const next={...details}
   document.querySelectorAll('#reportEditorForm [data-detail]').forEach(input=>{
    next[input.dataset.detail]=input.type==='number'?(input.value===''?'':Number(input.value)):input.value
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
  reportEditorController={flush:()=>autosave.flush()}
  $('reportEditorForm').addEventListener('input',()=>autosave.schedule())
  $('reportEditorForm').addEventListener('change',()=>autosave.schedule())
  $('saveDraft').onclick=async()=>{
   autosave.schedule()
   try{await autosave.flush()}catch(error){setSaveStatus(`تعذر الحفظ: ${error.message||'خطأ غير معروف'}`,true)}
  }
  $('reportFiles').onchange=async event=>{
   const files=[...event.target.files]
   if(!files.length)return
   try{
    const result=await uploadReportAttachments(supabase.storage,report.project_id,report.id,files)
    details={...details,attachments:[...details.attachments,...result.references]}
    if(result.failures.length)$('reportActionMessage').textContent=`تعذر رفع بعض الملفات: ${result.failures.join(' ؛ ')}`
    else $('reportActionMessage').textContent='تم رفع المرفقات؛ جارٍ حفظ مراجعها.'
    renderSignedAttachments(details.attachments)
    autosave.schedule()
   }catch(error){$('reportActionMessage').textContent=`تعذر رفع المرفقات: ${error.message||'خطأ غير معروف'}`}
   finally{event.target.value=''}
  }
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

async function renderSignedAttachments(references){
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

async function runReviewAction(reportId,action,comment=''){
 const approve=$('approveReport'),reject=$('rejectReport'),message=$('reportActionMessage')
 if(action==='reject'&&!String(comment).trim()){message.textContent='اكتب سبب الرفض قبل المتابعة.';return}
 approve.disabled=true;reject.disabled=true
 message.textContent='جارٍ تسجيل قرار المراجعة...'
 let reviewed=false
 try{await transitionReport(supabase,{reportId,action,comment});reviewed=true;await refreshReports();await openReportEditor(reportId)}
 catch(error){message.textContent=reviewed?`سُجل القرار، لكن تعذر تحديث العرض: ${error.message||'خطأ غير معروف'}`:`تعذر تسجيل القرار: ${error.message||'تحقق من صلاحية المدير وإعدادات migration.'}`;approve.disabled=false;reject.disabled=false}
}

async function printReport(r){
 if(!r)return
 const p=projects.find(x=>x.id===r.project_id),b=brand()
 const d=normalizeReportDetails(r.details)
 $('view').innerHTML=`<div class="card"><h2>${b.logo?`<img src="${esc(b.logo)}" alt="شعار الشركة" style="max-height:75px;max-width:140px">`:``} ${esc(b.name||'DAKPM')} | التقرير اليومي</h2><p>${esc(b.phone||'')} · ${esc(b.email||'')}</p><h3>${esc(p?.name||'المشروع')} · ${esc(r.report_date)}</h3><p>الحالة: ${esc(reportStatusLabel(r.status))}</p><h4>الأعمال والتقدم</h4><p style="white-space:pre-wrap">${esc(d.work||'')}</p><p>العمال: ${esc(d.workers||0)} | ساعات العمل: ${esc(d.hours||0)} | الطقس: ${esc(d.weather||'')}</p>${[['المعدات',d.equipment],['المواد',d.materials],['ملاحظات الموقع',d.siteObservations],['السلامة',d.safety],['المعوقات',d.issues],['خطة الغد',d.tomorrow],['ملاحظات إضافية',d.notes]].map(([k,v])=>`<h4>${k}</h4><p style="white-space:pre-wrap">${esc(v||'')}</p>`).join('')}<h4>المرفقات</h4><div id="printAttachments" class="attachments"></div><h4>سجل النسخ</h4><div>${d.revisionHistory.map(revision=>`<p>${esc(revision.at)} · ${esc(revision.by||'')} · ${esc(Object.keys(revision.changes||{}).join('، '))}</p>`).join('')||'لا توجد نسخ سابقة.'}</div><button class="no-print" id="print">طباعة / حفظ PDF</button><button class="no-print secondary" id="back">عودة</button></div>`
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
 $('back').onclick=()=>navigateView('reports')
}
function showBrand(){const b=brand();$('view').innerHTML=`<div class="card"><h2>هوية الشركة</h2><p class="notice">تُحفظ الهوية في هذا المتصفح فقط في هذه المرحلة، ولا تتزامن بين الموظفين.</p><form id="brandForm"><label>اسم الشركة<input id="bname" value="${esc(b.name||'')}" maxlength="120"></label><label>شعار الشركة<input id="blogo" type="file" accept="image/png,image/jpeg,image/webp"></label><div id="logoArea"></div><label>الهاتف<input id="bphone" value="${esc(b.phone||'')}" maxlength="60"></label><label>البريد<input id="bemail" type="email" value="${esc(b.email||'')}" maxlength="120"></label><button>حفظ الهوية</button></form><p id="msg"></p></div>`;if(b.logo){const img=document.createElement('img');img.src=b.logo;img.alt='شعار الشركة';img.style='max-width:140px;max-height:100px';$('logoArea').append(img)}$('brandForm').onsubmit=async e=>{e.preventDefault();let logo=b.logo||'';const f=$('blogo').files[0];if(f){if(f.size>500000)return setMsg('حجم الشعار يجب أن يكون أقل من 500 كيلوبايت');logo=await new Promise((ok,no)=>{const reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=no;reader.readAsDataURL(f)})}localStorage.setItem(brandKey,JSON.stringify({name:$('bname').value,phone:$('bphone').value,email:$('bemail').value,logo}));setMsg('تم الحفظ محليًا')}}
async function showTeam(){
 if(profile.role!=='admin'){$('view').innerHTML='<div class="card">إدارة الموظفين متاحة لمدير النظام فقط.</div>';return}
 const [{data:members,error},{data:assignments}]=await Promise.all([
  supabase.from('profiles').select('id,full_name,role,active').order('full_name'),
  supabase.from('project_members').select('project_id,user_id')
 ]);
 const users=members||[];
 $('view').innerHTML=`<div class="card"><h2>دعوة موظف جديد</h2><p class="notice">سيصل للموظف بريد دعوة لتعيين كلمة المرور بنفسه. لا تطلب منه كلمة مروره.</p>
 <form id="inviteForm"><label>الاسم الكامل<input id="inviteName" required maxlength="120"></label>
 <label>البريد الإلكتروني<input id="inviteEmail" type="email" required maxlength="180"></label>
 <label>الدور<select id="inviteRole"><option value="engineer">مهندس موقع</option><option value="manager">مدير مشروع</option><option value="viewer">مشاهد</option></select></label>
 <label>المشروع<select id="inviteProject"><option value="">بدون مشروع مؤقتًا</option>${projects.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
 <button id="inviteButton">إرسال الدعوة</button></form><p id="msg" role="status"></p></div>
 <div class="card"><h2>الموظفون الحاليون</h2>${error?esc(error.message):users.map(x=>`<div class="item"><b>${esc(x.full_name)}</b> · ${esc(role[x.role]||x.role)} · ${x.active?'نشط':'غير نشط'}<p class="muted">المشاريع: ${esc((assignments||[]).filter(a=>a.user_id===x.id).map(a=>projects.find(p=>p.id===a.project_id)?.name||'').filter(Boolean).join('، ')||'غير محدد')}</p></div>`).join('')}</div>`;
 $('inviteForm').onsubmit=async e=>{e.preventDefault();const btn=$('inviteButton');btn.disabled=true;setMsg('جارٍ إرسال الدعوة...');try{
  const {data,error}=await supabase.functions.invoke('invite-employee',{body:{fullName:$('inviteName').value.trim(),email:$('inviteEmail').value.trim(),role:$('inviteRole').value,projectId:$('inviteProject').value||null}});
  if(error)throw error;if(!data?.ok)throw Error(data?.error||'تعذر إرسال الدعوة');setMsg('تم إنشاء الدعوة. سيتلقى الموظف رسالة بريد إلكتروني.');$('inviteForm').reset()
 }catch(err){setMsg('تعذر إرسال الدعوة: '+(err.message||'خطأ اتصال'))}finally{btn.disabled=false}}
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
