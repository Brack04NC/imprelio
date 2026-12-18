-- Keep original records and objects authoritative. The registry extends them in place.
create table public.document_registry (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  source text not null check (source in ('intake', 'estimate-pdf', 'estimate-quote', 'operation')),
  source_id uuid not null,
  kind text not null check (kind in ('invoice', 'order', 'ddt', 'quote', 'estimate', 'other')),
  site_id uuid,
  file_name text,
  mime_type text,
  size_bytes integer check (size_bytes between 1 and 26214400),
  page_count integer check (page_count > 0),
  uploaded_by uuid,
  uploaded_at timestamptz,
  record_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived boolean not null default false,
  operational_status text,
  base_title text not null check (length(base_title) between 1 and 250),
  title text check (length(title) between 1 and 250),
  description text not null default '' check (length(description) <= 2000),
  author text not null default '' check (length(author) <= 160),
  notes text not null default '' check (length(notes) <= 2000),
  tags text[] not null default '{}' check (cardinality(tags) <= 20 and array_position(tags, null) is null),
  structured jsonb not null default '{}' check (jsonb_typeof(structured) = 'object'),
  extracted jsonb not null default '{}' check (jsonb_typeof(extracted) = 'object'),
  status text not null check (status in ('pending', 'processing', 'ready', 'error', 'review')),
  checksum text check (checksum ~ '^[0-9a-f]{64}$'),
  extractor_version text check (length(extractor_version) between 1 and 80),
  processing_error text,
  search_excluded boolean not null default false,
  unique (organization_id, id),
  unique (organization_id, source, source_id)
);

create index document_registry_page on public.document_registry (organization_id, created_at desc, id);
create index document_registry_site on public.document_registry (organization_id, site_id, created_at desc);
create index document_registry_digest on public.document_registry (organization_id, checksum, extractor_version)
  where status = 'ready' and not search_excluded;

create table public.document_content (
  organization_id uuid not null,
  document_id uuid not null,
  page_number integer not null check (page_number between 1 and 1000),
  native_text text not null default '' check (length(native_text) <= 24000),
  ocr_text text not null default '' check (length(ocr_text) <= 24000),
  truncated boolean not null default false,
  primary key (organization_id, document_id, page_number),
  foreign key (organization_id, document_id) references public.document_registry (organization_id, id) on delete cascade
);

create table public.document_links (
  organization_id uuid not null,
  document_id uuid not null,
  target_type text not null check (target_type in ('site', 'client', 'intervention', 'operation')),
  target_id uuid not null,
  primary key (organization_id, document_id, target_type, target_id),
  foreign key (organization_id, document_id) references public.document_registry (organization_id, id) on delete cascade
);
create index document_links_target on public.document_links (organization_id, target_type, target_id, document_id);

-- The invoker queries the live source with its RLS. Explicit role and trash checks also
-- protect the same function when called by a security-definer mutation.
create function imprelio_private.can_read_document_source(org uuid, source_name text, source_key uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case source_name
    when 'intake' then imprelio_private.can_use_accounts(org) and exists (
      select from public.document_imports f where f.organization_id = org and f.id = source_key
        and f.uploaded_at is not null and not imprelio_private.is_trashed(org, 'document_import', f.id)
        and not imprelio_private.is_trashed(org, 'site', f.site_id))
    when 'estimate-pdf' then imprelio_private.can_use_accounts(org) and exists (
      select from public.estimate_pdf_files f where f.organization_id = org and f.id = source_key
        and f.uploaded_at is not null and not imprelio_private.is_trashed(org, 'estimate_pdf', f.id)
        and not imprelio_private.is_trashed(org, 'site', f.site_id))
    when 'estimate-quote' then imprelio_private.can_use_accounts(org) and exists (
      select from public.estimate_quotes r where r.organization_id = org and r.id = source_key
        and not imprelio_private.is_trashed(org, 'quote', r.id)
        and not imprelio_private.is_trashed(org, 'site', r.site_id))
    when 'operation' then exists (
      select from public.operation_records r where r.organization_id = org and r.id = source_key
        and r.kind in ('invoice', 'order', 'ddt', 'estimate')
        and imprelio_private.can_operate_records(org, r.kind)
        and not imprelio_private.is_trashed(org, 'operation', r.id)
        and not imprelio_private.is_trashed(org, 'site', r.site_id))
    else false
  end
$$;

create function imprelio_private.can_read_document_link(org uuid, target_type text, target_key uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case target_type
    when 'client' then imprelio_private.can_use_accounts(org) and exists (
      select from public.clients c where c.organization_id = org and c.id = target_key
        and not imprelio_private.is_trashed(org, 'client', c.id))
    when 'site' then imprelio_private.can_view_site(org, target_key) and exists (
      select from public.sites s where s.organization_id = org and s.id = target_key
        and not imprelio_private.is_trashed(org, 'site', s.id))
    when 'intervention' then exists (
      select from public.interventions i where i.organization_id = org and i.id = target_key
        and imprelio_private.can_plan_site(org, i.site_id)
        and not imprelio_private.is_trashed(org, 'intervention', i.id)
        and not imprelio_private.is_trashed(org, 'site', i.site_id))
    when 'operation' then imprelio_private.can_read_document_source(org, 'operation', target_key)
    else false
  end
$$;

alter table public.document_registry enable row level security;
alter table public.document_content enable row level security;
alter table public.document_links enable row level security;
revoke all on public.document_registry, public.document_content, public.document_links from public, anon, authenticated;
grant select on public.document_registry, public.document_content, public.document_links to authenticated, service_role;
revoke all on function imprelio_private.can_read_document_source(uuid,text,uuid),
  imprelio_private.can_read_document_link(uuid,text,uuid) from public, anon, authenticated;
grant execute on function imprelio_private.can_read_document_source(uuid,text,uuid),
  imprelio_private.can_read_document_link(uuid,text,uuid) to authenticated;

create policy document_registry_read on public.document_registry for select to authenticated
  using (imprelio_private.can_read_document_source(organization_id, source, source_id));
create policy document_content_read on public.document_content for select to authenticated
  using (exists (select from public.document_registry r
    where r.organization_id = document_content.organization_id and r.id = document_content.document_id
      and not r.search_excluded));
create policy document_links_read on public.document_links for select to authenticated
  using (imprelio_private.can_read_document_link(organization_id, target_type, target_id)
    and exists (select from public.document_registry r
      where r.organization_id = document_links.organization_id and r.id = document_links.document_id));

-- Only the financial document sources are indexed. Personnel, deadlines, feedback,
-- attendance and technical data are never projected into the registry.
create view imprelio_private.document_source_rows with (security_invoker = true) as
select f.organization_id, 'intake'::text as source, f.id as source_id, f.kind, f.site_id,
  f.file_name, f.mime_type, f.size_bytes, f.created_by as uploaded_by, f.uploaded_at,
  null::date as record_date, f.created_at, f.uploaded_at as updated_at, false as archived,
  null::text as operational_status, coalesce(nullif(f.extraction #>> '{fields,title}', ''), f.file_name) as base_title,
  coalesce((f.extraction->'fields') - 'text', '{}'::jsonb) as structured, 'pending'::text as status
from public.document_imports f where f.uploaded_at is not null
union all
select f.organization_id, 'estimate-pdf', f.id, 'estimate', f.site_id, f.file_name, 'application/pdf', f.size_bytes,
  null::uuid, f.uploaded_at, null::date, f.created_at, f.uploaded_at, false, null::text,
  coalesce(nullif(f.document_extraction #>> '{fields,title}', ''), f.file_name),
  coalesce((f.document_extraction->'fields') - 'text', '{}'::jsonb), 'pending'
from public.estimate_pdf_files f where f.uploaded_at is not null
union all
select r.organization_id, 'estimate-quote', r.id, 'quote', r.site_id, r.source_name, null::text, null::integer,
  null::uuid, null::timestamptz, null::date, r.created_at, r.created_at, false, null::text, r.title,
  jsonb_build_object('lines', r.lines), 'ready'
from public.estimate_quotes r
union all
select r.organization_id, 'operation', r.id, r.kind, r.site_id, null::text, null::text, null::integer,
  null::uuid, null::timestamptz, r.record_date, r.updated_at, r.updated_at, r.archived, r.status, r.title,
  jsonb_build_object('fields', coalesce((
    select jsonb_object_agg(f.key, f.value) from jsonb_each(r.fields) f
    where f.key in ('party', 'supplier', 'sender', 'recipient', 'destination', 'reason', 'carrier',
      'packages', 'vat', 'notes', 'revision', 'due_date', 'paid_date', 'expected_date', 'direction')
  ), '{}'::jsonb), 'lines', r.lines), 'ready'
from public.operation_records r where r.kind in ('invoice', 'order', 'ddt', 'estimate');
revoke all on imprelio_private.document_source_rows from public, anon, authenticated, service_role;

create function imprelio_private.sync_document_registry()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  source_name text := case tg_table_name
    when 'document_imports' then 'intake'
    when 'estimate_pdf_files' then 'estimate-pdf'
    when 'estimate_quotes' then 'estimate-quote'
    when 'operation_records' then 'operation'
  end;
begin
  insert into public.document_registry (organization_id, source, source_id, kind, site_id, file_name, mime_type,
    size_bytes, uploaded_by, uploaded_at, record_date, created_at, updated_at, archived,
    operational_status, base_title, structured, status)
  select r.* from imprelio_private.document_source_rows r
    where r.organization_id = new.organization_id and r.source = source_name and r.source_id = new.id
  on conflict (organization_id, source, source_id) do update
    set site_id = excluded.site_id, base_title = excluded.base_title, structured = excluded.structured,
      record_date = excluded.record_date, updated_at = clock_timestamp(),
      file_name = excluded.file_name, operational_status = excluded.operational_status,
      archived = case when excluded.source = 'operation' then excluded.archived else document_registry.archived end;
  return new;
end;
$$;
revoke all on function imprelio_private.sync_document_registry() from public, anon, authenticated, service_role;

create trigger document_registry_from_intake after insert or update on public.document_imports
  for each row when (new.uploaded_at is not null) execute function imprelio_private.sync_document_registry();
create trigger document_registry_from_estimate after insert or update on public.estimate_pdf_files
  for each row when (new.uploaded_at is not null) execute function imprelio_private.sync_document_registry();
create trigger document_registry_from_quote after insert or update on public.estimate_quotes
  for each row execute function imprelio_private.sync_document_registry();
create trigger document_registry_from_operation after insert or update on public.operation_records
  for each row when (new.kind in ('invoice', 'order', 'ddt', 'estimate')) execute function imprelio_private.sync_document_registry();

-- Register existing records without opening or reprocessing any Storage object.
insert into public.document_registry (organization_id, source, source_id, kind, site_id, file_name, mime_type,
    size_bytes, uploaded_by, uploaded_at, record_date, created_at, updated_at, archived,
    operational_status, base_title, structured, status)
select r.* from imprelio_private.document_source_rows r
on conflict (organization_id, source, source_id) do nothing;

create function public.imprelio_document_can_edit(org uuid, document_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select imprelio_private.can_use_accounts(org) and exists (
    select from public.document_registry r where r.organization_id = org and r.id = document_id
      and imprelio_private.can_read_document_source(org, r.source, r.source_id))
$$;

create function public.imprelio_document_update(org uuid, document_id uuid, metadata jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.imprelio_document_can_edit(org, document_id) then
    raise exception 'Documento non accessibile' using errcode = '42501';
  end if;
  if jsonb_typeof(metadata) is distinct from 'object' or octet_length(metadata::text) > 16000
    or (metadata - array['title','description','author','notes','tags','search_excluded','archived']) <> '{}'::jsonb
    or exists (select from jsonb_each(metadata) item where
      (item.key in ('title','description','author','notes') and jsonb_typeof(item.value) <> 'string') or
      (item.key in ('search_excluded','archived') and jsonb_typeof(item.value) <> 'boolean'))
    or (metadata ? 'tags' and jsonb_typeof(metadata->'tags') <> 'array') then
    raise exception 'Metadati non validi' using errcode = '22023';
  end if;
  if metadata ? 'tags' and exists (
    select from jsonb_array_elements(metadata->'tags') as tag
    where jsonb_typeof(tag) <> 'string' or length(btrim(tag #>> '{}')) not between 1 and 60) then
    raise exception 'Tag non validi' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  if not public.imprelio_document_can_edit(org, document_id) then
    raise exception 'Documento non accessibile' using errcode = '42501';
  end if;
  update public.document_registry r set
    title = case when metadata ? 'title' then nullif(btrim(metadata->>'title'), '') else r.title end,
    description = coalesce(btrim(metadata->>'description'), r.description),
    author = coalesce(btrim(metadata->>'author'), r.author),
    notes = coalesce(btrim(metadata->>'notes'), r.notes),
    tags = case when metadata ? 'tags' then array(
      select distinct btrim(value) from jsonb_array_elements_text(metadata->'tags') order by 1) else r.tags end,
    search_excluded = coalesce((metadata->>'search_excluded')::boolean, r.search_excluded),
    archived = case when r.source <> 'operation' then coalesce((metadata->>'archived')::boolean, r.archived) else r.archived end,
    updated_at = clock_timestamp()
  where r.organization_id = org and r.id = document_id;
end;
$$;

create function public.imprelio_document_link(org uuid, document_id uuid, target_type text, target_id uuid, remove boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.imprelio_document_can_edit(org, document_id) then
    raise exception 'Documento non accessibile' using errcode = '42501';
  end if;
  perform imprelio_private.lock_live_records(org);
  perform from public.document_registry r where (r.organization_id, r.id) = (org, document_id) for update;
  if not public.imprelio_document_can_edit(org, document_id) then
    raise exception 'Documento non accessibile' using errcode = '42501';
  end if;
  if not remove and not imprelio_private.can_read_document_link(org, target_type, target_id) then
    raise exception 'Collegamento non disponibile' using errcode = '42501';
  end if;
  if not remove and not exists (select from public.document_links l
    where (l.organization_id, l.document_id, l.target_type, l.target_id) = (org, $2, $3, $4))
    and 100 <= (select count(*) from public.document_links l where l.organization_id = org and l.document_id = $2) then
    raise exception 'Numero massimo di collegamenti raggiunto' using errcode = '22023';
  end if;
  if remove then
    delete from public.document_links d where (d.organization_id, d.document_id, d.target_type, d.target_id) = (org, $2, $3, $4);
  else
    insert into public.document_links values (org, document_id, target_type, target_id) on conflict do nothing;
  end if;
end;
$$;

revoke all on function public.imprelio_document_can_edit(uuid,uuid),
  public.imprelio_document_update(uuid,uuid,jsonb), public.imprelio_document_link(uuid,uuid,text,uuid,boolean)
  from public, anon, authenticated;
grant execute on function public.imprelio_document_can_edit(uuid,uuid),
  public.imprelio_document_update(uuid,uuid,jsonb), public.imprelio_document_link(uuid,uuid,text,uuid,boolean)
  to authenticated;

create function imprelio_private.delete_document_registry()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_argv[0] = 'estimate-quote' and (exists (
    select from imprelio_private.trashed_records t
    where (t.organization_id,t.entity,t.id) = (old.organization_id,'quote',old.id)
  ) or exists (select from public.estimate_quotes q where (q.organization_id,q.id) = (old.organization_id,old.id)))
  then return old; end if;
  delete from public.document_registry r where (r.organization_id,r.source,r.source_id) =
    (old.organization_id,tg_argv[0],old.id);
  return old;
end;
$$;
revoke all on function imprelio_private.delete_document_registry() from public, anon, authenticated, service_role;
create trigger delete_document_registry_intake after delete on public.document_imports
  for each row execute function imprelio_private.delete_document_registry('intake');
create trigger delete_document_registry_estimate after delete on public.estimate_pdf_files
  for each row execute function imprelio_private.delete_document_registry('estimate-pdf');
create constraint trigger delete_document_registry_quote after delete on public.estimate_quotes
  deferrable initially deferred for each row execute function imprelio_private.delete_document_registry('estimate-quote');
create trigger delete_document_registry_operation after delete on public.operation_records
  for each row when (old.kind in ('invoice','order','ddt','estimate')) execute function imprelio_private.delete_document_registry('operation');
