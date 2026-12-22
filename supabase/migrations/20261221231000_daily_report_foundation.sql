do $$
begin
  if to_regclass('public.projects') is null then
    raise exception 'Daily report foundation requires public.projects';
  end if;
end
$$;

alter table public.projects
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists report_language text not null default 'ar';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.projects'::regclass
      and conname = 'projects_coordinates_check'
  ) then
    alter table public.projects
      add constraint projects_coordinates_check check (
        (latitude is null and longitude is null)
        or (
          latitude between -90 and 90
          and longitude between -180 and 180
        )
      );
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.projects'::regclass
      and conname = 'projects_report_language_check'
  ) then
    alter table public.projects
      add constraint projects_report_language_check
      check (report_language in ('ar', 'en', 'bilingual'));
  end if;
end
$$;
