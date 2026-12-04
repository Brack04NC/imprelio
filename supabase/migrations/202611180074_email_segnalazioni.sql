alter table imprelio_private.feedback_reports
  add column email_next_attempt_at timestamptz,
  add column email_attempts integer not null default 0 check (email_attempts >= 0),
  add column email_sent_at timestamptz,
  add column email_lease_until timestamptz;

-- La coda parte dalle nuove segnalazioni e lascia fuori quelle già registrate.
alter table imprelio_private.feedback_reports alter column email_next_attempt_at set default clock_timestamp();
create index feedback_email_due on imprelio_private.feedback_reports (email_next_attempt_at, created_at, id)
  where email_sent_at is null and email_next_attempt_at is not null;

create function public.imprelio_claim_feedback_email(report_id uuid default null)
returns jsonb language sql security definer set search_path = '' as $$
  with due as (
    select report.id, report.email_next_attempt_at as due_at
    from imprelio_private.feedback_reports as report
    where ($1 is null or report.id = $1) and report.email_sent_at is null
      and report.email_next_attempt_at <= statement_timestamp()
    order by report.email_next_attempt_at, report.created_at, report.id
    limit 10
    for update skip locked
  ), claimed as (
    update imprelio_private.feedback_reports as report
    set email_next_attempt_at = statement_timestamp() + interval '10 minutes',
      email_lease_until = statement_timestamp() + interval '10 minutes',
      email_attempts = report.email_attempts + 1
    from due where report.id = due.id
    returning report.id, report.kind, report.title, report.description, report.created_at,
      report.email_attempts as attempt, due.due_at
  )
  select coalesce(jsonb_agg(to_jsonb(claimed) - 'due_at' order by claimed.due_at, claimed.created_at, claimed.id), '[]'::jsonb)
  from claimed;
$$;

create function public.imprelio_finish_feedback_email(report_id uuid, attempt int, delivered boolean)
returns boolean language sql security definer set search_path = '' as $$
  with finished as (
    update imprelio_private.feedback_reports as report
    set email_sent_at = case when delivered then statement_timestamp() end,
      email_next_attempt_at = case when not delivered then statement_timestamp() +
        interval '1 minute' * least(60, power(2, least(attempt - 1, 6))) end,
      email_lease_until = null
    where report.id = report_id and report.email_attempts = attempt and delivered is not null
      and report.email_sent_at is null and report.email_lease_until > statement_timestamp()
    returning report.id
  )
  select exists (select from finished);
$$;

revoke all on function public.imprelio_claim_feedback_email(uuid), public.imprelio_finish_feedback_email(uuid, int, boolean)
  from public, anon, authenticated;
grant execute on function public.imprelio_claim_feedback_email(uuid), public.imprelio_finish_feedback_email(uuid, int, boolean) to service_role;
