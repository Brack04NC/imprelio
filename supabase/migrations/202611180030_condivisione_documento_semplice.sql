-- I link precedenti mantengono le proprie regole. Solo la creazione esplicita di
-- un link semplice consente di condividere un originale senza destinatario né scadenza.
alter table imprelio_private.document_shares
  drop constraint document_shares_check1,
  add column simple boolean not null default false,
  add constraint document_shares_access_type check (
    (simple and mode = 'original' and expires_at is null and recipient_email is null)
    or (not simple and (expires_at is not null or recipient_email is not null))
  );

create function public.imprelio_create_simple_document_share(org uuid, src text, file_id uuid, digest text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved imprelio_private.document_shares%rowtype;
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  if file_id is null or src is null or src not in ('intake', 'estimate-pdf') or digest is null or digest !~ '^[0-9a-f]{64}$' then
    raise exception 'Condivisione non valida' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  if imprelio_private.share_document_metadata(org, src, file_id) is null then
    raise exception 'Documento non disponibile' using errcode = 'P0002';
  end if;
  insert into imprelio_private.document_shares
    (organization_id, source, document_id, token_digest, created_by, simple)
    values (org, src, file_id, digest, auth.uid(), true)
    returning * into saved;
  return jsonb_build_object('id', saved.id, 'created_at', saved.created_at, 'expires_at', saved.expires_at,
    'revoked_at', saved.revoked_at, 'mode', saved.mode, 'recipient_email', saved.recipient_email);
end;
$$;
revoke all on function public.imprelio_create_simple_document_share(uuid,text,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_create_simple_document_share(uuid,text,uuid,text) to authenticated;
