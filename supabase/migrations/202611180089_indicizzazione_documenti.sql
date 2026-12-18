create table public.document_processing_queue (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  document_id uuid not null,
  state text not null default 'pending' check (state in ('pending','processing','ready','review','error')),
  attempts integer not null default 0 check (attempts between 0 and 5),
  next_page integer not null default 1 check (next_page between 1 and 1001),
  lease_token uuid,
  lease_until timestamptz,
  available_at timestamptz not null default now(),
  checksum text check (checksum ~ '^[0-9a-f]{64}$'),
  extractor_version text check (length(extractor_version) between 1 and 80),
  error_code text,
  updated_at timestamptz not null default now(),
  unique (organization_id, document_id),
  foreign key (organization_id, document_id) references public.document_registry (organization_id, id) on delete cascade,
  check ((state = 'processing') = (lease_token is not null and lease_until is not null))
);
create index document_processing_next on public.document_processing_queue (available_at, id) where state = 'pending';
create index document_processing_active on public.document_processing_queue (lease_until) where state = 'processing';
alter table public.document_processing_queue enable row level security;
revoke all on public.document_processing_queue from public, anon, authenticated, service_role;

create table imprelio_private.document_index_settings (
  organization_id uuid primary key references public.organizations on delete cascade,
  paused boolean not null
);
alter table imprelio_private.document_index_settings enable row level security;
revoke all on imprelio_private.document_index_settings from public, anon, authenticated, service_role;

create function imprelio_private.enqueue_document_index()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.document_processing_queue (organization_id, document_id)
  values (new.organization_id, new.id) on conflict (organization_id, document_id) do nothing;
  return new;
end;
$$;
revoke all on function imprelio_private.enqueue_document_index() from public, anon, authenticated, service_role;
create trigger document_registry_queue after insert on public.document_registry
  for each row when (new.uploaded_at is not null and not new.search_excluded) execute function imprelio_private.enqueue_document_index();
create trigger document_registry_reinclude after update of search_excluded on public.document_registry
  for each row when (old.search_excluded and not new.search_excluded and new.uploaded_at is not null)
  execute function imprelio_private.enqueue_document_index();

insert into public.document_processing_queue (organization_id, document_id)
select r.organization_id, r.id from public.document_registry r where r.uploaded_at is not null and not r.search_excluded
on conflict (organization_id, document_id) do nothing;

-- The worker has no user identity. Its internal guard uses exact source
-- identities and the trash markers before it releases any key or saves data.
create function imprelio_private.document_indexable(r public.document_registry)
returns boolean language sql stable set search_path = '' as $$
  select r.uploaded_at is not null and not r.search_excluded
    and (case r.source
      when 'intake' then exists (select from public.document_imports f
        where (f.organization_id, f.id) = (r.organization_id, r.source_id) and f.uploaded_at is not null)
      when 'estimate-pdf' then exists (select from public.estimate_pdf_files f
        where (f.organization_id, f.id) = (r.organization_id, r.source_id) and f.uploaded_at is not null)
      else false end)
    and not exists (select from imprelio_private.trashed_records t where t.organization_id = r.organization_id
      and ((t.entity = 'site' and t.id = r.site_id)
        or (t.entity = case r.source when 'intake' then 'document_import' else 'estimate_pdf' end and t.id = r.source_id)))
$$;
revoke all on function imprelio_private.document_indexable(public.document_registry) from public, anon, authenticated, service_role;

create function public.imprelio_document_claim()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job public.document_processing_queue%rowtype;
  doc public.document_registry%rowtype;
  instant timestamptz := clock_timestamp();
begin
  -- Exactly one lease at a time, including separate cron invocations and tenants.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:document-index-worker', 0));
  if exists (select from public.document_processing_queue q where q.state = 'processing' and q.lease_until > instant) then
    return null;
  end if;
  with expired as (
    update public.document_processing_queue q set
      state = case when q.attempts >= 4 then 'error' else 'pending' end,
      attempts = least(q.attempts + 1, 5), lease_token = null, lease_until = null, error_code = 'temporary_failure',
      available_at = instant + interval '30 seconds', updated_at = instant
    where q.state = 'processing' and q.lease_until <= instant
    returning q.organization_id, q.document_id, q.state
  )
  update public.document_registry r set status = x.state, processing_error = 'temporary_failure', updated_at = instant
    from expired x where (r.organization_id, r.id) = (x.organization_id, x.document_id);

  select q.* into job
  from public.document_processing_queue q join public.document_registry r
    on (r.organization_id, r.id) = (q.organization_id, q.document_id)
  where q.state = 'pending' and q.available_at <= instant and imprelio_private.document_indexable(r)
    and not exists (select from imprelio_private.document_index_settings s where s.organization_id = q.organization_id and s.paused)
  order by q.available_at, q.id limit 1 for update of q skip locked;
  if not found then return null; end if;
  update public.document_processing_queue q set state = 'processing', lease_token = gen_random_uuid(),
    lease_until = instant + interval '120 seconds', updated_at = instant
    where q.id = job.id returning * into job;
  update public.document_registry r set status = 'processing', updated_at = instant
    where (r.organization_id, r.id) = (job.organization_id, job.document_id) returning * into doc;
  return jsonb_build_object('id', job.id, 'organization_id', job.organization_id,
    'document_id', job.document_id, 'lease_token', job.lease_token, 'attempts', job.attempts, 'next_page', job.next_page,
    'bucket', case doc.source when 'intake' then 'document-originals' else 'estimate-source-pdfs' end,
    'object_key', doc.organization_id::text || '/' || doc.source_id::text ||
      case doc.source when 'intake' then imprelio_private.document_file_suffix(doc.mime_type) else '.pdf' end,
    'file_name', doc.file_name, 'mime_type', doc.mime_type, 'size_bytes', doc.size_bytes);
end;
$$;

create function imprelio_private.lock_document_job(job_id uuid, token uuid)
returns public.document_processing_queue language plpgsql security definer set search_path = '' as $$
declare
  job public.document_processing_queue%rowtype;
begin
  select q.* into job from public.document_processing_queue q join public.document_registry r
    on (r.organization_id, r.id) = (q.organization_id, q.document_id)
  where q.id = job_id and q.state = 'processing' and q.lease_token = token and q.lease_until > clock_timestamp()
    and imprelio_private.document_indexable(r)
  for update of q, r;
  if not found then raise exception 'Elaborazione non disponibile' using errcode = '42501'; end if;
  return job;
end;
$$;
revoke all on function imprelio_private.lock_document_job(uuid,uuid) from public, anon, authenticated, service_role;

create function public.imprelio_document_duplicate(job_id uuid, token uuid, sha256 text, version text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job public.document_processing_queue%rowtype := imprelio_private.lock_document_job(job_id, token);
  prior public.document_registry%rowtype;
begin
  if sha256 is null or sha256 !~ '^[0-9a-f]{64}$' or coalesce(length(version), 0) not between 1 and 80 then
    raise exception 'Versione estrattore non valida' using errcode = '22023';
  end if;
  if job.checksum is distinct from sha256 or job.extractor_version is distinct from version then
    delete from public.document_content c where (c.organization_id, c.document_id) = (job.organization_id, job.document_id);
    update public.document_processing_queue q set checksum = sha256, extractor_version = version, next_page = 1,
      lease_until = clock_timestamp() + interval '120 seconds' where q.id = job.id returning * into job;
    update public.document_registry r set extracted = '{}', page_count = null, checksum = null, extractor_version = null
      where (r.organization_id, r.id) = (job.organization_id, job.document_id);
  end if;

  select r.* into prior from public.document_registry r
    where r.organization_id = job.organization_id and r.id <> job.document_id and r.status = 'ready'
      and r.checksum = sha256 and r.extractor_version = version and not r.search_excluded
      and imprelio_private.document_indexable(r)
    order by r.id limit 1;
  if prior.id is null then
    return jsonb_build_object('duplicate', false, 'next_page', job.next_page);
  end if;

  insert into public.document_content (organization_id, document_id, page_number, native_text, ocr_text, truncated)
    select c.organization_id, job.document_id, c.page_number, c.native_text, c.ocr_text, c.truncated
    from public.document_content c where (c.organization_id, c.document_id) = (prior.organization_id, prior.id)
  on conflict (organization_id, document_id, page_number) do update
    set native_text = excluded.native_text, ocr_text = excluded.ocr_text, truncated = excluded.truncated;
  update public.document_registry r set status = 'ready', checksum = sha256, extractor_version = version,
    page_count = prior.page_count, extracted = prior.extracted, processing_error = null, updated_at = clock_timestamp()
    where (r.organization_id, r.id) = (job.organization_id, job.document_id);
  update public.document_processing_queue q set state = 'ready', error_code = null, updated_at = clock_timestamp(),
    lease_token = null, lease_until = null, next_page = least(coalesce(prior.page_count, 0) + 1, 1001)
    where q.id = job.id;
  return jsonb_build_object('duplicate', true, 'next_page', least(coalesce(prior.page_count, 0) + 1, 1001));
end;
$$;

create function public.imprelio_document_checkpoint(job_id uuid, token uuid, page_number integer, native_text text, ocr_text text,
  truncated boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  job public.document_processing_queue%rowtype := imprelio_private.lock_document_job(job_id, token);
begin
  if job.checksum is null or page_number is null or page_number < 1 or page_number > least(job.next_page, 1000)
    or length(coalesce(native_text, '')) > 24000 or length(coalesce(ocr_text, '')) > 24000 then
    raise exception 'Pagina non valida' using errcode = '22023';
  end if;
  insert into public.document_content as c (organization_id, document_id, page_number, native_text, ocr_text, truncated)
    values (job.organization_id, job.document_id, page_number, coalesce(native_text, ''), coalesce(ocr_text, ''), coalesce(truncated, false))
    on conflict on constraint document_content_pkey do update set
      native_text = excluded.native_text, ocr_text = excluded.ocr_text, truncated = excluded.truncated;
  update public.document_processing_queue q set next_page = greatest(q.next_page, page_number + 1),
    lease_until = clock_timestamp() + interval '120 seconds', updated_at = clock_timestamp() where q.id = job.id;
end;
$$;

create function public.imprelio_document_yield(job_id uuid, token uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare job public.document_processing_queue%rowtype := imprelio_private.lock_document_job(job_id, token);
begin
  update public.document_processing_queue q set state = 'pending', lease_token = null, lease_until = null,
    available_at = clock_timestamp(), updated_at = clock_timestamp() where q.id = job.id;
  update public.document_registry r set status = 'pending', updated_at = clock_timestamp()
    where (r.organization_id, r.id) = (job.organization_id, job.document_id);
end;
$$;

create function public.imprelio_document_finish(job_id uuid, token uuid, sha256 text, version text, page_count integer,
  extracted jsonb, error_code text default null, retryable boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  job public.document_processing_queue%rowtype := imprelio_private.lock_document_job(job_id, token);
  outcome text;
  code text := error_code;
begin
  if error_code is not null and error_code not in ('unsupported_format','encrypted','invalid_format','extraction_limit',
      'original_missing','temporary_failure','processing_failed','empty_content','size_mismatch') then
    code := 'processing_failed';
  end if;
  if (sha256 is not null and sha256 !~ '^[0-9a-f]{64}$') or coalesce(length(version), 0) not between 1 and 80
    or (page_count is not null and (page_count < 1 or page_count < job.next_page - 1))
    or jsonb_typeof(extracted) is distinct from 'object' or octet_length(extracted::text) > 262144
    or (code is null and (sha256 is null or sha256 is distinct from job.checksum
      or version is distinct from job.extractor_version or page_count is distinct from job.next_page - 1)) then
    raise exception 'Risultato non valido' using errcode = '22023';
  end if;
  outcome := case when code is null then 'ready'
    when coalesce(retryable,false) and job.attempts < 4 then 'pending'
    when code = 'extraction_limit' or code = 'empty_content' then 'review'
    else 'error' end;
  update public.document_processing_queue q set state = outcome, error_code = code,
    attempts = least(q.attempts + case when code is null then 0 else 1 end, 5), lease_token = null, lease_until = null,
    available_at = clock_timestamp() + (interval '1 minute' * (2 ^ least(job.attempts, 4))), updated_at = clock_timestamp()
    where q.id = job.id;
  update public.document_registry r set status = outcome, checksum = coalesce(sha256, r.checksum), extractor_version = version,
    page_count = coalesce($5, r.page_count), extracted = case when $6 = '{}'::jsonb then r.extracted else $6 end,
    processing_error = code, updated_at = clock_timestamp()
    where (r.organization_id, r.id) = (job.organization_id, job.document_id);
end;
$$;

create function public.imprelio_document_index_status(org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Ruolo amministratore richiesto' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object('paused', coalesce((select s.paused from imprelio_private.document_index_settings s where s.organization_id = org), false),
      'pending', count(*) filter (where q.state = 'pending'),
      'processing', count(*) filter (where q.state = 'processing'),
      'ready', count(*) filter (where q.state = 'ready'),
      'review', count(*) filter (where q.state = 'review'),
      'error', count(*) filter (where q.state = 'error'),
      'ocr_pages', coalesce(sum(p.ocr_pages), 0),
      'bytes', coalesce(sum(r.size_bytes), 0) + coalesce(sum(p.text_bytes), 0),
      'estimated_seconds', count(*) filter (where q.state in ('pending','processing')) * 30,
      'issues', coalesce((select jsonb_agg(to_jsonb(problem)) from (
        select d.id, coalesce(d.title,d.base_title) as title, j.state as status, j.error_code
        from public.document_processing_queue j join public.document_registry d
          on (d.organization_id,d.id) = (j.organization_id,j.document_id)
        where j.organization_id = org and j.state in ('error','review') and imprelio_private.document_indexable(d)
        order by j.updated_at desc, j.id limit 12
      ) problem), '[]'::jsonb))
    from public.document_processing_queue q join public.document_registry r
      on (r.organization_id, r.id) = (q.organization_id, q.document_id)
    left join lateral (select count(*) filter (where c.ocr_text <> '') as ocr_pages,
      sum(octet_length(c.native_text) + octet_length(c.ocr_text)) as text_bytes
      from public.document_content c where (c.organization_id, c.document_id) = (r.organization_id, r.id)) p on true
    where q.organization_id = org and imprelio_private.document_indexable(r)
  );
end;
$$;

create function public.imprelio_document_index_control(org uuid, action text, document_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare touched integer := 0;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Ruolo amministratore richiesto' using errcode = '42501';
  end if;
  if action in ('pause', 'resume') then
    insert into imprelio_private.document_index_settings values (org, action = 'pause')
      on conflict (organization_id) do update set paused = excluded.paused;
  elsif action = 'backfill' then
    insert into public.document_registry (organization_id, source, source_id, kind, site_id, file_name, mime_type,
      size_bytes, uploaded_by, uploaded_at, record_date, created_at, updated_at, archived,
      operational_status, base_title, structured, status)
    select s.* from imprelio_private.document_source_rows s where s.organization_id = org
      and not exists (select from public.document_registry r
        where (r.organization_id, r.source, r.source_id) = (s.organization_id, s.source, s.source_id))
    order by s.created_at, s.source, s.source_id limit 500 on conflict (organization_id, source, source_id) do nothing;
    get diagnostics touched = row_count;
  elsif action in ('retry', 'retry_all') and (action <> 'retry' or document_id is not null) then
    with restarted as (
      update public.document_processing_queue q set state = 'pending', attempts = 0, available_at = clock_timestamp(),
        next_page = 1, checksum = null, extractor_version = null, error_code = null, updated_at = clock_timestamp()
      from public.document_registry r
      where (r.organization_id, r.id) = (q.organization_id, q.document_id) and q.organization_id = org
        and ((action = 'retry_all' and q.state in ('error','review')) or (action = 'retry' and q.document_id = $3))
        and q.state <> 'processing' and imprelio_private.document_indexable(r)
      returning q.organization_id, q.document_id
    )
    update public.document_registry r set status = 'pending', processing_error = null, updated_at = clock_timestamp()
      from restarted s where (r.organization_id, r.id) = (s.organization_id, s.document_id);
    get diagnostics touched = row_count;
  else
    raise exception 'Comando non valido' using errcode = '22023';
  end if;
  return jsonb_build_object('affected', touched);
end;
$$;

revoke all on function public.imprelio_document_claim(),
  public.imprelio_document_duplicate(uuid,uuid,text,text), public.imprelio_document_checkpoint(uuid,uuid,integer,text,text,boolean),
  public.imprelio_document_yield(uuid,uuid), public.imprelio_document_finish(uuid,uuid,text,text,integer,jsonb,text,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.imprelio_document_claim(),
  public.imprelio_document_duplicate(uuid,uuid,text,text), public.imprelio_document_checkpoint(uuid,uuid,integer,text,text,boolean),
  public.imprelio_document_yield(uuid,uuid), public.imprelio_document_finish(uuid,uuid,text,text,integer,jsonb,text,boolean)
  to service_role;
revoke all on function public.imprelio_document_index_status(uuid), public.imprelio_document_index_control(uuid,text,uuid)
  from public, anon, authenticated;
grant execute on function public.imprelio_document_index_status(uuid), public.imprelio_document_index_control(uuid,text,uuid)
  to authenticated;

-- Confirm an imported draft and create its link in the same transaction.
create function public.imprelio_create_document_draft(org uuid, document_id uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  source_doc public.document_registry%rowtype;
  linked_operation uuid;
  requested_id uuid;
  saved jsonb;
  recognized_kind text;
begin
  if not public.imprelio_document_can_edit(org, document_id) then
    raise exception 'Documento non accessibile' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 65536
    or payload->>'action' is distinct from 'save'
    or payload->>'status' is distinct from 'draft'
    or payload->>'expected_updated_at' is not null
    or coalesce(payload->>'kind', '') not in ('invoice', 'order', 'ddt')
    or jsonb_typeof(payload->'id') is distinct from 'string' then
    raise exception 'Dati della bozza non validi' using errcode = '22023';
  end if;
  requested_id := (payload->>'id')::uuid;
  perform imprelio_private.lock_live_records(org);
  select * into source_doc from public.document_registry r
    where r.organization_id = org and r.id = document_id for update;
  if not found or source_doc.source <> 'intake'
    or source_doc.search_excluded or source_doc.archived or source_doc.status not in ('ready', 'review')
    or not imprelio_private.can_read_document_source(org, source_doc.source, source_doc.source_id) then
    raise exception 'Documento non disponibile per creare una bozza' using errcode = 'P0002';
  end if;
  recognized_kind := source_doc.extracted->>'kind';
  if recognized_kind is distinct from payload->>'kind' then
    raise exception 'Tipo di bozza non valido' using errcode = '22023';
  end if;
  select l.target_id into linked_operation from public.document_links l
    where l.organization_id = org and l.document_id = source_doc.id and l.target_type = 'operation'
      and imprelio_private.can_read_document_link(org, l.target_type, l.target_id)
    order by (l.target_id = requested_id) desc, l.target_id limit 1;
  if found then
    if linked_operation = requested_id then
      select to_jsonb(r) - 'organization_id' into saved from public.operation_records r
        where r.organization_id = org and r.id = linked_operation and r.kind = recognized_kind;
      if found then return saved; end if;
    end if;
    raise exception 'Esiste già una scheda collegata' using errcode = 'PT409';
  end if;
  saved := public.imprelio_operation_write_checked(org, payload);
  if saved is null then raise exception 'Bozza non salvata' using errcode = 'P0002'; end if;
  perform public.imprelio_document_link(org, document_id, 'operation', requested_id, false);
  return saved;
exception when invalid_text_representation then
  raise exception 'Dati della bozza non validi' using errcode = '22023';
end;
$$;
revoke all on function public.imprelio_create_document_draft(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_create_document_draft(uuid,uuid,jsonb) to authenticated;
