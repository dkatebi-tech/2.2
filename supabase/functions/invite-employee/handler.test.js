import test from 'node:test'
import assert from 'node:assert/strict'
import { createInviteHandler } from './handler.js'

const payload = {
  fullName: 'Test Engineer',
  email: 'engineer@example.test',
  role: 'engineer',
  projectId: null,
}

function createHarness({
  profile = { role: 'admin', active: true },
  inviteResult = { data: { user: { id: 'new-user-id' } }, error: null },
  authUser = { id: 'admin-user-id' },
} = {}) {
  const calls = { invitations: [], profiles: [], clientCount: 0 }
  const admin = {
    auth: {
      admin: {
        inviteUserByEmail: async (...args) => {
          calls.invitations.push(args)
          return inviteResult
        },
        deleteUser: async () => ({ error: null }),
      },
    },
    from(table) {
      const query = {
        select() { return query },
        eq() { return query },
        maybeSingle: async () => ({ data: table === 'profiles' ? profile : null, error: null }),
        insert: async value => {
          calls.profiles.push({ table, value })
          return { error: null }
        },
        delete() { return { eq: async () => ({ error: null }) } },
      }
      return query
    },
  }
  const caller = { auth: { getUser: async () => ({ data: { user: authUser }, error: null }) } }
  const handler = createInviteHandler({
    createClient: (_url, key) => {
      calls.clientCount += 1
      return key === 'service-key' ? admin : caller
    },
    getEnv: name => ({
      SUPABASE_URL: 'https://staging.example.test',
      SUPABASE_ANON_KEY: 'public-key',
      SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    })[name],
  })
  return { handler, calls }
}

function request(body, authorization = 'Bearer valid-token') {
  return new Request('https://staging.example.test/functions/v1/invite-employee', {
    method: 'POST',
    headers: authorization ? { Authorization: authorization } : {},
    body: JSON.stringify(body),
  })
}

test('creates an invitation with the staging redirect', async () => {
  const { handler, calls } = createHarness()
  const response = await handler(request(payload))

  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
  assert.equal(calls.invitations[0][1].redirectTo, 'https://dakpm-2-2-staging.vercel.app/')
  assert.equal(calls.profiles[0].value.email, undefined)
  assert.equal(calls.profiles[0].value.full_name, 'Test Engineer')
})

test('rejects invalid email addresses', async () => {
  const { handler, calls } = createHarness()
  const response = await handler(request({ ...payload, email: 'invalid' }))
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'INVALID_EMAIL')
  assert.equal(calls.invitations.length, 0)
})

test('rejects missing required fields', async () => {
  const { handler, calls } = createHarness()
  const response = await handler(request({ email: payload.email }))
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'REQUIRED_FIELDS')
  assert.equal(calls.invitations.length, 0)
})

test('rejects unauthorized callers before creating clients', async () => {
  const { handler, calls } = createHarness()
  const response = await handler(request(payload, null))
  assert.equal(response.status, 401)
  assert.equal(calls.clientCount, 0)
})

test('rejects inactive or non-admin callers', async () => {
  for (const profile of [
    { role: 'engineer', active: true },
    { role: 'admin', active: false },
  ]) {
    const { handler } = createHarness({ profile })
    const response = await handler(request(payload))
    assert.equal(response.status, 403)
  }
})

test('identifies duplicate invitations', async () => {
  const { handler } = createHarness({
    inviteResult: { data: null, error: { code: 'email_exists', message: 'User already registered' } },
  })
  const response = await handler(request(payload))
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'EMAIL_ALREADY_REGISTERED')
})
