do $$
begin
  if to_regclass('public.profiles') is null
    or to_regprocedure('public.dakpm_active()') is null
    or to_regprocedure('public.dakpm_is_admin()') is null then
    raise exception 'Master data migration requires profiles and DAKPM authorization helpers';
  end if;
end
$$;

create table if not exists public.master_data (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('equipment', 'material', 'subcontractor')),
  name text not null check (name = btrim(name) and length(name) between 1 and 160),
  unit text check (unit is null or length(btrim(unit)) between 1 and 40),
  active boolean not null default true,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists master_data_category_name_ci_idx
  on public.master_data (category, lower(name));
create index if not exists master_data_active_category_name_idx
  on public.master_data (active, category, name);

alter table public.master_data enable row level security;
revoke all on public.master_data from public, anon, authenticated;
grant select, insert, update on public.master_data to authenticated;

drop policy if exists master_data_read on public.master_data;
create policy master_data_read
on public.master_data for select to authenticated
using (
  coalesce(public.dakpm_active(), false)
  and (
    active
    or coalesce(public.dakpm_is_admin(), false)
  )
);

drop policy if exists master_data_admin_insert on public.master_data;
create policy master_data_admin_insert
on public.master_data for insert to authenticated
with check (
  coalesce(public.dakpm_active(), false)
  and coalesce(public.dakpm_is_admin(), false)
  and created_by = auth.uid()
);

drop policy if exists master_data_admin_update on public.master_data;
create policy master_data_admin_update
on public.master_data for update to authenticated
using (
  coalesce(public.dakpm_active(), false)
  and coalesce(public.dakpm_is_admin(), false)
)
with check (
  coalesce(public.dakpm_active(), false)
  and coalesce(public.dakpm_is_admin(), false)
);

create table if not exists public.master_data_audit (
  id uuid primary key default gen_random_uuid(),
  master_data_id uuid not null,
  category text not null,
  actor_id uuid not null,
  action text not null check (action in ('created', 'updated')),
  before_state jsonb not null,
  after_state jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists master_data_audit_created_idx
  on public.master_data_audit (created_at desc);

alter table public.master_data_audit enable row level security;
revoke all on public.master_data_audit from public, anon, authenticated;
grant select on public.master_data_audit to authenticated;

drop policy if exists master_data_audit_admin_read on public.master_data_audit;
create policy master_data_audit_admin_read
on public.master_data_audit for select to authenticated
using (
  coalesce(public.dakpm_active(), false)
  and coalesce(public.dakpm_is_admin(), false)
);

create or replace function public.dakpm_audit_master_data_change()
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
    if old.id is distinct from new.id
      or old.created_by is distinct from new.created_by then
      raise exception 'Master data identity and creator cannot be changed';
    end if;
    v_before := to_jsonb(old);
    v_action := 'updated';
  end if;
  new.updated_at := now();
  insert into public.master_data_audit (
    master_data_id, category, actor_id, action, before_state, after_state
  ) values (
    new.id,
    new.category,
    coalesce(auth.uid(), new.created_by),
    v_action,
    v_before,
    to_jsonb(new)
  );
  return new;
end
$$;

drop trigger if exists dakpm_audit_master_data_change on public.master_data;
create trigger dakpm_audit_master_data_change
before insert or update on public.master_data
for each row execute function public.dakpm_audit_master_data_change();
revoke all on function public.dakpm_audit_master_data_change() from public, anon, authenticated;
