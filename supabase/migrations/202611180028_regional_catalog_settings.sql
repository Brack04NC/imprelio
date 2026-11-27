-- A null organization identifies an operator-managed catalog from migration 026.
alter table imprelio_private.regional_catalogs
  add column organization_id uuid references public.organizations(id) on delete cascade,
  drop constraint regional_catalogs_region_code_check,
  drop constraint regional_catalogs_region_code_sha256_key,
  drop constraint regional_catalogs_source_url_check,
  drop constraint regional_catalogs_workbook_url_check,
  add check (region_code ~ '^(0[1-9]|1[0-9]|20)$'),
  add check (source_url ~ '^https://([A-Za-z0-9-]+[.])+[A-Za-z][A-Za-z0-9-]*([/?#][^[:space:]]*)?$' and length(source_url) <= 500),
  add check (workbook_url ~ '^https://([A-Za-z0-9-]+[.])+[A-Za-z][A-Za-z0-9-]*([/?#][^[:space:]]*)?$' and length(workbook_url) <= 500);

alter table imprelio_private.regional_catalog_entries
  drop constraint regional_catalog_entries_catalog_id_fkey,
  add foreign key (catalog_id) references imprelio_private.regional_catalogs(id) on delete cascade;

create unique index regional_catalog_digest_scope on imprelio_private.regional_catalogs
  (organization_id, region_code, sha256) nulls not distinct;

create table imprelio_private.regional_catalog_sources (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  region_code text not null check (region_code ~ '^(0[1-9]|1[0-9]|20)$'),
  source_url text not null check (source_url ~ '^https://([A-Za-z0-9-]+[.])+[A-Za-z][A-Za-z0-9-]*([/?#][^[:space:]]*)?$' and length(source_url) <= 500),
  updated_at timestamptz not null default now(),
  last_checked_at timestamptz,
  last_checked_sha256 text check (last_checked_sha256 ~ '^[0-9a-f]{64}$'),
  last_checked_matches boolean,
  primary key (organization_id, region_code)
);

alter table imprelio_private.regional_catalog_sources enable row level security;
revoke all on imprelio_private.regional_catalog_sources from public, anon, authenticated;

create or replace view imprelio_private.published_regional_catalogs as
  select id, region_code, edition, title, decision, source_url, workbook_url, valid_from, valid_to, sha256, organization_id, published_at
  from imprelio_private.regional_catalogs where published_at is not null;
revoke all on imprelio_private.published_regional_catalogs from public, anon, authenticated;

create function public.imprelio_regional_catalog_settings(org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  return jsonb_build_object('available', true, 'enabled', imprelio_private.regional_pricing_enabled(org),
    'sources', coalesce((select jsonb_agg(to_jsonb(s) - 'organization_id' order by s.region_code)
      from imprelio_private.regional_catalog_sources as s where s.organization_id = org), '[]'::jsonb),
    'catalogs', coalesce((select jsonb_agg(to_jsonb(c) order by c.region_code, c.valid_from desc, c.imported_at desc, c.id)
      from (select c.id, c.region_code, c.edition, c.title, c.decision, c.source_url, c.workbook_url, c.valid_from, c.valid_to,
        c.sha256, c.organization_id, c.imported_at, c.published_at,
        (select count(*) from imprelio_private.regional_catalog_entries as e where e.catalog_id = c.id) as entries_count
        from imprelio_private.regional_catalogs as c where c.published_at is not null
          and (c.organization_id = org or c.organization_id is null)) as c), '[]'::jsonb));
end;
$$;

create function public.imprelio_regional_source_set(org uuid, selected_region text, url text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if selected_region is null or selected_region !~ '^(0[1-9]|1[0-9]|20)$' or url is null
    or url !~ '^https://([A-Za-z0-9-]+[.])+[A-Za-z][A-Za-z0-9-]*([/?#][^[:space:]]*)?$' or length(url) > 500 then
    raise exception 'Regione o fonte non valida' using errcode = '22023';
  end if;
  insert into imprelio_private.regional_catalog_sources as current (organization_id, region_code, source_url)
    values (org, selected_region, url)
    on conflict (organization_id, region_code) do update set source_url = excluded.source_url, updated_at = now(),
      last_checked_at = null, last_checked_sha256 = null, last_checked_matches = null
      where current.source_url is distinct from excluded.source_url;
end;
$$;

create function public.imprelio_regional_marche_check(org uuid, fingerprint text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare verified boolean := fingerprint = '148e55cf620f754047e461986918646bc91975563f8827cc6ebc7c19caabf9a4';
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if fingerprint is null or fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'Impronta del file non valida' using errcode = '22023';
  end if;
  insert into imprelio_private.regional_catalog_sources (organization_id, region_code, source_url,
    last_checked_at, last_checked_sha256, last_checked_matches)
    values (org, '11', 'https://www.regione.marche.it/Regione-Utile/Edilizia-e-Lavori-Pubblici/Prezzario-regionale-lavori-pubblici',
      now(), fingerprint, verified)
    on conflict (organization_id, region_code) do update set last_checked_at = excluded.last_checked_at,
      last_checked_sha256 = excluded.last_checked_sha256, last_checked_matches = excluded.last_checked_matches;
  return verified;
end;
$$;

create function public.imprelio_regional_catalog_import(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  selected_region text := payload->>'region_code';
  fingerprint text := payload->>'sha256';
  release text := btrim(payload->>'edition');
  reference text := btrim(payload->>'reuse_reference');
  workbook_kind text := payload->>'format';
  source text;
  workbook text;
  decision text := 'Importazione aziendale da CSV';
  starts_on date;
  ends_on date;
  saved_id uuid;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 35000000
    or coalesce(selected_region, '') !~ '^(0[1-9]|1[0-9]|20)$' or coalesce(fingerprint, '') !~ '^[0-9a-f]{64}$'
    or coalesce(length(release), 0) not between 1 and 40 or coalesce(length(reference), 0) not between 1 and 700
    or coalesce(workbook_kind, '') not in ('csv', 'marche_xlsx')
    or jsonb_typeof(payload->'entries') is distinct from 'array' then
    raise exception 'Dati di importazione non validi' using errcode = '22023';
  end if;
  if jsonb_array_length(payload->'entries') not between 1 and 20000
    or coalesce(length(btrim(payload->>'title')), 0) not between 1 and 160 then
    raise exception 'Dati di importazione non validi' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:regional-catalog:' || org::text, 0));
  if workbook_kind = 'marche_xlsx' then
    if selected_region <> '11' or fingerprint <> '148e55cf620f754047e461986918646bc91975563f8827cc6ebc7c19caabf9a4'
      or jsonb_array_length(payload->'entries') <> 18538 then
      raise exception 'Il file Excel Marche non corrisponde all’edizione verificata' using errcode = '22023';
    end if;
    source := 'https://www.regione.marche.it/Regione-Utile/Edilizia-e-Lavori-Pubblici/Prezzario-regionale-lavori-pubblici';
    workbook := 'https://www.regione.marche.it/portals/0/ITE/PREZZARIO/2026/File%204.xlsx';
    decision := 'Copia aziendale · DGR Marche 833 del 29 giugno 2026';
    release := '2026';
    starts_on := '2026-07-01';
    ends_on := '2026-12-31';
  else
    select s.source_url into source from imprelio_private.regional_catalog_sources as s
      where s.organization_id = org and s.region_code = selected_region;
    if source is null then raise exception 'Aggiungi la fonte della regione prima di importare' using errcode = 'P0002'; end if;
    workbook := source;
    starts_on := (payload->>'valid_from')::date;
    ends_on := (payload->>'valid_to')::date;
    if starts_on is null or ends_on is null or starts_on > ends_on then
      raise exception 'Periodo di validità non valido' using errcode = '22023';
    end if;
  end if;

  select c.id into saved_id from imprelio_private.regional_catalogs as c
    where c.organization_id = org and c.region_code = selected_region and c.sha256 = fingerprint;
  if saved_id is not null then return jsonb_build_object('id', saved_id, 'imported', false); end if;

  if exists (select from jsonb_to_recordset(payload->'entries') as e(code text)
    group by imprelio_private.regional_code_key(e.code) having count(*) > 1) then
    raise exception 'Il file contiene codici duplicati' using errcode = '22023';
  end if;
  saved_id := gen_random_uuid();
  insert into imprelio_private.regional_catalogs (id, organization_id, region_code, edition, title, decision,
    source_url, workbook_url, valid_from, valid_to, sha256, published_at, reuse_reference)
    values (saved_id, org, selected_region, release, btrim(payload->>'title'), decision,
      source, workbook, starts_on, ends_on, fingerprint, now(), reference);
  insert into imprelio_private.regional_catalog_entries (catalog_id, source_row, code, description, unit, price_cents)
    select saved_id, e.source_row, e.code, e.description, e.unit, e.price_cents
    from jsonb_to_recordset(payload->'entries') as e(source_row integer, code text, description text, unit text, price_cents bigint);
  insert into imprelio_private.regional_pricing_beta (organization_id) values (org) on conflict do nothing;
  return jsonb_build_object('id', saved_id, 'imported', true);
exception when invalid_text_representation or datetime_field_overflow or check_violation or not_null_violation or unique_violation then
  raise exception 'Dati di importazione non validi' using errcode = '22023';
end;
$$;

create function public.imprelio_backup_regional_rows(org uuid, dataset text)
returns table (key text, data jsonb) language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  case dataset
    when 'regional_catalog_sources' then
      return query select s.region_code, to_jsonb(s) from imprelio_private.regional_catalog_sources as s where s.organization_id = org;
    when 'regional_catalogs' then
      return query select c.id::text, to_jsonb(c) from imprelio_private.regional_catalogs as c where c.organization_id = org;
    when 'regional_catalog_entries' then
      return query select e.id::text, to_jsonb(e) - 'code_key' - 'search_text'
        from imprelio_private.regional_catalog_entries as e join imprelio_private.regional_catalogs as c on c.id = e.catalog_id
        where c.organization_id = org;
    when 'regional_pricing_beta' then
      return query select b.organization_id::text, to_jsonb(b) from imprelio_private.regional_pricing_beta as b where b.organization_id = org;
    else raise exception 'Dataset non valido' using errcode = '22023';
  end case;
end;
$$;

revoke all on function public.imprelio_regional_catalog_settings(uuid), public.imprelio_regional_source_set(uuid, text, text),
  public.imprelio_regional_marche_check(uuid, text), public.imprelio_regional_catalog_import(uuid, jsonb),
  public.imprelio_backup_regional_rows(uuid, text) from public, anon, authenticated;
grant execute on function public.imprelio_regional_catalog_settings(uuid), public.imprelio_regional_source_set(uuid, text, text),
  public.imprelio_regional_marche_check(uuid, text), public.imprelio_regional_catalog_import(uuid, jsonb),
  public.imprelio_backup_regional_rows(uuid, text) to authenticated;


-- A catalog referenced in quotes or searches must be shared or belong to that company.
create or replace function public.imprelio_regional_catalog_search(org uuid, region text, requested_edition uuid, needle text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  catalogs jsonb;
  selected_catalog jsonb;
  entries jsonb := '[]'::jsonb;
  selected_catalog_id uuid;
  query text := coalesce(btrim(needle), '');
  code_query text;
  description_query tsquery;
  today date := (current_timestamp at time zone 'Europe/Rome')::date;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if region is null or region !~ '^(0[1-9]|1[0-9]|20)$' or length(query) > 140 then
    raise exception 'Parametri di ricerca non validi' using errcode = '22023';
  end if;
  if not imprelio_private.regional_pricing_enabled(org) then
    return jsonb_build_object('enabled', false, 'catalogs', '[]'::jsonb, 'catalog', null, 'entries', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg((to_jsonb(c) - 'published_at') order by c.valid_from desc, (c.organization_id is not null) desc, c.published_at desc, c.id), '[]'::jsonb) into catalogs
  from imprelio_private.published_regional_catalogs as c where c.region_code = region and (c.organization_id = org or c.organization_id is null);
  select (to_jsonb(c) - 'published_at'), c.id into selected_catalog, selected_catalog_id
  from imprelio_private.published_regional_catalogs as c where c.region_code = region and (c.organization_id = org or c.organization_id is null)
    and (case when requested_edition is null then today between c.valid_from and c.valid_to else c.id = requested_edition end)
  order by c.valid_from desc, (c.organization_id is not null) desc, c.published_at desc, c.id limit 1;

  if selected_catalog_id is not null and query <> '' then
    code_query := imprelio_private.regional_code_key(query);
    description_query := pg_catalog.websearch_to_tsquery('pg_catalog.italian'::regconfig, query);
    select coalesce(jsonb_agg(result.entry order by result.rank, result.code_key, result.source_row), '[]'::jsonb) into entries
    from (
      select jsonb_build_object('id', e.id, 'catalog_id', e.catalog_id, 'code', e.code,
        'description', e.description, 'unit', e.unit, 'price_cents', e.price_cents) as entry,
        case when e.code_key = code_query then 0 when starts_with(e.code_key, code_query) then 1 else 2 end as rank,
        e.code_key, e.source_row
      from imprelio_private.regional_catalog_entries as e where e.catalog_id = selected_catalog_id
        and (starts_with(e.code_key, code_query) or e.search_text @@ description_query)
      order by rank, e.code_key, e.source_row limit 24
    ) as result;
  end if;

  return jsonb_build_object('enabled', true, 'catalogs', catalogs, 'catalog', selected_catalog, 'entries', entries);
end;
$$;

create or replace function public.imprelio_regional_catalog_lookup(org uuid, requested_edition uuid, codes text[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.regional_pricing_enabled(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if codes is null or cardinality(codes) > 350 or exists (
    select from unnest(codes) as value(code) where code is null or length(code) > 80
      or imprelio_private.regional_code_key(code) !~ '^[A-Z0-9][A-Z0-9./_*-]{0,79}$'
  ) then
    raise exception 'Codici tariffa non validi' using errcode = '22023';
  end if;
  if not exists (select from imprelio_private.published_regional_catalogs as c where c.id = requested_edition and (c.organization_id = org or c.organization_id is null)) then
    raise exception 'Edizione non disponibile' using errcode = 'P0002';
  end if;

  return jsonb_build_object('entries', coalesce((
    select jsonb_agg(jsonb_build_object('id', e.id, 'catalog_id', e.catalog_id, 'code', e.code,
      'description', e.description, 'unit', e.unit, 'price_cents', e.price_cents) order by e.code_key, e.source_row)
    from (select distinct imprelio_private.regional_code_key(code) as code_key from unnest(codes) as input(code)) as requested
    cross join lateral (
      select e.* from imprelio_private.regional_catalog_entries as e where e.catalog_id = requested_edition
        and e.code_key = requested.code_key order by e.source_row limit 3
    ) as e
  ), '[]'::jsonb));
end;
$$;

create or replace function imprelio_private.validate_quote_regional_reference()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  snapshot jsonb;
  line jsonb;
  catalog imprelio_private.published_regional_catalogs%rowtype;
begin
  if jsonb_typeof(new.lines) is distinct from 'array' then return new; end if;
  if new.regional_catalog_id is not null then
    select c.* into catalog from imprelio_private.published_regional_catalogs as c
      where c.id = new.regional_catalog_id and c.region_code = new.region_code
        and (c.organization_id = new.organization_id or c.organization_id is null);
    if not found then raise exception 'Edizione regionale non disponibile' using errcode = '22023'; end if;
  end if;
  for line in select value from jsonb_array_elements(new.lines) loop
    if not (line ? 'regionalReference') then continue; end if;
    snapshot := line->'regionalReference';
    if jsonb_typeof(snapshot) is distinct from 'object' or catalog.id is null then
      raise exception 'Riferimento del prezzario non valido' using errcode = '22023';
    end if;
    if (select count(*) from jsonb_object_keys(snapshot)) <> 6
      or snapshot->>'edition_id' is distinct from catalog.id::text
      or snapshot->>'edition' is distinct from catalog.edition
      or snapshot->>'region_code' is distinct from catalog.region_code
      or snapshot->>'source_url' is distinct from catalog.source_url
      or jsonb_typeof(snapshot->'edition_id') is distinct from 'string'
      or jsonb_typeof(snapshot->'edition') is distinct from 'string'
      or jsonb_typeof(snapshot->'region_code') is distinct from 'string'
      or jsonb_typeof(snapshot->'source_url') is distinct from 'string'
      or jsonb_typeof(snapshot->'code') is distinct from 'string'
      or coalesce(length(snapshot->>'code'), 0) > 80
      or coalesce(imprelio_private.regional_code_key(snapshot->>'code'), '') !~ '^[A-Z0-9][A-Z0-9./_*-]{0,79}$'
      or jsonb_typeof(snapshot->'price') is distinct from 'string'
      or coalesce(snapshot->>'price', '') !~ '^[0-9]{1,9}([.][0-9]{1,2})?$'
      or coalesce(line->>'price', '') !~ '^[0-9]{1,9}([.][0-9]{1,2})?$' then
      raise exception 'Riferimento del prezzario non valido' using errcode = '22023';
    end if;
    if (snapshot->>'price')::numeric <> (line->>'price')::numeric or not exists (
      select from imprelio_private.regional_catalog_entries as e where e.catalog_id = catalog.id
        and e.code_key = imprelio_private.regional_code_key(snapshot->>'code')
        and e.price_cents = (snapshot->>'price')::numeric * 100
    ) then
      raise exception 'Riferimento del prezzario non coerente con il prezzo' using errcode = '22023';
    end if;
  end loop;
  return new;
end;
$$;
