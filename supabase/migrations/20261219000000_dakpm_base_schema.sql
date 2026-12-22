-- Schema-only staging baseline reconstructed from read-only catalog metadata
-- for the original DAKPM Supabase project. Contains no business records,
-- employee identities, credentials, Auth users, or Storage objects.
-- The staging reports status check includes the four states used by the
-- following workflow migration; production currently permits draft/submitted.
--
-- Apply manually to the explicitly verified staging project only. This file
-- is not an instruction to apply any migration automatically.

do $$
begin
  if to_regclass('auth.users') is null
    or to_regclass('storage.buckets') is null
    or to_regclass('storage.objects') is null
    or to_regprocedure('gen_random_uuid()') is null then
    raise exception 'Expected Supabase Auth, Storage, and UUID generator prerequisites are missing';
  end if;

  if not exists (select 1 from pg_roles where rolname = 'anon')
    or not exists (select 1 from pg_roles where rolname = 'authenticated')
    or not exists (select 1 from pg_roles where rolname = 'service_role') then
    raise exception 'Expected Supabase API roles are missing';
  end if;

  if to_regclass('public.clients') is not null
    or to_regclass('public.contracts') is not null
    or to_regclass('public.profiles') is not null
    or to_regclass('public.project_members') is not null
    or to_regclass('public.projects') is not null
    or to_regclass('public.reports') is not null
    or to_regprocedure('public.dakpm_active()') is not null
    or to_regprocedure('public.dakpm_is_admin()') is not null
    or to_regprocedure('public.dakpm_can_project(uuid)') is not null
    or to_regprocedure('public.dakpm_can_write_project(uuid)') is not null then
    raise exception 'DAKPM base objects already exist; inspect staging before applying this baseline';
  end if;
end
$$;

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  client_type text not null default 'company',
  phone text,
  email text,
  address text,
  city text,
  tax_number text,
  status text not null default 'active',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint clients_name_check check (length(btrim(name)) between 1 and 200),
  constraint clients_status_check check (status in ('active', 'inactive')),
  constraint clients_type_check check (client_type in ('company', 'individual'))
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  role text not null,
  active boolean not null default false,
  created_at timestamptz not null default now(),
  constraint profiles_role_check check (role in ('admin', 'manager', 'engineer', 'viewer'))
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null default '',
  created_at timestamptz not null default now(),
  client_name text,
  description text,
  location text,
  contract_value numeric(18,2) default 0,
  estimated_budget numeric(18,2) default 0,
  start_date date,
  end_date date,
  progress numeric(5,2) default 0,
  status text default 'planning',
  updated_at timestamptz,
  client_id uuid references public.clients(id) on delete restrict,
  constraint projects_contract_value_check check (contract_value >= 0),
  constraint projects_dates_check check (start_date is null or end_date is null or end_date >= start_date),
  constraint projects_estimated_budget_check check (estimated_budget >= 0),
  constraint projects_name_check check (length(btrim(name)) between 1 and 200),
  constraint projects_progress_check check (progress >= 0 and progress <= 100),
  constraint projects_status_check check (status in ('planning', 'active', 'on_hold', 'completed', 'cancelled'))
);

create table public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (project_id, user_id)
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  report_date date not null,
  details jsonb not null default '{}'::jsonb,
  status text not null default 'draft',
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  constraint reports_status_check check (
    status in ('draft', 'submitted', 'approved', 'rejected')
  )
);

create table public.contracts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete restrict,
  contract_number text not null unique,
  contract_value numeric(18,2) not null default 0,
  currency text not null default 'USD',
  signing_date date,
  start_date date,
  end_date date,
  status text not null default 'draft',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contracts_dates_check check (start_date is null or end_date is null or end_date >= start_date),
  constraint contracts_number_check check (length(btrim(contract_number)) between 1 and 100),
  constraint contracts_status_check check (status in ('draft', 'active', 'completed', 'cancelled')),
  constraint contracts_value_check check (contract_value >= 0)
);

create index idx_contracts_project_id on public.contracts (project_id);
create index members_user_idx on public.project_members (user_id);
create index idx_projects_client_id on public.projects (client_id);
create index reports_project_date_idx on public.reports (project_id, report_date desc);

create or replace function public.dakpm_active()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.active
  );
$$;

create or replace function public.dakpm_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.active
      and p.role = 'admin'
  );
$$;

create or replace function public.dakpm_can_project(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.dakpm_is_admin() or (
    public.dakpm_active()
    and exists (
      select 1
      from public.project_members m
      where m.project_id = pid
        and m.user_id = (select auth.uid())
    )
  );
$$;

create or replace function public.dakpm_can_write_project(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.dakpm_is_admin() or (
    public.dakpm_can_project(pid)
    and exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.active
        and p.role in ('manager', 'engineer')
    )
  );
$$;

revoke all on function public.dakpm_active() from public, anon;
revoke all on function public.dakpm_is_admin() from public, anon;
revoke all on function public.dakpm_can_project(uuid) from public, anon;
revoke all on function public.dakpm_can_write_project(uuid) from public, anon;
grant execute on function public.dakpm_active() to authenticated;
grant execute on function public.dakpm_is_admin() to authenticated;
grant execute on function public.dakpm_can_project(uuid) to authenticated;
grant execute on function public.dakpm_can_write_project(uuid) to authenticated;

alter table public.clients enable row level security;
alter table public.contracts enable row level security;
alter table public.profiles enable row level security;
alter table public.project_members enable row level security;
alter table public.projects enable row level security;
alter table public.reports enable row level security;

revoke all on table
  public.clients,
  public.contracts,
  public.profiles,
  public.project_members,
  public.projects,
  public.reports
from public, anon;
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on table
  public.clients,
  public.contracts,
  public.profiles,
  public.project_members,
  public.projects,
  public.reports
to authenticated;
grant all on table
  public.clients,
  public.contracts,
  public.profiles,
  public.project_members,
  public.projects,
  public.reports
to service_role;

create policy clients_delete
on public.clients for delete to authenticated
using (public.dakpm_is_admin());

create policy clients_insert
on public.clients for insert to authenticated
with check (
  public.dakpm_is_admin()
  or exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.active = true
      and p.role in ('manager', 'sales')
  )
);

create policy clients_select
on public.clients for select to authenticated
using (
  public.dakpm_is_admin()
  or exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.active = true
      and p.role in ('manager', 'sales')
  )
);

create policy clients_update
on public.clients for update to authenticated
using (
  public.dakpm_is_admin()
  or exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.active = true
      and p.role in ('manager', 'sales')
  )
)
with check (
  public.dakpm_is_admin()
  or exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.active = true
      and p.role in ('manager', 'sales')
  )
);

create policy profile_admin_delete
on public.profiles for delete to authenticated
using (public.dakpm_is_admin());

create policy profile_admin_insert
on public.profiles for insert to authenticated
with check (public.dakpm_is_admin());

create policy profile_admin_update
on public.profiles for update to authenticated
using (public.dakpm_is_admin())
with check (public.dakpm_is_admin());

create policy profile_read
on public.profiles for select to authenticated
using (id = (select auth.uid()) or public.dakpm_is_admin());

create policy member_admin_delete
on public.project_members for delete to authenticated
using (public.dakpm_is_admin());

create policy member_admin_insert
on public.project_members for insert to authenticated
with check (public.dakpm_is_admin());

create policy member_admin_update
on public.project_members for update to authenticated
using (public.dakpm_is_admin())
with check (public.dakpm_is_admin());

create policy member_read
on public.project_members for select to authenticated
using (user_id = (select auth.uid()) or public.dakpm_is_admin());

create policy project_admin_delete
on public.projects for delete to authenticated
using (public.dakpm_is_admin());

create policy project_admin_insert
on public.projects for insert to authenticated
with check (public.dakpm_is_admin());

create policy project_admin_update
on public.projects for update to authenticated
using (public.dakpm_is_admin())
with check (public.dakpm_is_admin());

create policy project_read
on public.projects for select to authenticated
using (public.dakpm_can_project(id));

create policy report_insert
on public.reports for insert to authenticated
with check (
  public.dakpm_can_write_project(project_id)
  and created_by = (select auth.uid())
  and status = 'draft'
);

create policy report_read
on public.reports for select to authenticated
using (public.dakpm_can_project(project_id));

create policy report_update
on public.reports for update to authenticated
using (
  public.dakpm_can_write_project(project_id)
  and status = 'draft'
  and (created_by = (select auth.uid()) or public.dakpm_is_admin())
)
with check (
  public.dakpm_can_write_project(project_id)
  and created_by = (select auth.uid())
  and status = 'draft'
);
