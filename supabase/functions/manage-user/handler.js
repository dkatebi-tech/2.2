const allowedHeaders = 'authorization, x-client-info, apikey, content-type'
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': allowedHeaders,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const userIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const roles = new Set(['admin', 'manager', 'engineer', 'viewer'])
const mutationActions = new Set(['update', 'deactivate', 'reactivate', 'delete'])

function respond(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function fail(code, error, status) {
  return respond({ ok: false, code, error }, status)
}

async function loadUsers(admin) {
  const [profilesResult, membersResult, auditResult, authResult] = await Promise.all([
    admin.from('profiles')
      .select('id,full_name,role,active,created_at')
      .order('full_name')
      .range(0, 999),
    admin.from('project_members')
      .select('project_id,user_id')
      .range(0, 4999),
    admin.from('user_management_audit')
      .select('id,actor_id,subject_user_id,action,before_state,after_state,created_at')
      .order('created_at', { ascending: false })
      .limit(100),
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
  ])
  for (const result of [profilesResult, membersResult, auditResult, authResult]) {
    if (result.error) {
      console.error('Could not load employee management data', { code: result.error.code })
      return { error: fail('USER_LIST_FAILED', 'Could not load employee management data.', 500) }
    }
  }
  if (
    profilesResult.data.length >= 1000
    || membersResult.data.length >= 5000
    || authResult.data.users.length >= 1000
  ) {
    return {
      error: fail(
        'USER_LIST_LIMIT',
        'Employee list exceeds the supported page size; contact an administrator.',
        500,
      ),
    }
  }

  const emailById = new Map(authResult.data.users.map(account => [account.id, account.email || '']))
  const projectIdsByUser = new Map()
  for (const membership of membersResult.data) {
    const projectIds = projectIdsByUser.get(membership.user_id) || []
    projectIds.push(membership.project_id)
    projectIdsByUser.set(membership.user_id, projectIds)
  }
  const users = profilesResult.data.map(profile => ({
    ...profile,
    email: emailById.get(profile.id) || '',
    projectIds: projectIdsByUser.get(profile.id) || [],
  }))
  return { data: { users, audit: auditResult.data } }
}

function validateMutation(body) {
  if (!mutationActions.has(body.action)) {
    return { error: { code: 'INVALID_ACTION', message: 'Unsupported user management action.' } }
  }
  if (typeof body.userId !== 'string' || !userIdPattern.test(body.userId)) {
    return { error: { code: 'INVALID_USER', message: 'A valid user ID is required.' } }
  }
  if (body.action === 'update') {
    if (typeof body.fullName !== 'string' || body.fullName.trim().length < 1 || body.fullName.trim().length > 120) {
      return { error: { code: 'INVALID_NAME', message: 'Name must contain 1 to 120 characters.' } }
    }
    if (typeof body.role !== 'string' || !roles.has(body.role)) {
      return { error: { code: 'INVALID_ROLE', message: 'The selected role is not allowed.' } }
    }
    if (
      !Array.isArray(body.projectIds)
      || body.projectIds.some(projectId => typeof projectId !== 'string' || !userIdPattern.test(projectId))
    ) {
      return { error: { code: 'INVALID_PROJECTS', message: 'Project assignments are invalid.' } }
    }
  }
  if (body.action === 'delete' && body.confirmed !== true) {
    return { error: { code: 'CONFIRMATION_REQUIRED', message: 'Explicit confirmation is required to delete a user.' } }
  }
  return { value: body }
}

function mapDatabaseError(error) {
  const message = String(error?.message || '')
  if (error?.code === '42501') {
    return fail('FORBIDDEN', 'Only an active administrator can manage users.', 403)
  }
  if (error?.code === 'P0002') {
    if (message.includes('projects')) {
      return fail('PROJECT_NOT_FOUND', 'One or more selected projects were not found.', 404)
    }
    return fail('USER_NOT_FOUND', 'The selected user was not found.', 404)
  }
  if (message.includes('LAST_ACTIVE_ADMIN')) {
    return fail('LAST_ACTIVE_ADMIN', 'The last active administrator cannot be changed or deleted.', 409)
  }
  if (message.includes('USER_HAS_HISTORY')) {
    return fail('USER_HAS_HISTORY', 'This user has historical records and must be deactivated instead of deleted.', 409)
  }
  if (message.includes('Explicit delete confirmation')) {
    return fail('CONFIRMATION_REQUIRED', 'Explicit confirmation is required to delete a user.', 400)
  }
  if (error?.code === '23503') {
    return fail('USER_HAS_HISTORY', 'This user has related records and must be deactivated instead of deleted.', 409)
  }
  if (error?.code === '22023') {
    return fail('INVALID_USER_DATA', 'The supplied user information is invalid.', 400)
  }
  console.error('User management database operation failed', { code: error?.code })
  return fail('USER_MANAGEMENT_FAILED', 'Could not complete user management operation.', 500)
}

export function createManageUserHandler({ createClient, getEnv }) {
  return async function handleManageUser(req) {
    if (req.method === 'OPTIONS') {
      return new Response('ok', { headers: corsHeaders })
    }
    if (req.method !== 'POST') {
      return fail('METHOD_NOT_ALLOWED', 'Method not allowed.', 405)
    }

    const url = getEnv('SUPABASE_URL')
    const publishableKey = getEnv('SUPABASE_ANON_KEY')
    const serviceRoleKey = getEnv('SUPABASE_SERVICE_ROLE_KEY')
    if (!url || !publishableKey || !serviceRoleKey) {
      return fail('SERVER_NOT_CONFIGURED', 'Server is not configured.', 500)
    }

    const authHeader = req.headers.get('Authorization') || ''
    if (!authHeader.startsWith('Bearer ') || !authHeader.slice(7).trim()) {
      return fail('UNAUTHORIZED', 'Authentication is required.', 401)
    }

    const caller = createClient(url, publishableKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    })
    const { data: { user }, error: authError } = await caller.auth.getUser()
    if (authError || !user) {
      return fail('UNAUTHORIZED', 'Authentication is required.', 401)
    }

    const admin = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data: profile, error: profileError } = await admin.from('profiles')
      .select('role,active')
      .eq('id', user.id)
      .maybeSingle()
    if (profileError) {
      console.error('Could not verify user management administrator', { code: profileError.code })
      return fail('ADMIN_CHECK_FAILED', 'Could not verify administrator permissions.', 500)
    }
    if (!profile?.active || profile.role !== 'admin') {
      return fail('FORBIDDEN', 'Only an active administrator can manage users.', 403)
    }

    let body
    try {
      body = await req.json()
    } catch {
      return fail('INVALID_JSON', 'Request body must be valid JSON.', 400)
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return fail('INVALID_JSON', 'Request body must be a JSON object.', 400)
    }

    if (body.action === 'list') {
      const { data, error } = await loadUsers(admin)
      if (error) return error
      return respond({ ok: true, ...data })
    }

    const validation = validateMutation(body)
    if (validation.error) {
      return fail(validation.error.code, validation.error.message, 400)
    }

    const { data, error } = await admin.rpc('dakpm_manage_user', {
      p_actor_id: user.id,
      p_target_user_id: validation.value.userId,
      p_action: validation.value.action,
      p_payload: validation.value,
    })
    if (error) return mapDatabaseError(error)
    return respond({ ok: true, result: data })
  }
}
