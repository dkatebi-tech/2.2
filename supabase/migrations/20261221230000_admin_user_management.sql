do $$
begin
  if to_regclass('public.profiles') is null
    or to_regclass('public.project_members') is null
    or to_regclass('public.projects') is null
    or to_regclass('public.reports') is null then
    raise exception 'User management migration requires profiles, project_members, projects, and reports';
  end if;
end
$$;

create table if not exists public.user_management_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  subject_user_id uuid not null,
  action text not null check (action in ('invited', 'updated', 'deactivated', 'reactivated', 'deleted')),
  before_state jsonb not null,
  after_state jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists user_management_audit_subject_created_idx
  on public.user_management_audit (subject_user_id, created_at desc);

alter table public.user_management_audit enable row level security;
revoke all on public.user_management_audit from public, anon, authenticated;
grant select on public.user_management_audit to authenticated;
grant all on public.user_management_audit to service_role;

drop policy if exists user_management_audit_admin_read on public.user_management_audit;
create policy user_management_audit_admin_read
on public.user_management_audit for select to authenticated
using (
  coalesce(public.dakpm_active(), false)
  and coalesce(public.dakpm_is_admin(), false)
);

revoke insert, update, delete on public.profiles, public.project_members from authenticated;

drop policy if exists profile_mutation_service_only_insert on public.profiles;
create policy profile_mutation_service_only_insert
on public.profiles as restrictive for insert to authenticated
with check (false);

drop policy if exists profile_mutation_service_only_update on public.profiles;
create policy profile_mutation_service_only_update
on public.profiles as restrictive for update to authenticated
using (false)
with check (false);

drop policy if exists profile_mutation_service_only_delete on public.profiles;
create policy profile_mutation_service_only_delete
on public.profiles as restrictive for delete to authenticated
using (false);

drop policy if exists member_mutation_service_only_insert on public.project_members;
create policy member_mutation_service_only_insert
on public.project_members as restrictive for insert to authenticated
with check (false);

drop policy if exists member_mutation_service_only_update on public.project_members;
create policy member_mutation_service_only_update
on public.project_members as restrictive for update to authenticated
using (false)
with check (false);

drop policy if exists member_mutation_service_only_delete on public.project_members;
create policy member_mutation_service_only_delete
on public.project_members as restrictive for delete to authenticated
using (false);

create or replace function public.dakpm_manage_user(
  p_actor_id uuid,
  p_target_user_id uuid,
  p_action text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_target public.profiles%rowtype;
  v_full_name text;
  v_role text;
  v_project_ids uuid[] := array[]::uuid[];
  v_old_project_ids uuid[] := array[]::uuid[];
  v_before jsonb;
  v_after jsonb;
  v_admin_count integer;
  v_has_history boolean := false;
begin
  if p_actor_id is null
    or p_target_user_id is null
    or p_action is null
    or p_action not in ('update', 'deactivate', 'reactivate', 'delete')
    or jsonb_typeof(coalesce(p_payload, '{}'::jsonb)) <> 'object' then
    raise exception 'Invalid user management request' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(743901726381::bigint);

  if p_actor_id is null
    or not exists (
      select 1
      from public.profiles actor
      where actor.id = p_actor_id
        and actor.active
        and actor.role = 'admin'
    ) then
    raise exception 'Active administrator required' using errcode = '42501';
  end if;

  select *
  into v_target
  from public.profiles
  where id = p_target_user_id
  for update;
  if not found then
    raise exception 'User profile not found' using errcode = 'P0002';
  end if;

  if p_target_user_id = p_actor_id and p_action in ('deactivate', 'delete') then
    raise exception 'Self-deactivation and self-deletion are not allowed' using errcode = '42501';
  end if;

  select coalesce(array_agg(project_id order by project_id), array[]::uuid[])
  into v_old_project_ids
  from public.project_members
  where user_id = p_target_user_id;

  v_before := jsonb_build_object(
    'full_name', v_target.full_name,
    'role', v_target.role,
    'active', v_target.active,
    'project_ids', to_jsonb(v_old_project_ids)
  );

  if p_action = 'update' then
    v_full_name := nullif(btrim(p_payload ->> 'fullName'), '');
    v_role := p_payload ->> 'role';
    if v_full_name is null or length(v_full_name) > 120 then
      raise exception 'Full name must be between 1 and 120 characters' using errcode = '22023';
    end if;
    if v_role is null or v_role not in ('admin', 'manager', 'engineer', 'viewer') then
      raise exception 'Unsupported user role' using errcode = '22023';
    end if;
    if jsonb_typeof(p_payload -> 'projectIds') is distinct from 'array' then
      raise exception 'Project assignments must be an array' using errcode = '22023';
    end if;

    select coalesce(array_agg(distinct value::uuid), array[]::uuid[])
    into v_project_ids
    from jsonb_array_elements_text(p_payload -> 'projectIds') as requested(value);

    if exists (
      select 1
      from unnest(v_project_ids) requested(project_id)
      left join public.projects project on project.id = requested.project_id
      where project.id is null
    ) then
      raise exception 'One or more projects do not exist' using errcode = 'P0002';
    end if;

    if v_target.active
      and v_target.role = 'admin'
      and v_role <> 'admin' then
      select count(*) into v_admin_count
      from public.profiles
      where active and role = 'admin';
      if v_admin_count <= 1 then
        raise exception 'LAST_ACTIVE_ADMIN' using errcode = 'P0001';
      end if;
    end if;

    update public.profiles
    set full_name = v_full_name, role = v_role
    where id = p_target_user_id;

    delete from public.project_members
    where user_id = p_target_user_id
      and not (project_id = any(v_project_ids));

    insert into public.project_members (project_id, user_id)
    select requested.project_id, p_target_user_id
    from unnest(v_project_ids) requested(project_id)
    on conflict (project_id, user_id) do nothing;

    v_after := jsonb_build_object(
      'full_name', v_full_name,
      'role', v_role,
      'active', v_target.active,
      'project_ids', to_jsonb(v_project_ids)
    );
    insert into public.user_management_audit (
      actor_id, subject_user_id, action, before_state, after_state
    ) values (
      p_actor_id, p_target_user_id, 'updated', v_before, v_after
    );
  elsif p_action = 'deactivate' or p_action = 'reactivate' then
    if p_action = 'deactivate'
      and v_target.active
      and v_target.role = 'admin' then
      select count(*) into v_admin_count
      from public.profiles
      where active and role = 'admin';
      if v_admin_count <= 1 then
        raise exception 'LAST_ACTIVE_ADMIN' using errcode = 'P0001';
      end if;
    end if;

    update public.profiles
    set active = (p_action = 'reactivate')
    where id = p_target_user_id;

    v_after := jsonb_build_object(
      'full_name', v_target.full_name,
      'role', v_target.role,
      'active', (p_action = 'reactivate'),
      'project_ids', to_jsonb(v_old_project_ids)
    );
    insert into public.user_management_audit (
      actor_id, subject_user_id, action, before_state, after_state
    ) values (
      p_actor_id, p_target_user_id, p_action || 'd', v_before, v_after
    );
  else
    if p_payload -> 'confirmed' is distinct from 'true'::jsonb then
      raise exception 'Explicit delete confirmation required' using errcode = '22023';
    end if;

    if v_target.active and v_target.role = 'admin' then
      select count(*) into v_admin_count
      from public.profiles
      where active and role = 'admin';
      if v_admin_count <= 1 then
        raise exception 'LAST_ACTIVE_ADMIN' using errcode = 'P0001';
      end if;
    end if;

    if exists (
      select 1 from public.reports where created_by = p_target_user_id
    ) then
      raise exception 'USER_HAS_HISTORY' using errcode = 'P0001';
    end if;

    if to_regclass('public.report_review_history') is not null then
      execute
        'select exists (select 1 from public.report_review_history where actor_id = $1)'
        into v_has_history
        using p_target_user_id;
      if v_has_history then
        raise exception 'USER_HAS_HISTORY' using errcode = 'P0001';
      end if;
    end if;

    insert into public.user_management_audit (
      actor_id, subject_user_id, action, before_state, after_state
    ) values (
      p_actor_id,
      p_target_user_id,
      'deleted',
      v_before,
      jsonb_build_object('deleted', true)
    );

    delete from auth.users where id = p_target_user_id;
    if not found then
      raise exception 'Auth user not found' using errcode = 'P0002';
    end if;
    v_after := jsonb_build_object('deleted', true);
  end if;

  return jsonb_build_object(
    'userId', p_target_user_id,
    'action', p_action,
    'state', v_after
  );
end
$$;

revoke all on function public.dakpm_manage_user(uuid, uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.dakpm_manage_user(uuid, uuid, text, jsonb)
  to service_role;
