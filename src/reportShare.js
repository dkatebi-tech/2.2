export function createReportShareUrl(origin,path,reportId){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(reportId||''))){
  throw new Error('معرّف التقرير غير صالح.')
 }
 const url=new URL(path,origin)
 if(url.origin!==origin)throw new Error('رابط التقرير يجب أن يبقى داخل التطبيق.')
 url.search=''
 url.hash=''
 url.searchParams.set('report',reportId)
 return url.toString()
}

export function reportShareMessage(report,project){
 return `تقرير يومي معتمد: ${project?.name||'مشروع'} · ${report.report_date}`
}
