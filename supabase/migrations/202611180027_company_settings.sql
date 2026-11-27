create table public.company_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  legal_name text not null check (length(btrim(legal_name)) between 1 and 140),
  vat_number text not null check (vat_number = '' or vat_number ~ '^[0-9]{11}$'),
  tax_code text not null check (tax_code = '' or tax_code ~ '^([0-9]{11}|[A-Z0-9]{16})$'),
  address text not null check (length(address) <= 250),
  email text not null check (length(email) <= 254 and (email = '' or email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')),
  pec text not null check (length(pec) <= 254 and (pec = '' or pec ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')),
  phone text not null check (phone = '' or (length(phone) <= 50 and phone ~ '^[+0-9() ./-]+$' and phone ~ '[0-9]')),
  sdi_code text not null check (sdi_code = '' or sdi_code ~ '^[A-Z0-9]{6,7}$'),
  updated_at timestamptz not null default clock_timestamp()
);

alter table public.company_settings enable row level security;
create policy company_settings_admin_read on public.company_settings for select to authenticated
  using (imprelio_private.has_access(organization_id, true));
revoke all on public.company_settings from public, anon, authenticated;
grant select on public.company_settings to authenticated;

create function public.imprelio_save_company_settings(org uuid, payload jsonb, expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  required_keys constant text[] := array['legal_name','vat_number','tax_code','address','email','pec','phone','sdi_code'];
  current_profile public.company_settings%rowtype;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Impostazioni riservate agli amministratori aziendali' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 8192 then
    raise exception 'Dati aziendali non validi' using errcode = '22023';
  end if;
  if not (payload ?& required_keys) or payload - required_keys <> '{}'::jsonb
    or exists (select from jsonb_each(payload) as field where jsonb_typeof(field.value) <> 'string') then
    raise exception 'Dati aziendali incompleti o non validi' using errcode = '22023';
  end if;

  -- Coordina anche due primi salvataggi, prima che la riga aziendale esista.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:company-settings:' || org::text, 0));
  select * into current_profile from public.company_settings where organization_id = org;
  if current_profile.organization_id is not null and to_jsonb(current_profile) - array['organization_id','updated_at'] = payload then
    return to_jsonb(current_profile) - 'organization_id';
  end if;
  if current_profile.updated_at is distinct from expected_updated_at then
    raise exception 'I dati aziendali sono stati aggiornati. Ricarica prima di salvarli.' using errcode = 'PT409';
  end if;

  insert into public.company_settings as current_settings
    (organization_id, legal_name, vat_number, tax_code, address, email, pec, phone, sdi_code)
    values (org, btrim(payload->>'legal_name'), btrim(payload->>'vat_number'), upper(btrim(payload->>'tax_code')),
      btrim(payload->>'address'), lower(btrim(payload->>'email')), lower(btrim(payload->>'pec')),
      btrim(payload->>'phone'), upper(btrim(payload->>'sdi_code')))
    on conflict (organization_id) do update set legal_name = excluded.legal_name, vat_number = excluded.vat_number,
      tax_code = excluded.tax_code, address = excluded.address, email = excluded.email, pec = excluded.pec,
      phone = excluded.phone, sdi_code = excluded.sdi_code,
      updated_at = greatest(clock_timestamp(), current_settings.updated_at + interval '1 microsecond')
    returning * into current_profile;
  return to_jsonb(current_profile) - 'organization_id';
end;
$$;
revoke all on function public.imprelio_save_company_settings(uuid,jsonb,timestamptz) from public, anon, authenticated;
grant execute on function public.imprelio_save_company_settings(uuid,jsonb,timestamptz) to authenticated;
