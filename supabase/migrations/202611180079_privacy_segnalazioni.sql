-- Preserve the exact Resend payload for reports whose first send was already attempted.
alter table imprelio_private.feedback_reports
  add column email_content_version smallint not null default 1 check (email_content_version in (1, 2));

update imprelio_private.feedback_reports set email_content_version = 2 where email_attempts = 0;
alter table imprelio_private.feedback_reports alter column email_content_version set default 2;

create function imprelio_private.claim_feedback_email(report_id uuid, include_summary boolean)
returns jsonb language sql set search_path = '' as $$
  with due as (
    select report.id, report.email_next_attempt_at as due_at
    from imprelio_private.feedback_reports as report
    where ($1 is null or report.id = $1) and report.email_sent_at is null
      and report.email_next_attempt_at <= statement_timestamp()
      and (include_summary or report.email_content_version = 1)
    order by report.email_next_attempt_at, report.created_at, report.id
    limit 10
    for update skip locked
  ), claimed as (
    update imprelio_private.feedback_reports as report
    set email_next_attempt_at = statement_timestamp() + interval '10 minutes',
      email_lease_until = statement_timestamp() + interval '10 minutes',
      email_attempts = report.email_attempts + 1
    from due where report.id = due.id
    returning report.id, report.kind, report.created_at, report.email_content_version,
      case when report.email_content_version = 1 then report.title end as title,
      case when report.email_content_version = 1 then report.description end as description,
      report.email_attempts as attempt, due.due_at
  )
  select coalesce(jsonb_agg(to_jsonb(claimed) - 'due_at' order by claimed.due_at, claimed.created_at, claimed.id), '[]'::jsonb)
  from claimed;
$$;

revoke all on function imprelio_private.claim_feedback_email(uuid, boolean) from public, anon, authenticated, service_role;

create or replace function public.imprelio_claim_feedback_email(report_id uuid default null)
returns jsonb language sql security definer set search_path = '' as $$
  select imprelio_private.claim_feedback_email($1, false);
$$;

create function public.imprelio_claim_feedback_email_v2(report_id uuid default null)
returns jsonb language sql security definer set search_path = '' as $$
  select imprelio_private.claim_feedback_email($1, true);
$$;

revoke all on function public.imprelio_claim_feedback_email_v2(uuid) from public, anon, authenticated;
grant execute on function public.imprelio_claim_feedback_email_v2(uuid) to service_role;

create function public.imprelio_feedback_lookup(report_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.imprelio_platform_access() then
    raise exception 'Accesso riservato alla supervisione.' using errcode = '42501';
  end if;

  return jsonb_build_object('items', coalesce((
    select jsonb_build_array(jsonb_build_object('id', r.id, 'kind', r.kind, 'title', r.title,
      'description', r.description, 'created_at', r.created_at, 'organization_name', company.name, 'reporter_email', account.email))
    from imprelio_private.feedback_reports r
    left join public.organizations company on company.id = r.organization_id
    left join auth.users account on account.id = r.reporter_id
    where r.id = report_id
  ), '[]'::jsonb), 'has_more', false);
end;
$$;

revoke all on function public.imprelio_feedback_lookup(uuid) from public, anon, authenticated;
grant execute on function public.imprelio_feedback_lookup(uuid) to authenticated;
