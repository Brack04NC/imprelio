-- Archiviare una fattura emessa o ricevuta cambia la vista operativa, non il resoconto.
drop index public.operation_records_invoice_issue;
drop index public.operation_records_invoice_settlement;
create index operation_records_invoice_issue on public.operation_records (organization_id, record_date)
  where kind = 'invoice' and status <> 'cancelled' and (not archived or status in ('open', 'paid'));
create index operation_records_invoice_settlement on public.operation_records
  (organization_id, (imprelio_private.report_iso_date(fields->>'paid_date')))
  where kind = 'invoice' and status = 'paid';

create or replace function imprelio_private.report_invoices(org uuid, date_from date, date_to date, target_site uuid, as_of date, scope text)
returns table (id uuid, site_id uuid, site_name text, title text, issued date, party text, direction text,
  status text, due date, paid date, net numeric, vat numeric, gross numeric, overdue boolean,
  incomplete boolean, in_issue boolean, in_cash boolean)
language sql stable security invoker set search_path = '' as $$
  with candidates as (
    select r.*, imprelio_private.report_iso_date(r.fields->>'due_date') due,
      imprelio_private.report_iso_date(r.fields->>'paid_date') paid,
      case when r.fields->>'direction' in ('outgoing','incoming') then r.fields->>'direction' end direction,
      imprelio_private.report_trim(coalesce(r.fields->>'party','')) party,
      imprelio_private.report_decimal(r.fields->>'vat', 2) rate
    from public.operation_records r
    where r.organization_id = org and r.kind = 'invoice' and r.status <> 'cancelled'
      and (not r.archived or r.status in ('open', 'paid'))
      and not imprelio_private.is_trashed(org, 'operation', r.id)
      and (target_site is null or r.site_id = target_site)
      and ((scope in ('summary','issued') and (r.record_date is null or r.record_date between date_from and date_to))
        or (scope in ('summary','settled') and r.status = 'paid'
          and (imprelio_private.report_iso_date(r.fields->>'paid_date') between date_from and date_to
            or (scope = 'summary' and imprelio_private.report_iso_date(r.fields->>'paid_date') is null))))
  ), amounts as (
    select c.*, l.net, round(l.net * c.rate / 100) vat
    from candidates c
    left join lateral (
      select case when bool_and(part.valid) then sum(round(part.quantity * part.price * 100)) end net
      from (
        select q.*, coalesce(q.quantity > 0 and q.price is not null and
          imprelio_private.report_trim(line->>'description') <> '' and imprelio_private.report_trim(line->>'unit') <> '', false) valid
        from jsonb_array_elements(c.lines) line
        cross join lateral (select imprelio_private.report_decimal(line->>'quantity', 3) quantity,
          imprelio_private.report_decimal(line->>'unit_price', 2) price) q
      ) part
    ) l on c.record_date is not null and c.direction is not null and c.party <> '' and c.status in ('open','paid')
      and c.rate between 0 and 100
  )
  select a.id, a.site_id, case when a.site_id is null then 'Senza cantiere' else coalesce(s.name,'Cantiere non disponibile') end,
    a.title, a.record_date, a.party, a.direction, case when a.status in ('open','paid','draft') then a.status end,
    a.due, a.paid, a.net, a.vat, a.net + a.vat, a.net is not null and a.status = 'open' and coalesce(a.due < as_of,false),
    a.status <> 'draft' and a.net is null, a.record_date is null or a.record_date between date_from and date_to,
    a.net is not null and a.status = 'paid' and coalesce(a.paid between date_from and date_to,false)
  from amounts a left join public.sites s on s.organization_id = org and s.id = a.site_id
$$;

-- Invita a riaprire i resoconti già paginati quando la migrazione cambia il loro contenuto.
update public.organizations o set invoice_report_revision = invoice_report_revision + 1
where exists (
  select 1 from public.operation_records r where r.organization_id = o.id and r.kind = 'invoice'
    and ((r.archived and r.status in ('open', 'paid')) or r.status = 'cancelled')
);

-- Mantiene attivi i controlli del writer e la cronologia già collegata alla tabella.
do $$
declare
  writer text := pg_get_functiondef('imprelio_private.imprelio_operation_write(uuid,jsonb)'::regprocedure);
  audit text := pg_get_functiondef('imprelio_private.audit_workspace_change()'::regprocedure);
  invoice_statuses text := $source$when 'invoice' then array['draft', 'open', 'paid'$source$;
  invoice_rule text := $source$or (record_kind = 'estimate' and new_site is null)$source$;
  audit_fields text := $source$when 'invoice' then nested_keys := array['direction', 'party', 'due_date', 'paid_date', 'vat'$source$;
begin
  if strpos(writer, invoice_statuses) = 0 or strpos(writer, invoice_rule) = 0 or strpos(audit, audit_fields) = 0 then
    raise exception 'Definizione di scrittura o cronologia non compatibile.';
  end if;
  execute replace(replace(writer, invoice_statuses, invoice_statuses || $sql$, 'cancelled'$sql$), invoice_rule,
    $sql$or (record_kind = 'invoice' and new_status = 'cancelled' and
        coalesce(length(imprelio_private.report_trim(new_fields->>'cancellation_reason')), 0) not between 1 and 300)
      $sql$ || invoice_rule);
  execute replace(audit, audit_fields, audit_fields || $sql$, 'cancellation_reason'$sql$);
end;
$$;

-- Per il ZIP vengono selezionati solo i campi necessari alla ricostruzione delle relazioni.
-- La pagina si limita nel database, anche quando il numero di decisioni del personale è elevato.
create function public.imprelio_backup_control_rows(org uuid, dataset text, after_key text default null)
returns table (key text, data jsonb) language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Backup riservato agli amministratori dell’azienda.' using errcode = '42501';
  end if;
  if length(after_key) > 80 then
    raise exception 'Paginazione del backup non valida.' using errcode = '22023';
  end if;
  case dataset
    when 'site_period_budgets' then
      return query
      select row_key.key, jsonb_build_object('site_id', b.site_id, 'date_from', b.date_from, 'date_to', b.date_to,
        'revenue_cents', b.revenue_cents, 'cost_cents', b.cost_cents, 'updated_at', b.updated_at)
      from imprelio_private.site_period_budgets b
      cross join lateral (select b.site_id::text || '/' || to_char(b.date_from, 'YYYY-MM-DD') || '/' || to_char(b.date_to, 'YYYY-MM-DD') as key) row_key
      where b.organization_id = org and (after_key is null or row_key.key > after_key)
        and not imprelio_private.is_trashed(org, 'site', b.site_id)
      order by row_key.key limit 300;
    when 'person_hourly_costs' then
      return query
      select row_key.key, jsonb_build_object('person_id', c.person_id, 'effective_from', c.effective_from,
        'hourly_cents', c.hourly_cents, 'updated_at', c.updated_at)
      from imprelio_private.person_hourly_costs c
      cross join lateral (select c.person_id::text || '/' || to_char(c.effective_from, 'YYYY-MM-DD') as key) row_key
      where c.organization_id = org and (after_key is null or row_key.key > after_key)
        and not imprelio_private.is_trashed(org, 'operation', c.person_id)
      order by row_key.key limit 300;
    when 'attendance_reviews' then
      return query
      select a.proposal_id, jsonb_build_object('proposal_id', a.proposal_id, 'person_id', a.person_id,
        'work_date', a.work_date, 'site_id', a.site_id, 'decision', a.decision, 'replacement', a.replacement,
        'sources', a.sources, 'attendance_id', a.attendance_id, 'reviewed_at', a.reviewed_at)
      from imprelio_private.attendance_reviews a
      where a.organization_id = org and (after_key is null or a.proposal_id > after_key)
        and not imprelio_private.is_trashed(org, 'operation', a.person_id)
        and not imprelio_private.is_trashed(org, 'site', a.site_id)
      order by a.proposal_id limit 300;
    else raise exception 'Archivio di backup non valido.' using errcode = '22023';
  end case;
end;
$$;

revoke all on function public.imprelio_backup_control_rows(uuid,text,text) from public, anon, authenticated;
grant execute on function public.imprelio_backup_control_rows(uuid,text,text) to authenticated;
