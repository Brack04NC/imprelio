-- Restore only additive data for live sources already present in the same company.
-- Source records, original binaries, fingerprints and running jobs remain authoritative.
create function public.imprelio_restore_document_backup(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  dataset text := payload->>'dataset';
  apply_restore boolean := payload->>'operation' = 'restore';
  entry jsonb;
  doc public.document_registry%rowtype;
  origin_id uuid;
  page integer;
  relation_type text;
  relation_id uuid;
  relation_key text;
  planned_links jsonb := '{}';
  document_plan jsonb;
  fingerprint_matches boolean;
  has_additions boolean;
  backup_tags text[];
  backup_extracted jsonb;
  ready integer := 0;
  duplicates integer := 0;
  blocked integer := 0;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Il ripristino è riservato agli amministratori' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 2500000
    or (payload->>'source_org')::uuid is distinct from org
    or coalesce(payload->>'type','') <> 'documents'
    or coalesce(payload->>'operation','') not in ('preview','restore')
    or coalesce(dataset,'') not in ('document_registry','document_content','document_links')
    or jsonb_typeof(payload->'rows') is distinct from 'array' or jsonb_array_length(payload->'rows') > 100 then
    raise exception 'Dati documentali del backup non validi' using errcode = '22023';
  end if;
  if apply_restore then perform imprelio_private.lock_live_records(org); end if;

  for entry in select value from jsonb_array_elements(payload->'rows') loop
    origin_id := (entry->>'source_id')::uuid;
    if jsonb_typeof(entry) is distinct from 'object' or origin_id is null
      or coalesce(entry->>'source','') not in ('intake','estimate-pdf','estimate-quote','operation') then
      raise exception 'Riferimento documentale non valido' using errcode = '22023';
    end if;
    if apply_restore then
      select r.* into doc from public.document_registry r
      where r.organization_id = org and r.source = entry->>'source' and r.source_id = origin_id
      for update;
    else
      select r.* into doc from public.document_registry r
      where r.organization_id = org and r.source = entry->>'source' and r.source_id = origin_id;
    end if;
    if doc.id is null or not imprelio_private.can_read_document_source(org, doc.source, doc.source_id) then
      blocked := blocked + 1;
      continue;
    end if;
    fingerprint_matches := not doc.search_excluded and doc.status in ('ready','review','error')
      and doc.processing_error is distinct from 'original_missing'
      and doc.checksum is not null and doc.checksum is not distinct from entry->>'checksum'
      and doc.extractor_version is not null and doc.extractor_version is not distinct from entry->>'extractor_version'
      and doc.source in ('intake','estimate-pdf')
      and exists (select from storage.objects s
        where s.bucket_id = case doc.source when 'intake' then 'document-originals' else 'estimate-source-pdfs' end
          and s.name = org::text || '/' || doc.source_id::text
            || case doc.source when 'intake' then imprelio_private.document_file_suffix(doc.mime_type) else '.pdf' end
          and s.metadata->>'size' = doc.size_bytes::text and lower(s.metadata->>'mimetype') = doc.mime_type);

    if dataset = 'document_registry' then
      if exists (select from jsonb_each(entry) as v where
          (v.key in ('title','description','author','notes') and jsonb_typeof(v.value) not in ('string','null'))
          or (v.key in ('search_excluded','archived') and jsonb_typeof(v.value) <> 'boolean'))
        or length(entry->>'title') > 250 or length(entry->>'description') > 2000
        or length(entry->>'author') > 160 or length(entry->>'notes') > 2000
        or jsonb_typeof(entry->'tags') is distinct from 'array' or jsonb_array_length(entry->'tags') > 20
        or exists (select from jsonb_array_elements(entry->'tags') tag
          where jsonb_typeof(tag) <> 'string' or length(btrim(tag #>> '{}')) not between 1 and 60)
        or coalesce(jsonb_typeof(entry->'extracted'),'null') not in ('object','null')
        or octet_length((entry->'extracted')::text) > 262144 then
        raise exception 'Metadati documentali non validi' using errcode = '22023';
      end if;
      backup_tags := array(select distinct btrim(value) from jsonb_array_elements_text(entry->'tags') order by 1);
      backup_extracted := coalesce(nullif(entry->'extracted','null'::jsonb),'{}'::jsonb);
      has_additions := (doc.title is null and coalesce(btrim(entry->>'title'),'') <> '')
        or (doc.description = '' and coalesce(btrim(entry->>'description'),'') <> '')
        or (doc.author = '' and coalesce(btrim(entry->>'author'),'') <> '')
        or (doc.notes = '' and coalesce(btrim(entry->>'notes'),'') <> '')
        or (cardinality(doc.tags) = 0 and cardinality(backup_tags) > 0)
        or (fingerprint_matches and doc.extracted = '{}'::jsonb and backup_extracted <> '{}'::jsonb
          and not coalesce((entry->>'search_excluded')::boolean,false))
        or (not doc.search_excluded and coalesce((entry->>'search_excluded')::boolean,false))
        or (doc.source <> 'operation' and not doc.archived and coalesce((entry->>'archived')::boolean,false));
      if not has_additions then
        duplicates := duplicates + 1;
        continue;
      end if;
      if apply_restore then
        update public.document_registry r set
          title = coalesce(r.title, nullif(btrim(entry->>'title'),'')),
          description = coalesce(nullif(r.description,''), btrim(entry->>'description'),''),
          author = coalesce(nullif(r.author,''), btrim(entry->>'author'),''),
          notes = coalesce(nullif(r.notes,''), btrim(entry->>'notes'),''),
          tags = case when cardinality(r.tags) = 0 then backup_tags else r.tags end,
          extracted = case when fingerprint_matches and r.extracted = '{}'::jsonb
            and not coalesce((entry->>'search_excluded')::boolean,false) then backup_extracted else r.extracted end,
          search_excluded = r.search_excluded or coalesce((entry->>'search_excluded')::boolean,false),
          archived = r.archived or (r.source <> 'operation' and coalesce((entry->>'archived')::boolean,false)),
          updated_at = clock_timestamp()
        where r.organization_id = org and r.id = doc.id;
      end if;
    elsif dataset = 'document_content' then
      page := (entry->>'page_number')::integer;
      if page is null or page not between 1 and 1000 or exists (
        select from jsonb_each(entry) as v
        where (v.key in ('native_text','ocr_text') and jsonb_typeof(v.value) not in ('string','null'))
          or (v.key = 'truncated' and jsonb_typeof(v.value) <> 'boolean')
      ) or length(entry->>'native_text') > 24000 or length(entry->>'ocr_text') > 24000 then
        raise exception 'Pagina non valida nel backup' using errcode = '22023';
      end if;
      if not fingerprint_matches or page > coalesce(doc.page_count, 0) then
        blocked := blocked + 1;
        continue;
      end if;
      if exists (select from public.document_content c
        where c.organization_id = org and c.document_id = doc.id and c.page_number = page) then
        duplicates := duplicates + 1;
        continue;
      end if;
      if apply_restore then
        insert into public.document_content (organization_id, document_id, page_number, native_text, ocr_text, truncated)
        values (org, doc.id, page, coalesce(entry->>'native_text',''), coalesce(entry->>'ocr_text',''),
          coalesce((entry->>'truncated')::boolean,false))
        on conflict do nothing;
        if not found then duplicates := duplicates + 1; continue; end if;
      end if;
    else
      relation_type := entry->>'target_type';
      relation_id := (entry->>'target_id')::uuid;
      if relation_id is null or coalesce(relation_type,'') not in ('site','client','intervention','operation') then
        raise exception 'Collegamento non valido nel backup' using errcode = '22023';
      end if;
      if not imprelio_private.can_read_document_link(org, relation_type, relation_id)
        or (relation_type = 'intervention' and imprelio_private.is_trashed(org, 'intervention', relation_id)) then
        blocked := blocked + 1;
        continue;
      end if;
      relation_key := relation_type || ':' || relation_id::text;
      document_plan := coalesce(planned_links->(doc.id::text),'[]'::jsonb);
      if document_plan ? relation_key or exists (select from public.document_links l
        where l.organization_id = org and l.document_id = doc.id and l.target_type = relation_type and l.target_id = relation_id) then
        duplicates := duplicates + 1;
        continue;
      end if;
      if 100 <= jsonb_array_length(document_plan) + (select count(*) from public.document_links l
        where l.organization_id = org and l.document_id = doc.id) then
        blocked := blocked + 1;
        continue;
      end if;
      if apply_restore then
        insert into public.document_links (organization_id, document_id, target_type, target_id)
        values (org, doc.id, relation_type, relation_id)
        on conflict do nothing;
        if not found then duplicates := duplicates + 1; continue; end if;
      else
        planned_links := jsonb_set(planned_links, array[doc.id::text], document_plan || to_jsonb(relation_key));
      end if;
    end if;
    ready := ready + 1;
  end loop;
  return jsonb_build_object(dataset, jsonb_build_object('ready',ready,'duplicates',duplicates,'blocked',blocked));
exception when invalid_text_representation or numeric_value_out_of_range or check_violation or not_null_violation then
  raise exception 'Controlla i dati documentali del backup' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_restore_document_backup(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_restore_document_backup(uuid,jsonb) to authenticated;
