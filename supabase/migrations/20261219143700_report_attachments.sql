-- Staging migration 20261219143700; inspect all existing storage policies before applying.
do $$
begin
  if exists (
    select 1
    from storage.buckets
    where id = 'report-attachments'
      and (
        name is distinct from 'report-attachments'
        or public is distinct from false
        or file_size_limit is distinct from 10485760
        or allowed_mime_types is distinct from
          array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']::text[]
      )
  ) then
    raise exception 'Existing report-attachments bucket settings differ; review manually before migration';
  end if;
end
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'report-attachments',
  'report-attachments',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do nothing;

drop policy if exists dakpm_report_attachments_read on storage.objects;
create policy dakpm_report_attachments_read
on storage.objects for select to authenticated
using (
  bucket_id = 'report-attachments'
  and split_part(name, '/', 1) = 'projects'
  and split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and split_part(name, '/', 3) <> ''
  and split_part(name, '/', 4) = ''
  and public.dakpm_can_project(
    case
      when split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then split_part(name, '/', 2)::uuid
      else null
    end
  )
);

drop policy if exists dakpm_report_attachments_insert on storage.objects;
create policy dakpm_report_attachments_insert
on storage.objects for insert to authenticated
with check (
  bucket_id = 'report-attachments'
  and split_part(name, '/', 1) = 'projects'
  and split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and split_part(name, '/', 3) <> ''
  and split_part(name, '/', 4) = ''
  and public.dakpm_can_write_project(
    case
      when split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then split_part(name, '/', 2)::uuid
      else null
    end
  )
);

drop policy if exists dakpm_report_attachments_scope_guard_read on storage.objects;
create policy dakpm_report_attachments_scope_guard_read
on storage.objects as restrictive for select to public
using (
  bucket_id <> 'report-attachments'
  or (
    split_part(name, '/', 1) = 'projects'
    and split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part(name, '/', 3) <> ''
    and split_part(name, '/', 4) = ''
    and coalesce(public.dakpm_active(), false)
    and coalesce(public.dakpm_can_project(
      case
        when split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then split_part(name, '/', 2)::uuid
        else null
      end
    ), false)
  )
);

drop policy if exists dakpm_report_attachments_scope_guard_insert on storage.objects;
create policy dakpm_report_attachments_scope_guard_insert
on storage.objects as restrictive for insert to public
with check (
  bucket_id <> 'report-attachments'
  or (
    split_part(name, '/', 1) = 'projects'
    and split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part(name, '/', 3) <> ''
    and split_part(name, '/', 4) = ''
    and coalesce(public.dakpm_active(), false)
    and coalesce(public.dakpm_can_write_project(
      case
        when split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then split_part(name, '/', 2)::uuid
        else null
      end
    ), false)
  )
);

drop policy if exists dakpm_report_attachments_scope_guard_update on storage.objects;
create policy dakpm_report_attachments_scope_guard_update
on storage.objects as restrictive for update to public
using (bucket_id <> 'report-attachments')
with check (bucket_id <> 'report-attachments');

drop policy if exists dakpm_report_attachments_scope_guard_delete on storage.objects;
create policy dakpm_report_attachments_scope_guard_delete
on storage.objects as restrictive for delete to public
using (bucket_id <> 'report-attachments');
