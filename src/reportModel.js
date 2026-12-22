export const REPORT_SECTIONS = [
  { key: 'general', label: 'بيانات التقرير' },
  { key: 'activities', label: 'الأعمال والتقدم' },
  { key: 'resources', label: 'العمالة والمعدات والمواد' },
  { key: 'subcontractors', label: 'المقاولون من الباطن' },
  { key: 'observations', label: 'الملاحظات والسلامة' },
  { key: 'attachments', label: 'المرفقات والخطة' }
]

export const DEFAULT_REPORT_DETAILS = {
  reportSchemaVersion: 3,
  work: '',
  workEntries: [],
  laborEntries: [],
  equipmentEntries: [],
  materialEntries: [],
  subcontractorEntries: [],
  notes: '',
  workers: 0,
  hours: 8,
  weather: '',
  weatherSnapshot: null,
  projectSnapshot: null,
  responsibleEngineer: '',
  reportLanguage: 'ar',
  equipment: '',
  materials: '',
  siteObservations: '',
  safety: '',
  issues: '',
  delays: '',
  problems: '',
  safetyObservations: '',
  engineerNotes: '',
  tomorrow: '',
  attachments: [],
  attachmentMetadata: {},
  revisionHistory: []
}

const REVISION_FIELDS = [
  'work',
  'workEntries',
  'laborEntries',
  'equipmentEntries',
  'materialEntries',
  'subcontractorEntries',
  'notes',
  'workers',
  'hours',
  'weather',
  'weatherSnapshot',
  'projectSnapshot',
  'responsibleEngineer',
  'reportLanguage',
  'equipment',
  'materials',
  'siteObservations',
  'safety',
  'issues',
  'delays',
  'problems',
  'safetyObservations',
  'engineerNotes',
  'tomorrow',
  'attachments',
  'attachmentMetadata'
]

const ENTRY_FIELDS = [
  'workEntries',
  'laborEntries',
  'equipmentEntries',
  'materialEntries',
  'subcontractorEntries'
]

export function normalizeReportDetails(value) {
  const details = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  return {
    ...DEFAULT_REPORT_DETAILS,
    ...details,
    reportSchemaVersion: 3,
    ...Object.fromEntries(ENTRY_FIELDS.map(field => [
      field,
      Array.isArray(details[field]) ? details[field] : []
    ])),
    attachments: Array.isArray(details.attachments) ? details.attachments : [],
    attachmentMetadata: details.attachmentMetadata&&typeof details.attachmentMetadata==='object'&&!Array.isArray(details.attachmentMetadata)
      ?details.attachmentMetadata:{},
    revisionHistory: Array.isArray(details.revisionHistory) ? details.revisionHistory : []
  }
}

export function validateReport(reportDate, details) {
  const errors = []
  if (!isValidDate(reportDate)) errors.push('تاريخ التقرير مطلوب وصالح.')
  const workEntries = Array.isArray(details?.workEntries) ? details.workEntries : []
  const hasLegacyWork = Boolean(String(details?.work || '').trim())
  if (!hasLegacyWork && workEntries.length === 0) {
    errors.push('سجّل نشاطًا أو تقدمًا واحدًا على الأقل.')
  }
  workEntries.forEach((entry, index) => {
    if (!['boq', 'additional_unapproved'].includes(entry?.workType || 'boq')) {
      errors.push(`نوع العمل غير صالح في البند ${index + 1}.`)
    }
    if (!String(entry?.description || '').trim()) {
      errors.push(`وصف العمل مطلوب في البند ${index + 1}.`)
    }
    if (!String(entry?.location || '').trim()) {
      errors.push(`موقع العمل مطلوب في البند ${index + 1}.`)
    }
    const quantity = Number(entry?.quantity)
    if (!Number.isFinite(quantity) || quantity <= 0) {
      errors.push(`كمية العمل يجب أن تكون أكبر من صفر في البند ${index + 1}.`)
    }
    if (!String(entry?.unit || '').trim()) {
      errors.push(`وحدة العمل مطلوبة في البند ${index + 1}.`)
    }
    if (entry?.workType === 'boq' && !String(entry?.boqItemCode || '').trim()) {
      errors.push(`رمز بند BOQ مطلوب في البند ${index + 1}.`)
    }
  })

  const workers = Number(details?.workers)
  if (!Number.isFinite(workers) || workers < 0 || !Number.isInteger(workers)) {
    errors.push('عدد العمالة يجب أن يكون عددًا صحيحًا غير سالب.')
  }
  const hours = Number(details?.hours)
  if (!Number.isFinite(hours) || hours < 0 || hours > 24) {
    errors.push('ساعات العمل يجب أن تكون بين 0 و24.')
  }
  validateLaborEntries(details?.laborEntries, errors)
  validateResourceEntries(details?.equipmentEntries, errors, 'equipment')
  validateResourceEntries(details?.materialEntries, errors, 'material')
  validateSubcontractorEntries(details?.subcontractorEntries, errors)
  return errors
}

function validateLaborEntries(entries, errors) {
  if (!Array.isArray(entries)) return
  entries.forEach((entry, index) => {
    if (!String(entry?.category || '').trim()) {
      errors.push(`فئة العمالة مطلوبة في البند ${index + 1}.`)
    }
    const workers = Number(entry?.workers)
    if (!Number.isInteger(workers) || workers < 0) {
      errors.push(`عدد العمال يجب أن يكون عددًا صحيحًا غير سالب في البند ${index + 1}.`)
    }
    const hours = Number(entry?.hours)
    if (!Number.isFinite(hours) || hours < 0 || hours > 24) {
      errors.push(`ساعات العمل يجب أن تكون بين 0 و24 في البند ${index + 1}.`)
    }
  })
}

function validateResourceEntries(entries, errors, resource) {
  if (!Array.isArray(entries)) return
  const label = resource === 'equipment' ? 'المعدة' : 'المادة'
  entries.forEach((entry, index) => {
    if (!String(entry?.name || '').trim()) {
      errors.push(`${label} مطلوبة في البند ${index + 1}.`)
    }
    const quantity = Number(entry?.quantity)
    if (!Number.isFinite(quantity) || quantity <= 0) {
      errors.push(`الكمية يجب أن تكون أكبر من صفر في البند ${index + 1}.`)
    }
    if (resource === 'material' && !String(entry?.unit || '').trim()) {
      errors.push(`وحدة المادة مطلوبة في البند ${index + 1}.`)
    }
    if (resource === 'equipment') {
      const hours = Number(entry?.operatingHours)
      if (!Number.isFinite(hours) || hours < 0 || hours > 24) {
        errors.push(`ساعات تشغيل المعدة يجب أن تكون بين 0 و24 في البند ${index + 1}.`)
      }
    }
  })
}

function validateSubcontractorEntries(entries, errors) {
  if (!Array.isArray(entries)) return
  entries.forEach((entry, index) => {
    if (!String(entry?.name || '').trim() || !String(entry?.workPerformed || '').trim()) {
      errors.push(`اسم المقاول الباطن والعمل المنفذ مطلوبان في البند ${index + 1}.`)
    }
    const laborCount = Number(entry?.laborCount)
    if (!Number.isInteger(laborCount) || laborCount < 0) {
      errors.push(`عدد عمال المقاول الباطن يجب أن يكون عددًا صحيحًا غير سالب في البند ${index + 1}.`)
    }
  })
}

export function appendReportRevision(details, previous, actorId, at = new Date().toISOString()) {
  const next = normalizeReportDetails(details)
  const before = normalizeReportDetails(previous)
  const changes = {}
  for (const field of REVISION_FIELDS) {
    if (JSON.stringify(before[field]) !== JSON.stringify(next[field])) {
      changes[field] = { before: before[field], after: next[field] }
    }
  }
  if (!Object.keys(changes).length) return next
  const revision = { at, by: actorId || '', changes }
  return {
    ...next,
    revisionHistory: [...before.revisionHistory, revision].slice(-20)
  }
}

export function createDebouncedAutosave(save, delay, onError) {
  if (typeof save !== 'function' || typeof onError !== 'function') {
    throw new TypeError('Autosave requires save and error handlers.')
  }
  let timer = null
  let dirty = false
  let inFlight = null

  async function flush() {
    if (timer !== null) clearTimeout(timer)
    timer = null
    if (inFlight) {
      await inFlight
      if (dirty) return flush()
      return
    }
    if (!dirty) return
    dirty = false
    const operation = Promise.resolve().then(save)
    inFlight = operation
    try {
      await operation
    } catch (error) {
      dirty = true
      throw error
    } finally {
      inFlight = null
    }
    if (dirty) return flush()
  }

  return {
    schedule() {
      dirty = true
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => {
        flush().catch(onError)
      }, Math.max(0, Number(delay) || 0))
    },
    flush,
    cancel() {
      if (timer !== null) clearTimeout(timer)
      timer = null
    }
  }
}

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}
