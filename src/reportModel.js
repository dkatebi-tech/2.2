export const REPORT_SECTIONS = [
  { key: 'general', label: 'بيانات التقرير' },
  { key: 'activities', label: 'الأعمال والتقدم' },
  { key: 'resources', label: 'العمالة والمعدات والمواد' },
  { key: 'observations', label: 'الملاحظات والسلامة' },
  { key: 'attachments', label: 'المرفقات والخطة' }
]

export const DEFAULT_REPORT_DETAILS = {
  reportSchemaVersion: 2,
  work: '',
  notes: '',
  workers: 0,
  hours: 8,
  weather: 'صحو',
  equipment: '',
  materials: '',
  siteObservations: '',
  safety: '',
  issues: '',
  tomorrow: '',
  attachments: [],
  revisionHistory: []
}

const REVISION_FIELDS = [
  'work',
  'notes',
  'workers',
  'hours',
  'weather',
  'equipment',
  'materials',
  'siteObservations',
  'safety',
  'issues',
  'tomorrow',
  'attachments'
]

export function normalizeReportDetails(value) {
  const details = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  return {
    ...DEFAULT_REPORT_DETAILS,
    ...details,
    reportSchemaVersion: 2,
    attachments: Array.isArray(details.attachments) ? details.attachments : [],
    revisionHistory: Array.isArray(details.revisionHistory) ? details.revisionHistory : []
  }
}

export function validateReport(reportDate, details) {
  const errors = []
  if (!isValidDate(reportDate)) errors.push('تاريخ التقرير مطلوب وصالح.')
  if (!String(details?.work || '').trim()) errors.push('سجّل نشاطًا أو تقدمًا واحدًا على الأقل.')

  const workers = Number(details?.workers)
  if (!Number.isFinite(workers) || workers < 0 || !Number.isInteger(workers)) {
    errors.push('عدد العمالة يجب أن يكون عددًا صحيحًا غير سالب.')
  }
  const hours = Number(details?.hours)
  if (!Number.isFinite(hours) || hours < 0 || hours > 24) {
    errors.push('ساعات العمل يجب أن تكون بين 0 و24.')
  }
  return errors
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
