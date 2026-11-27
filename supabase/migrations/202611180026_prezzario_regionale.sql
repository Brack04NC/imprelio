-- Official catalog data stays private. Publication and tenant opt-in are separate operator decisions.
create table imprelio_private.regional_catalogs (
  id uuid primary key,
  region_code text not null check (region_code = '11'),
  edition text not null check (length(btrim(edition)) between 1 and 40),
  title text not null check (length(btrim(title)) between 1 and 160),
  decision text not null check (length(btrim(decision)) between 1 and 240),
  source_url text not null check (source_url like 'https://www.regione.marche.it/%' and length(source_url) <= 500),
  workbook_url text not null check (workbook_url like 'https://www.regione.marche.it/%' and length(workbook_url) <= 500),
  valid_from date not null,
  valid_to date not null check (valid_to >= valid_from),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz not null default now(),
  published_at timestamptz,
  reuse_reference text,
  unique (id, region_code),
  unique (region_code, sha256),
  check ((published_at is null and reuse_reference is null)
    or (published_at is not null and coalesce(length(btrim(reuse_reference)), 0) between 1 and 700))
);

create function imprelio_private.regional_code_key(value text)
returns text language sql immutable strict set search_path = '' as $$
  select upper(regexp_replace(value, '[[:space:]]+', '', 'g'));
$$;

create table imprelio_private.regional_catalog_entries (
  id uuid primary key default gen_random_uuid(),
  catalog_id uuid not null references imprelio_private.regional_catalogs(id),
  source_row integer not null check (source_row > 1),
  code text not null check (length(code) <= 80 and code = btrim(code)
    and imprelio_private.regional_code_key(code) ~ '^[A-Z0-9][A-Z0-9./_*-]{0,79}$'),
  code_key text generated always as (imprelio_private.regional_code_key(code)) stored,
  description text not null check (length(btrim(description)) between 1 and 8000),
  search_text tsvector generated always as (pg_catalog.to_tsvector('pg_catalog.italian'::regconfig, description)) stored,
  unit text not null check (length(btrim(unit)) between 1 and 40),
  price_cents bigint not null check (price_cents between 1 and 99999999999),
  unique (catalog_id, source_row)
);

create index regional_catalog_entry_code on imprelio_private.regional_catalog_entries (catalog_id, code_key, source_row);
create index regional_catalog_entry_text on imprelio_private.regional_catalog_entries using gin (search_text);

create table imprelio_private.regional_pricing_beta (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  enabled_at timestamptz not null default now()
);

alter table imprelio_private.regional_catalogs enable row level security;
alter table imprelio_private.regional_catalog_entries enable row level security;
alter table imprelio_private.regional_pricing_beta enable row level security;

create view imprelio_private.published_regional_catalogs as
  select id, region_code, edition, title, decision, source_url, workbook_url, valid_from, valid_to, sha256
  from imprelio_private.regional_catalogs where published_at is not null;

revoke all on imprelio_private.regional_catalogs, imprelio_private.regional_catalog_entries,
  imprelio_private.regional_pricing_beta, imprelio_private.published_regional_catalogs from public, anon, authenticated;
revoke all on function imprelio_private.regional_code_key(text) from public, anon, authenticated;

create function imprelio_private.regional_pricing_enabled(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select imprelio_private.has_access(org)
    and exists (select from imprelio_private.regional_pricing_beta as beta where beta.organization_id = org);
$$;

revoke all on function imprelio_private.regional_pricing_enabled(uuid) from public, anon, authenticated;
grant execute on function imprelio_private.regional_pricing_enabled(uuid) to authenticated;

create function public.imprelio_regional_catalog_search(org uuid, region text, requested_edition uuid, needle text)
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

  select coalesce(jsonb_agg(to_jsonb(c) order by c.valid_from desc, c.edition desc, c.id), '[]'::jsonb) into catalogs
  from imprelio_private.published_regional_catalogs as c where c.region_code = region;
  select to_jsonb(c), c.id into selected_catalog, selected_catalog_id
  from imprelio_private.published_regional_catalogs as c where c.region_code = region
    and (case when requested_edition is null then today between c.valid_from and c.valid_to else c.id = requested_edition end)
  order by c.valid_from desc, c.edition desc, c.id limit 1;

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

create function public.imprelio_regional_catalog_lookup(org uuid, requested_edition uuid, codes text[])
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
  if not exists (select from imprelio_private.published_regional_catalogs as c where c.id = requested_edition) then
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

revoke all on function public.imprelio_regional_catalog_search(uuid, text, uuid, text),
  public.imprelio_regional_catalog_lookup(uuid, uuid, text[]) from public, anon, authenticated;
grant execute on function public.imprelio_regional_catalog_search(uuid, text, uuid, text),
  public.imprelio_regional_catalog_lookup(uuid, uuid, text[]) to authenticated;

alter table public.sites add column region_code text check (region_code ~ '^(0[1-9]|1[0-9]|20)$');

-- Keep legacy site calls and the existing lock/order for site, job and jobStatus.
create or replace function public.imprelio_write(org uuid, payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare operation text := payload->>'action';
begin
  if operation in ('site', 'job', 'jobStatus') then
    if not imprelio_private.has_access(org) then
      raise exception 'Accesso negato' using errcode = '42501';
    end if;
    perform imprelio_private.lock_live_records(org);
  end if;
  if operation = 'site' and payload ? 'region_code' and not (
    jsonb_typeof(payload->'region_code') = 'null'
    or (jsonb_typeof(payload->'region_code') = 'string' and payload->>'region_code' ~ '^(0[1-9]|1[0-9]|20)$')
  ) then
    raise exception 'Regione non valida' using errcode = '22023';
  end if;
  perform imprelio_private.imprelio_write(org, payload);
  if operation = 'site' and payload ? 'region_code' then
    update public.sites set region_code = payload->>'region_code'
      where organization_id = org and id = (payload->>'id')::uuid
        and region_code is distinct from (payload->>'region_code');
  end if;
end;
$$;

alter table public.estimate_quotes
  add column region_code text check (region_code ~ '^(0[1-9]|1[0-9]|20)$'),
  add column regional_catalog_id uuid,
  add constraint estimate_quote_catalog_region_required check (regional_catalog_id is null or region_code is not null),
  add constraint estimate_quote_catalog_region_fkey foreign key (regional_catalog_id, region_code)
    references imprelio_private.regional_catalogs (id, region_code);

grant insert (region_code, regional_catalog_id), update (region_code, regional_catalog_id) on public.estimate_quotes to authenticated;

-- A direct quote writer can preserve or remove its existing references after opt-out.
-- The existing tenant-checked trash restore runs as its owner and can restore the saved snapshot.
create function imprelio_private.check_quote_regional_beta()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  previous_catalog_id uuid;
  previous_lines jsonb;
begin
  if new.regional_catalog_id is null or current_user <> 'authenticated'
    or imprelio_private.regional_pricing_enabled(new.organization_id) then return new; end if;

  if tg_op = 'UPDATE' then
    previous_catalog_id := old.regional_catalog_id;
    previous_lines := old.lines;
  else
    -- PostgREST upserts run BEFORE INSERT before deciding whether to update.
    select q.regional_catalog_id, q.lines into previous_catalog_id, previous_lines
      from public.estimate_quotes as q where q.organization_id = new.organization_id and q.id = new.id;
  end if;
  if new.regional_catalog_id is distinct from previous_catalog_id then
    raise exception 'Prezzario regionale non abilitato per l’azienda' using errcode = '42501';
  end if;
  if jsonb_typeof(new.lines) = 'array' and exists (
    select item->'regionalReference' from jsonb_array_elements(new.lines) as rows(item) where item ? 'regionalReference'
    except all
    select item->'regionalReference' from jsonb_array_elements(previous_lines) as rows(item) where item ? 'regionalReference'
  ) then
    raise exception 'Prezzario regionale non abilitato per l’azienda' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function imprelio_private.check_quote_regional_beta() from public, anon, authenticated;
create trigger regional_beta_reference before insert or update of lines, region_code, regional_catalog_id on public.estimate_quotes
  for each row execute function imprelio_private.check_quote_regional_beta();

create function imprelio_private.validate_quote_regional_reference()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  snapshot jsonb;
  line jsonb;
  catalog imprelio_private.published_regional_catalogs%rowtype;
begin
  if jsonb_typeof(new.lines) is distinct from 'array' then return new; end if;
  if new.regional_catalog_id is not null then
    select c.* into catalog from imprelio_private.published_regional_catalogs as c
      where c.id = new.regional_catalog_id and c.region_code = new.region_code;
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

revoke all on function imprelio_private.validate_quote_regional_reference() from public, anon, authenticated;
create trigger regional_quote_reference before insert or update of lines, region_code, regional_catalog_id on public.estimate_quotes
  for each row execute function imprelio_private.validate_quote_regional_reference();
