-- One revision for the invoice report of each company. Changing it in the same
-- transaction as the source data ties independently paginated reads to one version.
alter table public.organizations add column invoice_report_revision bigint not null default 0;

create function imprelio_private.bump_invoice_report_revision()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  previous_org uuid;
  current_org uuid;
begin
  if tg_op <> 'INSERT' then previous_org := old.organization_id; end if;
  if tg_op <> 'DELETE' then current_org := new.organization_id; end if;
  update public.organizations set invoice_report_revision = invoice_report_revision + 1
    where id = previous_org or id = current_org;
  return null;
end $$;
revoke all on function imprelio_private.bump_invoice_report_revision() from public, anon, authenticated;

create trigger invoice_report_on_insert after insert on public.operation_records
  for each row when (new.kind = 'invoice') execute function imprelio_private.bump_invoice_report_revision();
create trigger invoice_report_on_update after update on public.operation_records
  for each row when (old.kind = 'invoice' or new.kind = 'invoice') execute function imprelio_private.bump_invoice_report_revision();
create trigger invoice_report_on_delete after delete on public.operation_records
  for each row when (old.kind = 'invoice') execute function imprelio_private.bump_invoice_report_revision();

-- Site names are part of the exported rows. Moving the site into or out of the
-- trash changes the name returned by the existing visibility policies.
create trigger invoice_report_on_site_rename after update of name on public.sites
  for each row when (old.name is distinct from new.name) execute function imprelio_private.bump_invoice_report_revision();
create trigger invoice_report_on_trash after insert on imprelio_private.trashed_records
  for each row when (new.entity = 'site' or (new.entity = 'operation' and new.snapshot->>'kind' = 'invoice'))
  execute function imprelio_private.bump_invoice_report_revision();
create trigger invoice_report_on_restore after delete on imprelio_private.trashed_records
  for each row when (old.entity = 'site' or (old.entity = 'operation' and old.snapshot->>'kind' = 'invoice'))
  execute function imprelio_private.bump_invoice_report_revision();

-- STABLE makes the revision, buckets and page use the snapshot of the caller's
-- statement. RLS applies both to the revision and to every underlying invoice.
create function public.imprelio_invoice_report_snapshot(org uuid, date_from date, date_to date, target_site uuid,
  as_of date, scope text, page_offset integer, page_size integer, expected_revision text)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  revision text;
begin
  select o.invoice_report_revision::text into revision from public.organizations o where o.id = org;
  if not found then raise exception 'Azienda non accessibile' using errcode = '42501'; end if;
  if scope = 'open' then
    if expected_revision is not null or page_offset is distinct from 0 or page_size is null or page_size not between 0 and 500 then
      raise exception 'Parametri anteprima non validi' using errcode = '22023';
    end if;
    return jsonb_build_object('revision', revision,
      'buckets', public.imprelio_invoice_report(org, date_from, date_to, target_site, as_of, 'summary', 0, 12),
      'invoices', case when page_size = 0 then '[]'::jsonb
        else public.imprelio_invoice_report(org, date_from, date_to, target_site, as_of, 'issued', 0, page_size) end);
  end if;
  if scope is null or scope not in ('issued','settled') or expected_revision is null then
    raise exception 'Parametri pagina non validi' using errcode = '22023';
  end if;
  if revision <> expected_revision then
    raise exception 'Il resoconto fatture è cambiato' using errcode = 'PT409';
  end if;
  return public.imprelio_invoice_report(org, date_from, date_to, target_site, as_of, scope, page_offset, page_size);
end $$;

revoke all on function public.imprelio_invoice_report_snapshot(uuid,date,date,uuid,date,text,integer,integer,text)
  from public, anon, authenticated;
grant execute on function public.imprelio_invoice_report_snapshot(uuid,date,date,uuid,date,text,integer,integer,text)
  to authenticated;
