-- Keep the existing private bucket and reservation protocol for every supported original.
create or replace function imprelio_private.document_file_suffix(mime text)
returns text language sql immutable set search_path = '' as $$
  select case mime
    when 'application/pdf' then '.pdf'
    when 'image/jpeg' then '.jpg'
    when 'image/png' then '.png'
    when 'image/webp' then '.webp'
    when 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' then '.docx'
    when 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' then '.xlsx'
    when 'text/csv' then '.csv'
    when 'text/plain' then '.txt'
    when 'application/xml' then '.xml'
  end;
$$;

alter table public.document_imports
  drop constraint document_imports_mime_type_check,
  add constraint document_imports_mime_type_check
    check (imprelio_private.document_file_suffix(mime_type) is not null);

update storage.buckets
set allowed_mime_types = array[
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv', 'text/plain', 'application/xml'
]
where id = 'document-originals';

create function public.imprelio_finish_private_document(org uuid, file_id uuid, document_data jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  saved jsonb;
  document_id uuid;
begin
  saved := public.imprelio_finish_document(org, file_id, document_data);
  if saved is null then return null; end if;
  select r.id into document_id from public.document_registry r
    where r.organization_id = org and r.source = 'intake' and r.source_id = file_id;
  if document_id is null then
    raise exception 'Documento non disponibile nel registro' using errcode = 'P0002';
  end if;
  perform public.imprelio_document_update(org, document_id, '{"search_excluded":true}'::jsonb);
  return saved;
end;
$$;
revoke all on function public.imprelio_finish_private_document(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_finish_private_document(uuid,uuid,jsonb) to authenticated;

create function imprelio_private.revoke_shares_on_document_exclusion()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update imprelio_private.document_shares s set revoked_at = clock_timestamp()
    where s.organization_id = new.organization_id and s.source = new.source
      and s.document_id = new.source_id and s.revoked_at is null;
  return new;
end;
$$;
revoke all on function imprelio_private.revoke_shares_on_document_exclusion()
  from public, anon, authenticated, service_role;
create trigger document_registry_stop_sharing after update of search_excluded on public.document_registry
  for each row when (new.search_excluded and not old.search_excluded and new.source in ('intake','estimate-pdf'))
  execute function imprelio_private.revoke_shares_on_document_exclusion();

create or replace function imprelio_private.can_access_document_original(object_name text, for_upload boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if object_name is null or object_name !~ (
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/' ||
    '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.][a-z]{3,4}$'
  ) then return false; end if;

  return exists (
    select 1 from public.document_imports as file
    where file.organization_id = substr(object_name, 1, 36)::uuid
      and file.id = substr(object_name, 38, 36)::uuid
      and substr(object_name, 74) = imprelio_private.document_file_suffix(file.mime_type)
      and imprelio_private.can_use_accounts(file.organization_id)
      and not imprelio_private.is_trashed(file.organization_id, 'site', file.site_id)
      and not imprelio_private.is_trashed(file.organization_id, 'document_import', file.id)
      and case when for_upload then file.uploaded_at is null and file.created_by = auth.uid()
        else file.uploaded_at is not null or file.created_by = auth.uid() end
  );
end;
$$;

-- Existing public shares deliver watermarked PDF/image pages only.
create or replace function imprelio_private.share_document_metadata(org uuid, file_source text, file_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select case file_source
    when 'intake' then (
      select jsonb_build_object('file_name', file.file_name, 'mime_type', file.mime_type, 'size_bytes', file.size_bytes)
      from public.document_imports as file
      where file.organization_id = org and file.id = file_id and file.uploaded_at is not null
        and file.mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
        and not exists (
          select from public.document_registry r where r.organization_id = org and r.source = 'intake'
            and r.source_id = file.id and r.search_excluded
        )
        and not exists (
          select from imprelio_private.trashed_records t where t.organization_id = org
            and ((t.entity = 'document_import' and t.id = file.id) or (t.entity = 'site' and t.id = file.site_id))
        )
    )
    when 'estimate-pdf' then (
      select jsonb_build_object('file_name', file.file_name, 'mime_type', 'application/pdf', 'size_bytes', file.size_bytes)
      from public.estimate_pdf_files as file
      where file.organization_id = org and file.id = file_id and file.uploaded_at is not null
        and not exists (
          select from public.document_registry r where r.organization_id = org and r.source = 'estimate-pdf'
            and r.source_id = file.id and r.search_excluded
        )
        and not exists (
          select from imprelio_private.trashed_records t where t.organization_id = org
            and ((t.entity = 'estimate_pdf' and t.id = file.id) or (t.entity = 'site' and t.id = file.site_id))
        )
    )
  end;
$$;
