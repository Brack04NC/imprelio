create index estimate_pdf_files_ready on public.estimate_pdf_files (organization_id, uploaded_at desc, id)
  where uploaded_at is not null;

-- Both sources retain their existing row policies, including visibility of the estimate's site.
create function public.imprelio_document_page(org uuid, search_term text, doc_kind text, requested_page integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with docs as not materialized (
    select d.id, d.kind, d.file_name, d.mime_type, d.size_bytes, d.site_id, d.created_at,
      'intake'::text as source, d.extraction, s.name as site_name
    from public.document_imports d left join public.sites s on (s.organization_id, s.id) = (d.organization_id, d.site_id)
    where d.organization_id = org and d.uploaded_at is not null
    union all
    select f.id, 'estimate', f.file_name, 'application/pdf', f.size_bytes, f.site_id, f.uploaded_at,
      'estimate-pdf', f.document_extraction, s.name
    from public.estimate_pdf_files f join public.sites s on (s.organization_id, s.id) = (f.organization_id, f.site_id)
    where f.organization_id = org and f.uploaded_at is not null
  ), matching as not materialized (
    select * from docs
    where (doc_kind = '' or kind = doc_kind) and (search_term = '' or exists (
      select from unnest(array[file_name, extraction #>> '{fields,title}', extraction #>> '{fields,number}',
        extraction #>> '{fields,issuer}', extraction #>> '{fields,recipient}', site_name]) val
      where strpos(lower(val), lower(search_term)) > 0
    ))
  ), counts as (
    select (select count(*) from matching) as matched
  ), bounds as (
    select matched, least(greatest(1, requested_page), greatest(1, (matched + 11) / 12)) as page from counts
  ), page_rows as (
    select * from matching order by created_at desc, id, source
    offset (select (page - 1) * 12 from bounds) limit 12
  )
  select jsonb_build_object(
    'matched', matched, 'total', case when doc_kind = '' and search_term = '' then matched else (select count(*) from docs) end,
    'page', page, 'entries', coalesce((select jsonb_agg(jsonb_build_object(
      'id', id, 'kind', kind, 'file_name', file_name, 'mime_type', mime_type, 'size_bytes', size_bytes, 'site_id', site_id,
      'created_at', created_at, 'source', source, 'site_name', site_name, 'extraction', jsonb_build_object('kind', kind,
        'status', coalesce(extraction->>'status', 'unreadable'),
        'fields', coalesce((extraction->'fields') - 'text',
          '{"title":"","number":"","date":"","issuer":"","recipient":"","total":"","currency":""}'::jsonb))
    ) order by created_at desc, id, source) from page_rows), '[]'::jsonb)
  ) from bounds;
$$;

revoke all on function public.imprelio_document_page(uuid, text, text, integer) from public, anon;
grant execute on function public.imprelio_document_page(uuid, text, text, integer) to authenticated;
