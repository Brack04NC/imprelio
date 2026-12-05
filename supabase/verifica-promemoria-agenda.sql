-- Controllo in sola lettura prima e dopo l'attivazione, dal ruolo che gestisce i job.
-- Mostra la presenza delle voci Vault senza leggere la colonna che contiene i segreti.
-- La cronologia SQL verifica l'accodamento HTTP. Consulta i log Vercel per l'esito della richiesta.
with disponibilita as (
  select
    exists (select from pg_catalog.pg_extension where extname = 'pg_cron') as estensione_pg_cron,
    exists (select from pg_catalog.pg_extension where extname = 'pg_net') as estensione_pg_net,
    coalesce(pg_catalog.has_schema_privilege(pg_catalog.to_regnamespace('vault'), 'USAGE')
      and pg_catalog.has_table_privilege(pg_catalog.to_regclass('vault.secrets'), 'SELECT'), false) as vault_leggibile,
    coalesce(pg_catalog.has_schema_privilege(pg_catalog.to_regnamespace('cron'), 'USAGE')
      and pg_catalog.has_table_privilege(pg_catalog.to_regclass('cron.job'), 'SELECT'), false) as job_leggibili,
    coalesce(pg_catalog.has_schema_privilege(pg_catalog.to_regnamespace('cron'), 'USAGE')
      and pg_catalog.has_table_privilege(pg_catalog.to_regclass('cron.job_run_details'), 'SELECT'), false) as cronologia_leggibile
), metadati as materialized (
  select d.*,
    case when vault_leggibile then pg_catalog.query_to_xml($vault$
      select count(*) filter (where name = 'imprelio_reminders_site_url') = 1 as url_presente,
        count(*) filter (where name = 'imprelio_reminders_cron_secret') = 1 as segreto_presente
      from vault.secrets where name in ('imprelio_reminders_site_url', 'imprelio_reminders_cron_secret')
    $vault$, false, false, '') else '<table/>'::xml end as vault,
    case when job_leggibili then pg_catalog.query_to_xml($cron$
      select jobid, jobname::text as nome, schedule, active
      from cron.job where jobname in ('imprelio-promemoria-agenda', 'imprelio-recupero-segnalazioni')
    $cron$, false, false, '') else '<table/>'::xml end as cron,
    case when job_leggibili and cronologia_leggibile then pg_catalog.query_to_xml($esecuzioni$
      select h.jobid, count(*) filter (where h.status = 'succeeded') as riuscite,
        count(*) filter (where h.status = 'failed') as fallite,
        max(h.start_time) filter (where h.status = 'succeeded') as ultima_riuscita
      from cron.job_run_details h join cron.job j using (jobid)
      where j.jobname in ('imprelio-promemoria-agenda', 'imprelio-recupero-segnalazioni')
        and h.start_time >= now() - interval '15 minutes'
      group by h.jobid
    $esecuzioni$, false, false, '') else '<table/>'::xml end as esecuzioni
  from disponibilita d
), configurazione as (
  select m.estensione_pg_cron, m.estensione_pg_net, m.vault_leggibile, m.job_leggibili, m.cronologia_leggibile,
    coalesce(v.url_presente, false) as url_ambiente_presente,
    coalesce(v.segreto_presente, false) as segreto_cron_presente
  from metadati m left join lateral xmltable('/table/row' passing m.vault
    columns url_presente boolean, segreto_presente boolean) v on true
), job as (
  select j.* from metadati m cross join lateral xmltable('/table/row' passing m.cron
    columns jobid bigint, nome text, schedule text, active boolean) j
), esecuzioni as (
  select e.* from metadati m cross join lateral xmltable('/table/row' passing m.esecuzioni
    columns jobid bigint, riuscite bigint, fallite bigint, ultima_riuscita timestamptz) e
), riepilogo as (
  select p.nome, p.frequenza_attesa,
    count(j.jobid) as job_trovati,
    count(j.jobid) filter (where j.active and j.schedule = p.frequenza_attesa) as job_attivi_con_frequenza_attesa,
    coalesce(sum(e.riuscite), 0)::bigint as riuscite_ultimi_quindici_minuti,
    coalesce(sum(e.fallite), 0)::bigint as fallite_ultimi_quindici_minuti,
    max(e.ultima_riuscita) as ultima_riuscita
  from (values ('imprelio-promemoria-agenda', '* * * * *'), ('imprelio-recupero-segnalazioni', '*/5 * * * *')) p(nome, frequenza_attesa)
  left join job j using (nome)
  left join esecuzioni e using (jobid)
  group by p.nome, p.frequenza_attesa
)
select r.nome as job,
  case
    when not (c.estensione_pg_cron and c.estensione_pg_net) then 'ESTENSIONI_MANCANTI'
    when not c.vault_leggibile then 'VAULT_NON_LEGGIBILE'
    when not (c.url_ambiente_presente and c.segreto_cron_presente) then 'VOCI_VAULT_MANCANTI'
    when not c.job_leggibili then 'JOB_NON_LEGGIBILI'
    when r.job_trovati = 0 then 'JOB_ASSENTE'
    when r.job_trovati <> 1 or r.job_attivi_con_frequenza_attesa <> 1 then 'JOB_DA_CONFIGURARE'
    when not c.cronologia_leggibile then 'CRONOLOGIA_NON_LEGGIBILE'
    when r.fallite_ultimi_quindici_minuti > 0 then 'CONTROLLA_CRONOLOGIA'
    when r.riuscite_ultimi_quindici_minuti = 0 then 'IN_ATTESA_DI_ESECUZIONE'
    else 'ACCODAMENTO_HTTP_OSSERVATO'
  end as esito,
  c.*, r.frequenza_attesa, r.job_trovati, r.job_attivi_con_frequenza_attesa,
  r.riuscite_ultimi_quindici_minuti, r.fallite_ultimi_quindici_minuti, r.ultima_riuscita
from configurazione c cross join riepilogo r
order by r.nome;
