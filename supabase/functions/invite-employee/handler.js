const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const stagingRedirect = 'https://dakpm-2-2-staging.vercel.app/'
const allowedRoles = new Set(['manager', 'engineer', 'viewer'])

function respond(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  })
}

function fail(code, error, status) {
  return respond({ ok: false, code, error }, status)
}

function validate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: { code: 'INVALID_FIELDS', message: 'A JSON object is required.' } }
  }
  const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : ''
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const role = body.role
  const projectId = body.projectId === '' || body.projectId === undefined ? null : body.projectId
  if (!fullName || !email || !role) {
    return { error: { code: 'REQUIRED_FIELDS', message: 'Name, email, and role are required.' } }
  }
  if (fullName.length < 2 || fullName.length > 120) {
    return { error: { code: 'INVALID_FIELDS', message: 'Name must be between 2 and 120 characters.' } }
  }
  if (email.length > 180 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: { code: 'INVALID_EMAIL', message: 'Enter a valid email address.' } }
  }
  if (typeof role !== 'string' || !allowedRoles.has(role)) {
    return { error: { code: 'INVALID_ROLE', message: 'The selected role is not allowed.' } }
  }
  if (projectId !== null && (
    typeof projectId !== 'string' || !/^[0-9a-f-]{36}$/i.test(projectId)
  )) {
    return { error: { code: 'INVALID_PROJECT', message: 'The selected project is invalid.' } }
  }
  return { value: { fullName, email, role, projectId } }
}

function duplicateEmail(error) {
  const code = String(error?.code || '').toLowerCase()
  return ['email_exists', 'user_already_exists', 'email_already_registered'].includes(code)
    || /already (registered|exists)/i.test(String(error?.message || ''))
}

export function createInviteHandler({ createClient, getEnv }) {
  return async function handleInvite(req) {
    if (req.method === 'OPTIONS') return new Response('ok', { headers })
    if (req.method !== 'POST') return fail('METHOD_NOT_ALLOWED', 'Method not allowed.', 405)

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
    if (authError || !user) return fail('UNAUTHORIZED', 'Authentication is required.', 401)

    const admin = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data: profile, error: profileError } = await admin.from('profiles')
      .select('role,active')
      .eq('id', user.id)
      .maybeSingle()
    if (profileError) {
      console.error('Could not verify invitation administrator', { code: profileError.code })
      return fail('ADMIN_CHECK_FAILED', 'Could not verify administrator permissions.', 500)
    }
    if (!profile?.active || profile.role !== 'admin') {
      return fail('FORBIDDEN', 'Only an active administrator can invite employees.', 403)
    }

    let body
    try {
      body = await req.json()
    } catch {
      return fail('INVALID_JSON', 'Request body must be valid JSON.', 400)
    }
    const validation = validate(body)
    if (validation.error) return fail(validation.error.code, validation.error.message, 400)
    const { fullName, email, role, projectId } = validation.value

    if (projectId) {
      const { data: project, error: projectError } = await admin.from('projects')
        .select('id')
        .eq('id', projectId)
        .maybeSingle()
      if (projectError) {
        console.error('Could not verify invitation project', { code: projectError.code })
        return fail('PROJECT_LOOKUP_FAILED', 'Could not verify the selected project.', 500)
      }
      if (!project) return fail('PROJECT_NOT_FOUND', 'The selected project was not found.', 400)
    }

    const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(
      email,
      { redirectTo: stagingRedirect },
    )
    if (inviteError) {
      if (duplicateEmail(inviteError)) {
        return fail(
          'EMAIL_ALREADY_REGISTERED',
          'An account with this email already exists. Use another email or contact an administrator.',
          409,
        )
      }
      const code = String(inviteError.code || '').toLowerCase()
      if (['email_address_invalid', 'invalid_email'].includes(code)) {
        return fail('INVALID_EMAIL', 'Enter a valid email address.', 400)
      }
      if (code === 'over_email_send_rate_limit') {
        return fail('INVITATION_RATE_LIMITED', 'Too many invitation emails were requested.', 429)
      }
      console.error('Supabase Auth could not send employee invitation', {
        code: inviteError.code,
        status: inviteError.status,
      })
      return fail(
        'INVITATION_EMAIL_FAILED',
        'Could not send the invitation email. Check Supabase Auth email and SMTP configuration.',
        502,
      )
    }
    if (!invited?.user) {
      console.error('Supabase Auth returned no invited user and no error')
      return fail('INVITATION_EMAIL_FAILED', 'No invited user was returned by Supabase Auth.', 502)
    }

    const userId = invited.user.id
    const { error: profileInsertError } = await admin.from('profiles').insert({
      id: userId,
      full_name: fullName,
      role,
      active: true,
    })
    if (profileInsertError) {
      console.error('Could not create invited employee profile', { code: profileInsertError.code })
      const { error: cleanupError } = await admin.auth.admin.deleteUser(userId)
      if (cleanupError) {
        console.error('Could not roll back invited auth user', { code: cleanupError.code })
      }
      return fail('PROFILE_CREATION_FAILED', 'Could not create the employee profile.', 500)
    }

    if (projectId) {
      const { error: memberError } = await admin.from('project_members')
        .insert({ user_id: userId, project_id: projectId })
      if (memberError) {
        console.error('Could not assign invited employee to project', { code: memberError.code })
        const { error: profileCleanupError } = await admin.from('profiles')
          .delete()
          .eq('id', userId)
        if (profileCleanupError) {
          console.error('Could not roll back invited employee profile', {
            code: profileCleanupError.code,
          })
        }
        const { error: authCleanupError } = await admin.auth.admin.deleteUser(userId)
        if (authCleanupError) {
          console.error('Could not roll back invited auth user', { code: authCleanupError.code })
        }
        return fail('PROJECT_ASSIGNMENT_FAILED', 'Could not assign the employee to the project.', 500)
      }
    }
    const { error: auditError } = await admin.from('user_management_audit').insert({
      actor_id: user.id,
      subject_user_id: userId,
      action: 'invited',
      before_state: {},
      after_state: {
        full_name: fullName,
        role,
        active: true,
        project_ids: projectId ? [projectId] : [],
      },
    })
    if (auditError) {
      console.error('Could not audit employee invitation', { code: auditError.code })
      if (projectId) {
        const { error: membershipCleanupError } = await admin.from('project_members')
          .delete()
          .eq('user_id', userId)
        if (membershipCleanupError) {
          console.error('Could not roll back invited employee project assignment', {
            code: membershipCleanupError.code,
          })
        }
      }
      const { error: profileCleanupError } = await admin.from('profiles')
        .delete()
        .eq('id', userId)
      if (profileCleanupError) {
        console.error('Could not roll back invited employee profile', {
          code: profileCleanupError.code,
        })
      }
      const { error: authCleanupError } = await admin.auth.admin.deleteUser(userId)
      if (authCleanupError) {
        console.error('Could not roll back invited auth user', { code: authCleanupError.code })
      }
      return fail('INVITATION_AUDIT_FAILED', 'Could not record the employee invitation.', 500)
    }
    return respond({ ok: true })
  }
}
