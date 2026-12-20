import test from 'node:test'
import assert from 'node:assert/strict'
import {
  appendReportRevision,
  createDebouncedAutosave,
  normalizeReportDetails,
  validateReport
} from './reportModel.js'

test('validates required report content and numeric ranges', () => {
  assert.deepEqual(validateReport('2026-02-29', { work: '', workers: -1, hours: 25 }), [
    'تاريخ التقرير مطلوب وصالح.',
    'سجّل نشاطًا أو تقدمًا واحدًا على الأقل.',
    'عدد العمالة يجب أن يكون عددًا صحيحًا غير سالب.',
    'ساعات العمل يجب أن تكون بين 0 و24.'
  ])
  assert.deepEqual(validateReport('2026-12-19', { work: 'صب الخرسانة', workers: 8, hours: 8 }), [])
})

test('normalizes legacy details without discarding unknown or saved fields', () => {
  const details = normalizeReportDetails({ work: 'legacy work', legacyFlag: true })
  assert.equal(details.work, 'legacy work')
  assert.equal(details.legacyFlag, true)
  assert.deepEqual(details.attachments, [])
  assert.deepEqual(details.revisionHistory, [])
})

test('records changed fields in a bounded revision trail', () => {
  const previous = normalizeReportDetails({ work: 'قديم', notes: 'ملاحظة' })
  const next = appendReportRevision({ ...previous, work: 'جديد' }, previous, 'user-1', '2026-12-19T10:00:00.000Z')
  assert.deepEqual(next.revisionHistory, [{
    at: '2026-12-19T10:00:00.000Z',
    by: 'user-1',
    changes: { work: { before: 'قديم', after: 'جديد' } }
  }])
})

test('debounces repeated edits and flushes pending work', async () => {
  let calls = 0
  const errors = []
  const autosave = createDebouncedAutosave(async () => { calls++ }, 25, error => errors.push(error))
  autosave.schedule()
  autosave.schedule()
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(calls, 1)

  autosave.schedule()
  await autosave.flush()
  assert.equal(calls, 2)
  assert.deepEqual(errors, [])
})

test('retains failed autosaves for a later explicit retry', async () => {
  let calls = 0
  const errors = []
  const autosave = createDebouncedAutosave(async () => {
    calls++
    if (calls === 1) throw new Error('offline')
  }, 0, error => errors.push(error.message))
  autosave.schedule()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(errors, ['offline'])
  await autosave.flush()
  assert.equal(calls, 2)
})
