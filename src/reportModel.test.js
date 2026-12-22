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
  assert.deepEqual(details.workEntries, [])
  assert.deepEqual(details.attachments, [])
  assert.deepEqual(details.revisionHistory, [])
})

test('validates structured work and resource entries', () => {
  const details = normalizeReportDetails({
    workEntries: [{ description: 'Concrete placement', location: 'Level 1', quantity: 12.5, unit: 'm3' }],
    laborEntries: [{ category: 'Masons', workers: 4, hours: 8 }],
    equipmentEntries: [{ name: 'Crane', quantity: 1, operatingHours: 3 }],
    materialEntries: [{ name: 'Concrete', quantity: 12.5, unit: 'm3' }],
    subcontractorEntries: [{ name: 'Electrical', workPerformed: 'Conduit installation', laborCount: 2 }]
  })

  assert.deepEqual(validateReport('2026-12-21', details), [])
})

test('rejects incomplete structured work entries', () => {
  const errors = validateReport('2026-12-21', normalizeReportDetails({
    workEntries: [{ description: 'Excavation', quantity: 0 }]
  }))

  assert.ok(errors.some(error => error.includes('موقع العمل')))
  assert.ok(errors.some(error => error.includes('أكبر من صفر')))
  assert.ok(errors.some(error => error.includes('وحدة العمل')))
})

test('requires a BOQ code only for contractual work entries', () => {
  const entry = {description: 'Concrete placement', location: 'Level 1', quantity: 2, unit: 'm3'}
  const boqErrors = validateReport('2026-12-21', normalizeReportDetails({
    workEntries: [{...entry, workType: 'boq'}]
  }))
  const additionalErrors = validateReport('2026-12-21', normalizeReportDetails({
    workEntries: [{...entry, workType: 'additional_unapproved'}]
  }))
  assert.ok(boqErrors.some(error => error.includes('رمز بند BOQ')))
  assert.deepEqual(additionalErrors, [])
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
