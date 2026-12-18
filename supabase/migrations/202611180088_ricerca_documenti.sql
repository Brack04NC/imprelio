create extension if not exists pg_trgm with schema extensions;

create function imprelio_private.document_metadata_text(display_title text, file_name text, description text, author text,
  notes text, tags text[], structured jsonb, extracted jsonb)
returns text language sql immutable parallel safe set search_path = '' as $$
  select lower(coalesce(display_title, '') || ' ' || coalesce(file_name, '') || ' ' || description || ' ' ||
    author || ' ' || notes || ' ' || array_to_string(tags, ' ') || ' ' ||
    structured::text || ' ' || coalesce((extracted->'fields')::text, ''))
$$;
revoke all on function imprelio_private.document_metadata_text(text,text,text,text,text,text[],jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function imprelio_private.document_metadata_text(text,text,text,text,text,text[],jsonb,jsonb) to authenticated;

-- Supabase usually installs extensions in extensions, while existing installations may use another schema.
do $$
declare
  trgm_schema text;
begin
  select n.nspname into strict trgm_schema from pg_catalog.pg_extension e join pg_catalog.pg_namespace n on n.oid = e.extnamespace
    where e.extname = 'pg_trgm';
  execute format('create index document_registry_metadata_trgm on public.document_registry using gin
    (imprelio_private.document_metadata_text(coalesce(title,base_title),file_name,description,author,notes,tags,structured,extracted) %I.gin_trgm_ops)
    where not search_excluded', trgm_schema);
  execute format('create index document_content_native_trgm on public.document_content using gin (lower(native_text) %I.gin_trgm_ops)
    where native_text <> %L', trgm_schema, '');
  execute format('create index document_content_ocr_trgm on public.document_content using gin (lower(ocr_text) %I.gin_trgm_ops)
    where ocr_text <> %L', trgm_schema, '');
  execute format('create index document_related_clients_trgm on public.clients using gin (lower(name) %I.gin_trgm_ops)', trgm_schema);
  execute format('create index document_related_sites_trgm on public.sites using gin (lower(name || %L || city || %L || address) %I.gin_trgm_ops)',
    ' ', ' ', trgm_schema);
  execute format('create index document_related_interventions_trgm on public.interventions using gin (lower(zone || %L || notes) %I.gin_trgm_ops)',
    ' ', trgm_schema);
end;
$$;

create index document_registry_exact_title on public.document_registry
  (organization_id, lower(coalesce(title,base_title)), created_at desc, id) where not search_excluded;

create function imprelio_private.document_snippet(body text, term text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select case when position > 80 then '…' else '' end
    || substring(body from greatest(1, position - 79) for 280)
    || case when length(body) > greatest(1, position - 79) + 279 then '…' else '' end
  from (select strpos(lower(body), lower(term)) as position) hit
$$;
revoke all on function imprelio_private.document_snippet(text,text) from public, anon, authenticated;
grant execute on function imprelio_private.document_snippet(text,text) to authenticated;

-- Use explicit, set-based access checks inside the search so that PostgreSQL can
-- use trigram indexes before evaluating document visibility. Table RLS stays in
-- effect for direct reads. Every source and link is confined to the same tenant.
create function imprelio_private.document_search_live(r public.document_registry)
returns boolean language sql stable as $$
  select not exists (select from imprelio_private.trashed_records t
      where t.organization_id = r.organization_id and t.entity = 'site' and t.id = r.site_id)
    and (case r.source
      when 'intake' then exists (select from public.document_imports f
        where f.organization_id = r.organization_id and f.id = r.source_id and f.uploaded_at is not null)
      when 'estimate-pdf' then exists (select from public.estimate_pdf_files f
        where f.organization_id = r.organization_id and f.id = r.source_id and f.uploaded_at is not null)
      when 'estimate-quote' then exists (select from public.estimate_quotes q
        where q.organization_id = r.organization_id and q.id = r.source_id)
      when 'operation' then exists (select from public.operation_records o
        where o.organization_id = r.organization_id and o.id = r.source_id and o.kind in ('invoice','order','ddt','estimate'))
      else false end)
    and not exists (select from imprelio_private.trashed_records t
      where t.organization_id = r.organization_id and t.id = r.source_id and t.entity = case r.source
        when 'intake' then 'document_import' when 'estimate-pdf' then 'estimate_pdf'
        when 'estimate-quote' then 'quote' when 'operation' then 'operation' end)
$$;
revoke all on function imprelio_private.document_search_live(public.document_registry) from public, anon, authenticated, service_role;

create function public.imprelio_search_documents(org uuid, term text default '', filters jsonb default '{}', page integer default 1)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  member_role text := imprelio_private.organization_role(org);
  accounts_allowed boolean := imprelio_private.can_use_accounts(org);
  can_plan_all boolean := member_role in ('admin','coordinator','site_manager');
  can_see_all_sites boolean := can_plan_all or member_role in ('accounting','personnel','warehouse');
  assigned_sites uuid[] := '{}';
  can_plan_assigned boolean := member_role = 'foreman';
  all_assigned boolean := false;
  needle text := lower(btrim(coalesce(term, '')));
  pattern text;
  page_num integer := coalesce(page, 1);
  candidate_limit integer;
  filter_kind text := nullif(filters->>'kind', '');
  filter_site uuid := nullif(filters->>'site_id', '')::uuid;
  filter_client uuid := nullif(filters->>'client_id', '')::uuid;
  filter_status text := nullif(filters->>'status', '');
  filter_match text := nullif(filters->>'match_source', '');
  filter_start date := nullif(filters->>'start_date', '')::date;
  filter_end date := nullif(filters->>'end_date', '')::date;
begin
  if member_role is null then
    raise exception 'Azienda non accessibile' using errcode = '42501';
  end if;
  if length(needle) > 250 or page_num not between 1 and 1000 or jsonb_typeof(filters) is distinct from 'object'
    or (filter_start is not null and filter_end is not null and filter_start > filter_end)
    or coalesce(filter_match, '') not in ('','metadata','native','ocr','linked') then
    raise exception 'Ricerca non valida' using errcode = '22023';
  end if;

  candidate_limit := 12 * page_num + 1;
  if can_plan_assigned then
    select m.all_sites, m.site_ids into all_assigned, assigned_sites
    from public.organization_members m where m.organization_id = org and m.user_id = auth.uid() and m.active;
  end if;

  -- Skip content, related records and ranking for the default listing. The list
  -- can scan the organization/date index directly and asks for one extra result.
  if needle = '' then
    return (
      with listing as materialized (
        select r.id, r.source, r.source_id, r.kind, coalesce(r.title, r.base_title) as title,
          ''::text as snippet, 'metadata'::text as match_source, null::integer as page_number,
          r.created_at, r.status, r.site_id, r.archived
        from public.document_registry r
        where r.organization_id = org and accounts_allowed and imprelio_private.document_search_live(r)
          and (filter_kind is null or r.kind = filter_kind)
          and (filter_status is null or r.status = filter_status)
          and (filter_site is null or r.site_id = filter_site)
          and (filter_start is null or coalesce(r.record_date, (r.created_at at time zone 'UTC')::date) >= filter_start)
          and (filter_end is null or coalesce(r.record_date, (r.created_at at time zone 'UTC')::date) <= filter_end)
          and (filter_client is null or exists (select from public.sites s
            where s.organization_id = org and s.id = r.site_id and s.client_id = filter_client
              and not exists (select from imprelio_private.trashed_records t where t.organization_id = org
                and t.entity = 'client' and t.id = filter_client))
            or exists (select from public.document_links l where l.organization_id = org and l.document_id = r.id
              and l.target_type = 'client' and l.target_id = filter_client
              and exists (select from public.clients c where c.organization_id = org and c.id = filter_client)
              and not exists (select from imprelio_private.trashed_records t where t.organization_id = org
                and t.entity = 'client' and t.id = filter_client)))
        order by r.created_at desc, r.id limit 13 offset (page_num - 1) * 12
      )
      select jsonb_build_object('page', page_num, 'has_more', (select count(*) > 12 from listing), 'results',
        coalesce((select jsonb_agg(to_jsonb(row) order by row.created_at desc, row.id)
          from (select * from listing order by created_at desc, id limit 12) row), '[]'::jsonb))
    );
  end if;

  pattern := '%' || replace(replace(replace(needle, chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%';
  return (
    with documents as not materialized (
      select r.* from public.document_registry r
      where accounts_allowed and r.organization_id = org and not r.search_excluded and imprelio_private.document_search_live(r)
        and (filter_kind is null or r.kind = filter_kind)
        and (filter_status is null or r.status = filter_status)
        and (filter_site is null or r.site_id = filter_site)
        and (filter_start is null or coalesce(r.record_date, (r.created_at at time zone 'UTC')::date) >= filter_start)
        and (filter_end is null or coalesce(r.record_date, (r.created_at at time zone 'UTC')::date) <= filter_end)
        and (filter_client is null or exists (select from public.sites s
          where s.organization_id = org and s.id = r.site_id and s.client_id = filter_client
              and not exists (select from imprelio_private.trashed_records t where t.organization_id = org
                and t.entity = 'client' and t.id = filter_client))
          or exists (select from public.document_links l where l.organization_id = org and l.document_id = r.id
            and l.target_type = 'client' and l.target_id = filter_client
              and exists (select from public.clients c where c.organization_id = org and c.id = filter_client)
              and not exists (select from imprelio_private.trashed_records t where t.organization_id = org
                and t.entity = 'client' and t.id = filter_client)))
    ), exact_metadata as materialized (
      select r.id from documents r
      where (filter_match is null or filter_match = 'metadata')
        and lower(coalesce(r.title,r.base_title)) = needle
      order by r.created_at desc, r.id limit candidate_limit
    ), missing_metadata as materialized (
      select candidate_limit - count(*) as amount from exact_metadata
    ), recent_metadata as materialized (
      select r.* from documents r
      where (filter_match is null or filter_match = 'metadata') and (select amount > 0 from missing_metadata)
        and lower(coalesce(r.title,r.base_title)) <> needle
      order by r.created_at desc, r.id limit least(512, greatest(64, candidate_limit * 3))
    ), metadata_probe as materialized (
      select r.id from recent_metadata r
      where imprelio_private.document_metadata_text(coalesce(r.title,r.base_title),r.file_name,
          r.description,r.author,r.notes,r.tags,r.structured,r.extracted) like pattern
      order by r.created_at desc, r.id limit (select amount from missing_metadata)
    ), metadata_ids as materialized (
      select id, 0 as priority from exact_metadata
      union all
      select id, 1 from metadata_probe
      where (select count(*) from metadata_probe) >= (select amount from missing_metadata)
      union all
      (select r.id, 1 from documents r
      where (filter_match is null or filter_match = 'metadata')
        and (select count(*) from metadata_probe) < (select amount from missing_metadata)
        and lower(coalesce(r.title,r.base_title)) <> needle
        and imprelio_private.document_metadata_text(coalesce(r.title,r.base_title),r.file_name,
          r.description,r.author,r.notes,r.tags,r.structured,r.extracted) like pattern
      order by r.created_at desc, r.id limit (select amount from missing_metadata))
    ), metadata_matches as materialized (
      select r.id, r.source, r.source_id, r.kind, coalesce(r.title, r.base_title) as title,
        null::text as body, 'metadata'::text as match_source, null::integer as page_number,
        r.created_at, r.status, r.site_id, r.archived, m.priority
      from metadata_ids m join public.document_registry r on r.organization_id = org and r.id = m.id
    ), missing_content as materialized (
      select candidate_limit - count(*) as amount from metadata_matches
    ), recent as materialized (
      -- A probe bounded by document count makes very broad text queries cheap.
      -- Using the same ordering as the final page makes a full probe exact.
      select r.id, r.source, r.source_id, r.kind, coalesce(r.title,r.base_title) as title,
        r.created_at, r.status, r.site_id, r.archived
      from documents r
      where (select amount > 0 from missing_content) and coalesce(filter_match,'native') in ('native','ocr')
        and not exists (select from metadata_matches m where m.id = r.id)
      order by r.created_at desc, r.id limit least(512, greatest(64, candidate_limit * 3))
    ), native_recent as materialized (
      select r.id, r.source, r.source_id, r.kind, r.title, null::text as body, 'native'::text as match_source,
        c.page_number, r.created_at, r.status, r.site_id, r.archived, 2 as priority
      from recent r cross join lateral (
        select c.page_number from public.document_content c
        where c.organization_id = org and c.document_id = r.id and c.native_text <> '' and lower(c.native_text) like pattern
        order by c.page_number limit 1
      ) c
      where filter_match is null or filter_match = 'native'
      order by r.created_at desc, r.id limit (select amount from missing_content)
    ), native_matches as materialized (
      select * from native_recent where (select count(*) from native_recent) >= (select amount from missing_content)
      union all
      (select m.* from (
        select distinct on (r.id) r.id, r.source, r.source_id, r.kind, coalesce(r.title, r.base_title),
          null::text, 'native'::text, c.page_number, r.created_at, r.status, r.site_id, r.archived, 2
        from public.document_content c join documents r on r.id = c.document_id
        where (select count(*) from native_recent) < (select amount from missing_content)
          and c.organization_id = org and (filter_match is null or filter_match = 'native')
          and c.native_text <> '' and lower(c.native_text) like pattern
          and not exists (select from metadata_matches m where m.id = r.id)
        order by r.id, c.page_number
      ) m order by m.created_at desc, m.id limit (select amount from missing_content))
    ), missing_ocr as materialized (
      select (select amount from missing_content) - count(*) as amount from native_matches
    ), ocr_recent as materialized (
      select r.id, r.source, r.source_id, r.kind, r.title, null::text as body, 'ocr'::text as match_source,
        c.page_number, r.created_at, r.status, r.site_id, r.archived, 3 as priority
      from recent r cross join lateral (
        select c.page_number from public.document_content c
        where c.organization_id = org and c.document_id = r.id and c.ocr_text <> '' and lower(c.ocr_text) like pattern
        order by c.page_number limit 1
      ) c
      where (filter_match is null or filter_match = 'ocr')
        and not exists (select from native_matches m where m.id = r.id)
      order by r.created_at desc, r.id limit (select amount from missing_ocr)
    ), ocr_matches as materialized (
      select * from ocr_recent where (select count(*) from ocr_recent) >= (select amount from missing_ocr)
      union all
      (select m.* from (
        select distinct on (r.id) r.id, r.source, r.source_id, r.kind, coalesce(r.title, r.base_title),
          null::text, 'ocr'::text, c.page_number, r.created_at, r.status, r.site_id, r.archived, 3
        from public.document_content c join documents r on r.id = c.document_id
        where (select count(*) from ocr_recent) < (select amount from missing_ocr)
          and c.organization_id = org and (filter_match is null or filter_match = 'ocr')
          and c.ocr_text <> '' and lower(c.ocr_text) like pattern
          and not exists (select from metadata_matches m where m.id = r.id)
          and not exists (select from native_matches m where m.id = r.id)
        order by r.id, c.page_number
      ) m order by m.created_at desc, m.id limit (select amount from missing_ocr))
    ), missing_related as materialized (
      select (select amount from missing_ocr) > count(*) as keep_searching from ocr_matches
    ), related as materialized (
      select 'client'::text as kind, c.id, c.name as title, c.name as detail, null::uuid as site_id, c.id as client_id
      from public.clients c where accounts_allowed and c.organization_id = org and lower(c.name) like pattern
        and not exists (select from imprelio_private.trashed_records t
          where (t.organization_id,t.entity,t.id) = (org,'client',c.id))
        and (select keep_searching from missing_related) and (filter_match is null or filter_match = 'linked')
      union all
      select 'site', s.id, s.name, s.name || ' ' || s.city || ' ' || s.address, s.id, s.client_id
      from public.sites s where s.organization_id = org
        and (can_see_all_sites or (can_plan_assigned and (all_assigned or s.id = any(assigned_sites))))
        and not exists (select from imprelio_private.trashed_records t
          where (t.organization_id,t.entity,t.id) = (org,'site',s.id))
        and (lower(s.name || ' ' || s.city || ' ' || s.address) like pattern or exists (
          select from public.clients c where accounts_allowed and c.organization_id = org and c.id = s.client_id
            and lower(c.name) like pattern and not exists (select from imprelio_private.trashed_records t
              where (t.organization_id,t.entity,t.id) = (org,'client',c.id))))
        and (select keep_searching from missing_related) and (filter_match is null or filter_match = 'linked')
      union all
      select 'intervention', i.id, coalesce(nullif(i.zone, ''), 'Intervento'), i.zone || ' ' || i.notes, i.site_id, null::uuid
      from public.interventions i where i.organization_id = org and lower(i.zone || ' ' || i.notes) like pattern
        and (can_plan_all or (can_plan_assigned and (all_assigned or i.site_id = any(assigned_sites))))
        and not exists (select from imprelio_private.trashed_records t where t.organization_id = org
          and ((t.entity = 'intervention' and t.id = i.id) or (t.entity = 'site' and t.id = i.site_id)))
        and (select keep_searching from missing_related) and (filter_match is null or filter_match = 'linked')
      union all
      select 'operation', r.source_id, r.base_title,
        imprelio_private.document_metadata_text(coalesce(r.title,r.base_title),r.file_name,r.description,r.author,r.notes,r.tags,r.structured,r.extracted),
        r.site_id, null::uuid
      from public.document_registry r
      where accounts_allowed and r.organization_id = org and r.source = 'operation' and not r.search_excluded
        and imprelio_private.document_search_live(r)
        and (select keep_searching from missing_related) and (filter_match is null or filter_match = 'linked')
        and imprelio_private.document_metadata_text(coalesce(r.title,r.base_title),r.file_name,r.description,r.author,r.notes,r.tags,r.structured,r.extracted) like pattern
    ), linked_ids as not materialized (
      select l.document_id, a.title, a.detail from related a join public.document_links l
        on l.organization_id = org and l.target_id = a.id and l.target_type = a.kind
      union all
      select r.id, a.title, a.detail from related a join documents r on r.site_id = a.id and a.kind = 'site'
    ), linked_matches as not materialized (
      select r.id, r.source, r.source_id, r.kind, coalesce(r.title,r.base_title),
        l.detail, 'linked'::text, null::integer,
        r.created_at, r.status, r.site_id, r.archived, 4
      from linked_ids l join documents r on r.id = l.document_id
    ), all_matches as (
      select * from metadata_matches union all select * from native_matches union all select * from ocr_matches
      union all select * from linked_matches
    ), best as (
      select distinct on (id) * from all_matches order by id, priority, page_number, body
    ), report as materialized (
      select * from (
        select * from best
        union all
        select null::uuid, a.kind, a.id, a.kind, a.title, a.detail,
          'linked'::text, null::integer, null::timestamptz, null::text, a.site_id, false, 5
        from related a where a.kind <> 'operation' and (filter_kind is null or a.kind = filter_kind)
          and (filter_site is null or a.site_id = filter_site) and (filter_client is null or a.client_id = filter_client)
          and filter_status is null and filter_start is null and filter_end is null
      ) r order by priority, created_at desc nulls last, id, source, source_id
      limit 13 offset (page_num - 1) * 12
    )
    select jsonb_build_object('page', page_num, 'has_more', (select count(*) > 12 from report), 'results',
      coalesce((select jsonb_agg(
          (to_jsonb(r) - 'priority' - 'body') || jsonb_build_object('snippet', imprelio_private.document_snippet(
            coalesce(case r.match_source
              when 'metadata' then imprelio_private.document_metadata_text(coalesce(d.title,d.base_title),d.file_name,
                d.description,d.author,d.notes,d.tags,d.structured,d.extracted)
              when 'native' then c.native_text
              when 'ocr' then c.ocr_text
              else r.body end, ''), needle))
          order by r.priority, r.created_at desc nulls last, r.id, r.source, r.source_id)
        from (select * from report order by priority, created_at desc nulls last, id, source, source_id limit 12) r
        left join public.document_registry d on d.organization_id = org and d.id = r.id and r.match_source = 'metadata'
        left join public.document_content c on c.organization_id = org and c.document_id = r.id and c.page_number = r.page_number),
        '[]'::jsonb))
  );
end;
$$;
revoke all on function public.imprelio_search_documents(uuid,text,jsonb,integer) from public, anon, authenticated;
grant execute on function public.imprelio_search_documents(uuid,text,jsonb,integer) to authenticated;
