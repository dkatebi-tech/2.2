import { normalizeReportDetails } from './reportModel.js'

export async function createReportDraft(client, { projectId, reportDate, createdBy, details }) {
  const { data, error } = await client
    .from('reports')
    .insert({
      project_id: projectId,
      report_date: reportDate,
      status: 'draft',
      created_by: createdBy,
      details: normalizeReportDetails(details)
    })
    .select('id,project_id,report_date,status,details,created_by,created_at')
    .single()
  if (error) throw error
  if (!data) throw new Error('تعذر إنشاء مسودة التقرير.')
  return data
}

export async function saveReportDraft(client, { reportId, reportDate, details }) {
  const { data, error } = await client
    .from('reports')
    .update({
      report_date: reportDate,
      details: normalizeReportDetails(details)
    })
    .eq('id', reportId)
    .eq('status', 'draft')
    .select('id,project_id,report_date,status,details,created_by,created_at')
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('لم يتم حفظ المسودة؛ قد تكون غير قابلة للتعديل أو تغيرت حالتها.')
  return data
}

export async function transitionReport(client, { reportId, action, comment = '' }) {
  if (!reportId) throw new Error('معرّف التقرير مطلوب.')
  if (action === 'reject' && !String(comment).trim()) {
    throw new Error('اكتب سبب الرفض قبل المتابعة.')
  }
  if (action === 'reject' && String(comment).trim().length > 4000) {
    throw new Error('يجب ألا يتجاوز تعليق الرفض 4000 حرف.')
  }

  let rpc
  let args
  if (action === 'submit') {
    rpc = 'dakpm_submit_report'
    args = { p_report_id: reportId }
  } else if (action === 'approve' || action === 'reject') {
    rpc = 'dakpm_review_report'
    args = { p_report_id: reportId, p_decision: action, p_comment: String(comment).trim() }
  } else if (action === 'reopen') {
    rpc = 'dakpm_reopen_rejected_report'
    args = { p_report_id: reportId }
  } else {
    throw new Error('إجراء التقرير غير معروف.')
  }

  const { data, error } = await client.rpc(rpc, args)
  if (error) throw error
  return data
}
