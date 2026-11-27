create table imprelio_private.document_shares (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  source text not null check (source in ('intake', 'estimate-pdf')),
  document_id uuid not null,
  token_digest text not null unique check (token_digest ~ '^[0-9a-f]{64}$'),
  created_by uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > created_at and expires_at <= created_at + interval '168 hours')
);

create index document_shares_by_document on imprelio_private.document_shares
  (organization_id, source, document_id, created_at desc, id) where revoked_at is null;
alter table imprelio_private.document_shares enable row level security;
revoke all on imprelio_private.document_shares from public, anon, authenticated, service_role;

create function imprelio_private.share_document_metadata(org uuid, file_source text, file_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select case file_source
    when 'intake' then (
      select jsonb_build_object('file_name', file.file_name, 'mime_type', file.mime_type, 'size_bytes', file.size_bytes)
      from public.document_imports as file
      where file.organization_id = org and file.id = file_id and file.uploaded_at is not null
        and not imprelio_private.is_trashed(org, 'document_import', file.id)
        and not imprelio_private.is_trashed(org, 'site', file.site_id)
    )
    when 'estimate-pdf' then (
      select jsonb_build_object('file_name', file.file_name, 'mime_type', 'application/pdf', 'size_bytes', file.size_bytes)
      from public.estimate_pdf_files as file
      where file.organization_id = org and file.id = file_id and file.uploaded_at is not null
        and not imprelio_private.is_trashed(org, 'estimate_pdf', file.id)
        and not imprelio_private.is_trashed(org, 'site', file.site_id)
    )
  end;
$$;
revoke all on function imprelio_private.share_document_metadata(uuid, text, uuid) from public, anon, authenticated, service_role;

create function public.imprelio_create_document_share(org uuid, file_source text, file_id uuid, digest text, duration_hours integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved imprelio_private.document_shares%rowtype;
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  if file_id is null or coalesce(file_source, '') not in ('intake', 'estimate-pdf')
    or coalesce(digest, '') !~ '^[0-9a-f]{64}$' or coalesce(duration_hours, 0) not in (24, 168) then
    raise exception 'Condivisione non valida' using errcode = '22023';
  end if;

  perform imprelio_private.lock_live_records(org);
  if imprelio_private.share_document_metadata(org, file_source, file_id) is null then
    raise exception 'Documento non disponibile' using errcode = 'P0002';
  end if;

  insert into imprelio_private.document_shares (organization_id, source, document_id, token_digest, created_by, expires_at)
  values (org, file_source, file_id, digest, auth.uid(), now() + make_interval(hours => duration_hours)) returning * into saved;
  return jsonb_build_object('id', saved.id, 'created_at', saved.created_at, 'expires_at', saved.expires_at, 'revoked_at', saved.revoked_at);
end;
$$;

create function public.imprelio_list_document_shares(org uuid, file_source text, file_id uuid)
returns table (id uuid, created_at timestamptz, expires_at timestamptz, revoked_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  if file_id is null or coalesce(file_source, '') not in ('intake', 'estimate-pdf') then
    raise exception 'Condivisione non valida' using errcode = '22023';
  end if;

  return query select share.id, share.created_at, share.expires_at, share.revoked_at
  from imprelio_private.document_shares as share
  where share.organization_id = org and share.source = file_source and share.document_id = file_id
    and share.revoked_at is null and share.expires_at > now()
    and (share.created_by = auth.uid() or imprelio_private.has_access(org, true));
end;
$$;

create function public.imprelio_revoke_document_share(org uuid, share_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved imprelio_private.document_shares%rowtype;
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  update imprelio_private.document_shares as share set revoked_at = coalesce(share.revoked_at, now())
  where share.organization_id = org and share.id = share_id
    and (share.created_by = auth.uid() or imprelio_private.has_access(org, true)) returning * into saved;
  if not found then raise exception 'Condivisione non disponibile' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', saved.id, 'created_at', saved.created_at, 'expires_at', saved.expires_at, 'revoked_at', saved.revoked_at);
end;
$$;

create function public.imprelio_resolve_document_share(digest text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select imprelio_private.share_document_metadata(share.organization_id, share.source, share.document_id)
    || jsonb_build_object('organization_id', share.organization_id, 'source', share.source, 'document_id', share.document_id, 'expires_at', share.expires_at)
  from imprelio_private.document_shares as share
  where digest ~ '^[0-9a-f]{64}$' and share.token_digest = digest and share.revoked_at is null and share.expires_at > now()
    and exists (select from public.organization_members as issuer where issuer.organization_id = share.organization_id
      and issuer.user_id = share.created_by and issuer.active);
$$;

revoke all on function public.imprelio_create_document_share(uuid, text, uuid, text, integer),
  public.imprelio_list_document_shares(uuid, text, uuid), public.imprelio_revoke_document_share(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_create_document_share(uuid, text, uuid, text, integer),
  public.imprelio_list_document_shares(uuid, text, uuid), public.imprelio_revoke_document_share(uuid, uuid) to authenticated;
revoke all on function public.imprelio_resolve_document_share(text) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_resolve_document_share(text) to service_role;
