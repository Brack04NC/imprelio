create function imprelio_private.valid_share_recipient(candidate text)
returns boolean language sql immutable strict set search_path = '' as $$
  select length(candidate) <= 254 and length(split_part(candidate, '@', 1)) <= 64
    and candidate = lower(btrim(candidate))
    and candidate ~ '^[a-z0-9_!#$%&''*+/=?^`{|}~-]+([.][a-z0-9_!#$%&''*+/=?^`{|}~-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$';
$$;
revoke all on function imprelio_private.valid_share_recipient(text) from public, anon, authenticated, service_role;

alter table imprelio_private.document_shares
  alter column expires_at drop not null,
  add column mode text not null default 'original' check (mode in ('original', 'preview')),
  add column recipient_email text check (imprelio_private.valid_share_recipient(recipient_email)),
  add check (expires_at is not null or recipient_email is not null);

create function public.imprelio_create_advanced_document_share(
  org uuid, file_source text, file_id uuid, digest text, duration_hours integer, mode text, recipient_email text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved imprelio_private.document_shares%rowtype;
  recipient text := lower(btrim(recipient_email));
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  if file_id is null or file_source is null or file_source not in ('intake', 'estimate-pdf')
    or digest is null or digest !~ '^[0-9a-f]{64}$'
    or mode is null or mode not in ('original', 'preview')
    or (recipient is not null and not imprelio_private.valid_share_recipient(recipient))
    or (duration_hours is null and recipient is null) or duration_hours not in (24, 168) then
    raise exception 'Condivisione non valida' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  if imprelio_private.share_document_metadata(org, file_source, file_id) is null then
    raise exception 'Documento non disponibile' using errcode = 'P0002';
  end if;
  insert into imprelio_private.document_shares
    (organization_id, source, document_id, token_digest, created_by, expires_at, mode, recipient_email)
  values (org, file_source, file_id, digest, auth.uid(), now() + make_interval(hours => duration_hours), mode, recipient)
  returning * into saved;
  return jsonb_build_object('id', saved.id, 'created_at', saved.created_at, 'expires_at', saved.expires_at,
    'revoked_at', saved.revoked_at, 'mode', saved.mode, 'recipient_email', saved.recipient_email);
end;
$$;

create function public.imprelio_list_advanced_document_shares(org uuid, file_source text, file_id uuid)
returns table (id uuid, created_at timestamptz, expires_at timestamptz, revoked_at timestamptz, mode text, recipient_email text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  if file_id is null or coalesce(file_source, '') not in ('intake', 'estimate-pdf') then
    raise exception 'Condivisione non valida' using errcode = '22023';
  end if;
  return query select s.id, s.created_at, s.expires_at, s.revoked_at, s.mode, s.recipient_email
    from imprelio_private.document_shares as s
    where s.organization_id = org and s.source = file_source and s.document_id = file_id
      and s.revoked_at is null and (s.expires_at is null or s.expires_at > now())
      and (s.created_by = auth.uid() or imprelio_private.has_access(org, true))
    order by s.created_at desc, s.id;
end;
$$;

-- I client della migrazione 025 conoscono solo le scadenze finite di link pubblici.
create or replace function public.imprelio_list_document_shares(org uuid, file_source text, file_id uuid)
returns table (id uuid, created_at timestamptz, expires_at timestamptz, revoked_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id, s.created_at, s.expires_at, s.revoked_at
    from public.imprelio_list_advanced_document_shares(org, file_source, file_id) as s
    where s.mode = 'original' and s.recipient_email is null and s.expires_at is not null;
$$;

create function public.imprelio_revoke_advanced_document_share(org uuid, share_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved imprelio_private.document_shares%rowtype;
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  update imprelio_private.document_shares as s set revoked_at = coalesce(s.revoked_at, now())
    where s.organization_id = org and s.id = share_id
      and (s.created_by = auth.uid() or imprelio_private.has_access(org, true))
    returning * into saved;
  if not found then raise exception 'Condivisione non disponibile' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', saved.id, 'created_at', saved.created_at, 'expires_at', saved.expires_at,
    'revoked_at', saved.revoked_at, 'mode', saved.mode, 'recipient_email', saved.recipient_email);
end;
$$;

revoke all on function public.imprelio_create_advanced_document_share(uuid, text, uuid, text, integer, text, text),
  public.imprelio_list_advanced_document_shares(uuid, text, uuid), public.imprelio_revoke_advanced_document_share(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.imprelio_create_advanced_document_share(uuid, text, uuid, text, integer, text, text),
  public.imprelio_list_advanced_document_shares(uuid, text, uuid), public.imprelio_revoke_advanced_document_share(uuid, uuid)
  to authenticated;

create function public.imprelio_resolve_advanced_document_share(digest text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select imprelio_private.share_document_metadata(s.organization_id, s.source, s.document_id)
    || jsonb_build_object('organization_id', s.organization_id, 'source', s.source, 'document_id', s.document_id,
      'expires_at', s.expires_at, 'mode', s.mode, 'recipient_email', s.recipient_email)
    from imprelio_private.document_shares as s
    where digest ~ '^[0-9a-f]{64}$' and s.token_digest = digest and s.revoked_at is null
      and (s.expires_at is null or s.expires_at > now())
      and exists (select from public.organization_members as issuer where issuer.organization_id = s.organization_id
        and issuer.user_id = s.created_by and issuer.active);
$$;
revoke all on function public.imprelio_resolve_advanced_document_share(text) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_resolve_advanced_document_share(text) to service_role;

-- Un server 025 consegnerebbe sempre i byte originali. Il suo resolver riconosce
-- esclusivamente i link che permettono proprio tale accesso.
create or replace function public.imprelio_resolve_document_share(digest text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select value - array['mode','recipient_email']
    from public.imprelio_resolve_advanced_document_share(digest) as resolved(value)
    where value->>'mode' = 'original' and value->>'recipient_email' is null and value->>'expires_at' is not null;
$$;

-- I codici arrivano al database già protetti da HMAC e legati al singolo link.
create table imprelio_private.document_share_codes (
  share_id uuid primary key references imprelio_private.document_shares(id) on delete cascade,
  code_digest text check (code_digest ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz,
  failures integer not null default 0 check (failures between 0 and 5),
  requests timestamptz[] not null default '{}' check (cardinality(requests) <= 5),
  failed_attempts timestamptz[] not null default '{}' check (cardinality(failed_attempts) <= 10),
  check ((expires_at is null) = (code_digest is null))
);
alter table imprelio_private.document_share_codes enable row level security;
revoke all on imprelio_private.document_share_codes from public, anon, authenticated, service_role;

-- Sia il primo invio sia i tentativi concorrenti si serializzano sulla condivisione,
-- la stessa riga che viene bloccata da una revoca.
create function imprelio_private.lock_document_share_for_code(digest text)
returns imprelio_private.document_shares language plpgsql set search_path = '' as $$
declare
  target imprelio_private.document_shares%rowtype;
begin
  if digest is null or digest !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into target from imprelio_private.document_shares as s
    where s.token_digest = digest and s.recipient_email is not null for update;
  if not found or target.revoked_at is not null or target.expires_at <= clock_timestamp()
    or public.imprelio_resolve_advanced_document_share(digest) is null then return null; end if;
  return target;
end;
$$;
revoke all on function imprelio_private.lock_document_share_for_code(text) from public, anon, authenticated, service_role;

create function public.imprelio_issue_document_share_code(digest text, code_digest text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target imprelio_private.document_shares%rowtype;
  history imprelio_private.document_share_codes%rowtype;
  stamp timestamptz;
  recent_requests timestamptz[];
begin
  if code_digest is null or code_digest !~ '^[0-9a-f]{64}$' then return null; end if;
  target := imprelio_private.lock_document_share_for_code(digest);
  if target.id is null then return null; end if;
  stamp := clock_timestamp();
  select * into history from imprelio_private.document_share_codes as c where c.share_id = target.id;
  recent_requests := array(select t from unnest(history.requests) as t where t > stamp - interval '1 hour' order by t);
  if cardinality(recent_requests) >= 5 or recent_requests[cardinality(recent_requests)] > stamp - interval '60 seconds'
    or (select count(*) from unnest(history.failed_attempts) as t where t > stamp - interval '1 hour') >= 10 then
    return null;
  end if;
  insert into imprelio_private.document_share_codes (share_id, code_digest, expires_at, requests)
    values (target.id, code_digest, least(stamp + interval '10 minutes', target.expires_at), array_append(recent_requests, stamp))
    on conflict (share_id) do update set code_digest = excluded.code_digest, expires_at = excluded.expires_at,
      requests = excluded.requests, failures = 0;
  return jsonb_build_object('recipient_email', target.recipient_email);
end;
$$;

create function public.imprelio_confirm_document_share_code(digest text, code_digest text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target imprelio_private.document_shares%rowtype;
  history imprelio_private.document_share_codes%rowtype;
  stamp timestamptz;
  recent_failures timestamptz[];
  stored_bytes bytea;
  supplied_bytes bytea;
begin
  if code_digest is null or code_digest !~ '^[0-9a-f]{64}$' then return null; end if;
  target := imprelio_private.lock_document_share_for_code(digest);
  if target.id is null then return null; end if;
  stamp := clock_timestamp();
  select * into history from imprelio_private.document_share_codes as c where c.share_id = target.id;
  if not found or history.code_digest is null or history.expires_at <= stamp or history.failures >= 5 then return null; end if;
  recent_failures := array(select t from unnest(history.failed_attempts) as t where t > stamp - interval '1 hour' order by t);
  if cardinality(recent_failures) >= 10 then return null; end if;
  stored_bytes := decode(history.code_digest, 'hex');
  supplied_bytes := decode(code_digest, 'hex');
  if (select bit_or(get_byte(stored_bytes, i) # get_byte(supplied_bytes, i)) from generate_series(0, 31) as i) <> 0 then
    update imprelio_private.document_share_codes set failures = failures + 1, failed_attempts = array_append(recent_failures, stamp)
      where share_id = target.id;
    return null;
  end if;
  update imprelio_private.document_share_codes set code_digest = null, expires_at = null,
    failures = 0, failed_attempts = recent_failures where share_id = target.id;
  return jsonb_build_object('recipient_email', target.recipient_email);
end;
$$;

revoke all on function public.imprelio_issue_document_share_code(text,text),
  public.imprelio_confirm_document_share_code(text,text) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_issue_document_share_code(text,text),
  public.imprelio_confirm_document_share_code(text,text) to service_role;
