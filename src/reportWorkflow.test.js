import test from 'node:test'
import assert from 'node:assert/strict'
import { createReportDraft, saveReportDraft, transitionReport } from './reportWorkflow.js'

function fakeClient({ data = { id: 'report-1' }, error = null } = {}) {
  const calls = []
  const result = { data, error }
  const builder = {
    insert(value) { calls.push(['insert', value]); return this },
    update(value) { calls.push(['update', value]); return this },
    eq(key, value) { calls.push(['eq', key, value]); return this },
    select(value) { calls.push(['select', value]); return this },
    single: async () => result,
    maybeSingle: async () => result
  }
  return {
    calls,
    from(table) { calls.push(['from', table]); return builder },
    async rpc(name, args) { calls.push(['rpc', name, args]); return result }
  }
}

test('creates a draft in the existing reports table using additive JSONB details', async () => {
  const client = fakeClient({ data: { id: 'report-1', status: 'draft' } })
  await createReportDraft(client, {
    projectId: 'project-1',
    reportDate: '2026-12-19',
    createdBy: 'user-1',
    details: { work: 'work', legacyField: 'keep' }
  })
  const insert = client.calls.find(([name]) => name === 'insert')[1]
  assert.equal(insert.status, 'draft')
  assert.equal(insert.details.work, 'work')
  assert.equal(insert.details.legacyField, 'keep')
})

test('only updates rows still marked draft and surfaces RLS-filtered writes', async () => {
  const client = fakeClient({ data: null })
  await assert.rejects(
    saveReportDraft(client, { reportId: 'report-1', reportDate: '2026-12-19', details: { work: 'updated' } }),
    /لم يتم حفظ المسودة/
  )
  assert.ok(client.calls.some(call => call[0] === 'eq' && call[1] === 'status' && call[2] === 'draft'))
})

test('routes every report status transition through its authorized database RPC', async () => {
  const transitions = [
    ['submit', 'dakpm_submit_report', { p_report_id: 'report-1' }],
    ['approve', 'dakpm_review_report', { p_report_id: 'report-1', p_decision: 'approve', p_comment: '' }],
    ['reject', 'dakpm_review_report', { p_report_id: 'report-1', p_decision: 'reject', p_comment: 'سبب واضح' }],
    ['reopen', 'dakpm_reopen_rejected_report', { p_report_id: 'report-1' }]
  ]

  for (const [action, rpc, args] of transitions) {
    const client = fakeClient({ error: new Error('permission denied') })
    await assert.rejects(
      transitionReport(client, { reportId: 'report-1', action, comment: action === 'reject' ? 'سبب واضح' : '' }),
      /permission denied/
    )
    assert.deepEqual(client.calls.find(([name]) => name === 'rpc'), ['rpc', rpc, args])
  }
})

test('requires a rejection comment before making a database request', async () => {
  const client = fakeClient()
  await assert.rejects(transitionReport(client, { reportId: 'report-1', action: 'reject' }), /سبب الرفض/)
  assert.equal(client.calls.some(([name]) => name === 'rpc'), false)
})
