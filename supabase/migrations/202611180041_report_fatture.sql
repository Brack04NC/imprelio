-- All data reads run with the caller's role, including operation-record and site visibility policies.
create function imprelio_private.report_iso_date(value text) returns date
language plpgsql immutable strict parallel safe set search_path = '' as $$
begin
  if value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(value, 4) = '0000' then return null; end if;
  return make_date(left(value, 4)::integer, substr(value, 6, 2)::integer, right(value, 2)::integer);
exception when datetime_field_overflow then return null;
end $$;

create function imprelio_private.report_trim(value text) returns text
language sql immutable strict parallel safe set search_path = '' as $$
  select btrim(value, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
$$;

create function imprelio_private.report_decimal(value text, places integer) returns numeric
language sql immutable strict parallel safe set search_path = '' as $$
  select case when number ~ ('^[0-9]{1,12}([.,][0-9]{1,' || places || '})?$')
    then replace(number, ',', '.')::numeric end
  from (select imprelio_private.report_trim(value) as number) s
$$;

create index operation_records_invoice_issue on public.operation_records (organization_id, record_date)
  where kind = 'invoice' and not archived;
create index operation_records_invoice_settlement on public.operation_records
  (organization_id, (imprelio_private.report_iso_date(fields->>'paid_date')))
  where kind = 'invoice' and status = 'paid' and not archived;
create collation imprelio_private.report_italian (provider = icu, locale = 'it');

create function imprelio_private.report_invoices(org uuid, date_from date, date_to date, target_site uuid, as_of date, scope text)
returns table (id uuid, site_id uuid, site_name text, title text, issued date, party text, direction text,
  status text, due date, paid date, net numeric, vat numeric, gross numeric, overdue boolean,
  incomplete boolean, in_issue boolean, in_cash boolean)
language sql stable security invoker as $$
  with candidates as (
    select r.*, imprelio_private.report_iso_date(r.fields->>'due_date') due,
      imprelio_private.report_iso_date(r.fields->>'paid_date') paid,
      case when r.fields->>'direction' in ('outgoing','incoming') then r.fields->>'direction' end direction,
      imprelio_private.report_trim(coalesce(r.fields->>'party','')) party,
      imprelio_private.report_decimal(r.fields->>'vat', 2) rate
    from public.operation_records r
    where r.organization_id = org and r.kind = 'invoice' and not r.archived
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

-- A summary row represents a whole set of identical accounting buckets. Integer cents are encoded
-- as text, including on export, so amounts above JavaScript's safe integer range stay exact.
create function public.imprelio_invoice_report(org uuid, date_from date, date_to date, target_site uuid,
  as_of date, scope text default 'summary', page_offset integer default 0, page_size integer default 12)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  result jsonb;
begin
  if scope is null or scope not in ('summary','issued','settled') or page_offset is null or page_offset < 0
    or page_size is null or page_size not between 1 and 500 or date_from is null or date_to is null
    or date_to < date_from or as_of is null then raise exception 'Filtri non validi' using errcode='22023'; end if;
  if scope = 'summary' then
    select coalesce(jsonb_agg(to_jsonb(b)),'[]'::jsonb) into result
    from (
      select r.site_id, case when r.in_issue and r.net is not null then to_char(r.issued,'YYYY-MM') end as month,
        r.direction,r.status,r.in_issue,r.in_cash,r.overdue,r.incomplete,
        r.status = 'paid' and r.net is not null and r.paid is null as missing_paid,
        count(*)::integer n, coalesce(sum(r.net),0)::text net, coalesce(sum(r.vat),0)::text vat
      from imprelio_private.report_invoices(org,date_from,date_to,target_site,as_of,scope) r
      group by 1,2,3,4,5,6,7,8,9
    ) b;
  else
    select coalesce(jsonb_agg(to_jsonb(p) - 'sort_date' order by p.sort_date desc nulls last,
      p.title collate imprelio_private.report_italian, p.id),'[]'::jsonb) into result
    from (
      select r.id, r.site_id, r.site_name, r.title, r.issued, r.party, r.direction, r.status, r.due, r.paid,
        r.net::text, r.vat::text, r.gross::text, r.overdue, r.incomplete,
        case when scope = 'issued' then r.issued else r.paid end sort_date
      from imprelio_private.report_invoices(org,date_from,date_to,target_site,as_of,scope) r
      where case when scope = 'issued' then r.in_issue else r.in_cash end
      order by sort_date desc nulls last, r.title collate imprelio_private.report_italian, r.id
      limit page_size offset page_offset
    ) p;
  end if;
  return result;
end $$;

revoke all on function imprelio_private.report_iso_date(text), imprelio_private.report_trim(text),
  imprelio_private.report_decimal(text,integer), imprelio_private.report_invoices(uuid,date,date,uuid,date,text),
  public.imprelio_invoice_report(uuid,date,date,uuid,date,text,integer,integer) from public, anon;
grant execute on function imprelio_private.report_iso_date(text), imprelio_private.report_trim(text),
  imprelio_private.report_decimal(text,integer), imprelio_private.report_invoices(uuid,date,date,uuid,date,text),
  public.imprelio_invoice_report(uuid,date,date,uuid,date,text,integer,integer) to authenticated;
