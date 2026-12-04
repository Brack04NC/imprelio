create function imprelio_private.company_additional_phones_valid(numbers text[])
returns boolean language sql immutable set search_path = '' as $$
  select cardinality(numbers) <= 12
    and not exists (
      select from unnest(numbers) as phone(number)
      where number is null or length(number) > 50 or btrim(number) <> number
        or number !~ '^[+0-9() ./-]+$' or number !~ '[0-9]'
    );
$$;
revoke all on function imprelio_private.company_additional_phones_valid(text[]) from public, anon, authenticated;

alter table public.company_settings
  add column additional_phones text[] not null default array[]::text[]
    check (imprelio_private.company_additional_phones_valid(additional_phones)),
  add column website text not null default '' check (length(website) <= 500 and (
    website = '' or (website !~ '[[:space:][:cntrl:]]' and strpos(website, chr(92)) = 0
      and website ~* '^https?://[A-Z0-9_-]+([.][A-Z0-9_-]+)+[.]?(:[0-9]{1,5})?([/?#].*)?$'
      and coalesce((substring(lower(website) from '^https?://[a-z0-9._-]+:([0-9]{1,5})([/?#]|$)'))::int <= 65535, true))
  )),
  add column operational_address text not null default '' check (length(operational_address) <= 250),
  add column legal_representative text not null default '' check (length(legal_representative) <= 140),
  add column rea_number text not null default '' check (length(rea_number) <= 40 and rea_number ~ '^[A-Z0-9 ./-]*$');

create or replace function public.imprelio_save_company_settings(org uuid, payload jsonb, expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  required_keys constant text[] := array['legal_name','vat_number','tax_code','address','email','pec','phone','sdi_code'];
  contact_keys constant text[] := array['additional_phones','website','operational_address','legal_representative','rea_number'];
  current_profile public.company_settings%rowtype;
  phones text[];
  updated_profile jsonb;
  result jsonb;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Impostazioni riservate agli amministratori aziendali' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 8192 then
    raise exception 'Dati aziendali non validi' using errcode = '22023';
  end if;
  if not (payload ?& required_keys) or payload - required_keys - contact_keys <> '{}'::jsonb
    or exists (
      select from jsonb_each(payload) as field
      where field.key <> 'additional_phones' and jsonb_typeof(field.value) <> 'string'
    ) then
    raise exception 'Dati aziendali incompleti o non validi' using errcode = '22023';
  end if;
  if payload ? 'additional_phones' then
    if jsonb_typeof(payload->'additional_phones') <> 'array' then
      raise exception 'I numeri di telefono aggiuntivi devono essere una lista' using errcode = '22023';
    end if;
    if jsonb_array_length(payload->'additional_phones') > 12 or exists (
      select from jsonb_array_elements(payload->'additional_phones') as phone(value)
      where jsonb_typeof(phone.value) <> 'string'
    ) then
      raise exception 'Numeri di telefono aggiuntivi non validi' using errcode = '22023';
    end if;
    phones := array(
      select btrim(phone.number)
      from jsonb_array_elements_text(payload->'additional_phones') with ordinality as phone(number, position)
      order by phone.position
    );
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:company-settings:' || org::text, 0));
  select * into current_profile from public.company_settings where organization_id = org;
  updated_profile := jsonb_build_object(
    'legal_name', btrim(payload->>'legal_name'), 'vat_number', btrim(payload->>'vat_number'),
    'tax_code', upper(btrim(payload->>'tax_code')), 'address', btrim(payload->>'address'),
    'email', lower(btrim(payload->>'email')), 'pec', lower(btrim(payload->>'pec')),
    'phone', btrim(payload->>'phone'), 'sdi_code', upper(btrim(payload->>'sdi_code')),
    'additional_phones', coalesce(phones, current_profile.additional_phones, array[]::text[]),
    'website', coalesce(btrim(payload->>'website'), current_profile.website, ''),
    'operational_address', coalesce(btrim(payload->>'operational_address'), current_profile.operational_address, ''),
    'legal_representative', coalesce(btrim(payload->>'legal_representative'), current_profile.legal_representative, ''),
    'rea_number', coalesce(upper(btrim(payload->>'rea_number')), current_profile.rea_number, '')
  );

  if current_profile.organization_id is null or to_jsonb(current_profile) - array['organization_id','updated_at'] <> updated_profile then
    if current_profile.updated_at is distinct from expected_updated_at then
      raise exception 'I dati aziendali sono stati aggiornati. Ricarica prima di salvarli.' using errcode = 'PT409';
    end if;

    insert into public.company_settings as current_settings (
      organization_id, legal_name, vat_number, tax_code, address, email, pec, phone, sdi_code,
      additional_phones, website, operational_address, legal_representative, rea_number
    )
    select org, profile.legal_name, profile.vat_number, profile.tax_code, profile.address,
      profile.email, profile.pec, profile.phone, profile.sdi_code, profile.additional_phones,
      profile.website, profile.operational_address, profile.legal_representative, profile.rea_number
    from jsonb_populate_record(null::public.company_settings, updated_profile) as profile
    on conflict (organization_id) do update set legal_name = excluded.legal_name, vat_number = excluded.vat_number,
      tax_code = excluded.tax_code, address = excluded.address, email = excluded.email, pec = excluded.pec,
      phone = excluded.phone, sdi_code = excluded.sdi_code, additional_phones = excluded.additional_phones,
      website = excluded.website, operational_address = excluded.operational_address,
      legal_representative = excluded.legal_representative, rea_number = excluded.rea_number,
      updated_at = greatest(clock_timestamp(), current_settings.updated_at + interval '1 microsecond')
    returning * into current_profile;
  end if;

  result := to_jsonb(current_profile) - 'organization_id';
  -- Le versioni precedenti convalidano la forma della risposta e inviano solo i campi originali.
  if not (payload ?| contact_keys) then
    return result - contact_keys;
  end if;
  return result;
end;
$$;
revoke all on function public.imprelio_save_company_settings(uuid,jsonb,timestamptz) from public, anon, authenticated;
grant execute on function public.imprelio_save_company_settings(uuid,jsonb,timestamptz) to authenticated;
