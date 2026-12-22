do $$
begin
  if to_regclass('public.reports') is null
    or to_regclass('public.profiles') is null
    or to_regclass('public.report_review_history') is null
    or to_regprocedure('public.dakpm_active()') is null
    or to_regprocedure('public.dakpm_is_admin()') is null
    or to_regprocedure('public.dakpm_can_project(uuid)') is null then
    raise exception 'Additional-work approval requires report workflow and DAKPM authorization helpers';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'reports'
      and column_name = 'details' and udt_name = 'jsonb'
  ) then
    raise exception 'Additional-work approval requires public.reports.details JSONB';
  end if;
end
$$;

create table if not exists public.report_additional_work (
  report_id uuid not null references public.reports(id) on delete restrict,
  project_id uuid not null references public.projects(id) on delete restrict,
  report_entry_index integer not null check (report_entry_index > 0),
  entry_snapshot jsonb not null check (jsonb_typeof(entry_snapshot) = 'object'),
  review_status text not null default 'pending'
    check (review_status in ('pending', 'reviewed', 'rejected')),
  contract_status text not null default 'not_approved'
    check (contract_status in ('not_approved', 'approved', 'rejected')),
  manager_comment text not null default '' check (length(manager_comment) <= 4000),
  management_comment text not null default '' check (length(management_comment) <= 4000),
  manager_actor_id uuid,
  management_actor_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (report_id, report_entry_index)
);

create index if not exists report_additional_work_project_created_idx
  on public.report_additional_work (project_id, created_at desc);

alter table public.report_additional_work enable row level security;
revoke all on public.report_additional_work from public, anon, authenticated;
grant select on public.report_additional_work to authenticated;

drop policy if exists report_additional_work_project_read on public.report_additional_work;
create policy report_additional_work_project_read
on public.report_additional_work for select to authenticated
using (
  coalesce(public.dakpm_active(), false)
  and (
    coalesce(public.dakpm_is_admin(), false)
    or coalesce(public.dakpm_can_project(project_id), false)
  )
);

create table if not exists public.report_additional_work_audit (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null,
  project_id uuid not null,
  report_entry_index integer not null,
  actor_id uuid not null,
  action text not null check (action in ('manager_reviewed', 'manager_rejected', 'contract_approved', 'contract_rejected')),
  before_state jsonb not null,
  after_state jsonb not null,
  comment text not null default '' check (length(comment) <= 4000),
  created_at timestamptz not null default now()
);

create index if not exists report_additional_work_audit_project_created_idx
  on public.report_additional_work_audit (project_id, created_at desc);

alter table public.report_additional_work_audit enable row level security;
revoke all on public.report_additional_work_audit from public, anon, authenticated;
grant select on public.report_additional_work_audit to authenticated;

drop policy if exists report_additional_work_audit_project_read on public.report_additional_work_audit;
create policy report_additional_work_audit_project_read
on public.report_additional_work_audit for select to authenticated
using (
  coalesce(public.dakpm_active(), false)
  and (
    coalesce(public.dakpm_is_admin(), false)
    or coalesce(public.dakpm_can_project(project_id), false)
  )
);

create or replace function public.dakpm_capture_additional_work()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_entry jsonb;
  v_entry_index bigint;
begin
  if new.status is distinct from 'approved'
    or old.status is not distinct from 'approved'
    or jsonb_typeof(new.details -> 'workEntries') is distinct from 'array' then
    return new;
  end if;

  for v_entry, v_entry_index in
    select value, ordinality
    from jsonb_array_elements(new.details -> 'workEntries') with ordinality
  loop
    if jsonb_typeof(v_entry) is distinct from 'object'
      or v_entry ->> 'workType' is distinct from 'additional_unapproved' then
      continue;
    end if;
    insert into public.report_additional_work (
      report_id, project_id, report_entry_index, entry_snapshot
    ) values (
      new.id, new.project_id, v_entry_index::integer, v_entry
    )
    on conflict (report_id, report_entry_index) do nothing;
  end loop;
  return new;
end
$$;

drop trigger if exists dakpm_capture_additional_work on public.reports;
create trigger dakpm_capture_additional_work
after update of status on public.reports
for each row execute function public.dakpm_capture_additional_work();
revoke all on function public.dakpm_capture_additional_work() from public, anon, authenticated;

insert into public.report_additional_work (
  report_id, project_id, report_entry_index, entry_snapshot
)
select
  report.id,
  report.project_id,
  entry.ordinality::integer,
  entry.value
from public.reports report
cross join lateral jsonb_array_elements(
  case
    when jsonb_typeof(report.details -> 'workEntries') = 'array'
    then report.details -> 'workEntries'
    else '[]'::jsonb
  end
) with ordinality entry(value, ordinality)
where report.status = 'approved'
  and jsonb_typeof(entry.value) = 'object'
  and entry.value ->> 'workType' = 'additional_unapproved'
on conflict (report_id, report_entry_index) do nothing;

create or replace function public.dakpm_review_additional_work(
  p_report_id uuid,
  p_entry_index integer,
  p_action text,
  p_comment text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_item public.report_additional_work%rowtype;
  v_before jsonb;
  v_after jsonb;
  v_comment text := btrim(coalesce(p_comment, ''));
begin
  if v_actor is null or not coalesce(public.dakpm_active(), false) then
    raise exception 'Active authenticated account required' using errcode = '42501';
  end if;
  if p_report_id is null or p_entry_index is null or p_entry_index < 1
    or p_action is null
    or p_action not in ('review', 'reject_review', 'approve_contract', 'reject_contract')
    or length(v_comment) > 4000 then
    raise exception 'Invalid additional-work review request' using errcode = '22023';
  end if;
  if p_action in ('reject_review', 'reject_contract') and v_comment = '' then
    raise exception 'A comment is required when rejecting additional work' using errcode = '22023';
  end if;

  select role into v_role from public.profiles
  where id = v_actor and active is true;
  if not found then
    raise exception 'Active account required' using errcode = '42501';
  end if;

  select * into v_item
  from public.report_additional_work
  where report_id = p_report_id and report_entry_index = p_entry_index
  for update;
  if not found then
    raise exception 'Additional-work record not found' using errcode = 'P0002';
  end if;
  if not coalesce(public.dakpm_is_admin(), false)
    and not coalesce(public.dakpm_can_project(v_item.project_id), false) then
    raise exception 'Project membership required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.reports
    where id = p_report_id
      and project_id = v_item.project_id
      and status = 'approved'
  ) then
    raise exception 'Only approved reports may have additional-work decisions' using errcode = '42501';
  end if;
  if p_action in ('review', 'reject_review') then
    if not coalesce(public.dakpm_is_admin(), false) and v_role <> 'manager' then
      raise exception 'Project manager permission required' using errcode = '42501';
    end if;
    if v_item.review_status <> 'pending' then
      raise exception 'Additional work has already been reviewed' using errcode = '42501';
    end if;
  else
    if not coalesce(public.dakpm_is_admin(), false) then
      raise exception 'Management permission required for contractual approval' using errcode = '42501';
    end if;
    if v_item.review_status <> 'reviewed' or v_item.contract_status <> 'not_approved' then
      raise exception 'Manager review is required before contractual approval' using errcode = '42501';
    end if;
  end if;

  v_before := jsonb_build_object(
    'review_status', v_item.review_status,
    'contract_status', v_item.contract_status,
    'manager_comment', v_item.manager_comment,
    'management_comment', v_item.management_comment
  );
  if p_action in ('review', 'reject_review') then
    update public.report_additional_work
    set review_status = case when p_action = 'review' then 'reviewed' else 'rejected' end,
        manager_comment = v_comment,
        manager_actor_id = v_actor,
        updated_at = now()
    where report_id = p_report_id and report_entry_index = p_entry_index
    returning * into v_item;
  else
    update public.report_additional_work
    set contract_status = case when p_action = 'approve_contract' then 'approved' else 'rejected' end,
        management_comment = v_comment,
        management_actor_id = v_actor,
        updated_at = now()
    where report_id = p_report_id and report_entry_index = p_entry_index
    returning * into v_item;
  end if;

  v_after := jsonb_build_object(
    'review_status', v_item.review_status,
    'contract_status', v_item.contract_status,
    'manager_comment', v_item.manager_comment,
    'management_comment', v_item.management_comment
  );
  insert into public.report_additional_work_audit (
    report_id, project_id, report_entry_index, actor_id, action, before_state, after_state, comment
  ) values (
    p_report_id,
    v_item.project_id,
    p_entry_index,
    v_actor,
    case p_action
      when 'review' then 'manager_reviewed'
      when 'reject_review' then 'manager_rejected'
      when 'approve_contract' then 'contract_approved'
      else 'contract_rejected'
    end,
    v_before,
    v_after,
    v_comment
  );
  return jsonb_build_object(
    'reportId', p_report_id,
    'entryIndex', p_entry_index,
    'reviewStatus', v_item.review_status,
    'contractStatus', v_item.contract_status
  );
end
$$;

revoke all on function public.dakpm_review_additional_work(uuid, integer, text, text)
  from public, anon;
grant execute on function public.dakpm_review_additional_work(uuid, integer, text, text)
  to authenticated;
