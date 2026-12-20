-- Staging migration 20261219143600; inspect live schema and policies before applying.
do $$
declare
  v_reports regclass := to_regclass('public.reports');
  v_type text;
begin
  if v_reports is null then
    raise exception 'Expected public.reports table was not found';
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'reports'
      and column_name = 'details' and udt_name = 'jsonb'
  ) then
    raise exception 'Expected public.reports.details JSONB column was not found';
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'reports'
    and column_name = 'report_date' and data_type = 'date'
  ) then
    raise exception 'Expected public.reports.report_date DATE column was not found';
  end if;

  for v_type in
    select column_name || ':' || udt_name
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'reports'
      and column_name in ('id', 'project_id', 'created_by', 'status')
  loop
    if v_type in ('id:uuid', 'project_id:uuid', 'created_by:uuid', 'status:text', 'status:varchar') then
      continue;
    end if;
    raise exception 'Unexpected reports column type %, review this migration before applying', v_type;
  end loop;

  if (
    select count(*) from information_schema.columns
    where table_schema = 'public'
      and table_name = 'reports'
      and column_name in ('id', 'project_id', 'created_by', 'status')
  ) <> 4 then
    raise exception 'Expected reports identity, project, creator, and status columns were not all found';
  end if;
end
$$;

create table if not exists public.report_review_history (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports(id) on delete restrict,
  project_id uuid not null references public.projects(id) on delete restrict,
  actor_id uuid not null references auth.users(id),
  action text not null check (action in ('submitted', 'approved', 'rejected', 'reopened')),
  from_status text not null,
  to_status text not null,
  comment text not null default '',
  created_at timestamptz not null default now(),
  constraint report_review_history_transition_check check (
    (action = 'submitted' and from_status = 'draft' and to_status = 'submitted')
    or (action = 'approved' and from_status = 'submitted' and to_status = 'approved')
    or (action = 'rejected' and from_status = 'submitted' and to_status = 'rejected')
    or (action = 'reopened' and from_status = 'rejected' and to_status = 'draft')
  ),
  constraint report_review_history_comment_length_check check (length(comment) <= 4000)
);

create index if not exists report_review_history_report_created_idx
  on public.report_review_history (report_id, created_at);

alter table public.report_review_history enable row level security;
revoke all on public.report_review_history from public, anon, authenticated;
grant select on public.report_review_history to authenticated;

drop policy if exists dakpm_report_review_history_read on public.report_review_history;
create policy dakpm_report_review_history_read
on public.report_review_history for select to authenticated
using (
  public.dakpm_active()
  and (
    coalesce(public.dakpm_is_admin(), false)
    or coalesce(public.dakpm_can_project(project_id), false)
  )
);

alter table public.reports enable row level security;

drop policy if exists dakpm_reports_project_read on public.reports;
create policy dakpm_reports_project_read
on public.reports for select to authenticated
using (
  coalesce(public.dakpm_active(), false)
  and (
    coalesce(public.dakpm_is_admin(), false)
    or coalesce(public.dakpm_can_project(project_id), false)
  )
);

drop policy if exists dakpm_reports_project_scope_guard_select on public.reports;
create policy dakpm_reports_project_scope_guard_select
on public.reports as restrictive for select to public
using (
  coalesce(public.dakpm_active(), false)
  and (
    coalesce(public.dakpm_is_admin(), false)
    or coalesce(public.dakpm_can_project(project_id), false)
  )
);

drop policy if exists dakpm_reports_draft_insert on public.reports;
create policy dakpm_reports_draft_insert
on public.reports for insert to authenticated
with check (
  coalesce(public.dakpm_active(), false)
  and status = 'draft'
  and created_by = auth.uid()
  and (
    coalesce(public.dakpm_is_admin(), false)
    or coalesce(public.dakpm_can_write_project(project_id), false)
  )
);

drop policy if exists dakpm_reports_project_scope_guard_insert on public.reports;
create policy dakpm_reports_project_scope_guard_insert
on public.reports as restrictive for insert to public
with check (
  coalesce(public.dakpm_active(), false)
  and status = 'draft'
  and created_by = auth.uid()
  and (
    coalesce(public.dakpm_is_admin(), false)
    or coalesce(public.dakpm_can_write_project(project_id), false)
  )
);

drop policy if exists dakpm_reports_draft_update on public.reports;
create policy dakpm_reports_draft_update
on public.reports for update to authenticated
using (
  coalesce(public.dakpm_active(), false)
  and (
    coalesce(public.dakpm_is_admin(), false)
    or (
      created_by = auth.uid()
      and coalesce(public.dakpm_can_write_project(project_id), false)
      and status in ('draft', 'rejected')
    )
    or (
      status = 'submitted'
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'manager' and p.active is true
      )
      and coalesce(public.dakpm_can_project(project_id), false)
    )
  )
)
with check (
  coalesce(public.dakpm_active(), false)
  and (
    coalesce(public.dakpm_is_admin(), false)
    or (
      created_by = auth.uid()
      and coalesce(public.dakpm_can_write_project(project_id), false)
      and status in ('draft', 'submitted')
    )
    or (
      status in ('submitted', 'approved', 'rejected')
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'manager' and p.active is true
      )
      and coalesce(public.dakpm_can_project(project_id), false)
    )
  )
);

drop policy if exists dakpm_reports_project_scope_guard_update on public.reports;
create policy dakpm_reports_project_scope_guard_update
on public.reports as restrictive for update to public
using (
  coalesce(public.dakpm_active(), false)
  and (
    coalesce(public.dakpm_is_admin(), false)
    or (
      created_by = auth.uid()
      and coalesce(public.dakpm_can_write_project(project_id), false)
      and status in ('draft', 'rejected')
    )
    or (
      status = 'submitted'
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'manager' and p.active is true
      )
      and coalesce(public.dakpm_can_project(project_id), false)
    )
  )
)
with check (
  coalesce(public.dakpm_active(), false)
  and (
    coalesce(public.dakpm_is_admin(), false)
    or (
      created_by = auth.uid()
      and coalesce(public.dakpm_can_write_project(project_id), false)
      and status in ('draft', 'submitted')
    )
    or (
      status in ('submitted', 'approved', 'rejected')
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'manager' and p.active is true
      )
      and coalesce(public.dakpm_can_project(project_id), false)
    )
  )
);

drop policy if exists dakpm_reports_no_delete_guard on public.reports;
create policy dakpm_reports_no_delete_guard
on public.reports as restrictive for delete to public
using (false);

create or replace function public.dakpm_guard_report_workflow()
returns trigger
language plpgsql
set search_path = pg_catalog, public, auth
as $$
declare
  v_allowed_transition text;
  v_actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if v_actor is null or not coalesce(public.dakpm_active(), false) then
      raise exception 'Active authenticated account required' using errcode = '42501';
    end if;
    if new.status is distinct from 'draft' then
      raise exception 'Reports must be created as drafts' using errcode = '42501';
    end if;
    if new.created_by is distinct from v_actor then
      raise exception 'Report creator must match the authenticated account' using errcode = '42501';
    end if;
    if not coalesce(public.dakpm_is_admin(), false)
      and not coalesce(public.dakpm_can_write_project(new.project_id), false) then
      raise exception 'Project write access required' using errcode = '42501';
    end if;
    return new;
  end if;

  if v_actor is null or not coalesce(public.dakpm_active(), false) then
    raise exception 'Active authenticated account required' using errcode = '42501';
  end if;

  if old.id is distinct from new.id
    or old.project_id is distinct from new.project_id
    or old.created_by is distinct from new.created_by then
    raise exception 'Report identity fields cannot be changed' using errcode = '42501';
  end if;

  if not coalesce(public.dakpm_is_admin(), false)
    and not (
      (
        old.created_by = v_actor
        and coalesce(public.dakpm_can_write_project(old.project_id), false)
        and old.status in ('draft', 'rejected')
      )
      or (
        old.status = 'submitted'
        and exists (
          select 1 from public.profiles p
          where p.id = v_actor and p.role = 'manager' and p.active is true
        )
        and coalesce(public.dakpm_can_project(old.project_id), false)
      )
    ) then
    raise exception 'Report update permission required' using errcode = '42501';
  end if;

  if old.status = 'approved'
    and (old.details is distinct from new.details or old.report_date is distinct from new.report_date
      or old.status is distinct from new.status) then
    raise exception 'Approved reports are immutable' using errcode = '42501';
  end if;

  if old.status is distinct from new.status then
    v_allowed_transition := current_setting('dakpm.report_transition', true);
    if v_allowed_transition is distinct from (old.id::text || ':' || new.status) then
      raise exception 'Report status transitions must use the authorized workflow' using errcode = '42501';
    end if;
    if not (
      (old.status = 'draft' and new.status = 'submitted')
      or (old.status = 'submitted' and new.status in ('approved', 'rejected'))
      or (old.status = 'rejected' and new.status = 'draft')
    ) then
      raise exception 'Invalid report status transition' using errcode = '42501';
    end if;
  end if;

  if old.status is distinct from 'draft'
    and (old.details is distinct from new.details or old.report_date is distinct from new.report_date) then
    raise exception 'Only draft reports can be edited' using errcode = '42501';
  end if;

  return new;
end
$$;

drop trigger if exists dakpm_guard_report_workflow on public.reports;
create trigger dakpm_guard_report_workflow
before insert or update on public.reports
for each row execute function public.dakpm_guard_report_workflow();

create or replace function public.dakpm_submit_report(p_report_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_report public.reports%rowtype;
  v_actor uuid := auth.uid();
begin
  if v_actor is null or not coalesce(public.dakpm_active(), false) then
    raise exception 'Active authenticated account required' using errcode = '42501';
  end if;

  select * into v_report
  from public.reports
  where id = p_report_id
  for update;
  if not found then raise exception 'Report not found' using errcode = 'P0002'; end if;
  if v_report.status is distinct from 'draft' then
    raise exception 'Only drafts can be submitted' using errcode = '42501';
  end if;
  if v_report.created_by is distinct from v_actor and not coalesce(public.dakpm_is_admin(), false) then
    raise exception 'Only the report author can submit it' using errcode = '42501';
  end if;
  if not coalesce(public.dakpm_is_admin(), false)
    and not coalesce(public.dakpm_can_write_project(v_report.project_id), false) then
    raise exception 'Project write access required' using errcode = '42501';
  end if;

  perform set_config('dakpm.report_transition', p_report_id::text || ':submitted', true);
  update public.reports set status = 'submitted' where id = p_report_id;
  insert into public.report_review_history (report_id, project_id, actor_id, action, from_status, to_status)
  values (p_report_id, v_report.project_id, v_actor, 'submitted', 'draft', 'submitted');
end
$$;

create or replace function public.dakpm_review_report(
  p_report_id uuid,
  p_decision text,
  p_comment text default ''
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_report public.reports%rowtype;
  v_actor uuid := auth.uid();
  v_role text;
  v_comment text := btrim(coalesce(p_comment, ''));
  v_next_status text;
begin
  if v_actor is null or not coalesce(public.dakpm_active(), false) then
    raise exception 'Active authenticated account required' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;
  if p_decision = 'reject' and v_comment = '' then
    raise exception 'A rejection comment is required' using errcode = '22023';
  end if;
  if length(v_comment) > 4000 then
    raise exception 'Review comment exceeds 4000 characters' using errcode = '22023';
  end if;

  select role into v_role from public.profiles where id = v_actor;
  if not coalesce(public.dakpm_is_admin(), false) and v_role is distinct from 'manager' then
    raise exception 'Manager permission required' using errcode = '42501';
  end if;

  select * into v_report
  from public.reports
  where id = p_report_id
  for update;
  if not found then raise exception 'Report not found' using errcode = 'P0002'; end if;
  if v_report.created_by is not distinct from v_actor then
    raise exception 'Report authors cannot review their own reports' using errcode = '42501';
  end if;
  if not coalesce(public.dakpm_is_admin(), false)
    and not coalesce(public.dakpm_can_project(v_report.project_id), false) then
    raise exception 'Project membership required' using errcode = '42501';
  end if;
  if v_report.status is distinct from 'submitted' then
    raise exception 'Only submitted reports can be reviewed' using errcode = '42501';
  end if;

  v_next_status := case when p_decision = 'approve' then 'approved' else 'rejected' end;
  perform set_config('dakpm.report_transition', p_report_id::text || ':' || v_next_status, true);
  update public.reports set status = v_next_status where id = p_report_id;
  insert into public.report_review_history (report_id, project_id, actor_id, action, from_status, to_status, comment)
  values (p_report_id, v_report.project_id, v_actor, v_next_status, 'submitted', v_next_status, v_comment);
end
$$;

create or replace function public.dakpm_reopen_rejected_report(p_report_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_report public.reports%rowtype;
  v_actor uuid := auth.uid();
begin
  if v_actor is null or not coalesce(public.dakpm_active(), false) then
    raise exception 'Active authenticated account required' using errcode = '42501';
  end if;

  select * into v_report
  from public.reports
  where id = p_report_id
  for update;
  if not found then raise exception 'Report not found' using errcode = 'P0002'; end if;
  if v_report.status is distinct from 'rejected' then
    raise exception 'Only rejected reports can be reopened' using errcode = '42501';
  end if;
  if v_report.created_by is distinct from v_actor and not coalesce(public.dakpm_is_admin(), false) then
    raise exception 'Only the report author can reopen it' using errcode = '42501';
  end if;
  if not coalesce(public.dakpm_is_admin(), false)
    and not coalesce(public.dakpm_can_write_project(v_report.project_id), false) then
    raise exception 'Project write access required' using errcode = '42501';
  end if;

  perform set_config('dakpm.report_transition', p_report_id::text || ':draft', true);
  update public.reports set status = 'draft' where id = p_report_id;
  insert into public.report_review_history (report_id, project_id, actor_id, action, from_status, to_status)
  values (p_report_id, v_report.project_id, v_actor, 'reopened', 'rejected', 'draft');
end
$$;

revoke all on function public.dakpm_submit_report(uuid) from public, anon;
revoke all on function public.dakpm_review_report(uuid, text, text) from public, anon;
revoke all on function public.dakpm_reopen_rejected_report(uuid) from public, anon;
grant execute on function public.dakpm_submit_report(uuid) to authenticated;
grant execute on function public.dakpm_review_report(uuid, text, text) to authenticated;
grant execute on function public.dakpm_reopen_rejected_report(uuid) to authenticated;
