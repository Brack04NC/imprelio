create index interventions_push_reminder_at on public.interventions
  (((due_date + time) at time zone 'Europe/Rome'))
  where status = 'scheduled' and time is not null;

create function public.imprelio_claim_agenda_push_reminders(dispatch_lease uuid, maximum integer)
returns table (
  subscription_id uuid, organization_id uuid, endpoint text, p256dh text, auth_secret text,
  revision uuid, occurrence text, due_date date, starts_at timestamptz
)
language sql security definer set search_path = '' as $$
  with jobs as (
    select job.organization_id, job.due_date,
      (job.due_date + job.time) at time zone 'Europe/Rome' as starts_at,
      'agenda-reminder:' || job.id::text || '|' ||
        extract(epoch from (job.due_date + job.time) at time zone 'Europe/Rome')::text as occurrence
    from public.interventions job
    where job.status = 'scheduled' and job.time is not null
      and (job.due_date + job.time) at time zone 'Europe/Rome' > statement_timestamp()
      and (job.due_date + job.time) at time zone 'Europe/Rome' <= statement_timestamp() + interval '5 minutes'
      and not exists (
        select 1 from imprelio_private.trashed_records trash
        where trash.organization_id = job.organization_id and trash.entity = 'site' and trash.id = job.site_id
      )
  ), candidates as (
    select sub.id, sub.organization_id, sub.endpoint, sub.p256dh, sub.auth_secret, sub.revision,
      jobs.occurrence, jobs.due_date, jobs.starts_at
    from jobs
    join public.pwa_push_settings settings using (organization_id)
    join public.pwa_push_subscriptions sub using (organization_id)
    join public.organization_members member using (organization_id, user_id)
    left join public.pwa_push_deliveries delivery on delivery.subscription_id = sub.id and delivery.occurrence = jobs.occurrence
    where settings.enabled and member.active and member.role in ('admin', 'coordinator')
      and sub.categories @> array['agenda']
      and (delivery.subscription_id is null or
        (delivery.sent_at is null and delivery.attempts < 3 and delivery.available_at <= now()))
    order by jobs.starts_at, sub.id, jobs.occurrence
    limit greatest(1, least(maximum, 16))
    for update of sub skip locked
  ), claims as (
    insert into public.pwa_push_deliveries as delivery (subscription_id, occurrence, lease, available_at)
    select candidates.id, candidates.occurrence, dispatch_lease, now() + interval '75 seconds'
    from candidates
    on conflict on constraint pwa_push_deliveries_pkey do update
      set lease = excluded.lease, available_at = excluded.available_at,
        attempts = delivery.attempts + 1, last_attempt_at = now()
    where delivery.sent_at is null and delivery.attempts < 3 and delivery.available_at <= now()
    returning delivery.subscription_id, delivery.occurrence
  )
  select c.id, c.organization_id, c.endpoint, c.p256dh, c.auth_secret, c.revision,
    c.occurrence, c.due_date, c.starts_at
  from candidates c join claims on claims.subscription_id = c.id and claims.occurrence = c.occurrence;
$$;

create function public.imprelio_finish_agenda_push_reminder(
  subscription uuid, expected_revision uuid, dispatch_lease uuid, notice text, outcome text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if notice not like 'agenda-reminder:%' or outcome not in ('sent', 'retry', 'permanent', 'expired') then
    raise exception 'Esito del promemoria non valido' using errcode = '22023';
  end if;
  if outcome = 'expired' then
    delete from public.pwa_push_subscriptions sub
    where sub.id = subscription and sub.revision = expected_revision
      and exists (select 1 from public.pwa_push_deliveries delivery
        where delivery.subscription_id = subscription and delivery.occurrence = notice and delivery.lease = dispatch_lease);
    return;
  end if;
  update public.pwa_push_deliveries
    set sent_at = case when outcome = 'sent' then now() else null end,
      attempts = case when outcome = 'permanent' then 3 else attempts end,
      available_at = now() + interval '30 seconds'
    where subscription_id = subscription and occurrence = notice and lease = dispatch_lease
      and sent_at is null;
end;
$$;

revoke all on function public.imprelio_claim_agenda_push_reminders(uuid, integer),
  public.imprelio_finish_agenda_push_reminder(uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.imprelio_claim_agenda_push_reminders(uuid, integer),
  public.imprelio_finish_agenda_push_reminder(uuid, uuid, uuid, text, text) to service_role;
