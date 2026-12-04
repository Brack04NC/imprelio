create table imprelio_private.feedback_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete set null,
  reporter_id uuid references auth.users(id) on delete set null,
  request_id uuid not null,
  kind text not null check (kind in ('bug', 'suggestion')),
  title text not null check (length(title) between 4 and 100),
  description text not null check (length(description) between 10 and 3000),
  created_at timestamptz not null default clock_timestamp(),
  unique (reporter_id, request_id)
);

alter table imprelio_private.feedback_reports enable row level security;
revoke all on imprelio_private.feedback_reports from public, anon, authenticated, service_role;
create index feedback_inbox_order on imprelio_private.feedback_reports (created_at desc, id desc);
create index feedback_reporter_history on imprelio_private.feedback_reports (reporter_id, created_at desc);
create index feedback_organization on imprelio_private.feedback_reports (organization_id) where organization_id is not null;

create function public.imprelio_submit_feedback(org uuid, request_id uuid, kind text, title text, description text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  reporter uuid := auth.uid();
  requested_id uuid := request_id;
  report_kind text := btrim(kind);
  report_title text := regexp_replace(title, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  report_description text := regexp_replace(description, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  existing imprelio_private.feedback_reports%rowtype;
  submission_at timestamptz;
begin
  if reporter is null or imprelio_private.organization_role(org) is null then
    raise exception 'Accesso riservato ai membri attivi dell’azienda.' using errcode = '42501';
  end if;
  if requested_id is null or report_kind is null or report_kind not in ('bug', 'suggestion')
    or report_title is null or length(report_title) not between 4 and 100
    or report_description is null or length(report_description) not between 10 and 3000 then
    raise exception 'Dati della segnalazione non validi.' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:feedback:' || reporter::text, 0));
  select * into existing from imprelio_private.feedback_reports as report
  where report.reporter_id = reporter and report.request_id = requested_id;
  if found then
    if (existing.organization_id, existing.kind, existing.title, existing.description)
      is distinct from (org, report_kind, report_title, report_description) then
      raise exception 'Questo invio è già associato a una segnalazione diversa.' using errcode = '22023';
    end if;
    return existing.id;
  end if;

  submission_at := clock_timestamp();
  if exists (
    select from imprelio_private.feedback_reports as report
    where report.reporter_id = reporter and report.created_at > submission_at - interval '1 hour'
    offset 9 limit 1
  ) then
    raise exception 'Hai raggiunto il limite orario di segnalazioni. Riprova più tardi.' using errcode = 'PT429';
  end if;

  insert into imprelio_private.feedback_reports (organization_id, reporter_id, request_id, kind, title, description, created_at)
  values (org, reporter, requested_id, report_kind, report_title, report_description, submission_at)
  returning id into requested_id;
  return requested_id;
end;
$$;
revoke all on function public.imprelio_submit_feedback(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.imprelio_submit_feedback(uuid, uuid, text, text, text) to authenticated;

create function public.imprelio_feedback_inbox(requested_page int)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  page_size constant int := 20;
  last_page constant int := 5000;
  page int := least(greatest(coalesce(requested_page, 1), 1), last_page);
begin
  if not public.imprelio_platform_access() then
    raise exception 'Accesso riservato alla supervisione.' using errcode = '42501';
  end if;

  return (
    with reports as materialized (
      select report.id, report.kind, report.title, report.description, report.created_at,
        company.name as organization_name, account.email as reporter_email
      from (
        select fr.id, fr.kind, fr.title, fr.description, fr.created_at, fr.organization_id, fr.reporter_id
        from imprelio_private.feedback_reports as fr
        order by fr.created_at desc, fr.id desc
        limit page_size + 1 offset (page - 1) * page_size
      ) as report
      left join public.organizations as company on report.organization_id = company.id
      left join auth.users as account on report.reporter_id = account.id
    )
    select jsonb_build_object(
      'items', coalesce((
        select jsonb_agg(to_jsonb(item) order by item.created_at desc, item.id desc)
        from (select * from reports order by created_at desc, id desc limit page_size) as item
      ), '[]'::jsonb),
      'has_more', page < last_page and (select count(*) > page_size from reports)
    )
  );
end;
$$;
revoke all on function public.imprelio_feedback_inbox(int) from public, anon, authenticated;
grant execute on function public.imprelio_feedback_inbox(int) to authenticated;
