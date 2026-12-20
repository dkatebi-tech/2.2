import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

const required = [
  'DAKPM_STAGING_SUPABASE_URL',
  'DAKPM_STAGING_SUPABASE_ANON_KEY',
  'DAKPM_STAGING_HOST_ALLOWLIST',
  'DAKPM_STAGING_PROJECT_ID',
  'DAKPM_STAGING_ADMIN_EMAIL',
  'DAKPM_STAGING_ADMIN_PASSWORD',
  'DAKPM_STAGING_MANAGER_EMAIL',
  'DAKPM_STAGING_MANAGER_PASSWORD',
  'DAKPM_STAGING_ENGINEER_EMAIL',
  'DAKPM_STAGING_ENGINEER_PASSWORD',
  'DAKPM_STAGING_OUTSIDER_EMAIL',
  'DAKPM_STAGING_OUTSIDER_PASSWORD'
]

if (process.env.DAKPM_RLS_TEST_ENV !== 'staging'
  || process.env.DAKPM_RLS_TEST_ACK !== 'I_CONFIRM_STAGING_WRITES') {
  throw new Error('Refusing to run: explicitly set the staging target and write acknowledgement.')
}

for (const name of required) {
  if (!process.env[name]) throw new Error(`Missing required environment variable: ${name}`)
}

const projectId = process.env.DAKPM_STAGING_PROJECT_ID
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) {
  throw new Error('DAKPM_STAGING_PROJECT_ID must be a UUID.')
}

const supabaseUrl = new URL(process.env.DAKPM_STAGING_SUPABASE_URL)
if (!['https:', 'http:'].includes(supabaseUrl.protocol)) {
  throw new Error('The staging Supabase URL must use HTTP or HTTPS.')
}
if (supabaseUrl.host.toLowerCase() !== process.env.DAKPM_STAGING_HOST_ALLOWLIST.toLowerCase()) {
  throw new Error('The Supabase URL host does not match the explicitly approved staging host.')
}

async function signIn(prefix, expectedRole) {
  const client = createClient(process.env.DAKPM_STAGING_SUPABASE_URL, process.env.DAKPM_STAGING_SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
  })
  const { data, error } = await client.auth.signInWithPassword({
    email: process.env[`${prefix}_EMAIL`],
    password: process.env[`${prefix}_PASSWORD`]
  })
  if (error || !data?.user || !data?.session) {
    throw new Error(`Could not authenticate the configured ${prefix.toLowerCase()} staging account.`)
  }

  const { data: profile, error: profileError } = await client
    .from('profiles')
    .select('id,role,active')
    .eq('id', data.user.id)
    .single()
  if (profileError || !profile?.active || profile.role !== expectedRole) {
    throw new Error(`The configured ${prefix.toLowerCase()} account must have an active ${expectedRole} profile.`)
  }
  return { client, user: data.user }
}

function logPass(label) {
  console.log(`PASS ${label}`)
}

async function check(label, run) {
  await run()
  logPass(label)
}

function assertDenied(error, data, operation) {
  if (error) {
    assert.ok(
      error.code === '42501' || /row-level security|permission denied|not allowed/i.test(error.message || ''),
      `${operation} failed for a reason other than an authorization denial.`
    )
    return
  }
  assert.equal(data, null, `${operation} unexpectedly returned or changed a row.`)
}

async function readReport(client, reportId) {
  const { data, error } = await client
    .from('reports')
    .select('id,status,details')
    .eq('id', reportId)
    .maybeSingle()
  if (error) throw error
  return data
}

async function createDraft(client, userId, work, runId) {
  const { data, error } = await client
    .from('reports')
    .insert({
      project_id: projectId,
      report_date: new Date().toISOString().slice(0, 10),
      status: 'draft',
      created_by: userId,
      details: { work, workers: 1, hours: 8, integrationTestRun: runId }
    })
    .select('id,status,details')
    .single()
  if (error) throw error
  assert.ok(data?.id, 'Draft creation did not return a report ID.')
  return data
}

const runId = randomUUID()
const admin = await signIn('DAKPM_STAGING_ADMIN', 'admin')
const manager = await signIn('DAKPM_STAGING_MANAGER', 'manager')
const engineer = await signIn('DAKPM_STAGING_ENGINEER', 'engineer')
const outsider = await signIn('DAKPM_STAGING_OUTSIDER', 'viewer')

const approvedDraft = await createDraft(engineer.client, engineer.user.id, `RLS integration ${runId} approval`, runId)
const rejectedDraft = await createDraft(engineer.client, engineer.user.id, `RLS integration ${runId} rejection`, runId)
logPass('Engineer draft creation')

await check('Admin can read a staging report', async () => {
  const report = await readReport(admin.client, approvedDraft.id)
  assert.ok(report, 'Admin could not read the staging report.')
})

await check('Manager can read a report in the assigned project', async () => {
  const report = await readReport(manager.client, approvedDraft.id)
  assert.ok(report, 'Manager could not read the staging report.')
})

await check('Engineer can read own draft', async () => {
  const report = await readReport(engineer.client, approvedDraft.id)
  assert.equal(report?.status, 'draft')
})

await check('Engineer can edit own draft', async () => {
  const { data, error } = await engineer.client
    .from('reports')
    .update({ details: { ...approvedDraft.details, work: `Edited ${runId}` } })
    .eq('id', approvedDraft.id)
    .eq('status', 'draft')
    .select('id,details')
    .single()
  if (error) throw error
  assert.equal(data?.details?.work, `Edited ${runId}`)
})

await check('Unauthorized account cannot read another project report', async () => {
  assert.equal(await readReport(outsider.client, approvedDraft.id), null)
})

await check('Unauthorized account cannot create a draft in another project', async () => {
  const { data, error } = await outsider.client
    .from('reports')
    .insert({
      project_id: projectId,
      report_date: new Date().toISOString().slice(0, 10),
      status: 'draft',
      created_by: outsider.user.id,
      details: { work: `Unauthorized staging insert ${runId}`, integrationTestRun: runId }
    })
    .select('id')
    .maybeSingle()
  assertDenied(error, data, 'Creating a report in an unauthorized project')
})

await check('Unauthorized account cannot edit another project draft', async () => {
  const { data, error } = await outsider.client
    .from('reports')
    .update({ details: { work: `Unauthorized staging edit ${runId}` } })
    .eq('id', approvedDraft.id)
    .eq('status', 'draft')
    .select('id')
    .maybeSingle()
  assertDenied(error, data, 'Editing a report in an unauthorized project')
})

await check('Engineer can submit own draft through the secured RPC', async () => {
  const { error } = await engineer.client.rpc('dakpm_submit_report', { p_report_id: approvedDraft.id })
  if (error) throw error
  assert.equal((await readReport(engineer.client, approvedDraft.id))?.status, 'submitted')
})

await check('Manager can approve a submitted report through the secured RPC', async () => {
  const { error } = await manager.client.rpc('dakpm_review_report', {
    p_report_id: approvedDraft.id,
    p_decision: 'approve',
    p_comment: ''
  })
  if (error) throw error
  assert.equal((await readReport(manager.client, approvedDraft.id))?.status, 'approved')
})

await check('Approved report content is immutable', async () => {
  const { data, error } = await engineer.client
    .from('reports')
    .update({ details: { ...approvedDraft.details, work: 'unauthorized approved edit' } })
    .eq('id', approvedDraft.id)
    .select('id')
    .maybeSingle()
  assertDenied(error, data, 'Editing an approved report')
})

await check('Manager can reject a submitted report with a reason', async () => {
  const submitted = await engineer.client.rpc('dakpm_submit_report', { p_report_id: rejectedDraft.id })
  if (submitted.error) throw submitted.error
  const { error } = await manager.client.rpc('dakpm_review_report', {
    p_report_id: rejectedDraft.id,
    p_decision: 'reject',
    p_comment: `Staging rejection test ${runId}`
  })
  if (error) throw error
  assert.equal((await readReport(engineer.client, rejectedDraft.id))?.status, 'rejected')
})

const attachmentPath = `projects/${projectId}/${approvedDraft.id}-${randomUUID()}.png`
const imageBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

await check('Engineer can upload an attachment for the assigned project', async () => {
  const { error } = await engineer.client.storage
    .from('report-attachments')
    .upload(attachmentPath, imageBytes, { contentType: 'image/png', upsert: false })
  if (error) throw error
})

await check('Manager can download an authorized project attachment', async () => {
  const { data, error } = await manager.client.storage.from('report-attachments').download(attachmentPath)
  if (error) throw error
  assert.ok(data, 'Authorized download returned no object.')
})

await check('Unauthorized account cannot download or upload project attachments', async () => {
  const download = await outsider.client.storage.from('report-attachments').download(attachmentPath)
  assertDenied(download.error, download.data, 'Downloading an unauthorized attachment')

  const unauthorizedPath = `projects/${projectId}/${rejectedDraft.id}-${randomUUID()}.png`
  const upload = await outsider.client.storage
    .from('report-attachments')
    .upload(unauthorizedPath, imageBytes, { contentType: 'image/png', upsert: false })
  assertDenied(upload.error, upload.data, 'Uploading to an unauthorized project')
})

console.log(`Completed staging RLS checks. Test run ID: ${runId}`)
