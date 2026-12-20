import test from 'node:test'
import assert from 'node:assert/strict'
import {
  REPORT_ATTACHMENT_BUCKET,
  REPORT_ATTACHMENT_MAX_BYTES,
  createPrivateStorageReference,
  createReportObjectPath,
  parsePrivateStorageReference,
  uploadReportAttachments,
  validateReportAttachment
} from './reportStorage.js'

const projectId = 'c4b8aa3b-889e-4d33-8c61-d4345015bb35'
const reportId = 'dbbe9fb4-38c6-40a2-a3d2-a5402747baf7'

test('validates allowed MIME types and the 10 MB bucket limit', () => {
  assert.equal(validateReportAttachment({ size: REPORT_ATTACHMENT_MAX_BYTES, type: 'image/png' }), null)
  assert.match(validateReportAttachment({ size: REPORT_ATTACHMENT_MAX_BYTES + 1, type: 'image/png' }), /10/)
  assert.match(validateReportAttachment({ size: 12, type: 'application/octet-stream' }), /غير مدعوم/)
})

test('creates a project-scoped path and round-trips private references', () => {
  const objectId = '65dd2156-9d49-47a4-b47d-9e0db5ea8f5e'
  const path = createReportObjectPath(projectId, reportId, { size: 1, type: 'image/jpeg' }, objectId)
  assert.equal(path, `projects/${projectId}/${reportId}-${objectId}.jpg`)
  const reference = createPrivateStorageReference(REPORT_ATTACHMENT_BUCKET, path)
  assert.deepEqual(parsePrivateStorageReference(reference), { bucket: REPORT_ATTACHMENT_BUCKET, path })
})

test('rejects invalid IDs, unsupported buckets, and traversal references', () => {
  assert.throws(() => createReportObjectPath('../project', reportId, { size: 1, type: 'image/png' }))
  assert.equal(parsePrivateStorageReference('dakpm-storage://public-bucket/file.pdf'), null)
  assert.equal(parsePrivateStorageReference('dakpm-storage://report-attachments/projects/../file.pdf'), null)
})

test('keeps successful references and reports individual upload failures', async () => {
  const file = { name: 'site.png', size: 1, type: 'image/png' }
  const failedFile = { name: 'plan.pdf', size: 1, type: 'application/pdf' }
  const uploads = []
  const storage = {
    from(bucket) {
      assert.equal(bucket, REPORT_ATTACHMENT_BUCKET)
      return {
        async upload(path, currentFile, options) {
          uploads.push({ path, currentFile, options })
          return currentFile === failedFile ? { error: new Error('network unavailable') } : { error: null }
        }
      }
    }
  }

  const result = await uploadReportAttachments(storage, projectId, reportId, [file, failedFile])
  assert.equal(uploads.length, 2)
  assert.deepEqual(result.failures, ['plan.pdf: network unavailable'])
  assert.equal(result.references.length, 1)
  assert.deepEqual(parsePrivateStorageReference(result.references[0]), {
    bucket: REPORT_ATTACHMENT_BUCKET,
    path: uploads[0].path
  })
  assert.deepEqual(uploads[0].options, { upsert: false, contentType: 'image/png' })
})

test('rejects invalid files before calling Storage', async () => {
  let uploadCount = 0
  const storage = { from: () => ({ upload: async () => { uploadCount++ } }) }
  await assert.rejects(
    uploadReportAttachments(storage, projectId, reportId, [{ name: 'bad.exe', size: 1, type: 'application/octet-stream' }]),
    /bad\.exe/
  )
  assert.equal(uploadCount, 0)
})
