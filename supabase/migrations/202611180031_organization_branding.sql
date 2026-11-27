create function imprelio_private.valid_sidebar_logo(logo text)
returns boolean language plpgsql immutable strict set search_path = '' as $$
declare
  payload text;
  image bytea;
  riff_size bigint;
begin
  if octet_length(logo) > 65536 or logo !~ '^data:image/webp;base64,[A-Za-z0-9+/]+={0,2}$' then return false; end if;
  payload := substr(logo, length('data:image/webp;base64,') + 1);
  if length(payload) % 4 <> 0 then return false; end if;
  image := decode(payload, 'base64');
  if octet_length(image) < 21 or replace(encode(image, 'base64'), chr(10), '') <> payload then return false; end if;
  riff_size := get_byte(image, 4) + 256 * get_byte(image, 5) + 65536 * get_byte(image, 6)
    + 16777216::bigint * get_byte(image, 7);
  return substring(image from 1 for 4) = decode('52494646','hex') -- RIFF
    and riff_size = octet_length(image) - 8
    and substring(image from 9 for 4) = decode('57454250','hex') -- WEBP
    and encode(substring(image from 13 for 4), 'hex') in ('56503820','5650384c','56503858'); -- VP8 / VP8L / VP8X
end;
$$;
revoke all on function imprelio_private.valid_sidebar_logo(text) from public, anon, authenticated, service_role;

create table public.organization_branding (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  sidebar_name text check (length(sidebar_name) between 1 and 80 and sidebar_name !~ '^[[:space:]]|[[:space:]]$|[[:cntrl:]]'),
  sidebar_logo text check (imprelio_private.valid_sidebar_logo(sidebar_logo)),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.organization_branding enable row level security;
create policy organization_branding_member_read on public.organization_branding for select to authenticated
  using (imprelio_private.has_access(organization_id));
revoke all on public.organization_branding from public, anon, authenticated, service_role;
grant select on public.organization_branding to authenticated;

create function public.imprelio_save_organization_branding(org uuid, sidebar_name text, sidebar_logo text, expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved public.organization_branding%rowtype;
  display_name text;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Personalizzazione riservata agli amministratori aziendali' using errcode = '42501';
  end if;
  display_name := regexp_replace(sidebar_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if length(display_name) not between 1 and 80 or display_name ~ '[[:cntrl:]]' then
    raise exception 'Inserisci un nome tra 1 e 80 caratteri' using errcode = '22023';
  end if;
  if not imprelio_private.valid_sidebar_logo(sidebar_logo) then
    raise exception 'Il logo deve essere un’immagine WebP valida di dimensioni consentite' using errcode = '22023';
  end if;

  -- Il lock per azienda serializza anche i salvataggi prima della creazione della riga.
  perform pg_advisory_xact_lock(hashtextextended('imprelio:organization-branding:' || org::text, 0));
  select * into saved from public.organization_branding where organization_id = org;
  if saved.organization_id is not null and saved.sidebar_name is not distinct from display_name
    and saved.sidebar_logo is not distinct from sidebar_logo then
    return to_jsonb(saved) - 'organization_id';
  end if;
  if saved.updated_at is distinct from expected_updated_at then
    raise exception 'La personalizzazione aziendale è stata aggiornata. Ricarica prima di salvarla.' using errcode = 'PT409';
  end if;
  insert into public.organization_branding as current_branding (organization_id, sidebar_name, sidebar_logo)
    values (org, display_name, sidebar_logo)
    on conflict (organization_id) do update set
      sidebar_name = excluded.sidebar_name, sidebar_logo = excluded.sidebar_logo,
      updated_at = greatest(clock_timestamp(), current_branding.updated_at + interval '1 microsecond')
    returning * into saved;
  return to_jsonb(saved) - 'organization_id';
end;
$$;
revoke all on function public.imprelio_save_organization_branding(uuid,text,text,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_save_organization_branding(uuid,text,text,timestamptz) to authenticated;
