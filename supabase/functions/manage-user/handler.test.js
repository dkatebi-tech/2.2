import test from 'node:test'
import assert from 'node:assert/strict'
import { createManageUserHandler } from './handler.js'

const userId = 'c174ee21-39fc-4a63-92b7-86e51a6ba4de'

function createHarness({
  profile = { role: 'admin', active: true },
  rpcResult = { data: { ok: true }, error: null },
  authUser = { id: 'bca7ca06-c9c9-40e1-bcac-c2d8be7c48da' },
} = {}) {
  const calls = { clientCount: 0, rpc: [] }
  const admin = {
    auth: {
      admin: {
        listUsers: async () => ({ data: { users: [{ id: userId, email: 'person@example.test' }] }, error: null }),
      },
    },
    from(table) {
      const query = {
        select() { return query },
        order() { return query },
        range() { return query },
        limit() { return query },
        eq() { return query },
        maybeSingle: async () => ({ data: profile, error: null }),
        then(resolve, reject) {
          const data = table === 'profiles'
            ? [{ id: userId, full_name: 'Test Person', role: 'engineer', active: true }]
            : table === 'project_members'
              ? [{ project_id: 'cf83b8e4-8e02-4af4-9c2a-46e1adfd4cb5', user_id: userId }]
              : []
          return Promise.resolve({ data, error: null }).then(resolve, reject)
        },
      }
      return query
    },
    rpc: async (...args) => {
      calls.rpc.push(args)
      return rpcResult
    },
  }
  const caller = { auth: { getUser: async () => ({ data: { user: authUser }, error: null }) } }
  const handler = createManageUserHandler({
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
  return new Request('https://staging.example.test/functions/v1/manage-user', {
    method: 'POST',
    headers: authorization ? { Authorization: authorization } : {},
    body: JSON.stringify(body),
  })
}

test('requires authentication before user management', async () => {
  const { handler, calls } = createHarness()
  const response = await handler(request({ action: 'list' }, null))

  assert.equal(response.status, 401)
  assert.equal(calls.clientCount, 0)
})

test('denies non-admin users', async () => {
  const { handler, calls } = createHarness({ profile: { role: 'manager', active: true } })
  const response = await handler(request({ action: 'list' }))

  assert.equal(response.status, 403)
  assert.equal(calls.rpc.length, 0)
})

test('lists users and project assignments only after admin authorization', async () => {
  const { handler } = createHarness()
  const response = await handler(request({ action: 'list' }))
  const body = await response.json()

  assert.equal(response.status, 200)
  assert.equal(body.users[0].email, 'person@example.test')
  assert.deepEqual(body.users[0].projectIds, ['cf83b8e4-8e02-4af4-9c2a-46e1adfd4cb5'])
})

test('forwards a validated update using the verified caller identity', async () => {
  const { handler, calls } = createHarness()
  const response = await handler(request({
    action: 'update',
    userId,
    fullName: 'Updated Person',
    role: 'manager',
    projectIds: [],
  }))

  assert.equal(response.status, 200)
  assert.equal(calls.rpc[0][1].p_actor_id, 'bca7ca06-c9c9-40e1-bcac-c2d8be7c48da')
  assert.equal(calls.rpc[0][1].p_action, 'update')
})

test('rejects user deletion without explicit confirmation', async () => {
  const { handler, calls } = createHarness()
  const response = await handler(request({ action: 'delete', userId }))

  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'CONFIRMATION_REQUIRED')
  assert.equal(calls.rpc.length, 0)
})
