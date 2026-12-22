do $$
begin
  if to_regclass('public.projects') is null
    or to_regclass('public.reports') is null
    or to_regclass('public.profiles') is null
    or to_regprocedure('public.dakpm_active()') is null
    or to_regprocedure('public.dakpm_is_admin()') is null
    or to_regprocedure('public.dakpm_can_project(uuid)') is null
    or to_regprocedure('public.dakpm_can_write_project(uuid)') is null
    or to_regprocedure('public.dakpm_guard_report_workflow()') is null
    or to_regclass('public.report_review_history') is null then
    raise exception 'BOQ migration requires projects, reports, and the existing DAKPM authorization helpers';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'reports'
      and column_name = 'details' and udt_name = 'jsonb'
  ) then
    raise exception 'BOQ migration requires public.reports.details JSONB';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles'
      and column_name = 'role' and udt_name = 'text'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles'
      and column_name = 'active' and data_type = 'boolean'
  ) then
    raise exception 'BOQ migration requires text role and boolean active columns on public.profiles';
  end if;
end
$$;

create table if not exists public.boq_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete restrict,
  item_code text not null check (
    item_code = btrim(item_code) and length(item_code) between 1 and 100
  ),
  description text not null check (length(btrim(description)) between 1 and 2000),
  unit text not null check (length(btrim(unit)) between 1 and 40),
  contract_quantity numeric(18, 4) not null check (contract_quantity > 0),
  unit_price numeric(18, 4) not null check (unit_price >= 0),
  total_value numeric(22, 4) generated always as (contract_quantity * unit_price) stored,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (project_id, item_code)
);

create index if not exists boq_items_project_code_idx
  on public.boq_items (project_id, item_code);
create unique index if not exists boq_items_project_case_insensitive_code_idx
  on public.boq_items (project_id, lower(item_code));

create table if not exists public.boq_item_audit (
  id uuid primary key default gen_random_uuid(),
  boq_item_id uuid not null,
  project_id uuid not null,
  actor_id uuid not null,
  action text not null check (action in ('created', 'updated')),
  before_state jsonb not null,
  after_state jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists boq_item_audit_project_created_idx
  on public.boq_item_audit (project_id, created_at desc);

alter table public.boq_item_audit enable row level security;
revoke all on public.boq_item_audit from public, anon, authenticated;
grant select on public.boq_item_audit to authenticated;

drop policy if exists boq_item_audit_project_read on public.boq_item_audit;
create policy boq_item_audit_project_read
on public.boq_item_audit for select to authenticated
using (
  coalesce(public.dakpm_active(), false)
  and (
    coalesce(public.dakpm_is_admin(), false)
    or coalesce(public.dakpm_can_project(project_id), false)
  )
);

create or replace function public.dakpm_audit_boq_item_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_before jsonb;
  v_action text;
begin
  if tg_op = 'INSERT' then
    v_before := '{}'::jsonb;
    v_action := 'created';
  else
    v_before := to_jsonb(old);
    v_action := 'updated';
  end if;
  insert into public.boq_item_audit (
    boq_item_id, project_id, actor_id, action, before_state, after_state
  ) values (
    new.id,
    new.project_id,
    coalesce(auth.uid(), new.created_by),
    v_action,
    v_before,
    to_jsonb(new)
  );
  return new;
end
$$;

drop trigger if exists dakpm_audit_boq_item_change on public.boq_items;
create trigger dakpm_audit_boq_item_change
after insert or update on public.boq_items
for each row execute function public.dakpm_audit_boq_item_change();
revoke all on function public.dakpm_audit_boq_item_change() from public, anon, authenticated;

alter table public.boq_items enable row level security;
revoke all on public.boq_items from public, anon, authenticated;
grant select, insert, update on public.boq_items to authenticated;

drop policy if exists boq_items_project_read on public.boq_items;
create policy boq_items_project_read
on public.boq_items for select to authenticated
using (
  coalesce(public.dakpm_active(), false)
  and (
    coalesce(public.dakpm_is_admin(), false)
    or coalesce(public.dakpm_can_project(project_id), false)
  )
);

drop policy if exists boq_items_manager_insert on public.boq_items;
create policy boq_items_manager_insert
on public.boq_items for insert to authenticated
with check (
  coalesce(public.dakpm_active(), false)
  and created_by = auth.uid()
  and (
    coalesce(public.dakpm_is_admin(), false)
    or (
      exists (
        select 1 from public.profiles
        where id = auth.uid() and role = 'manager' and active is true
      )
      and coalesce(public.dakpm_can_write_project(project_id), false)
    )
  )
);

drop policy if exists boq_items_manager_update on public.boq_items;
create policy boq_items_manager_update
on public.boq_items for update to authenticated
using (
  coalesce(public.dakpm_active(), false)
  and (
    coalesce(public.dakpm_is_admin(), false)
    or (
      exists (
        select 1 from public.profiles
        where id = auth.uid() and role = 'manager' and active is true
      )
      and coalesce(public.dakpm_can_write_project(project_id), false)
    )
  )
)
with check (
  coalesce(public.dakpm_active(), false)
  and (
    coalesce(public.dakpm_is_admin(), false)
    or (
      exists (
        select 1 from public.profiles
        where id = auth.uid() and role = 'manager' and active is true
      )
      and coalesce(public.dakpm_can_write_project(project_id), false)
    )
  )
);

create table if not exists public.report_boq_quantities (
  report_id uuid not null references public.reports(id) on delete restrict,
  project_id uuid not null references public.projects(id) on delete restrict,
  report_entry_index integer not null check (report_entry_index > 0),
  boq_item_id uuid not null references public.boq_items(id) on delete restrict,
  quantity numeric(18, 4) not null check (quantity > 0),
  captured_at timestamptz not null default now(),
  primary key (report_id, report_entry_index)
);

create index if not exists report_boq_quantities_item_idx
  on public.report_boq_quantities (boq_item_id, report_id);

alter table public.report_boq_quantities enable row level security;
revoke all on public.report_boq_quantities from public, anon, authenticated;
grant select on public.report_boq_quantities to authenticated;

drop policy if exists report_boq_quantities_project_read on public.report_boq_quantities;
create policy report_boq_quantities_project_read
on public.report_boq_quantities for select to authenticated
using (
  coalesce(public.dakpm_active(), false)
  and (
    coalesce(public.dakpm_is_admin(), false)
    or coalesce(public.dakpm_can_project(project_id), false)
  )
);

create or replace function public.dakpm_capture_approved_boq_work()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_entry jsonb;
  v_entry_index bigint;
  v_item_id uuid;
  v_code text;
  v_quantity numeric;
  v_unit text;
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
    if v_entry ->> 'workType' is distinct from 'boq' then
      continue;
    end if;

    v_code := nullif(btrim(v_entry ->> 'boqItemCode'), '');
    if v_code is null then
      raise exception 'BOQ item code is required before report approval' using errcode = '22023';
    end if;

    begin
      v_quantity := (v_entry ->> 'quantity')::numeric;
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'BOQ quantity is invalid before report approval' using errcode = '22023';
    end;
    if v_quantity is null or v_quantity <= 0 then
      raise exception 'BOQ quantity must be greater than zero before report approval' using errcode = '22023';
    end if;

    select id, unit into v_item_id, v_unit
    from public.boq_items
    where project_id = new.project_id and item_code = v_code;
    if not found then
      raise exception 'BOQ item % does not exist in this project', v_code using errcode = 'P0002';
    end if;
    if btrim(coalesce(v_entry ->> 'unit', '')) is distinct from v_unit then
      raise exception 'BOQ unit does not match project item %', v_code using errcode = '22023';
    end if;

    insert into public.report_boq_quantities (
      report_id, project_id, report_entry_index, boq_item_id, quantity
    ) values (
      new.id, new.project_id, v_entry_index::integer, v_item_id, v_quantity
    );
  end loop;
  return new;
end
$$;

drop trigger if exists dakpm_capture_approved_boq_work on public.reports;
create trigger dakpm_capture_approved_boq_work
after update of status on public.reports
for each row execute function public.dakpm_capture_approved_boq_work();
revoke all on function public.dakpm_capture_approved_boq_work() from public, anon, authenticated;

create or replace function public.dakpm_prevent_used_boq_item_changes()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.project_id is distinct from old.project_id then
    raise exception 'BOQ item project cannot be changed';
  end if;
  if old.id is distinct from new.id
    or old.created_by is distinct from new.created_by then
    raise exception 'BOQ item identity and creator cannot be changed';
  end if;
  if exists (
    select 1 from public.report_boq_quantities
    where boq_item_id = old.id
  ) then
    raise exception 'BOQ items with approved report quantities cannot be changed';
  end if;
  return new;
end
$$;

drop trigger if exists dakpm_prevent_used_boq_item_changes on public.boq_items;
create trigger dakpm_prevent_used_boq_item_changes
before update on public.boq_items
for each row execute function public.dakpm_prevent_used_boq_item_changes();
revoke all on function public.dakpm_prevent_used_boq_item_changes() from public, anon, authenticated;

create or replace view public.boq_progress
with (security_invoker = true)
as
select
  item.id,
  item.project_id,
  item.item_code,
  item.description,
  item.unit,
  item.contract_quantity,
  item.unit_price,
  item.total_value,
  coalesce(sum(quantity.quantity), 0)::numeric(18, 4) as approved_quantity,
  least(
    100,
    coalesce(sum(quantity.quantity), 0) / item.contract_quantity * 100
  )::numeric(7, 3) as completion_percent
from public.boq_items item
left join public.report_boq_quantities quantity on quantity.boq_item_id = item.id
group by item.id;

revoke all on public.boq_progress from public, anon;
grant select on public.boq_progress to authenticated;

create or replace view public.boq_daily_progress
with (security_invoker = true)
as
with daily as (
  select
    quantity.project_id,
    quantity.boq_item_id,
    report.report_date,
    sum(quantity.quantity)::numeric(18, 4) as daily_quantity
  from public.report_boq_quantities quantity
  join public.reports report on report.id = quantity.report_id
  where report.status = 'approved'
  group by quantity.project_id, quantity.boq_item_id, report.report_date
)
select
  daily.project_id,
  daily.boq_item_id,
  item.item_code,
  daily.report_date,
  daily.daily_quantity,
  coalesce(
    sum(daily.daily_quantity) over (
      partition by daily.boq_item_id
      order by daily.report_date
      rows between unbounded preceding and 1 preceding
    ),
    0
  )::numeric(18, 4) as previously_approved_quantity,
  sum(daily.daily_quantity) over (
    partition by daily.boq_item_id
    order by daily.report_date
    rows between unbounded preceding and current row
  )::numeric(18, 4) as cumulative_quantity
from daily
join public.boq_items item on item.id = daily.boq_item_id;

revoke all on public.boq_daily_progress from public, anon;
grant select on public.boq_daily_progress to authenticated;
