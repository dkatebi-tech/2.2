export const REPORT_ATTACHMENT_BUCKET = 'report-attachments'
export const REPORT_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024
export const PRIVATE_STORAGE_REFERENCE_PREFIX = 'dakpm-storage://'

const MIME_EXTENSIONS = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['application/pdf', 'pdf']
])
const SUPPORTED_BUCKETS = new Set([
  REPORT_ATTACHMENT_BUCKET,
  'dakpm-attachments',
  'dakpm-files'
])
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function validateReportAttachment(file) {
  if (!file || typeof file.size !== 'number' || typeof file.type !== 'string') {
    return 'تعذر قراءة الملف المحدد.'
  }
  if (file.size > REPORT_ATTACHMENT_MAX_BYTES) {
    return 'يجب ألا يتجاوز حجم كل مرفق 10 ميجابايت.'
  }
  if (!MIME_EXTENSIONS.has(file.type)) {
    return 'نوع الملف غير مدعوم. الأنواع المسموحة: JPG وPNG وWebP وPDF.'
  }
  return null
}

export function createReportObjectPath(projectId, reportId, file, objectId = globalThis.crypto?.randomUUID?.()) {
  if (!UUID_PATTERN.test(projectId) || !UUID_PATTERN.test(reportId)) {
    throw new Error('معرّف المشروع أو التقرير غير صالح.')
  }
  const validationError = validateReportAttachment(file)
  if (validationError) throw new Error(validationError)
  if (!UUID_PATTERN.test(objectId || '')) {
    throw new Error('تعذر إنشاء معرّف آمن للمرفق.')
  }
  return `projects/${projectId}/${reportId}-${objectId}.${MIME_EXTENSIONS.get(file.type)}`
}

export async function uploadReportAttachments(storage, projectId, reportId, files) {
  const invalid = files.map(file => ({ file, error: validateReportAttachment(file) })).find(item => item.error)
  if (invalid) throw new Error(`${invalid.file.name}: ${invalid.error}`)

  const references = []
  const failures = []
  for (const file of files) {
    try {
      const path = createReportObjectPath(projectId, reportId, file)
      const { error } = await storage.from(REPORT_ATTACHMENT_BUCKET).upload(path, file, {
        upsert: false,
        contentType: file.type
      })
      if (error) {
        failures.push(`${file.name}: ${error.message || 'تعذر الرفع'}`)
        continue
      }
      references.push(createPrivateStorageReference(REPORT_ATTACHMENT_BUCKET, path))
    } catch (error) {
      failures.push(`${file.name}: ${error.message || 'تعذر الرفع'}`)
    }
  }
  return { references, failures }
}

export function createPrivateStorageReference(bucket, objectPath) {
  if (!SUPPORTED_BUCKETS.has(bucket) || !isSafeObjectPath(objectPath)) {
    throw new Error('مرجع التخزين الخاص غير صالح.')
  }
  return `${PRIVATE_STORAGE_REFERENCE_PREFIX}${bucket}/${objectPath}`
}

export function parsePrivateStorageReference(reference) {
  if (typeof reference !== 'string' || !reference.startsWith(PRIVATE_STORAGE_REFERENCE_PREFIX)) {
    return null
  }
  const [bucket, ...pathParts] = reference.slice(PRIVATE_STORAGE_REFERENCE_PREFIX.length).split('/')
  const objectPath = pathParts.join('/')
  if (!SUPPORTED_BUCKETS.has(bucket) || !isSafeObjectPath(objectPath)) return null
  return { bucket, path: objectPath }
}

function isSafeObjectPath(objectPath) {
  if (typeof objectPath !== 'string' || !objectPath || objectPath.startsWith('/')) return false
  return objectPath.split('/').every(part => part && part !== '.' && part !== '..' && !part.includes('\\'))
}
