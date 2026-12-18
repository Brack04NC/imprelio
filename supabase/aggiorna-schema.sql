-- Imprelio · Aggiornamento unico fino alla migrazione 202611180091.
-- File generato da scripts/rigenera-verifica-schema.mjs. Esegui tutto nel SQL Editor di Supabase.
-- Riconosce gli schemi da 202611180011 a 202611180091. Verifica lo stato prima delle modifiche.
-- Applica solo le migrazioni successive in una sola transazione. Un errore annulla l’intero blocco.
-- Contiene le sole migrazioni dello schema. Bootstrap e dati iniziali si gestiscono a parte.

do $imprelio_aggiornamento$
declare
  partenza text;
  arrivo text;
  controlli integer;
  percorso text := current_setting('search_path');
  rileva constant text := $imprelio_firme$
with
riferimento(tipo, oggetto, firma) as (values
-- INIZIO FIRME GENERATE
  ('tabella', 'imprelio_private.agenda_push_service', ''),
  ('tabella', 'imprelio_private.attendance_changes', ''),
  ('tabella', 'imprelio_private.attendance_reviews', ''),
  ('tabella', 'imprelio_private.document_index_settings', ''),
  ('tabella', 'imprelio_private.document_share_codes', ''),
  ('tabella', 'imprelio_private.document_shares', ''),
  ('tabella', 'imprelio_private.feedback_reports', ''),
  ('tabella', 'imprelio_private.person_hourly_costs', ''),
  ('tabella', 'imprelio_private.platform_admins', ''),
  ('tabella', 'imprelio_private.regional_catalog_entries', ''),
  ('tabella', 'imprelio_private.regional_catalog_sources', ''),
  ('tabella', 'imprelio_private.regional_catalogs', ''),
  ('tabella', 'imprelio_private.regional_pricing_beta', ''),
  ('tabella', 'imprelio_private.schedule_absence_exclusions', ''),
  ('tabella', 'imprelio_private.site_cost_changes', ''),
  ('tabella', 'imprelio_private.site_period_budgets', ''),
  ('tabella', 'imprelio_private.trashed_records', ''),
  ('tabella', 'public.attendance_entries', ''),
  ('tabella', 'public.backup_jobs', ''),
  ('tabella', 'public.clients', ''),
  ('tabella', 'public.company_settings', ''),
  ('tabella', 'public.crew_memberships', ''),
  ('tabella', 'public.document_content', ''),
  ('tabella', 'public.document_imports', ''),
  ('tabella', 'public.document_links', ''),
  ('tabella', 'public.document_processing_queue', ''),
  ('tabella', 'public.document_registry', ''),
  ('tabella', 'public.estimate_pdf_files', ''),
  ('tabella', 'public.estimate_quotes', ''),
  ('tabella', 'public.estimate_rates', ''),
  ('tabella', 'public.financial_accounts', ''),
  ('tabella', 'public.financial_entries', ''),
  ('tabella', 'public.interventions', ''),
  ('tabella', 'public.invitations', ''),
  ('tabella', 'public.notification_history', ''),
  ('tabella', 'public.operation_records', ''),
  ('tabella', 'public.organization_branding', ''),
  ('tabella', 'public.organization_members', ''),
  ('tabella', 'public.organizations', ''),
  ('tabella', 'public.programme_equipment_assignments', ''),
  ('tabella', 'public.pwa_offline_devices', ''),
  ('tabella', 'public.pwa_offline_policies', ''),
  ('tabella', 'public.pwa_push_deliveries', ''),
  ('tabella', 'public.pwa_push_settings', ''),
  ('tabella', 'public.pwa_push_subscriptions', ''),
  ('tabella', 'public.site_scaffold_records', ''),
  ('tabella', 'public.site_staff_assignments', ''),
  ('tabella', 'public.sites', ''),
  ('tabella', 'public.vehicle_assignments', ''),
  ('tabella', 'public.vehicle_log_entries', ''),
  ('tabella', 'public.worker_deadlines', ''),
  ('tabella', 'public.workspace_change_events', '')
-- FINE FIRME GENERATE
),
contesto as materialized (select pg_catalog.set_config('search_path', 'pg_catalog', true)),
ruoli as (
  select r.oid, r.rolname, r.rolsuper, r.rolbypassrls, r.rolreplication
  from pg_catalog.pg_roles r where r.rolname in ('anon', 'authenticated')
),
tabelle as materialized (
  select c.oid, n.nspname || '.' || c.relname as nome, c.relkind, c.relrowsecurity, c.relforcerowsecurity
  from contesto, pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p') and (
    n.nspname = 'imprelio_private' or n.nspname = 'public' and exists (
      select 1 from riferimento r where r.tipo = 'tabella' and r.oggetto = n.nspname || '.' || c.relname
    )
  )
),
funzioni as (
  select p.*, l.lanname, n.nspname || '.' || p.proname || '(' || pg_catalog.oidvectortypes(p.proargtypes) || ')' as nome
  from contesto, pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace join pg_catalog.pg_language l on l.oid = p.prolang
  where n.nspname = 'imprelio_private'
    or n.nspname = 'public' and (left(p.proname, 9) = 'imprelio_' or p.proname = 'claim_imprelio_invitations')
),
policy_targets as (
  select oid, nome, false as storage from tabelle
  union all
  select pg_catalog.to_regclass('storage.objects'), 'storage.objects', true
),
lettura(tipo, oggetto, attributi) as (
  select 'ruolo', rolname::text, jsonb_build_array(rolsuper, rolbypassrls, rolreplication) from ruoli
  union all
  select 'schema', n.nspname::text, (
    select jsonb_agg(jsonb_build_array(r.rolname, pg_catalog.has_schema_privilege(r.oid, n.oid, 'USAGE'),
      pg_catalog.has_schema_privilege(r.oid, n.oid, 'CREATE')) order by r.rolname)
    from ruoli r
  ) from pg_catalog.pg_namespace n where n.nspname = 'imprelio_private'
  union all
  select 'tabella', t.nome, jsonb_build_array(t.relkind, t.relrowsecurity, t.relforcerowsecurity, (
    select jsonb_agg(jsonb_build_array(r.rolname, (
      select jsonb_agg(pg_catalog.has_table_privilege(r.oid, t.oid, op) order by op)
      from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) op
    )) order by r.rolname) from ruoli r
  )) from tabelle t
  union all
  select 'colonna', t.nome || '.' || a.attname, jsonb_build_array(
    pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity, a.attgenerated,
    pg_catalog.pg_get_expr(d.adbin, d.adrelid), (
      select jsonb_agg(jsonb_build_array(r.rolname, (
        select jsonb_agg(pg_catalog.has_column_privilege(r.oid, t.oid, a.attnum, op) order by op)
        from unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) op
      )) order by r.rolname) from ruoli r
    ))
  from tabelle t join pg_catalog.pg_attribute a on a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
  left join pg_catalog.pg_attrdef d on (d.adrelid, d.adnum) = (t.oid, a.attnum)
  union all
  select 'vincolo', t.nome || '.' || c.conname,
    -- pg_dump can flatten nested boolean groups when a CHECK is recreated.
    jsonb_build_array(c.contype, c.convalidated, c.condeferrable, c.condeferred,
      pg_catalog.pg_get_constraintdef(c.oid, c.contype = 'c'))
  from tabelle t join pg_catalog.pg_constraint c on c.conrelid = t.oid and c.contype <> 'n'
  union all
  select 'indice', t.nome || '.' || c.relname,
    jsonb_build_array(i.indisvalid, i.indisready,
      case when t.nome = 'public.interventions' and c.relname = 'interventions_push_reminder_at'
        -- Alcune versioni PostgreSQL stampano una coppia di parentesi in più per AT TIME ZONE.
        then replace(d.definizione,
          '((((due_date + "time") AT TIME ZONE ''Europe/Rome''::text)))',
          '(((due_date + "time") AT TIME ZONE ''Europe/Rome''::text))')
        else d.definizione end)
  from tabelle t join pg_catalog.pg_index i on i.indrelid = t.oid join pg_catalog.pg_class c on c.oid = i.indexrelid
  cross join lateral (select pg_catalog.pg_get_indexdef(i.indexrelid) as definizione) d
  union all
  select 'trigger', t.nome || '.' || g.tgname,
    jsonb_build_array(g.tgenabled, pg_catalog.pg_get_triggerdef(g.oid, false))
  from tabelle t join pg_catalog.pg_trigger g on g.tgrelid = t.oid and not g.tgisinternal
  union all
  select 'funzione', f.nome, jsonb_build_array(
    f.lanname, f.prosecdef, f.proleakproof, f.proisstrict, f.provolatile, f.proparallel, f.proretset,
    pg_catalog.format_type(f.prorettype, null), f.proargnames, f.proargmodes,
    array(select pg_catalog.format_type(a, null) from unnest(f.proallargtypes) a),
    pg_catalog.pg_get_expr(f.proargdefaults, 0), f.proconfig,
    replace(btrim(f.prosrc, chr(10) || chr(13) || chr(9) || ' '), chr(13) || chr(10), chr(10)),
    (
      select jsonb_agg(jsonb_build_array(r.rolname, pg_catalog.has_function_privilege(r.oid, f.oid, 'EXECUTE')) order by r.rolname)
      from ruoli r
    ),
    f.proowner in (select oid from ruoli)
  ) from funzioni f
  union all
  select 'policy', t.nome || '.' || p.polname, jsonb_build_array(
    p.polcmd, p.polpermissive, array(
      select case when id = 0 then 'public' else r.rolname::text end
      from unnest(p.polroles) id left join pg_catalog.pg_roles r on r.oid = id
      order by 1
    ), pg_catalog.pg_get_expr(p.polqual, p.polrelid), pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid))
  from policy_targets t join pg_catalog.pg_policy p on p.polrelid = t.oid
  -- Le policy restrittive dei bucket Imprelio restano efficaci con le policy altrui.
  where not t.storage or left(p.polname, 13) = 'estimate_pdf_' or left(p.polname, 18) = 'document_original_' or p.polname = 'backup_chunks_private'
  union all
  select 'protezione', 'storage.objects', jsonb_build_array(c.relkind, c.relrowsecurity)
  from pg_catalog.pg_class c where c.oid = pg_catalog.to_regclass('storage.objects')
  union all
  select 'bucket', b.id, jsonb_build_array(b.name, b.public, b.file_size_limit,
    array(select mime from unnest(b.allowed_mime_types) mime order by mime))
  from storage.buckets b where b.id in ('estimate-source-pdfs', 'document-originals', 'temporary-backups')
),
attuale as (
  select tipo, oggetto, md5(attributi::text) as firma from lettura
)
,
versioni(migrazione, file_sql, controlli, firma) as (values
  ('202611180011', '202611180011_scadenze_operai.sql', 334, 'c23710a27a4f2cb046fde60cd0288175'),
  ('202611180012', '202611180012_notifiche.sql', 336, '99ff6f0d303a386f1f7a5b9bcba60b5b'),
  ('202611180013', '202611180013_cestino_schede.sql', 341, '5b5860682fb90e59515bedbbfe96fae4'),
  ('202611180014', '202611180014_cestino_controlli.sql', 356, 'e1328bfa9890b0f22e6376245512ad05'),
  ('202611180015', '202611180015_cronologia_notifiche.sql', 371, 'e798e13d4c334089843bb1ac5aada95d'),
  ('202611180016', '202611180016_registro_veicoli.sql', 405, 'ec69e8374be29bb7e89a57abcc5dc13b'),
  ('202611180017', '202611180017_archivio_documenti.sql', 444, 'ff3059e1c82873c7d9a0bc4eec8e43d5'),
  ('202611180018', '202611180018_cestino_rls.sql', 444, '7fbe876ef1e40ece3774e37146872904'),
  ('202611180019', '202611180019_cestino_documenti.sql', 446, 'a22e9449f63a992930b5aa26a3c821ef'),
  ('202611180020', '202611180020_veicoli_senza_giacenza.sql', 449, '5ea6104662a3c3247985b890cea13c42'),
  ('202611180021', '202611180021_assegnazioni_personale.sql', 468, '39c536a7aca0942791c0547ff5bc56bd'),
  ('202611180022', '202611180022_presenze_multiple.sql', 469, '03af6dd1be031b793a681ca4465184d9'),
  ('202611180023', '202611180023_supervisione_aziende.sql', 482, '2ddd6215c593119664c9400423b0e266'),
  ('202611180024', '202611180024_fasce_orarie_veicoli.sql', 485, '01ecb6799e9bcce8e236f4e113e4eb25'),
  ('202611180025', '202611180025_condivisioni_documenti.sql', 510, '7de14a2780f74a03fd87a0840f4421c7'),
  ('202611180026', '202611180026_prezzario_regionale.sql', 582, 'c43354389f10874643e69463fb519cef'),
  ('202611180027', '202611180027_company_settings.sql', 606, '5202ecfe7c29f294b4781fa5e76a0350'),
  ('202611180028', '202611180028_regional_catalog_settings.sql', 626, '9c3fa1684ba4f293759fbf34576a92cf'),
  ('202611180029', '202611180029_condivisioni_documenti_avanzate.sql', 654, 'bab18e1592098df3dbb111c6c13be707'),
  ('202611180030', '202611180030_condivisione_documento_semplice.sql', 656, '8051905ef3fe943bce6b2aae2b33cd3c'),
  ('202611180031', '202611180031_organization_branding.sql', 669, '0eb49094f09adc701dd71cb3dcffe729'),
  ('202611180032', '202611180032_profili_membri.sql', 674, 'de360a6475bd84bfd55a89c09cc46d42'),
  ('202611180033', '202611180033_dispositivi_offline.sql', 700, '60888a460ead62c9dc0ce14fa244fcfb'),
  ('202611180034', '202611180034_pwa_push.sql', 752, 'b344466afc4cae656a7320d0794af884'),
  ('202611180035', '202611180035_prezzari_offline.sql', 755, '991c3987ede2661889e7da69a399fdd7'),
  ('202611180036', '202611180036_archivio_paginato.sql', 757, '890fdea44bbdce66f1ffb455d2f56514'),
  ('202611180037', '202611180037_clienti_paginati.sql', 758, 'c38d6fc09b9a81255a1cf13c72aa6b5c'),
  ('202611180038', '202611180038_magazzino_paginato.sql', 760, '745d39ed1def3df33808201ed5aff6de'),
  ('202611180039', '202611180039_dashboard_calendario.sql', 762, 'b0877659595fd9b9cb9c31d98578caea'),
  ('202611180040', '202611180040_riepilogo_presenze.sql', 763, '1aae4a0209eba97d4a266185d6129413'),
  ('202611180041', '202611180041_report_fatture.sql', 770, '07d36774866878ac4d24af67db0b4b74'),
  ('202611180042', '202611180042_prezzari_offline_incrementali.sql', 773, '969e4bf078987c1f0b696fc6a09539ba'),
  ('202611180043', '202611180043_backup_temporanei.sql', 800, 'e12473fd8e3f82fd2b2c1669ac6f85ee'),
  ('202611180044', '202611180044_branding_summary.sql', 801, 'e250e1341bb11159ce2aef19964d590d'),
  ('202611180045', '202611180045_versione_schede_operative.sql', 804, '2dd6e9f9a000d3b43882d65429c2dc7d'),
  ('202611180046', '202611180046_revisione_resoconto_fatture.sql', 813, '4fc8ca3556153a28e3cab2d508dcedf5'),
  ('202611180047', '202611180047_promemoria_agenda_push.sql', 816, 'dd72b6efd97d89e0100122d9490fe3b0'),
  ('202611180048', '202611180048_programma_settimanale.sql', 844, '3626eabb2ad9b99c4e32f2e960200326'),
  ('202611180049', '202611180049_veicoli_cantiere_utilizzatore.sql', 846, 'b613c3c367f775ceecc5b0f8ea68daf1'),
  ('202611180050', '202611180050_orari_personale_programma.sql', 853, 'c87f21d791c50fc53a983581bf591649'),
  ('202611180051', '202611180051_orari_attrezzature_veicoli.sql', 866, 'e20bd7f16e4ae83cad1434f65aa7c665'),
  ('202611180052', '202611180052_registro_ponteggi.sql', 896, '2ad2392b95420b1701c3feeb9628c0d7'),
  ('202611180053', '202611180053_fasce_multiple_programma.sql', 910, '3049821b875fd83b52a95d3df4bde459'),
  ('202611180054', '202611180054_risorse_con_personale_programma.sql', 911, 'e66eececd869b850332d897ffc624d3e'),
  ('202611180055', '202611180055_supervisione_account_demo.sql', 913, '04d431318c00b619c19e2b8790c3ce81'),
  ('202611180056', '202611180056_interventi_presenze.sql', 921, '3603b0be41974cf458c8d920d5afb642'),
  ('202611180057', '202611180057_componenti_squadre.sql', 944, '8feae7149cc4f9b6ec0cca2d5c3921d9'),
  ('202611180058', '202611180058_permessi_operativi.sql', 976, '059c3fcbc861db98154ad5ddf538abe2'),
  ('202611180059', '202611180059_disponibilita_personale.sql', 979, '7e3fe6302b15de7be89bf063e5423cc4'),
  ('202611180060', '202611180060_proposte_presenze.sql', 1016, '2eb0520d1b4b89e652d06abcb4141cdb'),
  ('202611180061', '202611180061_consuntivo_cantieri.sql', 1057, '2851769c6179bbfaf46ebee684fa937a'),
  ('202611180062', '202611180062_backup_ripristino.sql', 1058, '56e60988f8018400476f3d868b73889a'),
  ('202611180063', '202611180063_cronologia_modifiche.sql', 1095, '16fa9a309789fab4f481e5b366c07e0a'),
  ('202611180064', '202611180064_attrezzature_multiple_programma.sql', 1096, 'ebdf06912dfabf286b4b289bd1493378'),
  ('202611180065', '202611180065_sovrapposizioni_calendario_programma.sql', 1106, 'ab0296e8ba539c99bf1edad4618a886e'),
  ('202611180066', '202611180066_priorita_interventi_presenze.sql', 1106, '12fb5e434c0b07a3d4a058811e537486'),
  ('202611180067', '202611180067_ripristino_risorse_interventi.sql', 1106, '67ed79d9d23de678832db667e6931d28'),
  ('202611180068', '202611180068_blocchi_disponibilita_operativa.sql', 1110, 'e522119400987d050539632b64bb6219'),
  ('202611180069', '202611180069_occupazioni_e_assenze_parziali.sql', 1133, 'ed1cc4d235e1726c86cd21f0dc705798'),
  ('202611180070', '202611180070_presenze_fasce_effettive.sql', 1133, '4a4e05b973447dbe65f342c46c518c41'),
  ('202611180071', '202611180071_dettaglio_fasce_presenze.sql', 1134, '51b593540a23c670e50688677b23928f'),
  ('202611180072', '202611180072_recapiti_azienda.sql', 1145, '98a1ac2a10220aa7d8f58afd9422e195'),
  ('202611180073', '202611180073_segnalazioni.sql', 1168, '9f90cc772a6344e91a5df1233e8ba8a2'),
  ('202611180074', '202611180074_email_segnalazioni.sql', 1176, 'ccb364bfa49403b67505d80dc3428333'),
  ('202611180075', '202611180075_contabilita_archivio_backup.sql', 1177, '820a92b7da6daf56d20b4ee72e411398'),
  ('202611180076', '202611180076_disponibilita_scorte_e_veicoli.sql', 1185, '2ed52bf95d37c07dccb91b9d799b9e4c'),
  ('202611180077', '202611180077_rettifica_presenze_storiche.sql', 1190, '68ad6bea08e0680299924346a9f784d1'),
  ('202611180078', '202611180078_accessi_documenti_prezzari.sql', 1198, 'f2d9301585972543df7b2c99fe642d43'),
  ('202611180079', '202611180079_privacy_segnalazioni.sql', 1203, 'c9f656fc39a9399e577834526e331a79'),
  ('202611180080', '202611180080_ripristino_disponibilita_interventi.sql', 1203, '43c3a9eb20fb36df8e8276a292334bf0'),
  ('202611180081', '202611180081_stato_promemoria_agenda.sql', 1212, '723fdec24f8ae24f132b1f0e0f30630f'),
  ('202611180082', '202611180082_paginazione_verifica_presenze.sql', 1213, '39031c8a373835c8e7a8139f7e22b656'),
  ('202611180083', '202611180083_notifiche_noleggi_ponteggi.sql', 1214, '0a0c0439a5217ea70e0f491cd9dedb09'),
  ('202611180084', '202611180084_offline_ruoli_operativi.sql', 1214, '996f63dc19e5d7848b890cf32e31fdd8'),
  ('202611180085', '202611180085_password_profili_demo.sql', 1217, 'b9b4e9efb879c63b90b13ed7ac917aed'),
  ('202611180086', '202611180086_recupero_password_membri.sql', 1218, 'd381b54079c93e5baf1e834a24f8c0b5'),
  ('202611180087', '202611180087_registro_documenti.sql', 1316, '200b94e3ad81d7f1287a2cbb0a337259'),
  ('202611180088', '202611180088_ricerca_documenti.sql', 1327, '4da56096d476538ee71a7c3fb6be6606'),
  ('202611180089', '202611180089_indicizzazione_documenti.sql', 1373, '1c990d9c011e243f932d58ab9bd81bc5'),
  ('202611180090', '202611180090_formati_originali_documentali.sql', 1376, '03001885c1d59bd9e1d0554e38b232e5'),
  ('202611180091', '202611180091_ripristino_indice_documenti.sql', 1377, '2496e290fbb01abb0f5ce014b2992a1f')
),
impronta as (select count(*)::integer as controlli,
  md5(string_agg(tipo || chr(31) || oggetto || chr(31) || firma, chr(30)
    order by tipo collate "C", oggetto collate "C")) as firma from attuale),
rilevata as (
  select v.migrazione from versioni v join impronta i using (controlli, firma)
)
select v.migrazione, i.controlli from impronta i left join rilevata v on true
$imprelio_firme$;
begin
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:aggiorna-schema', 0)) then
    raise exception 'Un aggiornamento Imprelio è già in corso. Riprova quando è terminato.';
  end if;
  perform pg_catalog.set_config('lock_timeout', '5s', true);
  execute rileva into partenza, controlli;
  if partenza is null then
    raise exception 'Schema Imprelio non riconosciuto. Esegui verifica-schema.sql per vedere le differenze.'
      using detail = format('Controlli rilevati %s. Nessuna migrazione applicata.', controlli);
  end if;
  if partenza = '202611180091' then
    raise notice 'Schema Imprelio già aggiornato a %.', partenza;
    perform pg_catalog.set_config('search_path', percorso, true);
    return;
  end if;

  perform pg_catalog.set_config('search_path', 'public, extensions', true);
  if partenza < '202611180012' then
    raise notice 'Applico %', '202611180012_notifiche.sql';
    execute $imprelio_m202611180012$
-- Quote sources can predate the archive filename format. Match the normalization
-- in estimatePdfFileName, including the limit in UTF-16 code units.
create function imprelio_private.normalized_estimate_pdf_name(source_name text)
returns text language sql immutable strict set search_path = '' as $$
  with cleaned as (
    select regexp_replace(regexp_replace(source_name, '[.]pdf$', '', 'i'), E'[\\x01-\\x1f\\x7f/\\\\]', ' ', 'g') as stem,
      coalesce(substring(source_name from '(?i)[.]pdf$'), '.pdf') as extension,
      U&' \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF' as spaces
  ), parts as (
    select btrim(stem, spaces) as stem, extension, spaces
    from cleaned
  )
  select coalesce(nullif(btrim(
    case when octet_length(stem) <= 246 then stem else left(stem, (
      select count(*)::integer from (
        select sum(case when ascii(character.value) > 65535 then 2 else 1 end)
          over (order by character.position) as units
        from string_to_table(parts.stem, null) with ordinality as character(value, position)
      ) as sizes
      where sizes.units <= 246
    )) end, spaces
  ), ''), 'Computo') || extension
  from parts;
$$;

revoke all on function imprelio_private.normalized_estimate_pdf_name(text) from public, anon, authenticated;

create function public.imprelio_pending_estimate_pdfs(org uuid)
returns table (id uuid, site_id uuid, file_name text, uploaded_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;

  return query
    -- A quote and its source PDF have independent IDs. Treat the source as handled
    -- when any active or deleted quote has the same filename in the same site.
    with handled_sources as (
      select quote.site_id::text as site, imprelio_private.normalized_estimate_pdf_name(quote.source_name) as name
      from public.estimate_quotes as quote
      where quote.organization_id = org
      union all
      select archived.snapshot->>'site_id', imprelio_private.normalized_estimate_pdf_name(archived.snapshot->>'source_name')
      from imprelio_private.trashed_records as archived
      where archived.organization_id = org and archived.entity = 'quote'
    )
    select file.id, file.site_id, file.file_name, file.uploaded_at
    from public.estimate_pdf_files as file
    where file.organization_id = org and file.uploaded_at is not null
      and not exists (
        select 1 from handled_sources as handled
        where handled.site = file.site_id::text and handled.name = file.file_name
      )
    order by file.uploaded_at desc, file.id;
end;
$$;

revoke all on function public.imprelio_pending_estimate_pdfs(uuid) from public, anon, authenticated;
grant execute on function public.imprelio_pending_estimate_pdfs(uuid) to authenticated;
$imprelio_m202611180012$;
  end if;

  if partenza < '202611180013' then
    raise notice 'Applico %', '202611180013_cestino_schede.sql';
    execute $imprelio_m202611180013$
alter table imprelio_private.trashed_records
  drop constraint trashed_records_entity_check,
  add constraint trashed_records_entity_check check (
    entity in ('intervention', 'quote', 'operation', 'client', 'site', 'worker_deadline', 'estimate_pdf')
  );

create index trashed_records_timeline
  on imprelio_private.trashed_records (organization_id, deleted_at desc, entity, id);

create function imprelio_private.is_trashed(org uuid, entity text, target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when target is null or not imprelio_private.has_access(org) then false else exists (
    select 1 from imprelio_private.trashed_records as record
    where record.organization_id = org and record.entity = $2 and record.id = target
  ) end;
$$;

revoke all on function imprelio_private.is_trashed(uuid, text, uuid) from public, anon, authenticated;
grant execute on function imprelio_private.is_trashed(uuid, text, uuid) to authenticated;

alter policy clients_read on public.clients using (
  imprelio_private.has_access(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'client', id)
);
alter policy sites_read on public.sites using (
  imprelio_private.has_access(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'site', id)
);
alter policy interventions_read on public.interventions using (
  imprelio_private.has_access(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
);
alter policy operation_records_read on public.operation_records using (
  imprelio_private.has_access(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', id)
);
alter policy worker_deadlines_read on public.worker_deadlines using (
  imprelio_private.has_access(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'worker_deadline', id)
  and not imprelio_private.is_trashed(organization_id, 'operation', worker_id)
);
alter policy estimate_pdf_files_read on public.estimate_pdf_files using (
  imprelio_private.has_access(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'estimate_pdf', id)
);

-- Interventions and quotes retain their existing snapshot-and-remove lifecycle.
alter function public.imprelio_trash_write(uuid, text, uuid, text) set schema imprelio_private;
revoke all on function imprelio_private.imprelio_trash_write(uuid, text, uuid, text) from public, anon, authenticated;

create function public.imprelio_trash_write(org uuid, entity text, target uuid, operation text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  entity_kind text := entity;
  original jsonb;
  archived jsonb;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if target is null or coalesce(entity_kind, '') not in (
    'intervention', 'quote', 'operation', 'client', 'site', 'worker_deadline', 'estimate_pdf'
  ) or coalesce(operation, '') not in ('delete', 'restore') then
    raise exception 'Operazione non valida' using errcode = '22023';
  end if;

  -- Serialize with stock, links and writes to records which may be moved to the trash.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:operations:' || org::text, 0));
  if entity_kind in ('intervention', 'quote') then
    return imprelio_private.imprelio_trash_write(org, entity_kind, target, operation);
  end if;

  select record.snapshot into archived from imprelio_private.trashed_records as record
    where record.organization_id = org and record.entity = entity_kind and record.id = target;

  if operation = 'delete' and archived is not null then
    return jsonb_build_object('id', target);
  end if;

  -- Retain the backing row so dependent documents, attendance and Storage objects keep their identity.
  case entity_kind
    when 'operation' then
      select to_jsonb(record) into original from public.operation_records as record
        where record.organization_id = org and record.id = target;
    when 'client' then
      select to_jsonb(record) into original from public.clients as record
        where record.organization_id = org and record.id = target;
    when 'site' then
      select to_jsonb(record) into original from public.sites as record
        where record.organization_id = org and record.id = target;
    when 'worker_deadline' then
      select to_jsonb(record) into original from public.worker_deadlines as record
        where record.organization_id = org and record.id = target;
    when 'estimate_pdf' then
      select to_jsonb(record) into original from public.estimate_pdf_files as record
        where record.organization_id = org and record.id = target and record.uploaded_at is not null;
  end case;

  if original is null then
    raise exception 'Scheda non disponibile' using errcode = 'P0002';
  end if;

  if operation = 'delete' then
    if entity_kind = 'client' and exists (
      select 1 from public.sites as site
      where site.organization_id = org and site.client_id = target
        and not imprelio_private.is_trashed(org, 'site', site.id)
    ) then
      raise exception 'Cliente con cantieri attivi' using errcode = 'P0001';
    end if;
    if entity_kind = 'operation' and not (original->>'archived')::boolean then
      perform public.imprelio_operation_write(org, jsonb_build_object(
        'action', 'archive', 'kind', original->>'kind', 'id', target
      ));
    end if;
    insert into imprelio_private.trashed_records (organization_id, entity, id, snapshot)
      values (org, entity_kind, target, original);
  elsif archived is not null then
    if entity_kind = 'site' and imprelio_private.is_trashed(org, 'client', (original->>'client_id')::uuid) then
      raise exception 'Il cliente collegato è nel cestino' using errcode = '23503';
    end if;
    if entity_kind = 'worker_deadline' and imprelio_private.is_trashed(org, 'operation', (original->>'worker_id')::uuid) then
      raise exception 'L’operaio collegato è nel cestino' using errcode = '23503';
    end if;

    delete from imprelio_private.trashed_records as record
      where record.organization_id = org and record.entity = entity_kind and record.id = target;
    if entity_kind = 'operation' and not (archived->>'archived')::boolean then
      -- If the stock check fails, PostgreSQL rolls back removal of the tombstone.
      perform public.imprelio_operation_write(org, jsonb_build_object(
        'action', 'restore', 'kind', archived->>'kind', 'id', target
      ));
    end if;
  end if;

  return jsonb_build_object('id', target);
end;
$$;

revoke all on function public.imprelio_trash_write(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.imprelio_trash_write(uuid, text, uuid, text) to authenticated;

create function public.imprelio_trash_list(org uuid)
returns table (id uuid, kind text, label text, deleted_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;

  return query select record.id, record.entity,
    case record.entity
      when 'client' then record.snapshot->>'name'
      when 'site' then record.snapshot->>'name'
      when 'estimate_pdf' then record.snapshot->>'file_name'
      when 'intervention' then concat_ws(' · ', case record.snapshot->>'kind'
        when 'survey' then 'Sopralluogo'
        when 'assembly' then 'Montaggio'
        when 'adjustment' then 'Modifica'
        when 'dismantling' then 'Smontaggio'
        else 'Intervento'
      end, nullif(record.snapshot->>'zone', ''))
      else record.snapshot->>'title'
    end,
    record.deleted_at
  from imprelio_private.trashed_records as record
  where record.organization_id = org
  order by record.deleted_at desc, record.entity, record.id;
end;
$$;

revoke all on function public.imprelio_trash_list(uuid) from public, anon, authenticated;
grant execute on function public.imprelio_trash_list(uuid) to authenticated;

-- Keep the existing filename matching logic for notifications and exclude deleted sources.
alter function public.imprelio_pending_estimate_pdfs(uuid) set schema imprelio_private;
revoke all on function imprelio_private.imprelio_pending_estimate_pdfs(uuid) from public, anon, authenticated;

create function public.imprelio_pending_estimate_pdfs(org uuid)
returns table (id uuid, site_id uuid, file_name text, uploaded_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select file.id, file.site_id, file.file_name, file.uploaded_at
  from imprelio_private.imprelio_pending_estimate_pdfs(org) as file
  where not imprelio_private.is_trashed(org, 'estimate_pdf', file.id)
    and not imprelio_private.is_trashed(org, 'site', file.site_id)
  order by file.uploaded_at desc, file.id;
$$;

revoke all on function public.imprelio_pending_estimate_pdfs(uuid) from public, anon, authenticated;
grant execute on function public.imprelio_pending_estimate_pdfs(uuid) to authenticated;
$imprelio_m202611180013$;
  end if;

  if partenza < '202611180014' then
    raise notice 'Applico %', '202611180014_cestino_controlli.sql';
    execute $imprelio_m202611180014$
-- Share the organization lock with the trash lifecycle and the operational writers.
create function imprelio_private.lock_live_records(org uuid)
returns void language sql set search_path = '' as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:operations:' || org::text, 0));
$$;

create function imprelio_private.check_live_record()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  entity text := nullif(tg_argv[0], '');
  linked_kind text := tg_argv[1];
  linked_id uuid;
begin
  if tg_table_name = 'estimate_quotes' and tg_op = 'UPDATE' then
    -- Direct quote updates already hold the row lock. Retry if deletion holds the organization lock.
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:operations:' || new.organization_id::text, 0)) then
      raise exception 'Preventivo in aggiornamento. Riprova.' using errcode = '55P03';
    end if;
  else
    perform imprelio_private.lock_live_records(new.organization_id);
  end if;

  if entity is not null and imprelio_private.is_trashed(new.organization_id, entity, new.id) then
    raise exception 'La scheda è nel cestino' using errcode = 'P0002';
  end if;

  -- Changing only archival state may preserve the historical site of an existing record.
  if entity = 'operation' and tg_op = 'UPDATE' then
    if new.archived is distinct from old.archived and new.site_id is not distinct from old.site_id then
      return new;
    end if;
  end if;

  if linked_kind = 'client' then
    linked_id := new.client_id;
  elsif linked_kind = 'site' then
    linked_id := new.site_id;
  end if;
  if linked_id is not null and imprelio_private.is_trashed(new.organization_id, linked_kind, linked_id) then
    raise exception 'La scheda collegata è nel cestino' using errcode = '23503';
  end if;
  return new;
end;
$$;

revoke all on function imprelio_private.lock_live_records(uuid), imprelio_private.check_live_record() from public, anon, authenticated;

create trigger a_cestino_live_write before insert or update on public.clients
  for each row execute function imprelio_private.check_live_record('client', '');
create trigger a_cestino_live_write before insert or update on public.sites
  for each row execute function imprelio_private.check_live_record('site', 'client');
create trigger a_cestino_live_write before insert or update on public.operation_records
  for each row execute function imprelio_private.check_live_record('operation', 'site');
create trigger a_cestino_live_write before insert or update on public.interventions
  for each row execute function imprelio_private.check_live_record('', 'site');
create trigger a_cestino_live_write before insert or update on public.estimate_quotes
  for each row execute function imprelio_private.check_live_record('', 'site');
create trigger a_cestino_live_write before insert or update on public.estimate_pdf_files
  for each row execute function imprelio_private.check_live_record('estimate_pdf', 'site');
create trigger a_cestino_live_write before insert or update on public.vehicle_assignments
  for each row execute function imprelio_private.check_live_record('', 'site');
create trigger a_cestino_live_write before insert or update on public.attendance_entries
  for each row execute function imprelio_private.check_live_record('', 'site');
create trigger a_cestino_live_write before insert or update of site_id, organization_id on public.financial_entries
  for each row execute function imprelio_private.check_live_record('', 'site');

-- Take the organization lock before legacy site and intervention writers obtain row locks.
alter function public.imprelio_write(uuid, jsonb) set schema imprelio_private;
revoke all on function imprelio_private.imprelio_write(uuid, jsonb) from public, anon, authenticated;
create function public.imprelio_write(org uuid, payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if payload->>'action' in ('site', 'job', 'jobStatus') then
    if not imprelio_private.has_access(org) then
      raise exception 'Accesso negato' using errcode = '42501';
    end if;
    perform imprelio_private.lock_live_records(org);
  end if;
  perform imprelio_private.imprelio_write(org, payload);
end;
$$;

-- An idempotent archive or restore can return without executing an UPDATE trigger.
alter function public.imprelio_operation_write(uuid, jsonb) set schema imprelio_private;
revoke all on function imprelio_private.imprelio_operation_write(uuid, jsonb) from public, anon, authenticated;
create function public.imprelio_operation_write(org uuid, payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  perform imprelio_private.lock_live_records(org);
  if payload->>'action' in ('save', 'archive', 'restore') and jsonb_typeof(payload->'id') = 'string'
    and imprelio_private.is_trashed(org, 'operation', (payload->>'id')::uuid) then
    raise exception 'La scheda è nel cestino' using errcode = 'P0002';
  end if;
  perform imprelio_private.imprelio_operation_write(org, payload);
exception when invalid_text_representation then
  raise exception 'Dati della scheda non validi' using errcode = '22023';
end;
$$;

alter function public.imprelio_worker_deadline_write(uuid, jsonb) set schema imprelio_private;
revoke all on function imprelio_private.imprelio_worker_deadline_write(uuid, jsonb) from public, anon, authenticated;
create function public.imprelio_worker_deadline_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  perform imprelio_private.lock_live_records(org);
  if payload->>'action' in ('save', 'archive', 'restore') and jsonb_typeof(payload->'id') = 'string'
    and imprelio_private.is_trashed(org, 'worker_deadline', (payload->>'id')::uuid) then
    raise exception 'La scadenza è nel cestino' using errcode = 'P0002';
  end if;
  return imprelio_private.imprelio_worker_deadline_write(org, payload);
exception when invalid_text_representation then
  raise exception 'Dati della scadenza non validi' using errcode = '22023';
end;
$$;

-- Finalizing an existing reservation can return metadata without writing the row.
alter function public.imprelio_finish_estimate_pdf(uuid, uuid) set schema imprelio_private;
revoke all on function imprelio_private.imprelio_finish_estimate_pdf(uuid, uuid) from public, anon, authenticated;
create function public.imprelio_finish_estimate_pdf(org uuid, file_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  perform imprelio_private.lock_live_records(org);
  if imprelio_private.is_trashed(org, 'estimate_pdf', file_id) then
    raise exception 'Il PDF è nel cestino' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.estimate_pdf_files as file
    where file.organization_id = org and file.id = file_id
      and imprelio_private.is_trashed(org, 'site', file.site_id)
  ) then
    raise exception 'Il cantiere è nel cestino' using errcode = '23503';
  end if;
  return imprelio_private.imprelio_finish_estimate_pdf(org, file_id);
end;
$$;

revoke all on function public.imprelio_write(uuid, jsonb), public.imprelio_operation_write(uuid, jsonb),
  public.imprelio_worker_deadline_write(uuid, jsonb), public.imprelio_finish_estimate_pdf(uuid, uuid) from public, anon, authenticated;
grant execute on function public.imprelio_write(uuid, jsonb), public.imprelio_operation_write(uuid, jsonb),
  public.imprelio_worker_deadline_write(uuid, jsonb), public.imprelio_finish_estimate_pdf(uuid, uuid) to authenticated;
$imprelio_m202611180014$;
  end if;

  if partenza < '202611180015' then
    raise notice 'Applico %', '202611180015_cronologia_notifiche.sql';
    execute $imprelio_m202611180015$
create table public.notification_history (
  organization_id uuid not null references public.organizations on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  key text not null check (length(key) between 1 and 240),
  item jsonb not null,
  recorded_at timestamptz not null default now(),
  primary key (organization_id, user_id, key),
  check (
    jsonb_typeof(item) = 'object'
    and item ?& array['id','category','priority','title','detail','status','date','href','actionLabel']
    and item - array['id','category','priority','title','detail','status','date','href','actionLabel'] = '{}'::jsonb
    and jsonb_typeof(item->'id') = 'string' and length(item->>'id') between 1 and 180
    and jsonb_typeof(item->'category') = 'string' and item->>'category' in ('agenda','deadlines','estimates','workers','vehicles')
    and jsonb_typeof(item->'priority') = 'string' and item->>'priority' in ('urgent','soon','info')
    and jsonb_typeof(item->'title') = 'string' and length(item->>'title') between 1 and 300
    and jsonb_typeof(item->'detail') = 'string' and length(item->>'detail') <= 350
    and jsonb_typeof(item->'status') = 'string' and length(item->>'status') between 1 and 80
    and jsonb_typeof(item->'actionLabel') = 'string' and length(item->>'actionLabel') between 1 and 100
    and (item->'date' = 'null'::jsonb or (
      jsonb_typeof(item->'date') = 'string'
      and item->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and (item->>'date')::date >= '0001-01-01'::date
    ))
    and jsonb_typeof(item->'href') = 'string' and length(item->>'href') <= 300
    and item->>'href' ~ '^/(agenda|gestione/(amministrazione|computi-metrici|preventivi-computo|magazzino|operai/[0-9a-f-]{36}/scadenze))([?][a-zA-Z0-9_=&%-]+)?(#archivio-pdf)?$'
  )
);

create index notification_history_timeline on public.notification_history (organization_id, user_id, recorded_at desc, key);
alter table public.notification_history enable row level security;
create policy notification_history_read on public.notification_history for select to authenticated
  using (user_id = (select auth.uid()) and imprelio_private.has_access(organization_id));
revoke all on public.notification_history from public, anon, authenticated;
grant select on public.notification_history to authenticated;

create function public.imprelio_record_notifications(org uuid, reminders jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(reminders) is distinct from 'array' or octet_length(reminders::text) > 300000 then
    raise exception 'Avvisi non validi' using errcode = '22023';
  end if;
  if jsonb_array_length(reminders) > 200 then
    raise exception 'Troppi avvisi' using errcode = '22023';
  end if;
  insert into public.notification_history as saved (organization_id, user_id, key, item)
    select org, actor, row.key, row.item
    from jsonb_to_recordset(reminders) as row(key text, item jsonb)
    order by row.key
    on conflict (organization_id, user_id, key) do update set item = excluded.item
    where saved.item is distinct from excluded.item;
end;
$$;
revoke all on function public.imprelio_record_notifications(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_record_notifications(uuid, jsonb) to authenticated;
$imprelio_m202611180015$;
  end if;

  if partenza < '202611180016' then
    raise notice 'Applico %', '202611180016_registro_veicoli.sql';
    execute $imprelio_m202611180016$
create table public.vehicle_log_entries (
  organization_id uuid not null references public.organizations on delete cascade,
  id uuid not null,
  vehicle_id uuid not null,
  kind text not null check (kind in ('usage', 'maintenance', 'extraordinary')),
  state text not null check (state in ('planned', 'done')),
  title text not null check (length(title) between 1 and 160 and title !~ '(^[[:space:]]|[[:space:]]$)'),
  start_date date not null,
  end_date date not null,
  operator_id uuid,
  site_id uuid,
  location text not null default '' check (length(location) <= 200),
  notes text not null default '' check (length(notes) <= 2000),
  operator_name text not null default '',
  site_name text not null default '',
  updated_at timestamptz not null default now(),
  primary key (organization_id, id),
  foreign key (organization_id, vehicle_id) references public.operation_records (organization_id, id),
  foreign key (organization_id, operator_id) references public.operation_records (organization_id, id),
  foreign key (organization_id, site_id) references public.sites (organization_id, id),
  check (start_date between '0001-01-01' and '9999-12-31' and end_date between start_date and '9999-12-31'),
  check (kind <> 'usage' or (state = 'done' and operator_id is not null and (site_id is not null or location ~ '[^[:space:]]')))
);

create index vehicle_log_entries_vehicle_dates
  on public.vehicle_log_entries (organization_id, vehicle_id, start_date desc, id);
create index vehicle_log_entries_operator
  on public.vehicle_log_entries (organization_id, operator_id) where operator_id is not null;
create index vehicle_log_entries_site
  on public.vehicle_log_entries (organization_id, site_id) where site_id is not null;

alter table public.vehicle_log_entries enable row level security;
create policy vehicle_log_entries_read on public.vehicle_log_entries for select to authenticated using (
  imprelio_private.has_access(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', vehicle_id)
);
revoke all on public.vehicle_log_entries from public, anon, authenticated;
grant select on public.vehicle_log_entries to authenticated;

create function public.imprelio_vehicle_log_save(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  entry_id uuid;
  vehicle uuid;
  entry_kind text := payload->>'kind';
  entry_state text := payload->>'state';
  entry_title text := regexp_replace(coalesce(payload->>'title', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  entry_start date;
  entry_end date;
  entry_operator uuid;
  entry_site uuid;
  entry_location text := regexp_replace(coalesce(payload->>'location', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  entry_notes text := regexp_replace(coalesce(payload->>'notes', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  operator_label text := '';
  site_label text := '';
  previous public.vehicle_log_entries%rowtype;
  saved jsonb;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 16384
    or jsonb_typeof(payload->'id') is distinct from 'string'
    or jsonb_typeof(payload->'vehicle_id') is distinct from 'string'
    or jsonb_typeof(payload->'title') is distinct from 'string'
    or jsonb_typeof(payload->'start_date') is distinct from 'string'
    or jsonb_typeof(payload->'end_date') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'operator_id'), 'null') not in ('string', 'null')
    or coalesce(jsonb_typeof(payload->'site_id'), 'null') not in ('string', 'null')
    or coalesce(jsonb_typeof(payload->'location'), 'null') not in ('string', 'null')
    or coalesce(jsonb_typeof(payload->'notes'), 'null') not in ('string', 'null')
    or coalesce(entry_kind, '') not in ('usage', 'maintenance', 'extraordinary')
    or coalesce(entry_state, '') not in ('planned', 'done')
    or length(entry_title) not between 1 and 160
    or length(entry_location) > 200 or length(entry_notes) > 2000
    or payload->>'start_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or payload->>'end_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Dati del registro non validi' using errcode = '22023';
  end if;

  entry_id := (payload->>'id')::uuid;
  vehicle := (payload->>'vehicle_id')::uuid;
  entry_start := (payload->>'start_date')::date;
  entry_end := (payload->>'end_date')::date;
  entry_operator := (payload->>'operator_id')::uuid;
  entry_site := (payload->>'site_id')::uuid;
  if entry_end < entry_start
    or (entry_state = 'done' and entry_end > (now() at time zone 'Europe/Rome')::date)
    or (entry_kind = 'usage' and (entry_state <> 'done' or entry_operator is null or (entry_site is null and entry_location = ''))) then
    raise exception 'Controlla le date e i dati della registrazione' using errcode = '22023';
  end if;

  -- Serialize the availability check with archive, restore and reassignment writers.
  perform imprelio_private.lock_live_records(org);
  perform 1 from public.operation_records
  where organization_id = org and id = vehicle and kind = 'article'
    and fields->>'category' = 'vehicles' and not archived
    and not imprelio_private.is_trashed(org, 'operation', id);
  if not found then
    raise exception 'Veicolo non disponibile per le modifiche' using errcode = 'P0002';
  end if;

  select * into previous from public.vehicle_log_entries
    where organization_id = org and id = entry_id;
  if found and (previous.vehicle_id <> vehicle or previous.kind <> entry_kind) then
    raise exception 'Registrazione non disponibile' using errcode = 'P0002';
  end if;

  -- Unchanged links keep their original labels, including when their records enter the trash.
  if entry_operator is not null then
    if previous.operator_id is not distinct from entry_operator then
      operator_label := previous.operator_name;
    else
      select title into operator_label from public.operation_records
      where organization_id = org and id = entry_operator and kind in ('employee', 'worker', 'crew')
        and not archived and not imprelio_private.is_trashed(org, 'operation', id);
      if not found then
        raise exception 'Operatore non disponibile' using errcode = '23503';
      end if;
    end if;
  end if;
  if entry_site is not null then
    if previous.site_id is not distinct from entry_site then
      site_label := previous.site_name;
    else
      select name into site_label from public.sites
      where organization_id = org and id = entry_site and not imprelio_private.is_trashed(org, 'site', id);
      if not found then
        raise exception 'Cantiere non disponibile' using errcode = '23503';
      end if;
    end if;
  end if;

  insert into public.vehicle_log_entries as entry (
    organization_id, id, vehicle_id, kind, state, title, start_date, end_date, operator_id, site_id, location, notes, operator_name, site_name
  ) values (
    org, entry_id, vehicle, entry_kind, entry_state, entry_title, entry_start, entry_end, entry_operator, entry_site,
    entry_location, entry_notes, operator_label, site_label
  )
  on conflict (organization_id, id) do update
    set state = excluded.state, title = excluded.title, start_date = excluded.start_date, end_date = excluded.end_date,
      operator_id = excluded.operator_id, site_id = excluded.site_id, location = excluded.location, notes = excluded.notes,
      operator_name = excluded.operator_name, site_name = excluded.site_name, updated_at = now()
    where (entry.state, entry.title, entry.start_date, entry.end_date, entry.operator_id, entry.site_id,
      entry.location, entry.notes, entry.operator_name, entry.site_name) is distinct from
      (excluded.state, excluded.title, excluded.start_date, excluded.end_date, excluded.operator_id, excluded.site_id,
      excluded.location, excluded.notes, excluded.operator_name, excluded.site_name)
  returning to_jsonb(entry) into saved;

  return coalesce(saved, to_jsonb(previous));
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Dati del registro non validi' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_vehicle_log_save(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_vehicle_log_save(uuid, jsonb) to authenticated;
$imprelio_m202611180016$;
  end if;

  if partenza < '202611180017' then
    raise notice 'Applico %', '202611180017_archivio_documenti.sql';
    execute $imprelio_m202611180017$
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('document-originals', 'document-originals', false, 26214400,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create function imprelio_private.document_file_suffix(mime text)
returns text language sql immutable set search_path = '' as $$
  select case mime
    when 'application/pdf' then '.pdf'
    when 'image/jpeg' then '.jpg'
    when 'image/png' then '.png'
    when 'image/webp' then '.webp'
  end;
$$;

create function imprelio_private.valid_document_extraction(value jsonb, document_kind text)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  fields jsonb := value->'fields';
  field_name text;
  field_names text[] := array['title', 'number', 'date', 'issuer', 'recipient', 'total', 'currency', 'text'];
begin
  if jsonb_typeof(value) is distinct from 'object' or jsonb_typeof(fields) is distinct from 'object' then return false; end if;
  if value - array['fields', 'kind', 'status'] <> '{}'::jsonb
    or value->>'kind' is distinct from document_kind
    or coalesce(value->>'status', '') not in ('extracted', 'review', 'unreadable')
    or fields - field_names <> '{}'::jsonb then return false;
  end if;

  foreach field_name in array field_names loop
    if jsonb_typeof(fields->field_name) is distinct from 'string' then return false; end if;
  end loop;

  if length(fields->>'title') > 250 or length(fields->>'number') > 100
    or length(fields->>'issuer') > 250 or length(fields->>'recipient') > 250
    or length(fields->>'text') > 24000
    or fields->>'total' !~ '^(|-?[0-9]{1,12}([.][0-9]{1,2})?)$'
    or fields->>'currency' !~ '^(|[A-Z]{3})$' then return false;
  end if;
  if fields->>'date' = '' then return true; end if;
  return fields->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    and (fields->>'date')::date >= date '0001-01-01';
exception
  when invalid_datetime_format or datetime_field_overflow then return false;
end;
$$;

revoke all on function imprelio_private.document_file_suffix(text),
  imprelio_private.valid_document_extraction(jsonb, text) from public, anon, authenticated;

create table public.document_imports (
  organization_id uuid not null references public.organizations on delete cascade,
  id uuid not null,
  created_by uuid not null,
  kind text not null check (kind in ('invoice', 'quote', 'estimate', 'other')),
  file_name text not null check (
    length(file_name) between 5 and 250 and file_name = btrim(file_name)
    and file_name !~ '[[:cntrl:]]' and strpos(file_name, '/') = 0 and strpos(file_name, chr(92)) = 0
  ),
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer not null check (size_bytes between 1 and 26214400),
  site_id uuid,
  created_at timestamptz not null default now(),
  uploaded_at timestamptz,
  extraction jsonb,
  primary key (organization_id, id),
  foreign key (organization_id, site_id) references public.sites (organization_id, id),
  constraint document_imports_extraction_coherent check (
    (uploaded_at is null and extraction is null)
    or (uploaded_at is not null and extraction is not null and imprelio_private.valid_document_extraction(extraction, kind))
  )
);

create index document_imports_ready
  on public.document_imports (organization_id, created_at desc, id) where uploaded_at is not null;

alter table public.document_imports enable row level security;
create policy document_imports_read on public.document_imports for select to authenticated using (
  imprelio_private.has_access(organization_id)
  and (uploaded_at is not null or created_by = auth.uid())
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
);

revoke all on public.document_imports from public, anon, authenticated;
grant select on public.document_imports to authenticated;

alter table public.estimate_pdf_files add column document_extraction jsonb
  check (document_extraction is null or imprelio_private.valid_document_extraction(document_extraction, 'estimate'));

create function imprelio_private.can_access_document_original(object_name text, for_upload boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if object_name is null or object_name !~ (
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/' ||
    '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](pdf|jpg|png|webp)$'
  ) then return false; end if;

  return exists (
    select 1 from public.document_imports as file
    where file.organization_id = substr(object_name, 1, 36)::uuid
      and file.id = substr(object_name, 38, 36)::uuid
      and substr(object_name, 74) = imprelio_private.document_file_suffix(file.mime_type)
      and imprelio_private.has_access(file.organization_id)
      and not imprelio_private.is_trashed(file.organization_id, 'site', file.site_id)
      and case when for_upload then file.uploaded_at is null and file.created_by = auth.uid()
        else file.uploaded_at is not null or file.created_by = auth.uid() end
  );
end;
$$;

revoke all on function imprelio_private.can_access_document_original(text, boolean) from public, anon, authenticated;
grant execute on function imprelio_private.can_access_document_original(text, boolean) to authenticated;

create policy document_original_upload on storage.objects
  for insert to authenticated with check (bucket_id = 'document-originals');
create policy document_original_read on storage.objects
  for select to authenticated using (bucket_id = 'document-originals');
create policy document_original_upload_guard on storage.objects as restrictive
  for insert to authenticated with check (
    bucket_id <> 'document-originals' or imprelio_private.can_access_document_original(name, true)
  );
create policy document_original_read_guard on storage.objects as restrictive
  for select to authenticated using (
    bucket_id <> 'document-originals' or imprelio_private.can_access_document_original(name, false)
  );
create policy document_original_update_guard on storage.objects as restrictive
  for update to authenticated using (bucket_id <> 'document-originals') with check (bucket_id <> 'document-originals');
create policy document_original_delete_guard on storage.objects as restrictive
  for delete to authenticated using (bucket_id <> 'document-originals');
create policy document_original_anon_guard on storage.objects as restrictive
  for all to anon using (bucket_id <> 'document-originals') with check (bucket_id <> 'document-originals');

create function public.imprelio_prepare_document(org uuid, file_id uuid, document_kind text,
  original_name text, mime text, bytes integer, site uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  cleaned_name text := btrim(original_name);
  extension text := imprelio_private.document_file_suffix(mime);
  saved public.document_imports%rowtype;
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  if file_id is null or coalesce(document_kind, '') not in ('invoice', 'quote', 'estimate', 'other')
    or extension is null or cleaned_name is null or length(cleaned_name) not between 5 and 250
    or (right(lower(cleaned_name), length(extension)) <> extension
      and not (mime = 'image/jpeg' and right(lower(cleaned_name), 5) = '.jpeg'))
    or original_name ~ '[[:cntrl:]]' or strpos(cleaned_name, '/') > 0 or strpos(cleaned_name, chr(92)) > 0
    or bytes is null or bytes not between 1 and 26214400 then
    raise exception 'Dati del file non validi' using errcode = '22023';
  end if;

  perform imprelio_private.lock_live_records(org);
  if site is not null and (imprelio_private.is_trashed(org, 'site', site)
    or not exists (select 1 from public.sites where organization_id = org and id = site)) then
    raise exception 'Cantiere non disponibile' using errcode = 'P0002';
  end if;

  insert into public.document_imports (organization_id, id, created_by, kind, file_name, mime_type, size_bytes, site_id)
  values (org, file_id, auth.uid(), document_kind, cleaned_name, mime, bytes, site)
  on conflict (organization_id, id) do nothing returning * into saved;
  if not found then
    select * into saved from public.document_imports where organization_id = org and id = file_id;
    if (saved.uploaded_at is null and saved.created_by is distinct from auth.uid())
      or (saved.kind, saved.file_name, saved.mime_type, saved.size_bytes, saved.site_id)
        is distinct from (document_kind, cleaned_name, mime, bytes, site) then
      raise exception 'Identificativo del file già utilizzato' using errcode = '23505';
    end if;
  end if;
  return to_jsonb(saved);
end;
$$;

create function public.imprelio_finish_document(org uuid, file_id uuid, document_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved public.document_imports%rowtype;
  object_metadata jsonb;
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  perform imprelio_private.lock_live_records(org);

  select * into saved from public.document_imports
  where organization_id = org and id = file_id for update;
  if not found or (saved.uploaded_at is null and saved.created_by is distinct from auth.uid())
    or imprelio_private.is_trashed(org, 'site', saved.site_id) then
    raise exception 'Documento non disponibile' using errcode = 'P0002';
  end if;
  if saved.uploaded_at is not null then return to_jsonb(saved); end if;
  if not imprelio_private.valid_document_extraction(document_data, saved.kind) then
    raise exception 'Dati del documento non validi' using errcode = '22023';
  end if;

  select metadata into object_metadata from storage.objects where bucket_id = 'document-originals'
    and name = org::text || '/' || file_id::text || imprelio_private.document_file_suffix(saved.mime_type);
  if not found then return null; end if;
  if object_metadata->>'size' is distinct from saved.size_bytes::text
    or lower(object_metadata->>'mimetype') is distinct from saved.mime_type then
    raise exception 'Il file caricato non corrisponde all’originale selezionato' using errcode = '22023';
  end if;

  update public.document_imports set uploaded_at = now(), extraction = document_data
    where organization_id = org and id = file_id returning * into saved;
  return to_jsonb(saved);
end;
$$;

create function public.imprelio_attach_estimate_document(org uuid, file_id uuid, document_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved public.estimate_pdf_files%rowtype;
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  if not imprelio_private.valid_document_extraction(document_data, 'estimate') then
    raise exception 'Dati del computo non validi' using errcode = '22023';
  end if;

  perform imprelio_private.lock_live_records(org);
  select * into saved from public.estimate_pdf_files where organization_id = org and id = file_id
    and uploaded_at is not null for update;
  if not found or imprelio_private.is_trashed(org, 'estimate_pdf', file_id)
    or imprelio_private.is_trashed(org, 'site', saved.site_id) then
    raise exception 'Computo non disponibile' using errcode = 'P0002';
  end if;
  if saved.document_extraction is null then
    update public.estimate_pdf_files set document_extraction = document_data
      where organization_id = org and id = file_id returning * into saved;
  end if;
  return to_jsonb(saved);
end;
$$;

revoke all on function public.imprelio_prepare_document(uuid, uuid, text, text, text, integer, uuid),
  public.imprelio_finish_document(uuid, uuid, jsonb), public.imprelio_attach_estimate_document(uuid, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.imprelio_prepare_document(uuid, uuid, text, text, text, integer, uuid),
  public.imprelio_finish_document(uuid, uuid, jsonb), public.imprelio_attach_estimate_document(uuid, uuid, jsonb)
  to authenticated;
$imprelio_m202611180017$;
  end if;

  if partenza < '202611180018' then
    raise notice 'Applico %', '202611180018_cestino_rls.sql';
    execute $imprelio_m202611180018$
-- Le funzioni del cestino accedono alla tabella come proprietario.
-- RLS mantiene chiuso l’accesso diretto anche in presenza di grant futuri.
alter table imprelio_private.trashed_records enable row level security;
$imprelio_m202611180018$;
  end if;

  if partenza < '202611180019' then
    raise notice 'Applico %', '202611180019_cestino_documenti.sql';
    execute $imprelio_m202611180019$
alter table imprelio_private.trashed_records
  drop constraint trashed_records_entity_check,
  add constraint trashed_records_entity_check check (
    entity in ('intervention', 'quote', 'operation', 'client', 'site', 'worker_deadline', 'estimate_pdf', 'document_import')
  );

alter policy document_imports_read on public.document_imports using (
  imprelio_private.has_access(organization_id)
  and (uploaded_at is not null or created_by = auth.uid())
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'document_import', id)
);

-- Copre anche le prenotazioni ripetute con ON CONFLICT durante l'importazione.
create trigger a_cestino_live_write before insert or update on public.document_imports
  for each row execute function imprelio_private.check_live_record('document_import', 'site');

alter function public.imprelio_trash_write(uuid, text, uuid, text) rename to trash_existing_records;
alter function public.trash_existing_records(uuid, text, uuid, text) set schema imprelio_private;
revoke all on function imprelio_private.trash_existing_records(uuid, text, uuid, text) from public, anon, authenticated;

create function public.imprelio_trash_write(org uuid, entity text, target uuid, operation text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved public.document_imports%rowtype;
begin
  if entity is distinct from 'document_import' then
    return imprelio_private.trash_existing_records(org, entity, target, operation);
  end if;
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if target is null or coalesce(operation, '') not in ('delete', 'restore') then
    raise exception 'Operazione non valida' using errcode = '22023';
  end if;

  perform imprelio_private.lock_live_records(org);
  select * into saved from public.document_imports
    where organization_id = org and id = target and uploaded_at is not null;
  if not found then raise exception 'Documento non disponibile' using errcode = 'P0002'; end if;

  if operation = 'delete' then
    insert into imprelio_private.trashed_records (organization_id, entity, id, snapshot)
      values (org, 'document_import', target, jsonb_build_object('file_name', saved.file_name))
      on conflict on constraint trashed_records_pkey do nothing;
  elsif imprelio_private.is_trashed(org, 'document_import', target) then
    if imprelio_private.is_trashed(org, 'site', saved.site_id) then
      raise exception 'Il cantiere collegato è nel cestino' using errcode = '23503';
    end if;
    delete from imprelio_private.trashed_records as record
      where record.organization_id = org and record.entity = 'document_import' and record.id = target;
  end if;

  return jsonb_build_object('id', target);
end;
$$;

revoke all on function public.imprelio_trash_write(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.imprelio_trash_write(uuid, text, uuid, text) to authenticated;

create or replace function public.imprelio_trash_list(org uuid)
returns table (id uuid, kind text, label text, deleted_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;

  return query select record.id, record.entity,
    case record.entity
      when 'client' then record.snapshot->>'name'
      when 'site' then record.snapshot->>'name'
      when 'estimate_pdf' then record.snapshot->>'file_name'
      when 'document_import' then record.snapshot->>'file_name'
      when 'intervention' then concat_ws(' · ', case record.snapshot->>'kind'
        when 'survey' then 'Sopralluogo'
        when 'assembly' then 'Montaggio'
        when 'adjustment' then 'Modifica'
        when 'dismantling' then 'Smontaggio'
        else 'Intervento'
      end, nullif(record.snapshot->>'zone', ''))
      else record.snapshot->>'title'
    end,
    record.deleted_at
  from imprelio_private.trashed_records as record
  where record.organization_id = org
  order by record.deleted_at desc, record.entity, record.id;
end;
$$;

create or replace function imprelio_private.can_access_document_original(object_name text, for_upload boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if object_name is null or object_name !~ (
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/' ||
    '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](pdf|jpg|png|webp)$'
  ) then return false; end if;

  return exists (
    select 1 from public.document_imports as file
    where file.organization_id = substr(object_name, 1, 36)::uuid
      and file.id = substr(object_name, 38, 36)::uuid
      and substr(object_name, 74) = imprelio_private.document_file_suffix(file.mime_type)
      and imprelio_private.has_access(file.organization_id)
      and not imprelio_private.is_trashed(file.organization_id, 'site', file.site_id)
      and not imprelio_private.is_trashed(file.organization_id, 'document_import', file.id)
      and case when for_upload then file.uploaded_at is null and file.created_by = auth.uid()
        else file.uploaded_at is not null or file.created_by = auth.uid() end
  );
end;
$$;

create or replace function public.imprelio_finish_document(org uuid, file_id uuid, document_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved public.document_imports%rowtype;
  object_metadata jsonb;
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  perform imprelio_private.lock_live_records(org);

  select * into saved from public.document_imports
  where organization_id = org and id = file_id for update;
  if not found or (saved.uploaded_at is null and saved.created_by is distinct from auth.uid())
    or imprelio_private.is_trashed(org, 'site', saved.site_id)
    or imprelio_private.is_trashed(org, 'document_import', file_id) then
    raise exception 'Documento non disponibile' using errcode = 'P0002';
  end if;
  if saved.uploaded_at is not null then return to_jsonb(saved); end if;
  if not imprelio_private.valid_document_extraction(document_data, saved.kind) then
    raise exception 'Dati del documento non validi' using errcode = '22023';
  end if;

  select metadata into object_metadata from storage.objects where bucket_id = 'document-originals'
    and name = org::text || '/' || file_id::text || imprelio_private.document_file_suffix(saved.mime_type);
  if not found then return null; end if;
  if object_metadata->>'size' is distinct from saved.size_bytes::text
    or lower(object_metadata->>'mimetype') is distinct from saved.mime_type then
    raise exception 'Il file caricato non corrisponde all’originale selezionato' using errcode = '22023';
  end if;

  update public.document_imports set uploaded_at = now(), extraction = document_data
    where organization_id = org and id = file_id returning * into saved;
  return to_jsonb(saved);
end;
$$;
$imprelio_m202611180019$;
  end if;

  if partenza < '202611180020' then
    raise notice 'Applico %', '202611180020_veicoli_senza_giacenza.sql';
    execute $imprelio_m202611180020$
create or replace function imprelio_private.check_vehicle_stock()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- a_cestino_live_write acquisisce prima il lock dei movimenti per l'azienda.
  if new.kind = 'article' and new.fields->>'category' = 'vehicles' then
    if exists (
      select 1 from public.operation_records as movement
      where movement.organization_id = new.organization_id and movement.kind = 'movement' and not movement.archived
        and movement.fields->>'article_id' = new.id::text
    ) then
      raise exception 'Conversione in veicolo con movimenti attivi' using errcode = 'P0001';
    end if;

    new.fields := new.fields - array['unit', 'stock_min'];
    if tg_op = 'UPDATE' and old.fields->>'category' is distinct from 'vehicles' then
      -- I movimenti già nel Cestino tornano nella cronologia quando vengono recuperati.
      update imprelio_private.trashed_records as trash
        set snapshot = jsonb_set(trash.snapshot, '{archived}', 'true'::jsonb)
        from public.operation_records as movement
        where trash.organization_id = new.organization_id and trash.entity = 'operation'
          and movement.organization_id = trash.organization_id and movement.id = trash.id
          and movement.kind = 'movement' and movement.archived
          and movement.fields->>'article_id' = new.id::text and trash.snapshot->>'archived' = 'false';
    end if;
  elsif new.kind = 'movement' and not new.archived and exists (
    select 1 from public.operation_records as article
    where article.organization_id = new.organization_id and article.kind = 'article'
      and article.id = (new.fields->>'article_id')::uuid and article.fields->>'category' = 'vehicles'
  ) then
    raise exception 'I veicoli non hanno movimenti di magazzino' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function imprelio_private.check_vehicle_stock() from public, anon, authenticated;

do $$
declare
  warehouse uuid;
begin
  lock table public.operation_records in access exclusive mode;
  -- Una scrittura può avere acquisito il lock aziendale prima di raggiungere la tabella.
  for warehouse in select distinct organization_id from public.operation_records
    where kind = 'article' and fields->>'category' = 'vehicles' order by organization_id
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:operations:' || warehouse::text, 0)) then
      raise exception 'Magazzino in aggiornamento. Riprova la migrazione.' using errcode = '55P03';
    end if;
  end loop;

  -- Il lock esclusivo tiene i trigger attivi per tutte le sessioni applicative.
  -- La pulizia deve raggiungere anche le righe conservate nel Cestino.
  alter table public.operation_records disable trigger a_cestino_live_write;

  -- Conserva date, quantità e riferimenti dei movimenti già registrati.
  update public.operation_records as movement set archived = true
    from public.operation_records as vehicle
    where movement.organization_id = vehicle.organization_id and movement.kind = 'movement' and not movement.archived
      and vehicle.kind = 'article' and vehicle.fields->>'category' = 'vehicles'
      and lower(movement.fields->>'article_id') = vehicle.id::text;

  update imprelio_private.trashed_records as trash
    set snapshot = jsonb_set(trash.snapshot, '{archived}', 'true'::jsonb)
    from public.operation_records as movement join public.operation_records as vehicle
      on vehicle.organization_id = movement.organization_id and lower(movement.fields->>'article_id') = vehicle.id::text
    where trash.organization_id = movement.organization_id and trash.entity = 'operation' and trash.id = movement.id
      and movement.kind = 'movement' and vehicle.kind = 'article' and vehicle.fields->>'category' = 'vehicles'
      and trash.snapshot->>'archived' = 'false';

  alter table public.operation_records disable trigger operation_records_vehicle_maintenance;
  update public.operation_records set fields = fields - array['unit', 'stock_min']
    where kind = 'article' and fields->>'category' = 'vehicles' and fields ?| array['unit', 'stock_min'];
  alter table public.operation_records enable trigger operation_records_vehicle_maintenance;
  alter table public.operation_records enable trigger a_cestino_live_write;

  alter table public.operation_records add constraint operation_records_vehicle_has_no_stock
    check (kind <> 'article' or fields->>'category' is distinct from 'vehicles' or not (fields ?| array['unit', 'stock_min']));

  create trigger operation_records_vehicle_stock_guard
    before insert or update on public.operation_records for each row
    when (new.kind in ('article', 'movement'))
    execute function imprelio_private.check_vehicle_stock();
end;
$$;
$imprelio_m202611180020$;
  end if;

  if partenza < '202611180021' then
    raise notice 'Applico %', '202611180021_assegnazioni_personale.sql';
    execute $imprelio_m202611180021$
create table public.site_staff_assignments (
  organization_id uuid not null references public.organizations on delete cascade,
  id uuid not null,
  site_id uuid not null,
  assignee_id uuid not null,
  periods jsonb not null check (
    case when jsonb_typeof(periods) = 'array' then jsonb_array_length(periods) between 1 and 50 else false end
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, id),
  unique (organization_id, site_id, assignee_id),
  foreign key (organization_id, site_id) references public.sites (organization_id, id),
  foreign key (organization_id, assignee_id) references public.operation_records (organization_id, id)
);

create index site_staff_assignments_assignee on public.site_staff_assignments (organization_id, assignee_id);

alter table public.site_staff_assignments enable row level security;
create policy site_staff_assignments_read on public.site_staff_assignments for select to authenticated using (
  imprelio_private.has_access(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', assignee_id)
);
revoke all on public.site_staff_assignments from public, anon, authenticated;
grant select on public.site_staff_assignments to authenticated;

create function public.imprelio_site_staff_assignment_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  site uuid;
  assignee uuid;
  expected_version timestamptz;
  existing public.site_staff_assignments%rowtype;
  periods jsonb := payload->'periods';
  period jsonb;
  start_day date;
  end_day date;
  previous_end date;
  normalized jsonb := '[]';
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 16384
    or coalesce(operation, '') not in ('save', 'remove')
    or jsonb_typeof(payload->'id') is distinct from 'string'
    or jsonb_typeof(payload->'site_id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'expected_updated_at'), 'null') not in ('null', 'string') then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  site := (payload->>'site_id')::uuid;
  expected_version := (payload->>'expected_updated_at')::timestamptz;

  -- Coordina la scrittura con archiviazioni, cestino e altre assegnazioni della stessa azienda.
  perform imprelio_private.lock_live_records(org);
  if not exists (select 1 from public.sites where organization_id = org and id = site)
    or imprelio_private.is_trashed(org, 'site', site) then
    raise exception 'Cantiere non disponibile' using errcode = 'P0002';
  end if;

  select * into existing from public.site_staff_assignments where organization_id = org and id = target;
  if found and (existing.site_id <> site or not exists (
    select 1 from public.operation_records where organization_id = org and id = existing.assignee_id and not archived
  ) or imprelio_private.is_trashed(org, 'operation', existing.assignee_id)) then
    raise exception 'Assegnazione non disponibile per le modifiche' using errcode = 'P0002';
  end if;

  if operation = 'remove' then
    if existing.id is not null and existing.updated_at is distinct from expected_version then
      raise exception 'L’assegnazione è stata modificata. Ricarica i periodi e riprova.' using errcode = 'PT409';
    end if;
    delete from public.site_staff_assignments where organization_id = org and site_id = site and id = target;
    return null;
  end if;

  if jsonb_typeof(payload->'assignee_id') is distinct from 'string' or jsonb_typeof(periods) is distinct from 'array' then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  if jsonb_array_length(periods) not between 1 and 50 then
    raise exception 'Inserisci da uno a 50 periodi' using errcode = '22023';
  end if;
  assignee := (payload->>'assignee_id')::uuid;
  if not exists (
    select 1 from public.operation_records
    where organization_id = org and id = assignee and kind in ('crew', 'worker', 'employee') and not archived
  ) or imprelio_private.is_trashed(org, 'operation', assignee) then
    raise exception 'Squadra o persona non disponibile' using errcode = 'P0002';
  end if;

  for period in select value from jsonb_array_elements(periods) order by value->>'start_date', value->>'end_date'
  loop
    if jsonb_typeof(period) is distinct from 'object'
      or jsonb_typeof(period->'start_date') is distinct from 'string'
      or jsonb_typeof(period->'end_date') is distinct from 'string'
      or (period->>'start_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or (period->>'end_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Inserisci date di inizio e fine valide' using errcode = '22023';
    end if;
    start_day := (period->>'start_date')::date;
    end_day := (period->>'end_date')::date;
    if end_day < start_day then
      raise exception 'La fine del periodo precede l’inizio' using errcode = '22023';
    end if;
    if start_day <= previous_end then
      raise exception 'I periodi della stessa assegnazione si sovrappongono' using errcode = '23P01';
    end if;
    previous_end := end_day;
    normalized := normalized || jsonb_build_array(jsonb_build_object('start_date', period->>'start_date', 'end_date', period->>'end_date'));
  end loop;

  if existing.id is null then
    if expected_version is not null then
      raise exception 'L’assegnazione è stata rimossa. Ricarica i dati del cantiere.' using errcode = 'PT409';
    end if;
    insert into public.site_staff_assignments (organization_id, id, site_id, assignee_id, periods)
      values (org, target, site, assignee, normalized) returning * into existing;
  elsif (existing.assignee_id, existing.periods) is distinct from (assignee, normalized) then
    if existing.updated_at is distinct from expected_version then
      raise exception 'L’assegnazione è stata modificata. Ricarica i periodi e riprova.' using errcode = 'PT409';
    end if;
    update public.site_staff_assignments set assignee_id = assignee, periods = normalized,
      updated_at = greatest(clock_timestamp(), existing.updated_at + interval '1 microsecond')
      where organization_id = org and id = target returning * into existing;
  end if;
  return to_jsonb(existing);
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Identificativi o date dell’assegnazione non validi' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_site_staff_assignment_write(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_site_staff_assignment_write(uuid, jsonb) to authenticated;
$imprelio_m202611180021$;
  end if;

  if partenza < '202611180022' then
    raise notice 'Applico %', '202611180022_presenze_multiple.sql';
    execute $imprelio_m202611180022$
create function public.imprelio_attendance_create_batch(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  target uuid;
  person uuid;
  site uuid;
  existing public.attendance_entries%rowtype;
  seen uuid[] := '{}';
  saved jsonb[] := '{}';
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'array' or octet_length(payload::text) > 524288 then
    raise exception 'Elenco di presenze non valido' using errcode = '22023';
  end if;
  if jsonb_array_length(payload) not between 1 and 400 then
    raise exception 'Inserisci da una a 400 presenze per volta' using errcode = '22023';
  end if;

  -- Il salvataggio singolo e il cestino acquisiscono lo stesso lock aziendale.
  perform imprelio_private.lock_live_records(org);
  for item in select value from jsonb_array_elements(payload)
  loop
    if item->>'action' is distinct from 'save'
      or jsonb_typeof(item->'id') is distinct from 'string'
      or jsonb_typeof(item->'person_id') is distinct from 'string' then
      raise exception 'Dati della presenza non validi' using errcode = '22023';
    end if;
    target := (item->>'id')::uuid;
    person := (item->>'person_id')::uuid;
    site := (item->>'site_id')::uuid;
    if target = any(seen) then
      raise exception 'Registrazione ripetuta nello stesso invio' using errcode = '23505';
    end if;
    seen := array_append(seen, target);

    if imprelio_private.is_trashed(org, 'operation', person) or imprelio_private.is_trashed(org, 'site', site) then
      raise exception 'Persona o cantiere non disponibile' using errcode = 'P0002';
    end if;

    select * into existing from public.attendance_entries where organization_id = org and id = target;
    if found and (existing.person_id, existing.work_date, existing.kind, existing.start_time, existing.end_time,
      existing.workplace, existing.site_id) is distinct from
      (person, (item->>'work_date')::date, item->>'kind', (item->>'start_time')::time,
       (item->>'end_time')::time, item->>'workplace', site) then
      raise exception 'Identificativo già utilizzato per un’altra registrazione' using errcode = '23505';
    end if;

    -- La RPC singola applica gli stessi controlli anche ai retry con dati identici.
    saved := array_append(saved, public.imprelio_attendance_write(org, item));
  end loop;
  return to_jsonb(saved);
exception
  when exclusion_violation or unique_violation or no_data_found or foreign_key_violation then
    raise exception using errcode = sqlstate, message = sqlerrm, detail = target::text;
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Dati della presenza non validi' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_attendance_create_batch(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_attendance_create_batch(uuid, jsonb) to authenticated;
$imprelio_m202611180022$;
  end if;

  if partenza < '202611180023' then
    raise notice 'Applico %', '202611180023_supervisione_aziende.sql';
    execute $imprelio_m202611180023$
create table imprelio_private.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique check (
    email = lower(btrim(email)) and length(email) between 3 and 254
    and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'
  ),
  active boolean not null default true
);

alter table imprelio_private.platform_admins enable row level security;
revoke all on imprelio_private.platform_admins from public, anon, authenticated;

-- Una delega appartiene alla specifica identità Auth e al suo indirizzo confermato.
-- La modifica dell'email invalida la delega anche durante una sessione già aperta.
create function public.imprelio_platform_access()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from imprelio_private.platform_admins as delegated
    join auth.users as account on account.id = delegated.user_id
    where delegated.user_id = (select auth.uid()) and delegated.active
      and account.email_confirmed_at is not null and delegated.email = lower(btrim(account.email))
  );
$$;
revoke all on function public.imprelio_platform_access() from public, anon, authenticated;
grant execute on function public.imprelio_platform_access() to authenticated;

create function public.imprelio_platform_companies(needle text, requested_page integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  page_size constant integer := 12;
  term text := lower(btrim(coalesce(needle, '')));
begin
  if not public.imprelio_platform_access() then
    raise exception 'Accesso riservato alla supervisione.' using errcode = '42501';
  end if;

  return (
    with matches as (
      select company.id, company.name from public.organizations as company
      where strpos(lower(company.name), term) > 0 or company.id::text = term
    ), paging as (
      select count(*) as total, least(greatest(coalesce(requested_page, 1), 1),
        greatest((count(*) + page_size - 1) / page_size, 1)) as page from matches
    ), selected as (
      select * from matches order by lower(name), id limit page_size
      offset (select (page - 1) * page_size from paging)
    ), summaries as (
      select company.id, company.name, members.users, members.active_users,
        (select count(*) from public.clients as c where c.organization_id = company.id
          and not exists (select from imprelio_private.trashed_records as t
            where t.organization_id = company.id and t.entity = 'client' and t.id = c.id)) as clients,
        (select count(*) from public.sites as s where s.organization_id = company.id
          and not exists (select from imprelio_private.trashed_records as t
            where t.organization_id = company.id and t.entity = 'site' and t.id = s.id)) as sites
      from selected as company
      cross join lateral (
        select count(*) as users, count(*) filter (where m.active) as active_users
        from public.organization_members as m where m.organization_id = company.id
      ) as members
    )
    select jsonb_build_object('total', total, 'page', page, 'page_size', page_size,
      'companies', coalesce((select jsonb_agg(to_jsonb(s) order by lower(s.name), s.id) from summaries as s), '[]'::jsonb))
    from paging
  );
end;
$$;
revoke all on function public.imprelio_platform_companies(text, integer) from public, anon, authenticated;
grant execute on function public.imprelio_platform_companies(text, integer) to authenticated;

create function public.imprelio_platform_company(org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.imprelio_platform_access() then
    raise exception 'Accesso riservato alla supervisione.' using errcode = '42501';
  end if;

  -- La supervisione può essere indipendente da qualsiasi appartenenza aziendale.
  -- Consultiamo direttamente le sole chiavi del cestino per riprodurre la visibilità dei registri.
  return (
    with trash as (
      select entity, id from imprelio_private.trashed_records where organization_id = org
    ), operation_counts as (
      select jsonb_build_object(
        'employees', count(*) filter (where r.kind = 'employee'),
        'workers', count(*) filter (where r.kind = 'worker'),
        'crews', count(*) filter (where r.kind = 'crew'),
        'articles', count(*) filter (where r.kind = 'article' and (r.fields->>'category') is distinct from 'vehicles'),
        'vehicles', count(*) filter (where r.kind = 'article' and r.fields->>'category' = 'vehicles'),
        'movements', count(*) filter (where r.kind = 'movement'),
        'estimates', count(*) filter (where r.kind = 'estimate'),
        'invoices', count(*) filter (where r.kind = 'invoice'),
        'orders', count(*) filter (where r.kind = 'order'),
        'ddts', count(*) filter (where r.kind = 'ddt')
      ) as counts
      from public.operation_records as r where r.organization_id = org
        and not exists (select from trash where entity = 'operation' and id = r.id)
    )
    select jsonb_build_object(
      'id', company.id, 'name', company.name,
      'members', coalesce((select jsonb_agg(jsonb_build_object(
        'user_id', m.user_id, 'email', coalesce(account.email, m.email), 'role', m.role, 'active', m.active
      ) order by lower(coalesce(account.email, m.email)), m.user_id)
        from public.organization_members as m join auth.users as account on account.id = m.user_id
        where m.organization_id = org), '[]'::jsonb),
      'pending_invitations', (select count(*) from public.invitations where organization_id = org),
      'counts', operation_counts.counts || jsonb_build_object(
        'clients', (select count(*) from public.clients as c where c.organization_id = org
          and not exists (select from trash where entity = 'client' and id = c.id)),
        'sites', (select count(*) from public.sites as s where s.organization_id = org
          and not exists (select from trash where entity = 'site' and id = s.id)),
        'interventions', (select count(*) from public.interventions as i where i.organization_id = org
          and not exists (select from trash where entity = 'site' and id = i.site_id)),
        'attendance', (select count(*) from public.attendance_entries where organization_id = org),
        'worker_deadlines', (select count(*) from public.worker_deadlines as d where d.organization_id = org
          and not exists (select from trash where entity = 'operation' and id = d.worker_id)
          and not exists (select from trash where entity = 'worker_deadline' and id = d.id)),
        'site_staff_assignments', (select count(*) from public.site_staff_assignments as a where a.organization_id = org
          and not exists (select from trash where entity = 'site' and id = a.site_id)
          and not exists (select from trash where entity = 'operation' and id = a.assignee_id)),
        'vehicle_assignments', (select count(*) from public.vehicle_assignments where organization_id = org),
        'vehicle_logs', (select count(*) from public.vehicle_log_entries as l where l.organization_id = org
          and not exists (select from trash where entity = 'operation' and id = l.vehicle_id)),
        'documents', (select count(*) from public.document_imports as d where d.organization_id = org and d.uploaded_at is not null
          and not exists (select from trash where entity = 'site' and id = d.site_id)
          and not exists (select from trash where entity = 'document_import' and id = d.id)),
        'estimate_pdfs', (select count(*) from public.estimate_pdf_files as f where f.organization_id = org and f.uploaded_at is not null
          and not exists (select from trash where entity = 'estimate_pdf' and id = f.id)),
        'estimate_rates', (select count(*) from public.estimate_rates where organization_id = org),
        'estimate_quotes', (select count(*) from public.estimate_quotes where organization_id = org),
        'financial_accounts', (select count(*) from public.financial_accounts where organization_id = org),
        'financial_entries', (select count(*) from public.financial_entries where organization_id = org),
        'trash', (select count(*) from trash)
      )
    )
    from public.organizations as company cross join operation_counts where company.id = org
  );
end;
$$;
revoke all on function public.imprelio_platform_company(uuid) from public, anon, authenticated;
grant execute on function public.imprelio_platform_company(uuid) to authenticated;
$imprelio_m202611180023$;
  end if;

  if partenza < '202611180024' then
    raise notice 'Applico %', '202611180024_fasce_orarie_veicoli.sql';
    execute $imprelio_m202611180024$
-- L'assegnazione usa sempre l'ora civile di Roma, indipendentemente dal fuso della sessione.
create function imprelio_private.vehicle_booking_window(period jsonb)
returns tsrange language plpgsql stable set search_path = '' as $$
declare
  first_day date;
  last_day date;
  begins_at timestamp;
  ends_at timestamp;
  boundary timestamp;
  instant timestamptz;
  alternative timestamptz;
begin
  if jsonb_typeof(period) is distinct from 'object'
    or jsonb_typeof(period->'start_date') is distinct from 'string'
    or jsonb_typeof(period->'end_date') is distinct from 'string'
    or (period->>'start_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (period->>'end_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Inserisci date valide per il veicolo' using errcode = '22023';
  end if;
  first_day := (period->>'start_date')::date;
  last_day := (period->>'end_date')::date;
  if last_day < first_day then
    raise exception 'La fine del periodo precede l’inizio' using errcode = '22023';
  end if;
  if period->>'start_time' is null and period->>'end_time' is null then
    return tsrange(first_day::timestamp, (last_day + 1)::timestamp, '[)');
  end if;
  if jsonb_typeof(period->'start_time') is distinct from 'string'
    or jsonb_typeof(period->'end_time') is distinct from 'string'
    or (period->>'start_time') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or (period->>'end_time') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Inserisci entrambi gli orari nel formato HH:mm' using errcode = '22023';
  end if;
  begins_at := first_day + (period->>'start_time')::time;
  ends_at := last_day + (period->>'end_time')::time;
  if begins_at >= ends_at then
    raise exception 'La fine della fascia deve essere successiva all’inizio' using errcode = '22023';
  end if;
  foreach boundary in array array[begins_at, ends_at] loop
    instant := boundary at time zone 'Europe/Rome';
    if instant at time zone 'Europe/Rome' <> boundary then
      raise exception 'Orario inesistente per il cambio d’ora in Italia' using errcode = '22023';
    end if;
    -- Proietta entrambi gli offset dei giorni vicini sullo stesso orario.
    -- Due istanti distinti per quel minuto rendono ambigua la prenotazione.
    foreach alternative in array array[
      ((boundary - interval '1 day') at time zone 'Europe/Rome') + interval '24 hours',
      ((boundary + interval '1 day') at time zone 'Europe/Rome') - interval '24 hours'
    ] loop
      if alternative <> instant and alternative at time zone 'Europe/Rome' = boundary then
        raise exception 'Orario ambiguo per il cambio d’ora in Italia' using errcode = '22023';
      end if;
    end loop;
  end loop;
  return tsrange(begins_at, ends_at, '[)');
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'Inserisci date e orari validi per il veicolo' using errcode = '22023';
end;
$$;
revoke all on function imprelio_private.vehicle_booking_window(jsonb) from public, anon, authenticated;

create or replace function imprelio_private.check_vehicle_maintenance()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  maintenance daterange := imprelio_private.vehicle_maintenance_period(new.fields);
begin
  if maintenance is null then return new; end if;
  perform imprelio_private.lock_live_records(new.organization_id);
  if exists (
    select 1 from public.vehicle_assignments as a cross join lateral jsonb_array_elements(a.periods) as booked(period)
    where a.organization_id = new.organization_id and a.vehicle_id = new.id
      and imprelio_private.vehicle_booking_window(booked.period) &&
        tsrange(lower(maintenance)::timestamp, upper(maintenance)::timestamp, '[)')
  ) then
    raise exception 'Il periodo di manutenzione si sovrappone a un’assegnazione del veicolo' using errcode = '23P01';
  end if;
  return new;
end;
$$;

create function imprelio_private.write_vehicle_booking(org uuid, payload jsonb, legacy boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  vehicle uuid;
  assignee uuid;
  site uuid;
  expected_version timestamptz;
  existing public.vehicle_assignments%rowtype;
  periods jsonb := payload->'periods';
  normalized jsonb := '[]';
  requested tsrange[] := '{}';
  booking record;
  previous_end timestamp;
  maintenance daterange;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 16384
    or coalesce(operation, '') not in ('save', 'remove')
    or jsonb_typeof(payload->'id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'expected_updated_at'), 'null') not in ('null','string') then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  expected_version := (payload->>'expected_updated_at')::timestamptz;
  if legacy and jsonb_typeof(periods) = 'array' then
    if exists (select 1 from jsonb_array_elements(periods) as p where p->>'start_time' is not null or p->>'end_time' is not null) then
      raise exception 'Per assegnare un veicolo a ore usa la versione aggiornata' using errcode = '22023';
    end if;
  end if;
  perform imprelio_private.lock_live_records(org);
  select * into existing from public.vehicle_assignments where organization_id = org and id = target;
  if legacy and exists (
    select 1 from jsonb_array_elements(existing.periods) as p where p->>'start_time' is not null
  ) then
    raise exception 'Aggiorna l’applicazione per modificare un’assegnazione a ore' using errcode = 'PT409';
  end if;
  if operation = 'remove' then
    if not legacy and existing.id is not null and existing.updated_at is distinct from expected_version then
      raise exception 'L’assegnazione è cambiata. Ricarica i dati e riprova.' using errcode = 'PT409';
    end if;
    delete from public.vehicle_assignments where organization_id = org and id = target;
    return null;
  end if;

  if jsonb_typeof(payload->'vehicle_id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'assignee_id'), 'null') not in ('string', 'null')
    or coalesce(jsonb_typeof(payload->'site_id'), 'null') not in ('string', 'null')
    or jsonb_typeof(periods) is distinct from 'array' then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  if jsonb_array_length(periods) not between 1 and 50 then
    raise exception 'Inserisci da uno a 50 periodi' using errcode = '22023';
  end if;
  vehicle := (payload->>'vehicle_id')::uuid;
  assignee := (payload->>'assignee_id')::uuid;
  site := (payload->>'site_id')::uuid;
  if num_nonnulls(assignee, site) <> 1 then
    raise exception 'Seleziona un assegnatario o un cantiere' using errcode = '22023';
  end if;
  select imprelio_private.vehicle_maintenance_period(fields) into maintenance from public.operation_records
    where organization_id = org and id = vehicle and kind = 'article' and fields->>'category' = 'vehicles'
      and status = 'active' and not archived;
  if not found then raise exception 'Veicolo non disponibile' using errcode = 'P0002'; end if;
  if assignee is not null and not exists (
    select 1 from public.operation_records where organization_id = org and id = assignee
      and kind in ('employee','worker','crew') and not archived
  ) then
    raise exception 'Assegnatario non disponibile' using errcode = 'P0002';
  end if;
  if site is not null and (imprelio_private.is_trashed(org, 'site', site) or not exists (
    select 1 from public.sites where organization_id = org and id = site
  )) then
    raise exception 'Cantiere non disponibile' using errcode = 'P0002';
  end if;

  for booking in select p, imprelio_private.vehicle_booking_window(p) as span
    from jsonb_array_elements(periods) as p order by span
  loop
    if lower(booking.span) < previous_end then
      raise exception 'I periodi della stessa assegnazione si sovrappongono' using errcode = '23P01';
    end if;
    previous_end := upper(booking.span);
    requested := array_append(requested, booking.span);
    normalized := normalized || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'start_date', booking.p->>'start_date', 'end_date', booking.p->>'end_date',
      'start_time', booking.p->>'start_time', 'end_time', booking.p->>'end_time'
    )));
  end loop;
  if existing.id is not null and
    (existing.vehicle_id, existing.assignee_id, existing.site_id, existing.periods) is not distinct from
    (vehicle, assignee, site, normalized) then
    return to_jsonb(existing);
  end if;
  if not legacy and existing.updated_at is distinct from expected_version then
    raise exception 'L’assegnazione è cambiata. Ricarica i dati e riprova.' using errcode = 'PT409';
  end if;
  if maintenance is not null and tsrange(lower(maintenance)::timestamp, upper(maintenance)::timestamp, '[)') && any(requested) then
    raise exception 'Il veicolo è in manutenzione in uno dei periodi scelti' using errcode = '23P01';
  end if;
  if exists (
    select 1 from public.vehicle_assignments as a cross join lateral jsonb_array_elements(a.periods) as booked(period)
    where a.organization_id = org and a.vehicle_id = vehicle and a.id <> target
      and imprelio_private.vehicle_booking_window(booked.period) && any(requested)
  ) then
    raise exception 'Il veicolo è già assegnato in uno dei periodi scelti' using errcode = '23P01';
  end if;
  if existing.id is null then
    insert into public.vehicle_assignments (organization_id, id, vehicle_id, assignee_id, site_id, periods)
      values (org, target, vehicle, assignee, site, normalized) returning * into existing;
  else
    update public.vehicle_assignments set vehicle_id = vehicle, assignee_id = assignee, site_id = site,
      periods = normalized, updated_at = greatest(clock_timestamp(), existing.updated_at + interval '1 microsecond')
      where organization_id = org and id = target returning * into existing;
  end if;
  return to_jsonb(existing);
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
end;
$$;
revoke all on function imprelio_private.write_vehicle_booking(uuid, jsonb, boolean) from public, anon, authenticated;

create or replace function public.imprelio_vehicle_assignment_write(org uuid, payload jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select imprelio_private.write_vehicle_booking(org, payload, true);
$$;
create function public.imprelio_vehicle_assignment_write_v2(org uuid, payload jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select imprelio_private.write_vehicle_booking(org, payload, false);
$$;
revoke all on function public.imprelio_vehicle_assignment_write_v2(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_vehicle_assignment_write_v2(uuid, jsonb) to authenticated;
$imprelio_m202611180024$;
  end if;

  if partenza < '202611180025' then
    raise notice 'Applico %', '202611180025_condivisioni_documenti.sql';
    execute $imprelio_m202611180025$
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
$imprelio_m202611180025$;
  end if;

  if partenza < '202611180026' then
    raise notice 'Applico %', '202611180026_prezzario_regionale.sql';
    execute $imprelio_m202611180026$
-- Official catalog data stays private. Publication and tenant opt-in are separate operator decisions.
create table imprelio_private.regional_catalogs (
  id uuid primary key,
  region_code text not null check (region_code = '11'),
  edition text not null check (length(btrim(edition)) between 1 and 40),
  title text not null check (length(btrim(title)) between 1 and 160),
  decision text not null check (length(btrim(decision)) between 1 and 240),
  source_url text not null check (source_url like 'https://www.regione.marche.it/%' and length(source_url) <= 500),
  workbook_url text not null check (workbook_url like 'https://www.regione.marche.it/%' and length(workbook_url) <= 500),
  valid_from date not null,
  valid_to date not null check (valid_to >= valid_from),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz not null default now(),
  published_at timestamptz,
  reuse_reference text,
  unique (id, region_code),
  unique (region_code, sha256),
  check ((published_at is null and reuse_reference is null)
    or (published_at is not null and coalesce(length(btrim(reuse_reference)), 0) between 1 and 700))
);

create function imprelio_private.regional_code_key(value text)
returns text language sql immutable strict set search_path = '' as $$
  select upper(regexp_replace(value, '[[:space:]]+', '', 'g'));
$$;

create table imprelio_private.regional_catalog_entries (
  id uuid primary key default gen_random_uuid(),
  catalog_id uuid not null references imprelio_private.regional_catalogs(id),
  source_row integer not null check (source_row > 1),
  code text not null check (length(code) <= 80 and code = btrim(code)
    and imprelio_private.regional_code_key(code) ~ '^[A-Z0-9][A-Z0-9./_*-]{0,79}$'),
  code_key text generated always as (imprelio_private.regional_code_key(code)) stored,
  description text not null check (length(btrim(description)) between 1 and 8000),
  search_text tsvector generated always as (pg_catalog.to_tsvector('pg_catalog.italian'::regconfig, description)) stored,
  unit text not null check (length(btrim(unit)) between 1 and 40),
  price_cents bigint not null check (price_cents between 1 and 99999999999),
  unique (catalog_id, source_row)
);

create index regional_catalog_entry_code on imprelio_private.regional_catalog_entries (catalog_id, code_key, source_row);
create index regional_catalog_entry_text on imprelio_private.regional_catalog_entries using gin (search_text);

create table imprelio_private.regional_pricing_beta (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  enabled_at timestamptz not null default now()
);

alter table imprelio_private.regional_catalogs enable row level security;
alter table imprelio_private.regional_catalog_entries enable row level security;
alter table imprelio_private.regional_pricing_beta enable row level security;

create view imprelio_private.published_regional_catalogs as
  select id, region_code, edition, title, decision, source_url, workbook_url, valid_from, valid_to, sha256
  from imprelio_private.regional_catalogs where published_at is not null;

revoke all on imprelio_private.regional_catalogs, imprelio_private.regional_catalog_entries,
  imprelio_private.regional_pricing_beta, imprelio_private.published_regional_catalogs from public, anon, authenticated;
revoke all on function imprelio_private.regional_code_key(text) from public, anon, authenticated;

create function imprelio_private.regional_pricing_enabled(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select imprelio_private.has_access(org)
    and exists (select from imprelio_private.regional_pricing_beta as beta where beta.organization_id = org);
$$;

revoke all on function imprelio_private.regional_pricing_enabled(uuid) from public, anon, authenticated;
grant execute on function imprelio_private.regional_pricing_enabled(uuid) to authenticated;

create function public.imprelio_regional_catalog_search(org uuid, region text, requested_edition uuid, needle text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  catalogs jsonb;
  selected_catalog jsonb;
  entries jsonb := '[]'::jsonb;
  selected_catalog_id uuid;
  query text := coalesce(btrim(needle), '');
  code_query text;
  description_query tsquery;
  today date := (current_timestamp at time zone 'Europe/Rome')::date;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if region is null or region !~ '^(0[1-9]|1[0-9]|20)$' or length(query) > 140 then
    raise exception 'Parametri di ricerca non validi' using errcode = '22023';
  end if;
  if not imprelio_private.regional_pricing_enabled(org) then
    return jsonb_build_object('enabled', false, 'catalogs', '[]'::jsonb, 'catalog', null, 'entries', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(to_jsonb(c) order by c.valid_from desc, c.edition desc, c.id), '[]'::jsonb) into catalogs
  from imprelio_private.published_regional_catalogs as c where c.region_code = region;
  select to_jsonb(c), c.id into selected_catalog, selected_catalog_id
  from imprelio_private.published_regional_catalogs as c where c.region_code = region
    and (case when requested_edition is null then today between c.valid_from and c.valid_to else c.id = requested_edition end)
  order by c.valid_from desc, c.edition desc, c.id limit 1;

  if selected_catalog_id is not null and query <> '' then
    code_query := imprelio_private.regional_code_key(query);
    description_query := pg_catalog.websearch_to_tsquery('pg_catalog.italian'::regconfig, query);
    select coalesce(jsonb_agg(result.entry order by result.rank, result.code_key, result.source_row), '[]'::jsonb) into entries
    from (
      select jsonb_build_object('id', e.id, 'catalog_id', e.catalog_id, 'code', e.code,
        'description', e.description, 'unit', e.unit, 'price_cents', e.price_cents) as entry,
        case when e.code_key = code_query then 0 when starts_with(e.code_key, code_query) then 1 else 2 end as rank,
        e.code_key, e.source_row
      from imprelio_private.regional_catalog_entries as e where e.catalog_id = selected_catalog_id
        and (starts_with(e.code_key, code_query) or e.search_text @@ description_query)
      order by rank, e.code_key, e.source_row limit 24
    ) as result;
  end if;

  return jsonb_build_object('enabled', true, 'catalogs', catalogs, 'catalog', selected_catalog, 'entries', entries);
end;
$$;

create function public.imprelio_regional_catalog_lookup(org uuid, requested_edition uuid, codes text[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.regional_pricing_enabled(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if codes is null or cardinality(codes) > 350 or exists (
    select from unnest(codes) as value(code) where code is null or length(code) > 80
      or imprelio_private.regional_code_key(code) !~ '^[A-Z0-9][A-Z0-9./_*-]{0,79}$'
  ) then
    raise exception 'Codici tariffa non validi' using errcode = '22023';
  end if;
  if not exists (select from imprelio_private.published_regional_catalogs as c where c.id = requested_edition) then
    raise exception 'Edizione non disponibile' using errcode = 'P0002';
  end if;

  return jsonb_build_object('entries', coalesce((
    select jsonb_agg(jsonb_build_object('id', e.id, 'catalog_id', e.catalog_id, 'code', e.code,
      'description', e.description, 'unit', e.unit, 'price_cents', e.price_cents) order by e.code_key, e.source_row)
    from (select distinct imprelio_private.regional_code_key(code) as code_key from unnest(codes) as input(code)) as requested
    cross join lateral (
      select e.* from imprelio_private.regional_catalog_entries as e where e.catalog_id = requested_edition
        and e.code_key = requested.code_key order by e.source_row limit 3
    ) as e
  ), '[]'::jsonb));
end;
$$;

revoke all on function public.imprelio_regional_catalog_search(uuid, text, uuid, text),
  public.imprelio_regional_catalog_lookup(uuid, uuid, text[]) from public, anon, authenticated;
grant execute on function public.imprelio_regional_catalog_search(uuid, text, uuid, text),
  public.imprelio_regional_catalog_lookup(uuid, uuid, text[]) to authenticated;

alter table public.sites add column region_code text check (region_code ~ '^(0[1-9]|1[0-9]|20)$');

-- Keep legacy site calls and the existing lock/order for site, job and jobStatus.
create or replace function public.imprelio_write(org uuid, payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare operation text := payload->>'action';
begin
  if operation in ('site', 'job', 'jobStatus') then
    if not imprelio_private.has_access(org) then
      raise exception 'Accesso negato' using errcode = '42501';
    end if;
    perform imprelio_private.lock_live_records(org);
  end if;
  if operation = 'site' and payload ? 'region_code' and not (
    jsonb_typeof(payload->'region_code') = 'null'
    or (jsonb_typeof(payload->'region_code') = 'string' and payload->>'region_code' ~ '^(0[1-9]|1[0-9]|20)$')
  ) then
    raise exception 'Regione non valida' using errcode = '22023';
  end if;
  perform imprelio_private.imprelio_write(org, payload);
  if operation = 'site' and payload ? 'region_code' then
    update public.sites set region_code = payload->>'region_code'
      where organization_id = org and id = (payload->>'id')::uuid
        and region_code is distinct from (payload->>'region_code');
  end if;
end;
$$;

alter table public.estimate_quotes
  add column region_code text check (region_code ~ '^(0[1-9]|1[0-9]|20)$'),
  add column regional_catalog_id uuid,
  add constraint estimate_quote_catalog_region_required check (regional_catalog_id is null or region_code is not null),
  add constraint estimate_quote_catalog_region_fkey foreign key (regional_catalog_id, region_code)
    references imprelio_private.regional_catalogs (id, region_code);

grant insert (region_code, regional_catalog_id), update (region_code, regional_catalog_id) on public.estimate_quotes to authenticated;

-- A direct quote writer can preserve or remove its existing references after opt-out.
-- The existing tenant-checked trash restore runs as its owner and can restore the saved snapshot.
create function imprelio_private.check_quote_regional_beta()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  previous_catalog_id uuid;
  previous_lines jsonb;
begin
  if new.regional_catalog_id is null or current_user <> 'authenticated'
    or imprelio_private.regional_pricing_enabled(new.organization_id) then return new; end if;

  if tg_op = 'UPDATE' then
    previous_catalog_id := old.regional_catalog_id;
    previous_lines := old.lines;
  else
    -- PostgREST upserts run BEFORE INSERT before deciding whether to update.
    select q.regional_catalog_id, q.lines into previous_catalog_id, previous_lines
      from public.estimate_quotes as q where q.organization_id = new.organization_id and q.id = new.id;
  end if;
  if new.regional_catalog_id is distinct from previous_catalog_id then
    raise exception 'Prezzario regionale non abilitato per l’azienda' using errcode = '42501';
  end if;
  if jsonb_typeof(new.lines) = 'array' and exists (
    select item->'regionalReference' from jsonb_array_elements(new.lines) as rows(item) where item ? 'regionalReference'
    except all
    select item->'regionalReference' from jsonb_array_elements(previous_lines) as rows(item) where item ? 'regionalReference'
  ) then
    raise exception 'Prezzario regionale non abilitato per l’azienda' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function imprelio_private.check_quote_regional_beta() from public, anon, authenticated;
create trigger regional_beta_reference before insert or update of lines, region_code, regional_catalog_id on public.estimate_quotes
  for each row execute function imprelio_private.check_quote_regional_beta();

create function imprelio_private.validate_quote_regional_reference()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  snapshot jsonb;
  line jsonb;
  catalog imprelio_private.published_regional_catalogs%rowtype;
begin
  if jsonb_typeof(new.lines) is distinct from 'array' then return new; end if;
  if new.regional_catalog_id is not null then
    select c.* into catalog from imprelio_private.published_regional_catalogs as c
      where c.id = new.regional_catalog_id and c.region_code = new.region_code;
    if not found then raise exception 'Edizione regionale non disponibile' using errcode = '22023'; end if;
  end if;
  for line in select value from jsonb_array_elements(new.lines) loop
    if not (line ? 'regionalReference') then continue; end if;
    snapshot := line->'regionalReference';
    if jsonb_typeof(snapshot) is distinct from 'object' or catalog.id is null then
      raise exception 'Riferimento del prezzario non valido' using errcode = '22023';
    end if;
    if (select count(*) from jsonb_object_keys(snapshot)) <> 6
      or snapshot->>'edition_id' is distinct from catalog.id::text
      or snapshot->>'edition' is distinct from catalog.edition
      or snapshot->>'region_code' is distinct from catalog.region_code
      or snapshot->>'source_url' is distinct from catalog.source_url
      or jsonb_typeof(snapshot->'edition_id') is distinct from 'string'
      or jsonb_typeof(snapshot->'edition') is distinct from 'string'
      or jsonb_typeof(snapshot->'region_code') is distinct from 'string'
      or jsonb_typeof(snapshot->'source_url') is distinct from 'string'
      or jsonb_typeof(snapshot->'code') is distinct from 'string'
      or coalesce(length(snapshot->>'code'), 0) > 80
      or coalesce(imprelio_private.regional_code_key(snapshot->>'code'), '') !~ '^[A-Z0-9][A-Z0-9./_*-]{0,79}$'
      or jsonb_typeof(snapshot->'price') is distinct from 'string'
      or coalesce(snapshot->>'price', '') !~ '^[0-9]{1,9}([.][0-9]{1,2})?$'
      or coalesce(line->>'price', '') !~ '^[0-9]{1,9}([.][0-9]{1,2})?$' then
      raise exception 'Riferimento del prezzario non valido' using errcode = '22023';
    end if;
    if (snapshot->>'price')::numeric <> (line->>'price')::numeric or not exists (
      select from imprelio_private.regional_catalog_entries as e where e.catalog_id = catalog.id
        and e.code_key = imprelio_private.regional_code_key(snapshot->>'code')
        and e.price_cents = (snapshot->>'price')::numeric * 100
    ) then
      raise exception 'Riferimento del prezzario non coerente con il prezzo' using errcode = '22023';
    end if;
  end loop;
  return new;
end;
$$;

revoke all on function imprelio_private.validate_quote_regional_reference() from public, anon, authenticated;
create trigger regional_quote_reference before insert or update of lines, region_code, regional_catalog_id on public.estimate_quotes
  for each row execute function imprelio_private.validate_quote_regional_reference();
$imprelio_m202611180026$;
  end if;

  if partenza < '202611180027' then
    raise notice 'Applico %', '202611180027_company_settings.sql';
    execute $imprelio_m202611180027$
create table public.company_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  legal_name text not null check (length(btrim(legal_name)) between 1 and 140),
  vat_number text not null check (vat_number = '' or vat_number ~ '^[0-9]{11}$'),
  tax_code text not null check (tax_code = '' or tax_code ~ '^([0-9]{11}|[A-Z0-9]{16})$'),
  address text not null check (length(address) <= 250),
  email text not null check (length(email) <= 254 and (email = '' or email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')),
  pec text not null check (length(pec) <= 254 and (pec = '' or pec ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')),
  phone text not null check (phone = '' or (length(phone) <= 50 and phone ~ '^[+0-9() ./-]+$' and phone ~ '[0-9]')),
  sdi_code text not null check (sdi_code = '' or sdi_code ~ '^[A-Z0-9]{6,7}$'),
  updated_at timestamptz not null default clock_timestamp()
);

alter table public.company_settings enable row level security;
create policy company_settings_admin_read on public.company_settings for select to authenticated
  using (imprelio_private.has_access(organization_id, true));
revoke all on public.company_settings from public, anon, authenticated;
grant select on public.company_settings to authenticated;

create function public.imprelio_save_company_settings(org uuid, payload jsonb, expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  required_keys constant text[] := array['legal_name','vat_number','tax_code','address','email','pec','phone','sdi_code'];
  current_profile public.company_settings%rowtype;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Impostazioni riservate agli amministratori aziendali' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 8192 then
    raise exception 'Dati aziendali non validi' using errcode = '22023';
  end if;
  if not (payload ?& required_keys) or payload - required_keys <> '{}'::jsonb
    or exists (select from jsonb_each(payload) as field where jsonb_typeof(field.value) <> 'string') then
    raise exception 'Dati aziendali incompleti o non validi' using errcode = '22023';
  end if;

  -- Coordina anche due primi salvataggi, prima che la riga aziendale esista.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:company-settings:' || org::text, 0));
  select * into current_profile from public.company_settings where organization_id = org;
  if current_profile.organization_id is not null and to_jsonb(current_profile) - array['organization_id','updated_at'] = payload then
    return to_jsonb(current_profile) - 'organization_id';
  end if;
  if current_profile.updated_at is distinct from expected_updated_at then
    raise exception 'I dati aziendali sono stati aggiornati. Ricarica prima di salvarli.' using errcode = 'PT409';
  end if;

  insert into public.company_settings as current_settings
    (organization_id, legal_name, vat_number, tax_code, address, email, pec, phone, sdi_code)
    values (org, btrim(payload->>'legal_name'), btrim(payload->>'vat_number'), upper(btrim(payload->>'tax_code')),
      btrim(payload->>'address'), lower(btrim(payload->>'email')), lower(btrim(payload->>'pec')),
      btrim(payload->>'phone'), upper(btrim(payload->>'sdi_code')))
    on conflict (organization_id) do update set legal_name = excluded.legal_name, vat_number = excluded.vat_number,
      tax_code = excluded.tax_code, address = excluded.address, email = excluded.email, pec = excluded.pec,
      phone = excluded.phone, sdi_code = excluded.sdi_code,
      updated_at = greatest(clock_timestamp(), current_settings.updated_at + interval '1 microsecond')
    returning * into current_profile;
  return to_jsonb(current_profile) - 'organization_id';
end;
$$;
revoke all on function public.imprelio_save_company_settings(uuid,jsonb,timestamptz) from public, anon, authenticated;
grant execute on function public.imprelio_save_company_settings(uuid,jsonb,timestamptz) to authenticated;
$imprelio_m202611180027$;
  end if;

  if partenza < '202611180028' then
    raise notice 'Applico %', '202611180028_regional_catalog_settings.sql';
    execute $imprelio_m202611180028$
-- A null organization identifies an operator-managed catalog from migration 026.
alter table imprelio_private.regional_catalogs
  add column organization_id uuid references public.organizations(id) on delete cascade,
  drop constraint regional_catalogs_region_code_check,
  drop constraint regional_catalogs_region_code_sha256_key,
  drop constraint regional_catalogs_source_url_check,
  drop constraint regional_catalogs_workbook_url_check,
  add check (region_code ~ '^(0[1-9]|1[0-9]|20)$'),
  add check (source_url ~ '^https://([A-Za-z0-9-]+[.])+[A-Za-z][A-Za-z0-9-]*([/?#][^[:space:]]*)?$' and length(source_url) <= 500),
  add check (workbook_url ~ '^https://([A-Za-z0-9-]+[.])+[A-Za-z][A-Za-z0-9-]*([/?#][^[:space:]]*)?$' and length(workbook_url) <= 500);

alter table imprelio_private.regional_catalog_entries
  drop constraint regional_catalog_entries_catalog_id_fkey,
  add foreign key (catalog_id) references imprelio_private.regional_catalogs(id) on delete cascade;

create unique index regional_catalog_digest_scope on imprelio_private.regional_catalogs
  (organization_id, region_code, sha256) nulls not distinct;

create table imprelio_private.regional_catalog_sources (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  region_code text not null check (region_code ~ '^(0[1-9]|1[0-9]|20)$'),
  source_url text not null check (source_url ~ '^https://([A-Za-z0-9-]+[.])+[A-Za-z][A-Za-z0-9-]*([/?#][^[:space:]]*)?$' and length(source_url) <= 500),
  updated_at timestamptz not null default now(),
  last_checked_at timestamptz,
  last_checked_sha256 text check (last_checked_sha256 ~ '^[0-9a-f]{64}$'),
  last_checked_matches boolean,
  primary key (organization_id, region_code)
);

alter table imprelio_private.regional_catalog_sources enable row level security;
revoke all on imprelio_private.regional_catalog_sources from public, anon, authenticated;

create or replace view imprelio_private.published_regional_catalogs as
  select id, region_code, edition, title, decision, source_url, workbook_url, valid_from, valid_to, sha256, organization_id, published_at
  from imprelio_private.regional_catalogs where published_at is not null;
revoke all on imprelio_private.published_regional_catalogs from public, anon, authenticated;

create function public.imprelio_regional_catalog_settings(org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  return jsonb_build_object('available', true, 'enabled', imprelio_private.regional_pricing_enabled(org),
    'sources', coalesce((select jsonb_agg(to_jsonb(s) - 'organization_id' order by s.region_code)
      from imprelio_private.regional_catalog_sources as s where s.organization_id = org), '[]'::jsonb),
    'catalogs', coalesce((select jsonb_agg(to_jsonb(c) order by c.region_code, c.valid_from desc, c.imported_at desc, c.id)
      from (select c.id, c.region_code, c.edition, c.title, c.decision, c.source_url, c.workbook_url, c.valid_from, c.valid_to,
        c.sha256, c.organization_id, c.imported_at, c.published_at,
        (select count(*) from imprelio_private.regional_catalog_entries as e where e.catalog_id = c.id) as entries_count
        from imprelio_private.regional_catalogs as c where c.published_at is not null
          and (c.organization_id = org or c.organization_id is null)) as c), '[]'::jsonb));
end;
$$;

create function public.imprelio_regional_source_set(org uuid, selected_region text, url text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if selected_region is null or selected_region !~ '^(0[1-9]|1[0-9]|20)$' or url is null
    or url !~ '^https://([A-Za-z0-9-]+[.])+[A-Za-z][A-Za-z0-9-]*([/?#][^[:space:]]*)?$' or length(url) > 500 then
    raise exception 'Regione o fonte non valida' using errcode = '22023';
  end if;
  insert into imprelio_private.regional_catalog_sources as current (organization_id, region_code, source_url)
    values (org, selected_region, url)
    on conflict (organization_id, region_code) do update set source_url = excluded.source_url, updated_at = now(),
      last_checked_at = null, last_checked_sha256 = null, last_checked_matches = null
      where current.source_url is distinct from excluded.source_url;
end;
$$;

create function public.imprelio_regional_marche_check(org uuid, fingerprint text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare verified boolean := fingerprint = '148e55cf620f754047e461986918646bc91975563f8827cc6ebc7c19caabf9a4';
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if fingerprint is null or fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'Impronta del file non valida' using errcode = '22023';
  end if;
  insert into imprelio_private.regional_catalog_sources (organization_id, region_code, source_url,
    last_checked_at, last_checked_sha256, last_checked_matches)
    values (org, '11', 'https://www.regione.marche.it/Regione-Utile/Edilizia-e-Lavori-Pubblici/Prezzario-regionale-lavori-pubblici',
      now(), fingerprint, verified)
    on conflict (organization_id, region_code) do update set last_checked_at = excluded.last_checked_at,
      last_checked_sha256 = excluded.last_checked_sha256, last_checked_matches = excluded.last_checked_matches;
  return verified;
end;
$$;

create function public.imprelio_regional_catalog_import(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  selected_region text := payload->>'region_code';
  fingerprint text := payload->>'sha256';
  release text := btrim(payload->>'edition');
  reference text := btrim(payload->>'reuse_reference');
  workbook_kind text := payload->>'format';
  source text;
  workbook text;
  decision text := 'Importazione aziendale da CSV';
  starts_on date;
  ends_on date;
  saved_id uuid;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 35000000
    or coalesce(selected_region, '') !~ '^(0[1-9]|1[0-9]|20)$' or coalesce(fingerprint, '') !~ '^[0-9a-f]{64}$'
    or coalesce(length(release), 0) not between 1 and 40 or coalesce(length(reference), 0) not between 1 and 700
    or coalesce(workbook_kind, '') not in ('csv', 'marche_xlsx')
    or jsonb_typeof(payload->'entries') is distinct from 'array' then
    raise exception 'Dati di importazione non validi' using errcode = '22023';
  end if;
  if jsonb_array_length(payload->'entries') not between 1 and 20000
    or coalesce(length(btrim(payload->>'title')), 0) not between 1 and 160 then
    raise exception 'Dati di importazione non validi' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:regional-catalog:' || org::text, 0));
  if workbook_kind = 'marche_xlsx' then
    if selected_region <> '11' or fingerprint <> '148e55cf620f754047e461986918646bc91975563f8827cc6ebc7c19caabf9a4'
      or jsonb_array_length(payload->'entries') <> 18538 then
      raise exception 'Il file Excel Marche non corrisponde all’edizione verificata' using errcode = '22023';
    end if;
    source := 'https://www.regione.marche.it/Regione-Utile/Edilizia-e-Lavori-Pubblici/Prezzario-regionale-lavori-pubblici';
    workbook := 'https://www.regione.marche.it/portals/0/ITE/PREZZARIO/2026/File%204.xlsx';
    decision := 'Copia aziendale · DGR Marche 833 del 29 giugno 2026';
    release := '2026';
    starts_on := '2026-07-01';
    ends_on := '2026-12-31';
  else
    select s.source_url into source from imprelio_private.regional_catalog_sources as s
      where s.organization_id = org and s.region_code = selected_region;
    if source is null then raise exception 'Aggiungi la fonte della regione prima di importare' using errcode = 'P0002'; end if;
    workbook := source;
    starts_on := (payload->>'valid_from')::date;
    ends_on := (payload->>'valid_to')::date;
    if starts_on is null or ends_on is null or starts_on > ends_on then
      raise exception 'Periodo di validità non valido' using errcode = '22023';
    end if;
  end if;

  select c.id into saved_id from imprelio_private.regional_catalogs as c
    where c.organization_id = org and c.region_code = selected_region and c.sha256 = fingerprint;
  if saved_id is not null then return jsonb_build_object('id', saved_id, 'imported', false); end if;

  if exists (select from jsonb_to_recordset(payload->'entries') as e(code text)
    group by imprelio_private.regional_code_key(e.code) having count(*) > 1) then
    raise exception 'Il file contiene codici duplicati' using errcode = '22023';
  end if;
  saved_id := gen_random_uuid();
  insert into imprelio_private.regional_catalogs (id, organization_id, region_code, edition, title, decision,
    source_url, workbook_url, valid_from, valid_to, sha256, published_at, reuse_reference)
    values (saved_id, org, selected_region, release, btrim(payload->>'title'), decision,
      source, workbook, starts_on, ends_on, fingerprint, now(), reference);
  insert into imprelio_private.regional_catalog_entries (catalog_id, source_row, code, description, unit, price_cents)
    select saved_id, e.source_row, e.code, e.description, e.unit, e.price_cents
    from jsonb_to_recordset(payload->'entries') as e(source_row integer, code text, description text, unit text, price_cents bigint);
  insert into imprelio_private.regional_pricing_beta (organization_id) values (org) on conflict do nothing;
  return jsonb_build_object('id', saved_id, 'imported', true);
exception when invalid_text_representation or datetime_field_overflow or check_violation or not_null_violation or unique_violation then
  raise exception 'Dati di importazione non validi' using errcode = '22023';
end;
$$;

create function public.imprelio_backup_regional_rows(org uuid, dataset text)
returns table (key text, data jsonb) language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  case dataset
    when 'regional_catalog_sources' then
      return query select s.region_code, to_jsonb(s) from imprelio_private.regional_catalog_sources as s where s.organization_id = org;
    when 'regional_catalogs' then
      return query select c.id::text, to_jsonb(c) from imprelio_private.regional_catalogs as c where c.organization_id = org;
    when 'regional_catalog_entries' then
      return query select e.id::text, to_jsonb(e) - 'code_key' - 'search_text'
        from imprelio_private.regional_catalog_entries as e join imprelio_private.regional_catalogs as c on c.id = e.catalog_id
        where c.organization_id = org;
    when 'regional_pricing_beta' then
      return query select b.organization_id::text, to_jsonb(b) from imprelio_private.regional_pricing_beta as b where b.organization_id = org;
    else raise exception 'Dataset non valido' using errcode = '22023';
  end case;
end;
$$;

revoke all on function public.imprelio_regional_catalog_settings(uuid), public.imprelio_regional_source_set(uuid, text, text),
  public.imprelio_regional_marche_check(uuid, text), public.imprelio_regional_catalog_import(uuid, jsonb),
  public.imprelio_backup_regional_rows(uuid, text) from public, anon, authenticated;
grant execute on function public.imprelio_regional_catalog_settings(uuid), public.imprelio_regional_source_set(uuid, text, text),
  public.imprelio_regional_marche_check(uuid, text), public.imprelio_regional_catalog_import(uuid, jsonb),
  public.imprelio_backup_regional_rows(uuid, text) to authenticated;


-- A catalog referenced in quotes or searches must be shared or belong to that company.
create or replace function public.imprelio_regional_catalog_search(org uuid, region text, requested_edition uuid, needle text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  catalogs jsonb;
  selected_catalog jsonb;
  entries jsonb := '[]'::jsonb;
  selected_catalog_id uuid;
  query text := coalesce(btrim(needle), '');
  code_query text;
  description_query tsquery;
  today date := (current_timestamp at time zone 'Europe/Rome')::date;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if region is null or region !~ '^(0[1-9]|1[0-9]|20)$' or length(query) > 140 then
    raise exception 'Parametri di ricerca non validi' using errcode = '22023';
  end if;
  if not imprelio_private.regional_pricing_enabled(org) then
    return jsonb_build_object('enabled', false, 'catalogs', '[]'::jsonb, 'catalog', null, 'entries', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg((to_jsonb(c) - 'published_at') order by c.valid_from desc, (c.organization_id is not null) desc, c.published_at desc, c.id), '[]'::jsonb) into catalogs
  from imprelio_private.published_regional_catalogs as c where c.region_code = region and (c.organization_id = org or c.organization_id is null);
  select (to_jsonb(c) - 'published_at'), c.id into selected_catalog, selected_catalog_id
  from imprelio_private.published_regional_catalogs as c where c.region_code = region and (c.organization_id = org or c.organization_id is null)
    and (case when requested_edition is null then today between c.valid_from and c.valid_to else c.id = requested_edition end)
  order by c.valid_from desc, (c.organization_id is not null) desc, c.published_at desc, c.id limit 1;

  if selected_catalog_id is not null and query <> '' then
    code_query := imprelio_private.regional_code_key(query);
    description_query := pg_catalog.websearch_to_tsquery('pg_catalog.italian'::regconfig, query);
    select coalesce(jsonb_agg(result.entry order by result.rank, result.code_key, result.source_row), '[]'::jsonb) into entries
    from (
      select jsonb_build_object('id', e.id, 'catalog_id', e.catalog_id, 'code', e.code,
        'description', e.description, 'unit', e.unit, 'price_cents', e.price_cents) as entry,
        case when e.code_key = code_query then 0 when starts_with(e.code_key, code_query) then 1 else 2 end as rank,
        e.code_key, e.source_row
      from imprelio_private.regional_catalog_entries as e where e.catalog_id = selected_catalog_id
        and (starts_with(e.code_key, code_query) or e.search_text @@ description_query)
      order by rank, e.code_key, e.source_row limit 24
    ) as result;
  end if;

  return jsonb_build_object('enabled', true, 'catalogs', catalogs, 'catalog', selected_catalog, 'entries', entries);
end;
$$;

create or replace function public.imprelio_regional_catalog_lookup(org uuid, requested_edition uuid, codes text[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.regional_pricing_enabled(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if codes is null or cardinality(codes) > 350 or exists (
    select from unnest(codes) as value(code) where code is null or length(code) > 80
      or imprelio_private.regional_code_key(code) !~ '^[A-Z0-9][A-Z0-9./_*-]{0,79}$'
  ) then
    raise exception 'Codici tariffa non validi' using errcode = '22023';
  end if;
  if not exists (select from imprelio_private.published_regional_catalogs as c where c.id = requested_edition and (c.organization_id = org or c.organization_id is null)) then
    raise exception 'Edizione non disponibile' using errcode = 'P0002';
  end if;

  return jsonb_build_object('entries', coalesce((
    select jsonb_agg(jsonb_build_object('id', e.id, 'catalog_id', e.catalog_id, 'code', e.code,
      'description', e.description, 'unit', e.unit, 'price_cents', e.price_cents) order by e.code_key, e.source_row)
    from (select distinct imprelio_private.regional_code_key(code) as code_key from unnest(codes) as input(code)) as requested
    cross join lateral (
      select e.* from imprelio_private.regional_catalog_entries as e where e.catalog_id = requested_edition
        and e.code_key = requested.code_key order by e.source_row limit 3
    ) as e
  ), '[]'::jsonb));
end;
$$;

create or replace function imprelio_private.validate_quote_regional_reference()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  snapshot jsonb;
  line jsonb;
  catalog imprelio_private.published_regional_catalogs%rowtype;
begin
  if jsonb_typeof(new.lines) is distinct from 'array' then return new; end if;
  if new.regional_catalog_id is not null then
    select c.* into catalog from imprelio_private.published_regional_catalogs as c
      where c.id = new.regional_catalog_id and c.region_code = new.region_code
        and (c.organization_id = new.organization_id or c.organization_id is null);
    if not found then raise exception 'Edizione regionale non disponibile' using errcode = '22023'; end if;
  end if;
  for line in select value from jsonb_array_elements(new.lines) loop
    if not (line ? 'regionalReference') then continue; end if;
    snapshot := line->'regionalReference';
    if jsonb_typeof(snapshot) is distinct from 'object' or catalog.id is null then
      raise exception 'Riferimento del prezzario non valido' using errcode = '22023';
    end if;
    if (select count(*) from jsonb_object_keys(snapshot)) <> 6
      or snapshot->>'edition_id' is distinct from catalog.id::text
      or snapshot->>'edition' is distinct from catalog.edition
      or snapshot->>'region_code' is distinct from catalog.region_code
      or snapshot->>'source_url' is distinct from catalog.source_url
      or jsonb_typeof(snapshot->'edition_id') is distinct from 'string'
      or jsonb_typeof(snapshot->'edition') is distinct from 'string'
      or jsonb_typeof(snapshot->'region_code') is distinct from 'string'
      or jsonb_typeof(snapshot->'source_url') is distinct from 'string'
      or jsonb_typeof(snapshot->'code') is distinct from 'string'
      or coalesce(length(snapshot->>'code'), 0) > 80
      or coalesce(imprelio_private.regional_code_key(snapshot->>'code'), '') !~ '^[A-Z0-9][A-Z0-9./_*-]{0,79}$'
      or jsonb_typeof(snapshot->'price') is distinct from 'string'
      or coalesce(snapshot->>'price', '') !~ '^[0-9]{1,9}([.][0-9]{1,2})?$'
      or coalesce(line->>'price', '') !~ '^[0-9]{1,9}([.][0-9]{1,2})?$' then
      raise exception 'Riferimento del prezzario non valido' using errcode = '22023';
    end if;
    if (snapshot->>'price')::numeric <> (line->>'price')::numeric or not exists (
      select from imprelio_private.regional_catalog_entries as e where e.catalog_id = catalog.id
        and e.code_key = imprelio_private.regional_code_key(snapshot->>'code')
        and e.price_cents = (snapshot->>'price')::numeric * 100
    ) then
      raise exception 'Riferimento del prezzario non coerente con il prezzo' using errcode = '22023';
    end if;
  end loop;
  return new;
end;
$$;
$imprelio_m202611180028$;
  end if;

  if partenza < '202611180029' then
    raise notice 'Applico %', '202611180029_condivisioni_documenti_avanzate.sql';
    execute $imprelio_m202611180029$
create function imprelio_private.valid_share_recipient(candidate text)
returns boolean language sql immutable strict set search_path = '' as $$
  select length(candidate) <= 254 and length(split_part(candidate, '@', 1)) <= 64
    and candidate = lower(btrim(candidate))
    and candidate ~ '^[a-z0-9_!#$%&''*+/=?^`{|}~-]+([.][a-z0-9_!#$%&''*+/=?^`{|}~-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$';
$$;
revoke all on function imprelio_private.valid_share_recipient(text) from public, anon, authenticated, service_role;

alter table imprelio_private.document_shares
  alter column expires_at drop not null,
  add column mode text not null default 'original' check (mode in ('original', 'preview')),
  add column recipient_email text check (imprelio_private.valid_share_recipient(recipient_email)),
  add check (expires_at is not null or recipient_email is not null);

create function public.imprelio_create_advanced_document_share(
  org uuid, file_source text, file_id uuid, digest text, duration_hours integer, mode text, recipient_email text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved imprelio_private.document_shares%rowtype;
  recipient text := lower(btrim(recipient_email));
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  if file_id is null or file_source is null or file_source not in ('intake', 'estimate-pdf')
    or digest is null or digest !~ '^[0-9a-f]{64}$'
    or mode is null or mode not in ('original', 'preview')
    or (recipient is not null and not imprelio_private.valid_share_recipient(recipient))
    or (duration_hours is null and recipient is null) or duration_hours not in (24, 168) then
    raise exception 'Condivisione non valida' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  if imprelio_private.share_document_metadata(org, file_source, file_id) is null then
    raise exception 'Documento non disponibile' using errcode = 'P0002';
  end if;
  insert into imprelio_private.document_shares
    (organization_id, source, document_id, token_digest, created_by, expires_at, mode, recipient_email)
  values (org, file_source, file_id, digest, auth.uid(), now() + make_interval(hours => duration_hours), mode, recipient)
  returning * into saved;
  return jsonb_build_object('id', saved.id, 'created_at', saved.created_at, 'expires_at', saved.expires_at,
    'revoked_at', saved.revoked_at, 'mode', saved.mode, 'recipient_email', saved.recipient_email);
end;
$$;

create function public.imprelio_list_advanced_document_shares(org uuid, file_source text, file_id uuid)
returns table (id uuid, created_at timestamptz, expires_at timestamptz, revoked_at timestamptz, mode text, recipient_email text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  if file_id is null or coalesce(file_source, '') not in ('intake', 'estimate-pdf') then
    raise exception 'Condivisione non valida' using errcode = '22023';
  end if;
  return query select s.id, s.created_at, s.expires_at, s.revoked_at, s.mode, s.recipient_email
    from imprelio_private.document_shares as s
    where s.organization_id = org and s.source = file_source and s.document_id = file_id
      and s.revoked_at is null and (s.expires_at is null or s.expires_at > now())
      and (s.created_by = auth.uid() or imprelio_private.has_access(org, true))
    order by s.created_at desc, s.id;
end;
$$;

-- I client della migrazione 025 conoscono solo le scadenze finite di link pubblici.
create or replace function public.imprelio_list_document_shares(org uuid, file_source text, file_id uuid)
returns table (id uuid, created_at timestamptz, expires_at timestamptz, revoked_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id, s.created_at, s.expires_at, s.revoked_at
    from public.imprelio_list_advanced_document_shares(org, file_source, file_id) as s
    where s.mode = 'original' and s.recipient_email is null and s.expires_at is not null;
$$;

create function public.imprelio_revoke_advanced_document_share(org uuid, share_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved imprelio_private.document_shares%rowtype;
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  update imprelio_private.document_shares as s set revoked_at = coalesce(s.revoked_at, now())
    where s.organization_id = org and s.id = share_id
      and (s.created_by = auth.uid() or imprelio_private.has_access(org, true))
    returning * into saved;
  if not found then raise exception 'Condivisione non disponibile' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', saved.id, 'created_at', saved.created_at, 'expires_at', saved.expires_at,
    'revoked_at', saved.revoked_at, 'mode', saved.mode, 'recipient_email', saved.recipient_email);
end;
$$;

revoke all on function public.imprelio_create_advanced_document_share(uuid, text, uuid, text, integer, text, text),
  public.imprelio_list_advanced_document_shares(uuid, text, uuid), public.imprelio_revoke_advanced_document_share(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.imprelio_create_advanced_document_share(uuid, text, uuid, text, integer, text, text),
  public.imprelio_list_advanced_document_shares(uuid, text, uuid), public.imprelio_revoke_advanced_document_share(uuid, uuid)
  to authenticated;

create function public.imprelio_resolve_advanced_document_share(digest text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select imprelio_private.share_document_metadata(s.organization_id, s.source, s.document_id)
    || jsonb_build_object('organization_id', s.organization_id, 'source', s.source, 'document_id', s.document_id,
      'expires_at', s.expires_at, 'mode', s.mode, 'recipient_email', s.recipient_email)
    from imprelio_private.document_shares as s
    where digest ~ '^[0-9a-f]{64}$' and s.token_digest = digest and s.revoked_at is null
      and (s.expires_at is null or s.expires_at > now())
      and exists (select from public.organization_members as issuer where issuer.organization_id = s.organization_id
        and issuer.user_id = s.created_by and issuer.active);
$$;
revoke all on function public.imprelio_resolve_advanced_document_share(text) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_resolve_advanced_document_share(text) to service_role;

-- Un server 025 consegnerebbe sempre i byte originali. Il suo resolver riconosce
-- esclusivamente i link che permettono proprio tale accesso.
create or replace function public.imprelio_resolve_document_share(digest text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select value - array['mode','recipient_email']
    from public.imprelio_resolve_advanced_document_share(digest) as resolved(value)
    where value->>'mode' = 'original' and value->>'recipient_email' is null and value->>'expires_at' is not null;
$$;

-- I codici arrivano al database già protetti da HMAC e legati al singolo link.
create table imprelio_private.document_share_codes (
  share_id uuid primary key references imprelio_private.document_shares(id) on delete cascade,
  code_digest text check (code_digest ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz,
  failures integer not null default 0 check (failures between 0 and 5),
  requests timestamptz[] not null default '{}' check (cardinality(requests) <= 5),
  failed_attempts timestamptz[] not null default '{}' check (cardinality(failed_attempts) <= 10),
  check ((expires_at is null) = (code_digest is null))
);
alter table imprelio_private.document_share_codes enable row level security;
revoke all on imprelio_private.document_share_codes from public, anon, authenticated, service_role;

-- Sia il primo invio sia i tentativi concorrenti si serializzano sulla condivisione,
-- la stessa riga che viene bloccata da una revoca.
create function imprelio_private.lock_document_share_for_code(digest text)
returns imprelio_private.document_shares language plpgsql set search_path = '' as $$
declare
  target imprelio_private.document_shares%rowtype;
begin
  if digest is null or digest !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into target from imprelio_private.document_shares as s
    where s.token_digest = digest and s.recipient_email is not null for update;
  if not found or target.revoked_at is not null or target.expires_at <= clock_timestamp()
    or public.imprelio_resolve_advanced_document_share(digest) is null then return null; end if;
  return target;
end;
$$;
revoke all on function imprelio_private.lock_document_share_for_code(text) from public, anon, authenticated, service_role;

create function public.imprelio_issue_document_share_code(digest text, code_digest text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target imprelio_private.document_shares%rowtype;
  history imprelio_private.document_share_codes%rowtype;
  stamp timestamptz;
  recent_requests timestamptz[];
begin
  if code_digest is null or code_digest !~ '^[0-9a-f]{64}$' then return null; end if;
  target := imprelio_private.lock_document_share_for_code(digest);
  if target.id is null then return null; end if;
  stamp := clock_timestamp();
  select * into history from imprelio_private.document_share_codes as c where c.share_id = target.id;
  recent_requests := array(select t from unnest(history.requests) as t where t > stamp - interval '1 hour' order by t);
  if cardinality(recent_requests) >= 5 or recent_requests[cardinality(recent_requests)] > stamp - interval '60 seconds'
    or (select count(*) from unnest(history.failed_attempts) as t where t > stamp - interval '1 hour') >= 10 then
    return null;
  end if;
  insert into imprelio_private.document_share_codes (share_id, code_digest, expires_at, requests)
    values (target.id, code_digest, least(stamp + interval '10 minutes', target.expires_at), array_append(recent_requests, stamp))
    on conflict (share_id) do update set code_digest = excluded.code_digest, expires_at = excluded.expires_at,
      requests = excluded.requests, failures = 0;
  return jsonb_build_object('recipient_email', target.recipient_email);
end;
$$;

create function public.imprelio_confirm_document_share_code(digest text, code_digest text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target imprelio_private.document_shares%rowtype;
  history imprelio_private.document_share_codes%rowtype;
  stamp timestamptz;
  recent_failures timestamptz[];
  stored_bytes bytea;
  supplied_bytes bytea;
begin
  if code_digest is null or code_digest !~ '^[0-9a-f]{64}$' then return null; end if;
  target := imprelio_private.lock_document_share_for_code(digest);
  if target.id is null then return null; end if;
  stamp := clock_timestamp();
  select * into history from imprelio_private.document_share_codes as c where c.share_id = target.id;
  if not found or history.code_digest is null or history.expires_at <= stamp or history.failures >= 5 then return null; end if;
  recent_failures := array(select t from unnest(history.failed_attempts) as t where t > stamp - interval '1 hour' order by t);
  if cardinality(recent_failures) >= 10 then return null; end if;
  stored_bytes := decode(history.code_digest, 'hex');
  supplied_bytes := decode(code_digest, 'hex');
  if (select bit_or(get_byte(stored_bytes, i) # get_byte(supplied_bytes, i)) from generate_series(0, 31) as i) <> 0 then
    update imprelio_private.document_share_codes set failures = failures + 1, failed_attempts = array_append(recent_failures, stamp)
      where share_id = target.id;
    return null;
  end if;
  update imprelio_private.document_share_codes set code_digest = null, expires_at = null,
    failures = 0, failed_attempts = recent_failures where share_id = target.id;
  return jsonb_build_object('recipient_email', target.recipient_email);
end;
$$;

revoke all on function public.imprelio_issue_document_share_code(text,text),
  public.imprelio_confirm_document_share_code(text,text) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_issue_document_share_code(text,text),
  public.imprelio_confirm_document_share_code(text,text) to service_role;
$imprelio_m202611180029$;
  end if;

  if partenza < '202611180030' then
    raise notice 'Applico %', '202611180030_condivisione_documento_semplice.sql';
    execute $imprelio_m202611180030$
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
$imprelio_m202611180030$;
  end if;

  if partenza < '202611180031' then
    raise notice 'Applico %', '202611180031_organization_branding.sql';
    execute $imprelio_m202611180031$
create function imprelio_private.valid_sidebar_logo(logo text)
returns boolean language plpgsql immutable strict set search_path = '' as $$
declare
  payload text;
  image bytea;
  riff_size bigint;
begin
  if octet_length(logo) > 65536 or logo !~ '^data:image/webp;base64,[A-Za-z0-9+/]+={0,2}$' then return false; end if;
  payload := substr(logo, length('data:image/webp;base64,') + 1);
  if length(payload) % 4 <> 0 then return false; end if;
  image := decode(payload, 'base64');
  if octet_length(image) < 21 or replace(encode(image, 'base64'), chr(10), '') <> payload then return false; end if;
  riff_size := get_byte(image, 4) + 256 * get_byte(image, 5) + 65536 * get_byte(image, 6)
    + 16777216::bigint * get_byte(image, 7);
  return substring(image from 1 for 4) = decode('52494646','hex') -- RIFF
    and riff_size = octet_length(image) - 8
    and substring(image from 9 for 4) = decode('57454250','hex') -- WEBP
    and encode(substring(image from 13 for 4), 'hex') in ('56503820','5650384c','56503858'); -- VP8 / VP8L / VP8X
end;
$$;
revoke all on function imprelio_private.valid_sidebar_logo(text) from public, anon, authenticated, service_role;

create table public.organization_branding (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  sidebar_name text check (length(sidebar_name) between 1 and 80 and sidebar_name !~ '^[[:space:]]|[[:space:]]$|[[:cntrl:]]'),
  sidebar_logo text check (imprelio_private.valid_sidebar_logo(sidebar_logo)),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.organization_branding enable row level security;
create policy organization_branding_member_read on public.organization_branding for select to authenticated
  using (imprelio_private.has_access(organization_id));
revoke all on public.organization_branding from public, anon, authenticated, service_role;
grant select on public.organization_branding to authenticated;

create function public.imprelio_save_organization_branding(org uuid, sidebar_name text, sidebar_logo text, expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved public.organization_branding%rowtype;
  display_name text;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Personalizzazione riservata agli amministratori aziendali' using errcode = '42501';
  end if;
  display_name := regexp_replace(sidebar_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if length(display_name) not between 1 and 80 or display_name ~ '[[:cntrl:]]' then
    raise exception 'Inserisci un nome tra 1 e 80 caratteri' using errcode = '22023';
  end if;
  if not imprelio_private.valid_sidebar_logo(sidebar_logo) then
    raise exception 'Il logo deve essere un’immagine WebP valida di dimensioni consentite' using errcode = '22023';
  end if;

  -- Il lock per azienda serializza anche i salvataggi prima della creazione della riga.
  perform pg_advisory_xact_lock(hashtextextended('imprelio:organization-branding:' || org::text, 0));
  select * into saved from public.organization_branding where organization_id = org;
  if saved.organization_id is not null and saved.sidebar_name is not distinct from display_name
    and saved.sidebar_logo is not distinct from sidebar_logo then
    return to_jsonb(saved) - 'organization_id';
  end if;
  if saved.updated_at is distinct from expected_updated_at then
    raise exception 'La personalizzazione aziendale è stata aggiornata. Ricarica prima di salvarla.' using errcode = 'PT409';
  end if;
  insert into public.organization_branding as current_branding (organization_id, sidebar_name, sidebar_logo)
    values (org, display_name, sidebar_logo)
    on conflict (organization_id) do update set
      sidebar_name = excluded.sidebar_name, sidebar_logo = excluded.sidebar_logo,
      updated_at = greatest(clock_timestamp(), current_branding.updated_at + interval '1 microsecond')
    returning * into saved;
  return to_jsonb(saved) - 'organization_id';
end;
$$;
revoke all on function public.imprelio_save_organization_branding(uuid,text,text,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_save_organization_branding(uuid,text,text,timestamptz) to authenticated;
$imprelio_m202611180031$;
  end if;

  if partenza < '202611180032' then
    raise notice 'Applico %', '202611180032_profili_membri.sql';
    execute $imprelio_m202611180032$
alter table public.organization_members
  add column profile_alias text,
  add column profile_icon text not null default 'initials',
  add constraint organization_members_profile_alias_check check (
    length(profile_alias) between 1 and 60 and profile_alias !~ '^[[:space:]]|[[:space:]]$|[[:cntrl:]]'
  ),
  add constraint organization_members_profile_icon_check check (
    profile_icon in ('initials', 'user', 'hard-hat', 'briefcase', 'building', 'truck', 'clipboard', 'shield')
  );

create function public.imprelio_save_member_profile(org uuid, member_id uuid, profile_alias text, profile_icon text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  display_alias text;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Personalizzazione riservata agli amministratori aziendali' using errcode = '42501';
  end if;
  if profile_alias ~ '[[:cntrl:]]' then
    raise exception 'L’alias contiene caratteri di controllo' using errcode = '22023';
  end if;
  display_alias := regexp_replace(profile_alias, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  update public.organization_members as member
    set profile_alias = display_alias, profile_icon = imprelio_save_member_profile.profile_icon
    where member.organization_id = org and member.user_id = member_id;
  if not found then raise exception 'Membro non presente in questa azienda' using errcode = 'P0002'; end if;
exception when check_violation or not_null_violation then
  raise exception 'Inserisci un alias di massimo 60 caratteri oppure rimuovilo e scegli un’icona valida' using errcode = '22023';
end;
$$;
revoke all on function public.imprelio_save_member_profile(uuid,uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_save_member_profile(uuid,uuid,text,text) to authenticated;
$imprelio_m202611180032$;
  end if;

  if partenza < '202611180033' then
    raise notice 'Applico %', '202611180033_dispositivi_offline.sql';
    execute $imprelio_m202611180033$
create table public.pwa_offline_policies (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  enabled boolean not null default false,
  revision uuid not null default gen_random_uuid()
);

create table public.pwa_offline_devices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  browser_hash text not null check (browser_hash ~ '^[0-9a-f]{64}$'),
  label text not null check (char_length(label) between 1 and 80 and label !~ '[[:cntrl:]]'),
  state text not null default 'pending' check (state in ('pending', 'approved', 'revoked')),
  requested_at timestamptz not null default now(),
  revision uuid not null default gen_random_uuid(),
  foreign key (organization_id, user_id) references public.organization_members(organization_id, user_id) on delete cascade
);

create index pwa_offline_devices_company_user on public.pwa_offline_devices(organization_id, user_id);

alter table public.pwa_offline_policies enable row level security;
alter table public.pwa_offline_devices enable row level security;
revoke all on public.pwa_offline_policies, public.pwa_offline_devices from public, anon, authenticated;
grant select on public.pwa_offline_policies, public.pwa_offline_devices to authenticated;

create policy pwa_offline_policy_read on public.pwa_offline_policies for select to authenticated
  using (imprelio_private.has_access(organization_id, false));
create policy pwa_offline_device_read on public.pwa_offline_devices for select to authenticated
  using (imprelio_private.has_access(organization_id, false)
    and (user_id = (select auth.uid()) or imprelio_private.has_access(organization_id, true)));

create function public.imprelio_pwa_offline_manage(org uuid, operation text, device uuid default null,
  device_label text default null, device_hash text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  admin boolean := imprelio_private.has_access(org, true);
  enabled boolean;
  affected uuid;
begin
  if not imprelio_private.has_access(org, false) then
    raise exception 'Azienda non accessibile' using errcode = '42501';
  end if;

  if operation in ('enable', 'disable') then
    if not admin then raise exception 'Operazione riservata agli amministratori' using errcode = '42501'; end if;
    insert into public.pwa_offline_policies as p(organization_id, enabled)
      values (org, operation = 'enable')
      on conflict (organization_id) do update set enabled = excluded.enabled, revision = gen_random_uuid()
        where p.enabled is distinct from excluded.enabled;
    if operation = 'disable' then
      update public.pwa_offline_devices set state = 'revoked', revision = gen_random_uuid()
        where organization_id = org and state <> 'revoked';
    end if;
    return null;
  end if;

  select p.enabled into enabled from public.pwa_offline_policies as p where p.organization_id = org for update;
  if operation in ('request', 'approve') and enabled is distinct from true then
    raise exception 'Consultazione offline disattivata' using errcode = '42501';
  end if;

  if operation = 'request' then
    select d.id into affected from public.pwa_offline_devices as d
      where d.organization_id = org and d.user_id = actor and d.browser_hash = device_hash and d.state <> 'revoked';
    if affected is not null then return affected; end if;
    if (select count(*) from public.pwa_offline_devices where organization_id = org
        and user_id = actor and state <> 'revoked') >= 10 then
      raise exception 'Rimuovi un dispositivo prima di registrarne un altro' using errcode = '22023';
    end if;
    insert into public.pwa_offline_devices (organization_id, user_id, label, browser_hash)
      values (org, actor, btrim(device_label), device_hash) returning id into affected;
  elsif operation = 'approve' and admin then
    update public.pwa_offline_devices as d set state = 'approved', revision = gen_random_uuid()
      where d.organization_id = org and d.id = device and d.state = 'pending'
        and exists (
          select 1 from public.organization_members as m
          where m.organization_id = org and m.user_id = d.user_id and m.active
        )
      returning d.id into affected;
  elsif operation = 'revoke' then
    update public.pwa_offline_devices as d set state = 'revoked', revision = gen_random_uuid()
      where d.organization_id = org and d.id = device and d.state <> 'revoked' and (d.user_id = actor or admin)
      returning d.id into affected;
  else
    raise exception 'Operazione non consentita' using errcode = '42501';
  end if;

  if affected is null then raise exception 'Dispositivo non disponibile' using errcode = 'P0002'; end if;
  return affected;
end;
$$;

revoke all on function public.imprelio_pwa_offline_manage(uuid,text,uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_pwa_offline_manage(uuid,text,uuid,text,text) to authenticated;
$imprelio_m202611180033$;
  end if;

  if partenza < '202611180034' then
    raise notice 'Applico %', '202611180034_pwa_push.sql';
    execute $imprelio_m202611180034$
create table public.pwa_push_settings (
  organization_id uuid primary key references public.organizations on delete cascade,
  enabled boolean not null default false
);

create table public.pwa_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  device_id uuid not null,
  endpoint text not null check (length(endpoint) <= 2048 and endpoint ~
    '^https://(fcm[.]googleapis[.]com/fcm/send/|(updates[.])?push[.]services[.]mozilla[.]com/wpush/|web[.]push[.]apple[.]com/|[a-z0-9-]+[.]notify[.]windows[.]com/w/).+$'),
  p256dh text not null check (p256dh ~ '^B[A-Za-z0-9_-]{86}$'),
  auth_secret text not null check (auth_secret ~ '^[A-Za-z0-9_-]{22}$'),
  categories text[] not null check (
    cardinality(categories) between 1 and 4 and array_position(categories, null) is null
    and categories <@ array['agenda','workers','vehicles','deadlines']
  ),
  revision uuid not null default gen_random_uuid(),
  scan_after timestamptz not null default now(),
  foreign key (organization_id, user_id) references public.organization_members on delete cascade,
  unique (organization_id, user_id, device_id),
  unique (organization_id, endpoint)
);

create index pwa_push_subscriptions_scan on public.pwa_push_subscriptions (scan_after, id);
create index pwa_push_subscriptions_device on public.pwa_push_subscriptions (user_id, device_id);

create table public.pwa_push_deliveries (
  subscription_id uuid not null references public.pwa_push_subscriptions on delete cascade,
  occurrence text not null check (length(occurrence) between 1 and 240),
  last_attempt_at timestamptz not null default now(),
  attempts smallint not null default 1 check (attempts between 1 and 3),
  lease uuid not null,
  available_at timestamptz not null,
  sent_at timestamptz,
  primary key (subscription_id, occurrence)
);

alter table public.pwa_push_settings enable row level security;
alter table public.pwa_push_subscriptions enable row level security;
alter table public.pwa_push_deliveries enable row level security;
revoke all on public.pwa_push_settings, public.pwa_push_subscriptions, public.pwa_push_deliveries
  from public, anon, authenticated, service_role;

create function public.imprelio_pwa_push_preferences(org uuid, device uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  preferences text[];
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile' using errcode = '42501';
  end if;
  select sub.categories into preferences from public.pwa_push_subscriptions sub
    where sub.organization_id = org and sub.user_id = auth.uid() and sub.device_id = device;
  return jsonb_build_object(
    'enabled', coalesce((select enabled from public.pwa_push_settings where organization_id = org), false),
    'subscribed', preferences is not null,
    'categories', coalesce(preferences, array['agenda','workers','vehicles','deadlines'])
  );
end;
$$;

create function public.imprelio_configure_pwa_push(org uuid, enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Operazione riservata agli amministratori' using errcode = '42501';
  end if;
  insert into public.pwa_push_settings (organization_id, enabled) values (org, enabled)
    on conflict (organization_id) do update set enabled = excluded.enabled;
end;
$$;

create function public.imprelio_subscribe_pwa_push(
  org uuid, device uuid, endpoint text, p256dh text, auth_secret text, categories text[]
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if not imprelio_private.has_access(org) or
    not exists (select 1 from public.pwa_push_settings where organization_id = org and enabled) then
    raise exception 'Notifiche push non attive per questa azienda' using errcode = '42501';
  end if;
  if cardinality(categories) is distinct from (select count(distinct category) from unnest(categories) as category) then
    raise exception 'Categorie non valide' using errcode = '22023';
  end if;
  -- Serialize device additions for a member so parallel requests cannot exceed the limit.
  perform 1 from public.organization_members member
    where member.organization_id = org and member.user_id = actor and member.active for update;
  if not found then raise exception 'Azienda non accessibile' using errcode = '42501'; end if;
  delete from public.pwa_push_subscriptions as sub
    where sub.organization_id = org and sub.user_id = actor and sub.device_id <> device
      and sub.endpoint = imprelio_subscribe_pwa_push.endpoint
      and sub.p256dh = imprelio_subscribe_pwa_push.p256dh and sub.auth_secret = imprelio_subscribe_pwa_push.auth_secret;
  if not exists (
    select 1 from public.pwa_push_subscriptions where organization_id = org and user_id = actor and device_id = device
  ) and (
    select count(*) from public.pwa_push_subscriptions where organization_id = org and user_id = actor
  ) >= 12 then
    raise exception 'Numero massimo di dispositivi raggiunto' using errcode = 'PT409';
  end if;
  insert into public.pwa_push_subscriptions (organization_id, user_id, device_id, endpoint, p256dh, auth_secret, categories)
    values (org, actor, device, endpoint, p256dh, auth_secret, categories)
    on conflict (organization_id, user_id, device_id) do update
      set endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth_secret = excluded.auth_secret,
        categories = excluded.categories, revision = gen_random_uuid(), scan_after = now();
end;
$$;

create function public.imprelio_unsubscribe_pwa_push(org uuid, device uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.pwa_push_subscriptions
    where organization_id = org and user_id = auth.uid() and device_id = device;
$$;

create function public.imprelio_clear_pwa_push(device uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.pwa_push_subscriptions where user_id = auth.uid() and device_id = device;
$$;

create function public.imprelio_scan_pwa_push(maximum integer)
returns table (id uuid, organization_id uuid, endpoint text, p256dh text, auth_secret text, categories text[], revision uuid)
language sql security definer set search_path = '' as $$
  with work as (
    select sub.id from public.pwa_push_subscriptions sub
    join public.pwa_push_settings settings using (organization_id)
    join public.organization_members member using (organization_id, user_id)
    where settings.enabled and member.active and member.role in ('admin','coordinator') and sub.scan_after <= now()
    order by sub.scan_after, sub.id
    limit greatest(1, least(maximum, 40))
    for update of sub skip locked
  )
  update public.pwa_push_subscriptions sub set scan_after = now() + interval '5 minutes'
    from work where work.id = sub.id
    returning sub.id, sub.organization_id, sub.endpoint, sub.p256dh, sub.auth_secret, sub.categories, sub.revision;
$$;

create function public.imprelio_pwa_push_exclusions(org uuid)
returns table (entity text, id uuid) language sql stable security definer set search_path = '' as $$
  select record.entity, record.id from imprelio_private.trashed_records record
    where record.organization_id = org and record.entity in ('site','operation','worker_deadline');
$$;

create function public.imprelio_claim_pwa_push(
  subscription uuid, expected_revision uuid, dispatch_lease uuid, occurrences text[]
)
returns table (occurrence text) language plpgsql security definer set search_path = '' as $$
begin
  if cardinality(occurrences) not between 1 and 200 then
    raise exception 'Numero di avvisi non valido' using errcode = '22023';
  end if;
  perform 1 from public.pwa_push_subscriptions sub
  join public.pwa_push_settings settings using (organization_id)
  join public.organization_members member using (organization_id, user_id)
  where sub.id = subscription and sub.revision = expected_revision and settings.enabled
    and member.active and member.role in ('admin','coordinator') for update of sub;
  if not found then return; end if;

  return query
  insert into public.pwa_push_deliveries as delivery (subscription_id, occurrence, lease, available_at)
    select subscription, notice, dispatch_lease, now() + interval '5 minutes'
    from (select distinct unnest(occurrences) as notice order by notice) notices
    on conflict on constraint pwa_push_deliveries_pkey do update set
      lease = excluded.lease, available_at = excluded.available_at,
      attempts = delivery.attempts + 1, last_attempt_at = now()
    where delivery.sent_at is null and delivery.attempts < 3 and delivery.available_at <= now()
    returning delivery.occurrence;
end;
$$;

create function public.imprelio_finish_pwa_push(
  subscription uuid, expected_revision uuid, dispatch_lease uuid, outcome text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if outcome = 'expired' then
    delete from public.pwa_push_subscriptions where id = subscription and revision = expected_revision;
    return;
  end if;
  if outcome not in ('sent','retry','permanent') then
    raise exception 'Esito non valido' using errcode = '22023';
  end if;
  update public.pwa_push_deliveries
    set sent_at = case when outcome = 'sent' then now() else null end,
      attempts = case when outcome = 'permanent' then 3 else attempts end,
      available_at = now() + interval '20 minutes'
    where subscription_id = subscription and lease = dispatch_lease;
  update public.pwa_push_subscriptions
    set scan_after = now() + case when outcome = 'retry' then interval '20 minutes' else interval '1 hour' end
    where id = subscription and revision = expected_revision;
end;
$$;

revoke all on function public.imprelio_pwa_push_preferences(uuid, uuid),
  public.imprelio_configure_pwa_push(uuid, boolean), public.imprelio_subscribe_pwa_push(uuid, uuid, text, text, text, text[]),
  public.imprelio_unsubscribe_pwa_push(uuid, uuid), public.imprelio_clear_pwa_push(uuid),
  public.imprelio_scan_pwa_push(integer), public.imprelio_claim_pwa_push(uuid, uuid, uuid, text[]),
  public.imprelio_finish_pwa_push(uuid, uuid, uuid, text), public.imprelio_pwa_push_exclusions(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.imprelio_pwa_push_preferences(uuid, uuid),
  public.imprelio_configure_pwa_push(uuid, boolean), public.imprelio_subscribe_pwa_push(uuid, uuid, text, text, text, text[]),
  public.imprelio_unsubscribe_pwa_push(uuid, uuid), public.imprelio_clear_pwa_push(uuid) to authenticated;
grant execute on function public.imprelio_scan_pwa_push(integer), public.imprelio_claim_pwa_push(uuid, uuid, uuid, text[]),
  public.imprelio_finish_pwa_push(uuid, uuid, uuid, text), public.imprelio_pwa_push_exclusions(uuid) to service_role;
$imprelio_m202611180034$;
  end if;

  if partenza < '202611180035' then
    raise notice 'Applico %', '202611180035_prezzari_offline.sql';
    execute $imprelio_m202611180035$
-- The offline reader sees the same editions as the regional search for this company.
create function public.imprelio_offline_regional_revision(org uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if not imprelio_private.regional_pricing_enabled(org) then
    return 'disabled';
  end if;
  return (
    select pg_catalog.md5(coalesce(string_agg(c.id::text || ':' || c.sha256 || ':' || c.published_at::text, ',' order by c.id), ''))
    from imprelio_private.published_regional_catalogs as c
    where c.organization_id = org or c.organization_id is null
  );
end;
$$;

create function public.imprelio_offline_regional_catalogs(org uuid, after_id uuid default null)
returns table (id uuid, region_code text, edition text, title text, decision text, valid_from date, valid_to date)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if not imprelio_private.regional_pricing_enabled(org) then return; end if;
  return query
    select c.id, c.region_code, c.edition, c.title, c.decision, c.valid_from, c.valid_to
    from imprelio_private.published_regional_catalogs as c
    where (c.organization_id = org or c.organization_id is null) and (after_id is null or c.id > after_id)
    order by c.id limit 100;
end;
$$;

create function public.imprelio_offline_regional_entries(org uuid, after_id uuid default null)
returns table (id uuid, catalog_id uuid, code text, description text, unit text, price_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if not imprelio_private.regional_pricing_enabled(org) then return; end if;
  return query
    select e.id, e.catalog_id, e.code, e.description, e.unit, e.price_cents
    from imprelio_private.regional_catalog_entries as e
    join imprelio_private.published_regional_catalogs as c on c.id = e.catalog_id
    where (c.organization_id = org or c.organization_id is null) and (after_id is null or e.id > after_id)
    order by e.id limit 50;
end;
$$;

revoke all on function public.imprelio_offline_regional_revision(uuid),
  public.imprelio_offline_regional_catalogs(uuid,uuid), public.imprelio_offline_regional_entries(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.imprelio_offline_regional_revision(uuid),
  public.imprelio_offline_regional_catalogs(uuid,uuid), public.imprelio_offline_regional_entries(uuid,uuid) to authenticated;
$imprelio_m202611180035$;
  end if;

  if partenza < '202611180036' then
    raise notice 'Applico %', '202611180036_archivio_paginato.sql';
    execute $imprelio_m202611180036$
create index estimate_pdf_files_ready on public.estimate_pdf_files (organization_id, uploaded_at desc, id)
  where uploaded_at is not null;

-- Both sources retain their existing row policies, including visibility of the estimate's site.
create function public.imprelio_document_page(org uuid, search_term text, doc_kind text, requested_page integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with docs as not materialized (
    select d.id, d.kind, d.file_name, d.mime_type, d.size_bytes, d.site_id, d.created_at,
      'intake'::text as source, d.extraction, s.name as site_name
    from public.document_imports d left join public.sites s on (s.organization_id, s.id) = (d.organization_id, d.site_id)
    where d.organization_id = org and d.uploaded_at is not null
    union all
    select f.id, 'estimate', f.file_name, 'application/pdf', f.size_bytes, f.site_id, f.uploaded_at,
      'estimate-pdf', f.document_extraction, s.name
    from public.estimate_pdf_files f join public.sites s on (s.organization_id, s.id) = (f.organization_id, f.site_id)
    where f.organization_id = org and f.uploaded_at is not null
  ), matching as not materialized (
    select * from docs
    where (doc_kind = '' or kind = doc_kind) and (search_term = '' or exists (
      select from unnest(array[file_name, extraction #>> '{fields,title}', extraction #>> '{fields,number}',
        extraction #>> '{fields,issuer}', extraction #>> '{fields,recipient}', site_name]) val
      where strpos(lower(val), lower(search_term)) > 0
    ))
  ), counts as (
    select (select count(*) from matching) as matched
  ), bounds as (
    select matched, least(greatest(1, requested_page), greatest(1, (matched + 11) / 12)) as page from counts
  ), page_rows as (
    select * from matching order by created_at desc, id, source
    offset (select (page - 1) * 12 from bounds) limit 12
  )
  select jsonb_build_object(
    'matched', matched, 'total', case when doc_kind = '' and search_term = '' then matched else (select count(*) from docs) end,
    'page', page, 'entries', coalesce((select jsonb_agg(jsonb_build_object(
      'id', id, 'kind', kind, 'file_name', file_name, 'mime_type', mime_type, 'size_bytes', size_bytes, 'site_id', site_id,
      'created_at', created_at, 'source', source, 'site_name', site_name, 'extraction', jsonb_build_object('kind', kind,
        'status', coalesce(extraction->>'status', 'unreadable'),
        'fields', coalesce((extraction->'fields') - 'text',
          '{"title":"","number":"","date":"","issuer":"","recipient":"","total":"","currency":""}'::jsonb))
    ) order by created_at desc, id, source) from page_rows), '[]'::jsonb)
  ) from bounds;
$$;

revoke all on function public.imprelio_document_page(uuid, text, text, integer) from public, anon;
grant execute on function public.imprelio_document_page(uuid, text, text, integer) to authenticated;
$imprelio_m202611180036$;
  end if;

  if partenza < '202611180037' then
    raise notice 'Applico %', '202611180037_clienti_paginati.sql';
    execute $imprelio_m202611180037$
create function public.imprelio_client_page(org uuid, search_term text, requested_page integer, selected_client uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with matches as (
    select c.id, c.name,
      row_number() over (order by regexp_replace(normalize(lower(c.name), NFD), U&'[\0300-\036f]', '', 'g'), lower(c.name), c.id) as position
    from public.clients c where c.organization_id = org and (search_term = '' or exists (
      select from unnest(array[c.name, c.contact_name, c.email, c.phone, c.address]) val
      where strpos(regexp_replace(normalize(lower(val), NFD), U&'[\0300-\036f]', '', 'g'), search_term) > 0
    ))
  ), bounds as (
    select count(*) as total, coalesce(max((position - 1) / 12 + 1) filter (where id = selected_client), 1) as selected_page
    from matches
  ), current_page as (
    select total, least(greatest(1, (total + 11) / 12), case when requested_page > 0 then requested_page else selected_page end) as page
    from bounds
  ), page_rows as (
    select id, name, position from matches, current_page where position between (page - 1) * 12 + 1 and page * 12
  ), chosen as (
    select id from page_rows where selected_client is null or search_term <> '' or id = selected_client
    order by (id = selected_client) desc nulls last, position limit 1
  )
  select jsonb_build_object('total', total, 'page', page,
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'site_count',
      (select count(*) from public.sites s where s.organization_id = org and s.client_id = p.id)) order by p.position)
      from page_rows p), '[]'::jsonb),
    'selected', (select jsonb_build_object('id', c.id, 'name', c.name, 'contact_name', c.contact_name, 'email', c.email,
      'phone', c.phone, 'address', c.address, 'notes', c.notes, 'sites', coalesce((
        select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'city', s.city, 'address', s.address, 'status', s.status,
          'code', 'CAN-' || lpad(s.number::text, greatest(3, length(s.number::text)), '0')) order by s.number desc)
        from public.sites s where s.organization_id = org and s.client_id = c.id
      ), '[]'::jsonb)) from public.clients c join chosen on chosen.id = c.id where c.organization_id = org)
  ) from current_page;
$$;

revoke all on function public.imprelio_client_page(uuid, text, integer, uuid) from public, anon;
grant execute on function public.imprelio_client_page(uuid, text, integer, uuid) to authenticated;
$imprelio_m202611180037$;
  end if;

  if partenza < '202611180038' then
    raise notice 'Applico %', '202611180038_magazzino_paginato.sql';
    execute $imprelio_m202611180038$
-- Match the previous browser localeCompare('it') for rows with the same timestamp.
-- Minimal PostgreSQL installations without ICU retain their database ordering.
do $$
begin
  if exists(select from pg_catalog.pg_collation where collprovider = 'i') then
    create collation imprelio_private.operation_title_it (provider = icu, locale = 'it');
  else
    create collation imprelio_private.operation_title_it from pg_catalog."default";
  end if;
end
$$;

-- Stock is tenant-wide even on a site-filtered page. Return integer thousandths as text.
create function public.imprelio_stock_millis(org uuid, articles uuid[])
returns table(article_id uuid, millis text)
language sql stable security invoker set search_path = '' as $$
  select a.id, coalesce(sum(case when m.fields->>'direction' in ('in', 'out')
    and btrim(m.fields->>'quantity') ~ '^[0-9]{1,9}([.,][0-9]{1,3})?$'
    then (case m.fields->>'direction' when 'in' then 1 else -1 end)
      * replace(btrim(m.fields->>'quantity'), ',', '.')::numeric * 1000 end), 0)::numeric(40,0)::text
  from public.operation_records a
  left join public.operation_records m on m.organization_id = org and m.kind = 'movement' and not m.archived
    and m.fields->>'article_id' = a.id::text
  where a.organization_id = org and a.id = any(articles) and a.kind = 'article'
    and a.fields->>'category' is distinct from 'vehicles'
  group by a.id
$$;
revoke all on function public.imprelio_stock_millis(uuid, uuid[]) from public, anon;
grant execute on function public.imprelio_stock_millis(uuid, uuid[]) to authenticated;

create function public.imprelio_warehouse_page(org uuid, item_kind text, fleet boolean, archived_view boolean,
  site_filter uuid, vehicle_filter uuid, selected_id uuid, needle text, state_filter text, page_no integer, today date, article_filter uuid default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with linked_vehicle as (
    select id, title, archived from public.operation_records where organization_id = org and id = vehicle_filter
      and kind = 'article' and fields->>'category' = 'vehicles'
  ), linked_article as (
    select id, title from public.operation_records where organization_id = org and id = article_filter and kind = 'article'
      and fields->>'category' is distinct from 'vehicles'
  ), settings as (
    select coalesce(archived_view, (select archived from linked_vehicle), false) as archived
  ), filtered as materialized (
    select r.id, r.updated_at, r.title from public.operation_records r
    where r.organization_id = org and r.kind = item_kind and item_kind in ('article','movement')
      and (not fleet or r.fields->>'category' = 'vehicles')
      and r.archived = (select archived from settings)
      and (site_filter is null or r.site_id = site_filter)
      and (vehicle_filter is null or r.id in (select id from linked_vehicle))
      and (article_filter is null or (r.kind = 'movement' and r.fields->>'article_id' in (select id::text from linked_article)))
      and (state_filter = '' or state_filter = case when r.kind = 'article' and r.fields->>'category' = 'vehicles'
        and r.fields->>'maintenance_from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and pg_input_is_valid(r.fields->>'maintenance_from','date')
        and r.fields->>'maintenance_to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and pg_input_is_valid(r.fields->>'maintenance_to','date')
        and today::text between (r.fields->>'maintenance_from') and (r.fields->>'maintenance_to')
        then 'inactive' else r.status end)
      and (btrim(needle) = '' or strpos(lower(r.title), lower(btrim(needle))) > 0
        or exists (select from jsonb_each_text(r.fields) f where strpos(lower(f.value), lower(btrim(needle))) > 0)
        or exists (select from public.sites s where s.organization_id = org and s.id = r.site_id
          and strpos(lower(s.name), lower(btrim(needle))) > 0))
  ), pages as (
    select count(*) as total, least(greatest(1, page_no), greatest(1, (count(*) + 11) / 12)) as current_page from filtered
  ), visible as materialized (
    select f.id, row_number() over (order by (f.id = selected_id) desc nulls last, f.updated_at desc, f.title collate imprelio_private.operation_title_it, f.id) as ord
    from filtered f order by (f.id = selected_id) desc nulls last, f.updated_at desc, f.title collate imprelio_private.operation_title_it, f.id
    limit 12 offset (select (current_page - 1) * 12 from pages)
  ), cards as (
    select r.id,r.kind,r.title,r.status,r.site_id,r.record_date,r.updated_at,r.archived,r.fields-'notes' as fields,
      '[]'::jsonb as lines,v.ord from visible v join public.operation_records r on r.id = v.id and r.organization_id = org
  ), refs as (
    select r.id,r.kind,r.title,r.status,r.site_id,r.record_date,r.updated_at,r.archived,
      jsonb_strip_nulls(jsonb_build_object('category',r.fields->>'category','unit',r.fields->>'unit')) as fields,
      '[]'::jsonb as lines from public.operation_records r where r.organization_id = org and r.kind = 'article'
      and r.id in (select case when c.fields->>'article_id' ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
        then (c.fields->>'article_id')::uuid end from cards c where c.kind = 'movement')
  ), counts as (
    select count(*) filter (where not r.archived) as active, count(*) filter (where r.archived) as archived
    from public.operation_records r where r.organization_id = org and r.kind = item_kind and item_kind in ('article','movement')
      and (not fleet or r.fields->>'category' = 'vehicles')
  )
  select jsonb_build_object('active',counts.active,'archived',counts.archived,'total',pages.total,'page',pages.current_page,
    'archive',(select archived from settings), 'records',coalesce((select jsonb_agg(to_jsonb(c)-'ord' order by ord) from cards c),'[]'),
    'related',coalesce((select jsonb_agg(to_jsonb(r)) from refs r),'[]'),
    'balances',coalesce((select jsonb_object_agg(article_id,millis) from public.imprelio_stock_millis(org,
      array(select id from visible))),'{}'), 'linkedVehicle',(select to_jsonb(l) from linked_vehicle l),
    'linkedArticle',(select to_jsonb(l) from linked_article l),
    'linkedRecord',exists(select from public.operation_records r where r.organization_id = org and r.id = selected_id
      and r.kind = item_kind and not r.archived),
    'hasArticles',exists(select from public.operation_records r where r.organization_id = org and r.kind = 'article'
      and not r.archived and r.fields->>'category' is distinct from 'vehicles'))
  from counts,pages
$$;
revoke all on function public.imprelio_warehouse_page(uuid,text,boolean,boolean,uuid,uuid,uuid,text,text,integer,date,uuid) from public, anon;
grant execute on function public.imprelio_warehouse_page(uuid,text,boolean,boolean,uuid,uuid,uuid,text,text,integer,date,uuid) to authenticated;
$imprelio_m202611180038$;
  end if;

  if partenza < '202611180039' then
    raise notice 'Applico %', '202611180039_dashboard_calendario.sql';
    execute $imprelio_m202611180039$
-- Eight rows per day cover both widget sizes and day selection. Counts include all events.
create function public.imprelio_dashboard_calendar(org uuid, start_day date, selected uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with ranked as (
    select i.id, i.site_id, i.kind, i.zone, i.due_date, i.time, i.status,
      jsonb_build_object('id',s.id,'name',s.name,'city',s.city) as site,
      row_number() over (partition by i.due_date order by i.time nulls last, i.id) as ord,
      count(*) over (partition by i.due_date) as day_count
    from public.interventions i
    join public.sites s on s.id = i.site_id and s.organization_id = org
    where i.organization_id = org and i.due_date between start_day and start_day + 6
      and (selected is null or i.id = selected)
  ), preview as (select * from ranked where ord <= 8)
  select jsonb_build_object(
    'calendar',coalesce(jsonb_agg(to_jsonb(p)-'ord'-'day_count' order by due_date,ord), '[]'),
    'dayCounts',coalesce(jsonb_object_agg(due_date::text,day_count) filter(where ord=1),'{}'))
  from preview p
$$;
revoke all on function public.imprelio_dashboard_calendar(uuid,date,uuid) from public, anon;
grant execute on function public.imprelio_dashboard_calendar(uuid,date,uuid) to authenticated;


-- Return the preview, visible site labels and complete balances in one authorized statement.
create function public.imprelio_dashboard_operations(org uuid, widget_kind text, selected uuid, row_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with visible as materialized (
    select r.id,r.kind,r.title,r.status,r.site_id,r.record_date,r.archived,r.updated_at,
      coalesce((select jsonb_object_agg(k,v) from jsonb_each(r.fields) f(k,v) where k in
        ('category','code','location','unit','stock_min','plate','serial_number','maintenance_from','maintenance_to',
         'revision','role','qualification','team_type')), '{}') as fields, '[]'::jsonb as lines
    from public.operation_records r
    where r.organization_id = org and not r.archived and (selected is null or r.id = selected)
      and r.kind = any(case widget_kind
        when 'warehouse' then array['article'] when 'fleet' then array['article'] when 'estimates' then array['estimate']
        when 'personnel' then array['employee','worker','crew'] when 'documents' then array['invoice','order','ddt'] else array[]::text[] end)
      and (widget_kind <> 'fleet' or r.fields->>'category' = 'vehicles')
    order by r.updated_at desc,r.title collate imprelio_private.operation_title_it,r.id
    limit greatest(1,least(row_limit,8))
  )
  select jsonb_build_object('records',coalesce((select jsonb_agg(to_jsonb(v) order by v.updated_at desc,
    v.title collate imprelio_private.operation_title_it,v.id) from visible v),'[]'),
    'sites',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'city',s.city,'client_id',s.client_id,'client',''))
      from public.sites s where s.organization_id = org and s.id in (select v.site_id from visible v)),'[]'),
    'balances',case when widget_kind = 'warehouse' then coalesce((select jsonb_object_agg(article_id,millis)
      from public.imprelio_stock_millis(org,array(select v.id from visible v))), '{}') else '{}'::jsonb end)
$$;
revoke all on function public.imprelio_dashboard_operations(uuid,text,uuid,integer) from public, anon;
grant execute on function public.imprelio_dashboard_operations(uuid,text,uuid,integer) to authenticated;
$imprelio_m202611180039$;
  end if;

  if partenza < '202611180040' then
    raise notice 'Applico %', '202611180040_riepilogo_presenze.sql';
    execute $imprelio_m202611180040$
create function public.imprelio_attendance_month_counts(org uuid, date_from date, date_to date)
returns table(work_date date, work integer, absent integer)
language sql stable security invoker set search_path = '' as $$
  select e.work_date, count(*) filter (where e.kind = 'work')::integer,
    count(*) filter (where e.kind <> 'work')::integer
  from public.attendance_entries e
  where e.organization_id = org and e.work_date between date_from and date_to
  group by e.work_date order by e.work_date
$$;
revoke all on function public.imprelio_attendance_month_counts(uuid,date,date) from public, anon;
grant execute on function public.imprelio_attendance_month_counts(uuid,date,date) to authenticated;
$imprelio_m202611180040$;
  end if;

  if partenza < '202611180041' then
    raise notice 'Applico %', '202611180041_report_fatture.sql';
    execute $imprelio_m202611180041$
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
$imprelio_m202611180041$;
  end if;

  if partenza < '202611180042' then
    raise notice 'Applico %', '202611180042_prezzari_offline_incrementali.sql';
    execute $imprelio_m202611180042$
-- A catalogue page keeps its edition, revision and authorization together.
create index regional_catalog_entry_offline_page on imprelio_private.regional_catalog_entries(catalog_id, id);

create function public.imprelio_offline_regional_manifest(org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then raise exception 'Accesso negato' using errcode = '42501'; end if;
  if not imprelio_private.regional_pricing_enabled(org) then return null; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'version',
    md5(c.sha256 || ':' || extract(epoch from c.published_at)::text)) order by c.id), '[]'::jsonb)
    from imprelio_private.published_regional_catalogs c where c.organization_id = org or c.organization_id is null);
end;
$$;

create function public.imprelio_offline_regional_block(org uuid, edition_id uuid, edition_version text, after_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare payload jsonb;
begin
  if not imprelio_private.has_access(org) or not imprelio_private.regional_pricing_enabled(org) or not exists (
    select from imprelio_private.published_regional_catalogs c where c.id = edition_id
      and (c.organization_id = org or c.organization_id is null)
      and md5(c.sha256 || ':' || extract(epoch from c.published_at)::text) = edition_version
  ) then raise exception 'Edizione non disponibile' using errcode = '42501'; end if;

  with candidates as materialized (
    select e.id, jsonb_build_object('id', e.id, 'catalog_id', e.catalog_id, 'title', e.code,
      'code', e.code, 'description', e.description, 'unit', e.unit, 'price_cents', e.price_cents) as item
    from imprelio_private.regional_catalog_entries e
    where e.catalog_id = edition_id and (after_id is null or e.id > after_id) order by e.id limit 801
  ), sized as (
    select id, item, sum(octet_length(item::text) + 1) over(order by id) as bytes,
      row_number() over(order by id) as n from candidates
  ), page as (
    select id, item from sized where n <= 800 and bytes <= 523000
  )
  select jsonb_build_object('rows',coalesce(jsonb_agg(item order by id),'[]'::jsonb),
    'nextCursor', case when (select count(*) from candidates) > count(*)
      then (select id from page order by id desc limit 1) end)
    into payload from page;
  return payload;
end;
$$;

revoke all on function public.imprelio_offline_regional_manifest(uuid),
  public.imprelio_offline_regional_block(uuid,uuid,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_offline_regional_manifest(uuid),
  public.imprelio_offline_regional_block(uuid,uuid,text,uuid) to authenticated;
$imprelio_m202611180042$;
  end if;

  if partenza < '202611180043' then
    raise notice 'Applico %', '202611180043_backup_temporanei.sql';
    execute $imprelio_m202611180043$
-- Blocs are smaller than the Storage per-file limit, including on small projects.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('temporary-backups', 'temporary-backups', false, 4194304, array['application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy backup_chunks_private on storage.objects as restrictive for all to anon, authenticated
  using (bucket_id <> 'temporary-backups') with check (bucket_id <> 'temporary-backups');

-- Keep metadata until the Storage objects have been removed, even after a user or organisation is deleted.
create table public.backup_jobs (
  id uuid primary key,
  organization_id uuid not null,
  user_id uuid not null,
  state text not null default 'running' check (state in ('running','ready','failed','cancelled')),
  file_name text not null,
  processed integer not null default 0 check (processed >= 0),
  total integer not null default 0 check (total >= 0),
  chunks integer not null default 0 check (chunks >= 0),
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  missing integer not null default 0 check (missing >= 0),
  unavailable integer not null default 0 check (unavailable >= 0),
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  created_at timestamptz not null default now()
);
create index backup_jobs_expiry on public.backup_jobs (expires_at);
create unique index backup_jobs_one_running on public.backup_jobs (organization_id,user_id) where state = 'running';
alter table public.backup_jobs enable row level security;
revoke all on public.backup_jobs from public, anon, authenticated;
grant select, insert, update, delete on public.backup_jobs to service_role;
$imprelio_m202611180043$;
  end if;

  if partenza < '202611180044' then
    raise notice 'Applico %', '202611180044_branding_summary.sql';
    execute $imprelio_m202611180044$
-- PostgREST computed field. Existing rows and previous versions of the save RPC keep their format.
create function public.imprelio_has_sidebar_logo(public.organization_branding)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select ($1).sidebar_logo is not null
$$;
revoke all on function public.imprelio_has_sidebar_logo(public.organization_branding) from public, anon;
grant execute on function public.imprelio_has_sidebar_logo(public.organization_branding) to authenticated;
$imprelio_m202611180044$;
  end if;

  if partenza < '202611180045' then
    raise notice 'Applico %', '202611180045_versione_schede_operative.sql';
    execute $imprelio_m202611180045$
create function imprelio_private.advance_operation_version()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  return new;
end;
$$;

revoke all on function imprelio_private.advance_operation_version() from public, anon, authenticated;

create trigger operation_records_version before update on public.operation_records
  for each row execute function imprelio_private.advance_operation_version();

create function public.imprelio_operation_write_checked(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
  previous_version timestamptz;
  result jsonb;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  perform imprelio_private.lock_live_records(org);
  if payload->>'action' in ('save', 'archive', 'restore') and jsonb_typeof(payload->'id') = 'string' then
    target := (payload->>'id')::uuid;
    if imprelio_private.is_trashed(org, 'operation', target) then
      raise exception 'La scheda è nel cestino' using errcode = 'P0002';
    end if;
  end if;
  if payload->>'action' = 'save' then
    if coalesce(jsonb_typeof(payload->'expected_updated_at'), 'null') not in ('null', 'string') then
      raise exception 'Versione della scheda non valida' using errcode = '22023';
    end if;
    select r.updated_at into previous_version from public.operation_records r
      where r.id = target and r.organization_id = org and r.kind = payload->>'kind' for update;
    if previous_version is distinct from (payload->>'expected_updated_at')::timestamptz then
      raise exception 'Versione della scheda cambiata' using errcode = 'PT409';
    end if;
  end if;
  perform imprelio_private.imprelio_operation_write(org, payload);
  select to_jsonb(r) - 'organization_id' into result from public.operation_records r
    where r.id = target and r.organization_id = org and r.kind = payload->>'kind';
  return result;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Dati della scheda non validi' using errcode = '22023';
end;
$$;

create or replace function public.imprelio_operation_write(org uuid, payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.imprelio_operation_write_checked(org, payload);
end;
$$;

revoke all on function public.imprelio_operation_write_checked(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_operation_write_checked(uuid, jsonb) to authenticated;
$imprelio_m202611180045$;
  end if;

  if partenza < '202611180046' then
    raise notice 'Applico %', '202611180046_revisione_resoconto_fatture.sql';
    execute $imprelio_m202611180046$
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
$imprelio_m202611180046$;
  end if;

  if partenza < '202611180047' then
    raise notice 'Applico %', '202611180047_promemoria_agenda_push.sql';
    execute $imprelio_m202611180047$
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
$imprelio_m202611180047$;
  end if;

  if partenza < '202611180048' then
    raise notice 'Applico %', '202611180048_programma_settimanale.sql';
    execute $imprelio_m202611180048$
create table public.programme_equipment_assignments (
  organization_id uuid not null references public.organizations on delete cascade,
  id uuid not null,
  site_id uuid not null,
  assignee_id uuid not null,
  article_id uuid not null,
  work_date date not null check (work_date between date '0001-01-01' and date '9999-12-31'),
  quantity numeric(12,3) not null check (quantity > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, id),
  unique (organization_id, work_date, site_id, assignee_id, article_id),
  foreign key (organization_id, site_id) references public.sites (organization_id, id),
  foreign key (organization_id, assignee_id) references public.operation_records (organization_id, id),
  foreign key (organization_id, article_id) references public.operation_records (organization_id, id)
);

alter table public.programme_equipment_assignments enable row level security;
create policy programme_equipment_read on public.programme_equipment_assignments for select to authenticated using (
  imprelio_private.has_access(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', assignee_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', article_id)
);
revoke all on public.programme_equipment_assignments from public, anon, authenticated;
grant select on public.programme_equipment_assignments to authenticated;

create function public.imprelio_programme_week(org uuid, week_start date, site_filter uuid default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare week_end date;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if week_start is null or week_start < date '0001-01-01' or week_start > date '9999-12-31'
    or extract(isodow from week_start) <> 1 then
    raise exception 'Seleziona un lunedì valido per il programma.' using errcode = '22023';
  end if;
  if site_filter is not null and not exists (
    select from public.sites where organization_id = org and id = site_filter
  ) then
    raise exception 'Cantiere non disponibile.' using errcode = 'P0002';
  end if;
  week_end := least(week_start + 6, date '9999-12-31');

  -- Keep the rest of the same-company week even when a site is selected, so
  -- the client can show allocation conflicts and availability across sites.
  return (
    with staff as materialized (
      select a.id, a.site_id, a.assignee_id, matching.periods, a.updated_at
      from public.site_staff_assignments a
      cross join lateral (
        select jsonb_agg(p.value order by p.ordinality) as periods
        from jsonb_array_elements(a.periods) with ordinality as p(value, ordinality)
        where (p.value->>'start_date')::date <= week_end and (p.value->>'end_date')::date >= week_start
      ) matching
      where a.organization_id = org and matching.periods is not null
    ), equipment as materialized (
      select a.id, a.site_id, a.assignee_id, a.article_id, a.work_date, a.quantity::text as quantity, a.updated_at
      from public.programme_equipment_assignments a
      where a.organization_id = org and a.work_date between week_start and week_end
    ), bookings as materialized (
      select a.id, a.vehicle_id, a.assignee_id, a.site_id, a.periods, a.updated_at
      from public.vehicle_assignments a
      join public.operation_records v on v.organization_id = a.organization_id and v.id = a.vehicle_id
      left join public.operation_records p on p.organization_id = a.organization_id and p.id = a.assignee_id
      left join public.sites s on s.organization_id = a.organization_id and s.id = a.site_id
      where a.organization_id = org and (a.site_id is null or s.id is not null)
        and (a.assignee_id is null or p.id is not null) and exists (
          select from jsonb_array_elements(a.periods) as p(value)
          where (p.value->>'start_date')::date <= week_end and (p.value->>'end_date')::date >= week_start
        )
    ), assignees as (
      select p.id, p.title, p.kind, p.archived,
        case when p.kind <> 'crew' then p.kind when p.fields->>'team_type' = 'internal' then 'internal' else 'external' end as "group",
        coalesce(p.fields->>(case p.kind when 'employee' then 'role' when 'worker' then 'qualification' else 'specialty' end), '') as detail
      from public.operation_records p
      where p.organization_id = org and p.kind in ('employee', 'worker', 'crew')
        and (not p.archived or p.id in (select assignee_id from staff union select assignee_id from equipment
          union select assignee_id from bookings))
    ), article_options as materialized (
      select a.id, a.title, coalesce(a.fields->>'unit', '') as unit,
        (a.fields->>'category' is not distinct from 'equipment' and a.status = 'active' and not a.archived) as available
      from public.operation_records a
      where a.organization_id = org and a.kind = 'article'
        and ((a.fields->>'category' = 'equipment' and a.status = 'active' and not a.archived)
          or a.id in (select article_id from equipment))
    ), articles as (
      select a.id, a.title, a.unit, a.available, coalesce((stock.millis::numeric / 1000)::numeric(40,3)::text, '0') as quantity
      from article_options a
      left join public.imprelio_stock_millis(org, array(select id from article_options)) stock on stock.article_id = a.id
    ), vehicles as (
      select v.id, v.title, v.kind, v.status, v.archived, jsonb_strip_nulls(jsonb_build_object(
        'category', v.fields->>'category', 'plate', v.fields->>'plate', 'serial_number', v.fields->>'serial_number',
        'maintenance_from', v.fields->>'maintenance_from', 'maintenance_to', v.fields->>'maintenance_to'
      )) as fields
      from public.operation_records v
      where v.organization_id = org and v.kind = 'article'
        and ((v.fields->>'category' = 'vehicles' and not v.archived) or v.id in (select vehicle_id from bookings))
    ), sites as (
      select s.id, s.name, s.city, s.status, s.client_id, s.region_code, coalesce(c.name, '') as client
      from public.sites s left join public.clients c on c.organization_id = s.organization_id and c.id = s.client_id
      where s.organization_id = org
    )
    select jsonb_build_object('weekStart', week_start, 'weekEnd', week_end,
      'sites', coalesce((select jsonb_agg(s order by s.name, s.id) from sites s), '[]'::jsonb),
      'assignees', coalesce((select jsonb_agg(a order by a.title, a.id) from assignees a), '[]'::jsonb),
      'staff', coalesce((select jsonb_agg(s order by s.site_id, s.assignee_id) from staff s), '[]'::jsonb),
      'equipment', coalesce((select jsonb_agg(a order by a.work_date, a.id) from equipment a), '[]'::jsonb),
      'articles', coalesce((select jsonb_agg(a order by a.title, a.id) from articles a), '[]'::jsonb),
      'vehicles', coalesce((select jsonb_agg(v order by v.title, v.id) from vehicles v), '[]'::jsonb),
      'vehicleAssignments', coalesce((select jsonb_agg(b order by b.id) from bookings b), '[]'::jsonb))
  );
end;
$$;

create function imprelio_private.programme_version(payload jsonb)
returns timestamptz language plpgsql immutable set search_path = '' as $$
declare token text := payload->>'expected_updated_at';
begin
  if not (payload ? 'expected_updated_at') or (token is not null and (
    jsonb_typeof(payload->'expected_updated_at') <> 'string'
    or token !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt][0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?([Zz]|[+-][0-9]{2}:[0-9]{2})$'
  )) then
    raise exception 'Ricarica il programma prima di salvare.' using errcode = '22023';
  end if;
  return token::timestamptz;
end;
$$;

create function imprelio_private.programme_date(payload jsonb)
returns date language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(payload->'work_date') is distinct from 'string'
    or (payload->>'work_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Seleziona una data valida.' using errcode = '22023';
  end if;
  return (payload->>'work_date')::date;
end;
$$;

create function imprelio_private.programme_check_site(org uuid, site uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
  if not exists (
    select from public.sites where organization_id = org and id = site
  ) or imprelio_private.is_trashed(org, 'site', site) then
    raise exception 'Cantiere non disponibile per questa assegnazione.' using errcode = 'P0002';
  end if;
end;
$$;

create function imprelio_private.programme_check_staff_day(org uuid, site uuid, assignee uuid, chosen_day date)
returns void language plpgsql stable set search_path = '' as $$
begin
  if not exists (
    select from public.site_staff_assignments a
    join public.operation_records p on p.organization_id = a.organization_id and p.id = a.assignee_id
    cross join lateral jsonb_array_elements(a.periods) as slot(value)
    where a.organization_id = org and a.site_id = site and a.assignee_id = assignee
      and not p.archived and p.kind in ('employee', 'worker', 'crew')
      and chosen_day between (slot.value->>'start_date')::date and (slot.value->>'end_date')::date
  ) or imprelio_private.is_trashed(org, 'operation', assignee) then
    raise exception 'La persona o la squadra deve essere in programma nel cantiere per questa data.' using errcode = 'P0002';
  end if;
end;
$$;

create function imprelio_private.programme_staff_write(org uuid, site uuid, assignee uuid, days date[],
  version timestamptz, remove_day boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  previous public.site_staff_assignments%rowtype;
  result_periods jsonb;
  chosen_day date;
  first_day date;
  last_day date;
begin
  perform imprelio_private.programme_check_site(org, site);
  if not exists (
    select from public.operation_records where organization_id = org and id = assignee
      and kind in ('employee', 'worker', 'crew') and not archived
  ) or imprelio_private.is_trashed(org, 'operation', assignee) then
    raise exception 'Persona o squadra non disponibile.' using errcode = 'P0002';
  end if;

  select * into previous from public.site_staff_assignments
    where organization_id = org and site_id = site and assignee_id = assignee;
  result_periods := coalesce(previous.periods, '[]');
  for chosen_day in select d from unnest(days) as chosen(d) order by d
  loop
    if remove_day then
      select coalesce(jsonb_agg(piece.value), '[]') into result_periods
      from jsonb_array_elements(result_periods) p(value)
      cross join lateral (select (p.value->>'start_date')::date as first, (p.value->>'end_date')::date as last) span
      cross join lateral (
        select p.value where chosen_day not between span.first and span.last
        union all select jsonb_build_object('start_date', span.first, 'end_date', chosen_day - 1)
          where chosen_day > span.first and chosen_day <= span.last
        union all select jsonb_build_object('start_date', chosen_day + 1, 'end_date', span.last)
          where chosen_day >= span.first and chosen_day < span.last
      ) piece(value);
    elsif not exists (
      select from jsonb_array_elements(result_periods) p(value)
      where chosen_day between (p.value->>'start_date')::date and (p.value->>'end_date')::date
    ) then
      -- Only coalesce intervals touched by the newly added day.
      select coalesce(min(span.first) filter (where span.last = chosen_day - 1), chosen_day),
        coalesce(max(span.last) filter (where span.first = chosen_day + 1), chosen_day),
        coalesce(jsonb_agg(p.value) filter (where span.last <> chosen_day - 1 and span.first <> chosen_day + 1), '[]')
      into first_day, last_day, result_periods
      from jsonb_array_elements(result_periods) p(value)
      cross join lateral (select (p.value->>'start_date')::date as first, (p.value->>'end_date')::date as last) span;
      result_periods := result_periods || jsonb_build_array(jsonb_build_object('start_date', first_day, 'end_date', last_day));
    end if;
  end loop;
  select coalesce(jsonb_agg(p.value order by p.value->>'start_date'), '[]') into result_periods
  from jsonb_array_elements(result_periods) p(value);
  if result_periods = coalesce(previous.periods, '[]') then
    return to_jsonb(previous);
  end if;
  -- An addition may target an older assignment outside the loaded week.
  -- Null for that additive write still merges with the latest known dates.
  if (remove_day or version is not null) and previous.updated_at is distinct from version then
    raise exception 'Il programma del personale è cambiato. Ricarica e riprova.' using errcode = 'PT409';
  end if;
  if result_periods = '[]'::jsonb then
    return public.imprelio_site_staff_assignment_write(org, jsonb_build_object(
      'action', 'remove', 'id', previous.id, 'site_id', site, 'expected_updated_at', previous.updated_at
    ));
  end if;
  if jsonb_array_length(result_periods) > 50 then
    raise exception 'L’assegnazione risultante supera i 50 periodi consentiti.' using errcode = '22023';
  end if;
  return public.imprelio_site_staff_assignment_write(org, jsonb_build_object(
    'action', 'save', 'id', coalesce(previous.id, gen_random_uuid()), 'site_id', site, 'assignee_id', assignee,
    'periods', result_periods, 'expected_updated_at', previous.updated_at
  ));
end;
$$;

create function public.imprelio_programme_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  site uuid;
  assignee uuid;
  article uuid;
  vehicle uuid;
  chosen_day date;
  version timestamptz;
  amount numeric(12,3);
  existing_equipment public.programme_equipment_assignments%rowtype;
  existing_vehicle public.vehicle_assignments%rowtype;
  entry jsonb;
  entries jsonb;
  staff_group record;
  result jsonb;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 65536
    or coalesce(operation, '') not in ('staff_save', 'staff_remove', 'staff_batch',
      'equipment_save', 'equipment_remove', 'vehicle_save', 'vehicle_remove') then
    raise exception 'Dati del programma non validi.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);

  if operation in ('staff_save', 'staff_remove', 'staff_batch') then
    entries := case when operation = 'staff_batch' then payload->'entries' else jsonb_build_array(payload) end;
    if jsonb_typeof(entries) is distinct from 'array' then
      raise exception 'Seleziona le persone o squadre da inserire.' using errcode = '22023';
    end if;
    if jsonb_array_length(entries) not between 1 and 100 then
      raise exception 'Inserisci da 1 a 100 assegnazioni alla volta.' using errcode = '22023';
    end if;
    for entry in select value from jsonb_array_elements(entries)
    loop
      if jsonb_typeof(entry) is distinct from 'object'
        or entry->>'action' is distinct from (case when operation = 'staff_remove' then 'staff_remove' else 'staff_save' end)
        or jsonb_typeof(entry->'site_id') is distinct from 'string'
        or jsonb_typeof(entry->'assignee_id') is distinct from 'string' then
        raise exception 'Seleziona cantiere, data e persona o squadra.' using errcode = '22023';
      end if;
      perform imprelio_private.programme_date(entry), imprelio_private.programme_version(entry);
    end loop;
    -- Check one version per site/person against their original date coverage.
    for staff_group in
      with validated as (
        select (value->>'site_id')::uuid as site_id, (value->>'assignee_id')::uuid as assignee_id,
          (value->>'work_date')::date as work_date, (value->>'expected_updated_at')::timestamptz as updated_at
        from jsonb_array_elements(entries)
      )
      select site_id, assignee_id, array_agg(distinct work_date) as days,
        min(updated_at) as version, count(distinct updated_at) + (count(updated_at) < count(*))::int as version_count
      from validated group by site_id, assignee_id order by site_id, assignee_id
    loop
      if staff_group.version_count <> 1 then
        raise exception 'Ricarica il programma prima di salvare.' using errcode = 'PT409';
      end if;
      result := imprelio_private.programme_staff_write(
        org, staff_group.site_id, staff_group.assignee_id, staff_group.days, staff_group.version, operation = 'staff_remove');
    end loop;
    return case when operation = 'staff_batch' then null else result end;
  end if;

  if jsonb_typeof(payload->'id') is distinct from 'string' then
    raise exception 'Indica l’assegnazione da aggiornare.' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  version := imprelio_private.programme_version(payload);

  if operation in ('equipment_save', 'equipment_remove') then
    select * into existing_equipment from public.programme_equipment_assignments
      where organization_id = org and id = target;
    if operation = 'equipment_remove' then
      if existing_equipment.id is null then return null; end if;
      if existing_equipment.updated_at is distinct from version then
        raise exception 'L’assegnazione dell’attrezzatura è cambiata. Ricarica e riprova.' using errcode = 'PT409';
      end if;
      delete from public.programme_equipment_assignments where organization_id = org and id = target;
      return null;
    end if;

    chosen_day := imprelio_private.programme_date(payload);
    if jsonb_typeof(payload->'site_id') is distinct from 'string'
      or jsonb_typeof(payload->'assignee_id') is distinct from 'string'
      or jsonb_typeof(payload->'article_id') is distinct from 'string'
      or jsonb_typeof(payload->'quantity') is distinct from 'string'
      or btrim(payload->>'quantity') !~ '^[0-9]{1,9}([.,][0-9]{1,3})?$' then
      raise exception 'Seleziona cantiere, risorsa, attrezzatura e quantità valida.' using errcode = '22023';
    end if;
    site := (payload->>'site_id')::uuid;
    assignee := (payload->>'assignee_id')::uuid;
    article := (payload->>'article_id')::uuid;
    amount := replace(btrim(payload->>'quantity'), ',', '.')::numeric;
    if amount <= 0 then raise exception 'Indica una quantità maggiore di zero.' using errcode = '22023'; end if;

    perform imprelio_private.programme_check_site(org, site);
    perform imprelio_private.programme_check_staff_day(org, site, assignee, chosen_day);
    if not exists (
      select from public.operation_records where organization_id = org and id = article
        and kind = 'article' and fields->>'category' = 'equipment' and status = 'active' and not archived
    ) or imprelio_private.is_trashed(org, 'operation', article) then
      raise exception 'Attrezzatura non disponibile.' using errcode = 'P0002';
    end if;

    if existing_equipment.id is not null and
      (existing_equipment.site_id, existing_equipment.assignee_id, existing_equipment.article_id,
        existing_equipment.work_date, existing_equipment.quantity) = (site, assignee, article, chosen_day, amount) then
      return to_jsonb(existing_equipment) || jsonb_build_object('quantity', existing_equipment.quantity::text);
    end if;
    if existing_equipment.updated_at is distinct from version then
      raise exception 'L’assegnazione dell’attrezzatura è cambiata. Ricarica e riprova.' using errcode = 'PT409';
    end if;
    -- A planned allocation never creates, changes or vetoes a real stock movement.
    insert into public.programme_equipment_assignments as a
      (organization_id, id, site_id, assignee_id, article_id, work_date, quantity)
    values (org, target, site, assignee, article, chosen_day, amount)
    on conflict (organization_id, id) do update set
      site_id = excluded.site_id, assignee_id = excluded.assignee_id, article_id = excluded.article_id,
      work_date = excluded.work_date, quantity = excluded.quantity,
      updated_at = greatest(clock_timestamp(), a.updated_at + interval '1 microsecond')
    returning * into existing_equipment;
    return to_jsonb(existing_equipment) || jsonb_build_object('quantity', existing_equipment.quantity::text);
  end if;

  chosen_day := imprelio_private.programme_date(payload);
  select * into existing_vehicle from public.vehicle_assignments where organization_id = org and id = target;
  if existing_vehicle.id is not null and (existing_vehicle.site_id is null or
    existing_vehicle.periods <> jsonb_build_array(jsonb_build_object('start_date', chosen_day, 'end_date', chosen_day))) then
    raise exception 'Modifica questo periodo dalla sezione Assegnazioni veicoli.' using errcode = 'PT409';
  end if;
  if operation = 'vehicle_remove' then
    if existing_vehicle.id is null then return null; end if;
    return public.imprelio_vehicle_assignment_write_v3(org, jsonb_build_object(
      'action', 'remove', 'id', target, 'expected_updated_at', version
    ));
  end if;
  if jsonb_typeof(payload->'site_id') is distinct from 'string'
    or jsonb_typeof(payload->'vehicle_id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'assignee_id'), 'absent') not in ('null', 'string') then
    raise exception 'Indica un cantiere e un veicolo validi.' using errcode = '22023';
  end if;
  site := (payload->>'site_id')::uuid;
  vehicle := (payload->>'vehicle_id')::uuid;
  assignee := (payload->>'assignee_id')::uuid;
  perform imprelio_private.programme_check_site(org, site);
  if assignee is not null then
    perform imprelio_private.programme_check_staff_day(org, site, assignee, chosen_day);
  end if;
  return public.imprelio_vehicle_assignment_write_v3(org, jsonb_build_object(
    'action', 'save', 'id', target, 'vehicle_id', vehicle, 'site_id', site, 'assignee_id', assignee,
    'expected_updated_at', version, 'periods', jsonb_build_array(jsonb_build_object('start_date', chosen_day, 'end_date', chosen_day))
  ));
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'Identificativi, date o quantità del programma non validi.' using errcode = '22023';
end;
$$;

revoke all on function imprelio_private.programme_version(jsonb), imprelio_private.programme_date(jsonb),
  imprelio_private.programme_check_site(uuid, uuid), imprelio_private.programme_check_staff_day(uuid, uuid, uuid, date),
  imprelio_private.programme_staff_write(uuid, uuid, uuid, date[], timestamptz, boolean) from public, anon, authenticated;
revoke all on function public.imprelio_programme_week(uuid, date, uuid), public.imprelio_programme_write(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_programme_week(uuid, date, uuid), public.imprelio_programme_write(uuid, jsonb) to authenticated;
$imprelio_m202611180048$;
  end if;

  if partenza < '202611180049' then
    raise notice 'Applico %', '202611180049_veicoli_cantiere_utilizzatore.sql';
    execute $imprelio_m202611180049$
-- A vehicle can be assigned to a worksite with an optional operator, or directly to a person or crew.
alter table public.vehicle_assignments
  drop constraint vehicle_assignments_one_destination,
  add constraint vehicle_assignments_destination check (num_nonnulls(assignee_id, site_id) >= 1);

create function imprelio_private.write_vehicle_booking(org uuid, payload jsonb, legacy boolean, allow_combined boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  vehicle uuid;
  assignee uuid;
  site uuid;
  expected_version timestamptz;
  existing public.vehicle_assignments%rowtype;
  periods jsonb := payload->'periods';
  normalized jsonb := '[]';
  requested tsrange[] := '{}';
  booking record;
  previous_end timestamp;
  maintenance daterange;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 16384
    or coalesce(operation, '') not in ('save', 'remove')
    or jsonb_typeof(payload->'id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'expected_updated_at'), 'null') not in ('null','string') then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  expected_version := (payload->>'expected_updated_at')::timestamptz;
  if legacy and jsonb_typeof(periods) = 'array' then
    if exists (select 1 from jsonb_array_elements(periods) as p where p->>'start_time' is not null or p->>'end_time' is not null) then
      raise exception 'Per assegnare un veicolo a ore usa la versione aggiornata' using errcode = '22023';
    end if;
  end if;
  perform imprelio_private.lock_live_records(org);
  select * into existing from public.vehicle_assignments where organization_id = org and id = target;
  if legacy and exists (
    select 1 from jsonb_array_elements(existing.periods) as p where p->>'start_time' is not null
  ) then
    raise exception 'Aggiorna l’applicazione per modificare un’assegnazione a ore' using errcode = 'PT409';
  end if;
  if not allow_combined and existing.site_id is not null and existing.assignee_id is not null then
    raise exception 'Aggiorna l’applicazione per modificare un’assegnazione con cantiere e utilizzatore' using errcode = 'PT409';
  end if;
  if operation = 'remove' then
    if not legacy and existing.id is not null and existing.updated_at is distinct from expected_version then
      raise exception 'L’assegnazione è cambiata. Ricarica i dati e riprova.' using errcode = 'PT409';
    end if;
    delete from public.vehicle_assignments where organization_id = org and id = target;
    return null;
  end if;

  if jsonb_typeof(payload->'vehicle_id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'assignee_id'), 'null') not in ('string', 'null')
    or coalesce(jsonb_typeof(payload->'site_id'), 'null') not in ('string', 'null')
    or jsonb_typeof(periods) is distinct from 'array' then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  if jsonb_array_length(periods) not between 1 and 50 then
    raise exception 'Inserisci da uno a 50 periodi' using errcode = '22023';
  end if;
  vehicle := (payload->>'vehicle_id')::uuid;
  assignee := (payload->>'assignee_id')::uuid;
  site := (payload->>'site_id')::uuid;
  if num_nonnulls(assignee, site) = 0 or (not allow_combined and num_nonnulls(assignee, site) = 2) then
    raise exception 'Seleziona una destinazione per il veicolo' using errcode = '22023';
  end if;
  select imprelio_private.vehicle_maintenance_period(fields) into maintenance from public.operation_records
    where organization_id = org and id = vehicle and kind = 'article' and fields->>'category' = 'vehicles'
      and status = 'active' and not archived;
  if not found or imprelio_private.is_trashed(org, 'operation', vehicle) then
    raise exception 'Veicolo non disponibile' using errcode = 'P0002';
  end if;
  if assignee is not null and (imprelio_private.is_trashed(org, 'operation', assignee) or not exists (
    select 1 from public.operation_records where organization_id = org and id = assignee
      and kind in ('employee','worker','crew') and not archived
  )) then
    raise exception 'Assegnatario non disponibile' using errcode = 'P0002';
  end if;
  if site is not null and (imprelio_private.is_trashed(org, 'site', site) or not exists (
    select 1 from public.sites where organization_id = org and id = site
  )) then
    raise exception 'Cantiere non disponibile' using errcode = 'P0002';
  end if;

  for booking in select p, imprelio_private.vehicle_booking_window(p) as span
    from jsonb_array_elements(periods) as p order by span
  loop
    if lower(booking.span) < previous_end then
      raise exception 'I periodi della stessa assegnazione si sovrappongono' using errcode = '23P01';
    end if;
    previous_end := upper(booking.span);
    requested := array_append(requested, booking.span);
    normalized := normalized || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'start_date', booking.p->>'start_date', 'end_date', booking.p->>'end_date',
      'start_time', booking.p->>'start_time', 'end_time', booking.p->>'end_time'
    )));
  end loop;
  if existing.id is not null and
    (existing.vehicle_id, existing.assignee_id, existing.site_id, existing.periods) is not distinct from
    (vehicle, assignee, site, normalized) then
    return to_jsonb(existing);
  end if;
  if not legacy and existing.updated_at is distinct from expected_version then
    raise exception 'L’assegnazione è cambiata. Ricarica i dati e riprova.' using errcode = 'PT409';
  end if;
  if maintenance is not null and tsrange(lower(maintenance)::timestamp, upper(maintenance)::timestamp, '[)') && any(requested) then
    raise exception 'Il veicolo è in manutenzione in uno dei periodi scelti' using errcode = '23P01';
  end if;
  if exists (
    select 1 from public.vehicle_assignments as a cross join lateral jsonb_array_elements(a.periods) as booked(period)
    where a.organization_id = org and a.vehicle_id = vehicle and a.id <> target
      and imprelio_private.vehicle_booking_window(booked.period) && any(requested)
  ) then
    raise exception 'Il veicolo è già assegnato in uno dei periodi scelti' using errcode = '23P01';
  end if;
  if existing.id is null then
    insert into public.vehicle_assignments (organization_id, id, vehicle_id, assignee_id, site_id, periods)
      values (org, target, vehicle, assignee, site, normalized) returning * into existing;
  else
    update public.vehicle_assignments set vehicle_id = vehicle, assignee_id = assignee, site_id = site,
      periods = normalized, updated_at = greatest(clock_timestamp(), existing.updated_at + interval '1 microsecond')
      where organization_id = org and id = target returning * into existing;
  end if;
  return to_jsonb(existing);
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
end;
$$;
revoke all on function imprelio_private.write_vehicle_booking(uuid, jsonb, boolean, boolean) from public, anon, authenticated;

-- Existing clients use the same validation, while writes to the new combined destination
-- require v3 so an older form cannot discard an operator or a worksite.
create or replace function imprelio_private.write_vehicle_booking(org uuid, payload jsonb, legacy boolean)
returns jsonb language sql set search_path = '' as $$
  select imprelio_private.write_vehicle_booking(org, payload, legacy, false);
$$;

create function public.imprelio_vehicle_assignment_write_v3(org uuid, payload jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select imprelio_private.write_vehicle_booking(org, payload, false, true);
$$;
revoke all on function public.imprelio_vehicle_assignment_write_v3(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_vehicle_assignment_write_v3(uuid, jsonb) to authenticated;
$imprelio_m202611180049$;
  end if;

  if partenza < '202611180050' then
    raise notice 'Applico %', '202611180050_orari_personale_programma.sql';
    execute $imprelio_m202611180050$
-- Un periodo con orari occupa una giornata, quindi un cantiere lungo richiede
-- più periodi del registro storico, che conservava soprattutto intervalli consecutivi.
alter table public.site_staff_assignments
  drop constraint site_staff_assignments_periods_check,
  add constraint site_staff_assignments_periods_check check (
    case when jsonb_typeof(periods) = 'array' then jsonb_array_length(periods) between 1 and 500 else false end
  );

create function imprelio_private.require_site_staff_assignee(org uuid, assignee uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
  if not exists (
    select from public.operation_records where organization_id = org and id = assignee
      and kind in ('crew', 'worker', 'employee') and not archived
  ) or imprelio_private.is_trashed(org, 'operation', assignee) then
    raise exception 'Persona o squadra non disponibile.' using errcode = 'P0002';
  end if;
end;
$$;

create function imprelio_private.write_site_staff_assignment(org uuid, payload jsonb, allow_hours boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  site uuid;
  assignee uuid;
  expected_version timestamptz;
  existing public.site_staff_assignments%rowtype;
  periods jsonb := payload->'periods';
  period jsonb;
  start_day date;
  end_day date;
  previous_end date;
  normalized jsonb := '[]';
  max_periods constant integer := case when allow_hours then 500 else 50 end;
  max_payload constant integer := case when allow_hours then 65536 else 16384 end;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > max_payload
    or coalesce(operation, '') not in ('save', 'remove')
    or jsonb_typeof(payload->'id') is distinct from 'string'
    or jsonb_typeof(payload->'site_id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'expected_updated_at'), 'null') not in ('null', 'string') then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  site := (payload->>'site_id')::uuid;
  expected_version := (payload->>'expected_updated_at')::timestamptz;

  perform imprelio_private.lock_live_records(org);
  perform imprelio_private.programme_check_site(org, site);

  select * into existing from public.site_staff_assignments where organization_id = org and id = target;
  if found and (existing.site_id <> site or not exists (
    select 1 from public.operation_records where organization_id = org and id = existing.assignee_id and not archived
  ) or imprelio_private.is_trashed(org, 'operation', existing.assignee_id)) then
    raise exception 'Assegnazione non disponibile per le modifiche' using errcode = 'P0002';
  end if;
  if not allow_hours and (jsonb_array_length(existing.periods) > max_periods or exists (
    select from jsonb_array_elements(existing.periods) as slot(value) where slot.value->>'start_time' is not null
  )) then
    raise exception 'Aggiorna l’applicazione per modificare questa assegnazione' using errcode = 'PT409';
  end if;

  if operation = 'remove' then
    if existing.id is not null and existing.updated_at is distinct from expected_version then
      raise exception 'L’assegnazione è stata modificata. Ricarica i periodi e riprova.' using errcode = 'PT409';
    end if;
    delete from public.site_staff_assignments where organization_id = org and site_id = site and id = target;
    return null;
  end if;

  if jsonb_typeof(payload->'assignee_id') is distinct from 'string' or jsonb_typeof(periods) is distinct from 'array' then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  if jsonb_array_length(periods) not between 1 and max_periods then
    raise exception 'Inserisci da uno a % periodi', max_periods using errcode = '22023';
  end if;
  assignee := (payload->>'assignee_id')::uuid;
  perform imprelio_private.require_site_staff_assignee(org, assignee);

  for period in select value from jsonb_array_elements(periods) order by value->>'start_date', value->>'end_date'
  loop
    if jsonb_typeof(period) is distinct from 'object'
      or jsonb_typeof(period->'start_date') is distinct from 'string'
      or jsonb_typeof(period->'end_date') is distinct from 'string'
      or (period->>'start_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or (period->>'end_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Inserisci date di inizio e fine valide' using errcode = '22023';
    end if;
    start_day := (period->>'start_date')::date;
    end_day := (period->>'end_date')::date;
    if end_day < start_day then
      raise exception 'La fine del periodo precede l’inizio' using errcode = '22023';
    end if;
    if period->>'start_time' is not null or period->>'end_time' is not null then
      if not allow_hours or start_day <> end_day then
        raise exception 'Inserisci gli orari del personale in una singola giornata' using errcode = '22023';
      end if;
      perform imprelio_private.vehicle_booking_window(period);
    end if;
    if start_day <= previous_end then
      raise exception 'I periodi della stessa assegnazione si sovrappongono' using errcode = '23P01';
    end if;
    previous_end := end_day;
    normalized := normalized || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'start_date', start_day, 'end_date', end_day, 'start_time', period->>'start_time', 'end_time', period->>'end_time')));
  end loop;

  if existing.id is null then
    if expected_version is not null then
      raise exception 'L’assegnazione è stata rimossa. Ricarica i dati del cantiere.' using errcode = 'PT409';
    end if;
    insert into public.site_staff_assignments (organization_id, id, site_id, assignee_id, periods)
      values (org, target, site, assignee, normalized) returning * into existing;
  elsif (existing.assignee_id, existing.periods) is distinct from (assignee, normalized) then
    if existing.updated_at is distinct from expected_version then
      raise exception 'L’assegnazione è stata modificata. Ricarica i periodi e riprova.' using errcode = 'PT409';
    end if;
    update public.site_staff_assignments set assignee_id = assignee, periods = normalized,
      updated_at = greatest(clock_timestamp(), existing.updated_at + interval '1 microsecond')
      where organization_id = org and id = target returning * into existing;
  end if;
  return to_jsonb(existing);
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Identificativi, date o orari dell’assegnazione non validi' using errcode = '22023';
end;
$$;

create or replace function public.imprelio_site_staff_assignment_write(org uuid, payload jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select imprelio_private.write_site_staff_assignment(org, payload, false)
$$;

create function public.imprelio_site_staff_assignment_write_v2(org uuid, payload jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select imprelio_private.write_site_staff_assignment(org, payload, true)
$$;

create function imprelio_private.programme_staff_remove_day(periods jsonb, chosen_day date)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(piece.value order by piece.value->>'start_date'), '[]'::jsonb)
  from jsonb_array_elements(coalesce(periods, '[]')) p(value)
  cross join lateral (select (p.value->>'start_date')::date as first, (p.value->>'end_date')::date as last) span
  cross join lateral (
    select p.value where chosen_day not between span.first and span.last
    union all select jsonb_build_object('start_date', span.first, 'end_date', chosen_day - 1)
      where chosen_day > span.first and chosen_day <= span.last
    union all select jsonb_build_object('start_date', chosen_day + 1, 'end_date', span.last)
      where chosen_day >= span.first and chosen_day < span.last
  ) piece(value)
$$;

create function imprelio_private.programme_staff_put_day(periods jsonb, chosen_day date, new_period jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  with intervals as (
    select p.value, (p.value->>'start_date')::date as first, (p.value->>'end_date')::date as last,
      p.value->>'start_time' is null and new_period->>'start_time' is null as mergeable
    from jsonb_array_elements(coalesce(periods, '[]')) p(value)
  ), pieces as (
    select i.value from intervals i
    where not (i.mergeable and (i.last = chosen_day - 1 or i.first = chosen_day + 1))
    union all
    select new_period || jsonb_build_object(
      'start_date', coalesce(min(i.first) filter (where i.mergeable and i.last = chosen_day - 1), chosen_day),
      'end_date', coalesce(max(i.last) filter (where i.mergeable and i.first = chosen_day + 1), chosen_day))
    from intervals i
  )
  select jsonb_agg(p.value order by p.value->>'start_date') from pieces p
$$;

create function imprelio_private.programme_staff_save_periods(org uuid, site uuid, assignee uuid,
  previous public.site_staff_assignments, periods jsonb)
returns jsonb language plpgsql set search_path = '' as $$
begin
  if periods = coalesce(previous.periods, '[]'::jsonb) then return to_jsonb(previous); end if;
  if jsonb_array_length(periods) > 500 then
    raise exception 'L’assegnazione risultante supera i 500 periodi consentiti.' using errcode = '22023';
  end if;
  if periods = '[]'::jsonb then
    return public.imprelio_site_staff_assignment_write_v2(org, jsonb_build_object(
      'action', 'remove', 'id', previous.id, 'site_id', site, 'expected_updated_at', previous.updated_at));
  end if;
  return public.imprelio_site_staff_assignment_write_v2(org, jsonb_build_object(
    'action', 'save', 'id', coalesce(previous.id, gen_random_uuid()), 'site_id', site, 'assignee_id', assignee,
    'periods', periods, 'expected_updated_at', previous.updated_at));
end;
$$;

create function public.imprelio_programme_staff_write_v2(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  entries jsonb;
  entry jsonb;
  staff_group record;
  version timestamptz;
  previous_site uuid;
  previous_assignee uuid;
  previous_day date;
  previous public.site_staff_assignments%rowtype;
  current_assignment public.site_staff_assignments%rowtype;
  chosen_day date;
  destination_site uuid;
  destination_assignee uuid;
  current_period jsonb;
  new_period jsonb;
  result_periods jsonb;
  in_same_assignment boolean := false;
  result jsonb;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 65536
    or coalesce(operation, '') not in ('staff_save', 'staff_remove', 'staff_batch', 'staff_edit') then
    raise exception 'Dati del programma del personale non validi.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);

  entries := case when operation = 'staff_batch' then payload->'entries' else jsonb_build_array(payload) end;
  if jsonb_typeof(entries) is distinct from 'array' then
    raise exception 'Seleziona le persone o squadre da inserire.' using errcode = '22023';
  end if;
  if jsonb_array_length(entries) not between 1 and 100 then
    raise exception 'Inserisci da 1 a 100 assegnazioni alla volta.' using errcode = '22023';
  end if;
  for entry in select value from jsonb_array_elements(entries)
  loop
    if jsonb_typeof(entry) is distinct from 'object'
      or entry->>'action' is distinct from (case when operation = 'staff_batch' then 'staff_save' else operation end)
      or jsonb_typeof(entry->'site_id') is distinct from 'string'
      or jsonb_typeof(entry->'assignee_id') is distinct from 'string' then
      raise exception 'Seleziona cantiere, data e persona o squadra.' using errcode = '22023';
    end if;
    chosen_day := imprelio_private.programme_date(entry);
    perform imprelio_private.programme_version(entry);
    if operation <> 'staff_remove' then
      perform imprelio_private.vehicle_booking_window(
        jsonb_build_object('start_date', chosen_day, 'end_date', chosen_day,
          'start_time', entry->'start_time', 'end_time', entry->'end_time'));
    end if;
  end loop;

  if operation = 'staff_edit' then
    if jsonb_typeof(payload->'previous_site_id') is distinct from 'string'
      or jsonb_typeof(payload->'previous_assignee_id') is distinct from 'string' then
      raise exception 'Indica l’assegnazione da modificare.' using errcode = '22023';
    end if;
    previous_site := (payload->>'previous_site_id')::uuid;
    previous_assignee := (payload->>'previous_assignee_id')::uuid;
    previous_day := imprelio_private.programme_date(jsonb_build_object('work_date', payload->'previous_work_date'));
    perform imprelio_private.programme_check_site(org, previous_site);
    perform imprelio_private.require_site_staff_assignee(org, previous_assignee);
    destination_site := (payload->>'site_id')::uuid;
    destination_assignee := (payload->>'assignee_id')::uuid;
    in_same_assignment := (previous_site, previous_assignee) = (destination_site, destination_assignee);
    select * into previous from public.site_staff_assignments
      where organization_id = org and site_id = previous_site and assignee_id = previous_assignee;
    select p.value into current_period from jsonb_array_elements(previous.periods) p(value)
      where previous_day between (p.value->>'start_date')::date and (p.value->>'end_date')::date;
    if current_period is null then
      raise exception 'L’assegnazione originale è cambiata. Ricarica il programma.' using errcode = 'PT409';
    end if;
    if in_same_assignment and previous_day = chosen_day
      and (current_period->>'start_time', current_period->>'end_time')
        is not distinct from (payload->>'start_time', payload->>'end_time') then
      return to_jsonb(previous);
    end if;
    if previous.updated_at is distinct from imprelio_private.programme_version(payload) then
      raise exception 'L’assegnazione originale è cambiata. Ricarica il programma.' using errcode = 'PT409';
    end if;
    result_periods := imprelio_private.programme_staff_remove_day(previous.periods, previous_day);
    if not in_same_assignment then
      perform imprelio_private.programme_staff_save_periods(org, previous_site, previous_assignee, previous, result_periods);
    end if;
  end if;

  for staff_group in
    select (e.value->>'site_id')::uuid as site_id, (e.value->>'assignee_id')::uuid as assignee_id,
      min((e.value->>'expected_updated_at')::timestamptz) as version,
      count(distinct coalesce(e.value->>'expected_updated_at', '')) as version_count,
      jsonb_agg(e.value order by e.value->>'work_date') as requests
    from jsonb_array_elements(entries) e(value)
    group by 1, 2 order by 1, 2
  loop
    if staff_group.version_count <> 1 then
      raise exception 'Ricarica il programma prima di salvare.' using errcode = 'PT409';
    end if;
    destination_site := staff_group.site_id;
    destination_assignee := staff_group.assignee_id;
    perform imprelio_private.programme_check_site(org, destination_site);
    perform imprelio_private.require_site_staff_assignee(org, destination_assignee);
    select * into current_assignment from public.site_staff_assignments
      where organization_id = org and site_id = destination_site and assignee_id = destination_assignee;
    if not in_same_assignment then result_periods := coalesce(current_assignment.periods, '[]'); end if;
    version := staff_group.version;

    for entry in select value from jsonb_array_elements(staff_group.requests)
    loop
      chosen_day := imprelio_private.programme_date(entry);
      select p.value into current_period from jsonb_array_elements(result_periods) p(value)
        where chosen_day between (p.value->>'start_date')::date and (p.value->>'end_date')::date;
      if operation = 'staff_remove' then
        result_periods := imprelio_private.programme_staff_remove_day(result_periods, chosen_day);
      elsif current_period is null then
        new_period := jsonb_strip_nulls(jsonb_build_object('start_date', chosen_day, 'end_date', chosen_day,
          'start_time', entry->'start_time', 'end_time', entry->'end_time'));
        result_periods := imprelio_private.programme_staff_put_day(result_periods, chosen_day, new_period);
      elsif operation = 'staff_edit' or (entry->>'start_time' is not null and
        (current_period->>'start_time', current_period->>'end_time') is distinct from (entry->>'start_time', entry->>'end_time')) then
        raise exception 'La risorsa è già in programma nel cantiere per quella data.' using errcode = '23505';
      end if;
    end loop;
    if operation <> 'staff_edit' and result_periods <> coalesce(current_assignment.periods, '[]')
      and (operation = 'staff_remove' or version is not null) and current_assignment.updated_at is distinct from version then
      raise exception 'Il programma del personale è cambiato. Ricarica e riprova.' using errcode = 'PT409';
    end if;
    result := imprelio_private.programme_staff_save_periods(org, destination_site, destination_assignee, current_assignment, result_periods);
  end loop;
  return case when operation = 'staff_batch' then null else result end;
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Identificativi, date o orari del personale non validi.' using errcode = '22023';
end;
$$;

revoke all on function imprelio_private.require_site_staff_assignee(uuid, uuid),
  imprelio_private.write_site_staff_assignment(uuid, jsonb, boolean),
  imprelio_private.programme_staff_remove_day(jsonb, date),
  imprelio_private.programme_staff_put_day(jsonb, date, jsonb),
  imprelio_private.programme_staff_save_periods(uuid, uuid, uuid, public.site_staff_assignments, jsonb)
  from public, anon, authenticated;
revoke all on function public.imprelio_site_staff_assignment_write_v2(uuid, jsonb),
  public.imprelio_programme_staff_write_v2(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_site_staff_assignment_write_v2(uuid, jsonb),
  public.imprelio_programme_staff_write_v2(uuid, jsonb) to authenticated;
$imprelio_m202611180050$;
  end if;

  if partenza < '202611180051' then
    raise notice 'Applico %', '202611180051_orari_attrezzature_veicoli.sql';
    execute $imprelio_m202611180051$
alter table public.programme_equipment_assignments
  add column start_time time without time zone,
  add column end_time time without time zone,
  add constraint programme_equipment_hours check (
    (start_time is null and end_time is null) or
    (start_time is not null and end_time is not null and start_time < end_time
      and end_time < time '24:00' and extract(second from start_time) = 0 and extract(second from end_time) = 0)
  );

alter table public.vehicle_assignments add column booked_by text;

create function imprelio_private.record_vehicle_booker()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Keep the original display name, including when a colleague edits this booking.
  select coalesce(nullif(btrim(m.profile_alias), ''), left(split_part(m.email, '@', 1), 80))
    into new.booked_by
  from public.organization_members m
  where m.organization_id = new.organization_id and m.user_id = auth.uid() and m.active;
  return new;
end;
$$;

create trigger record_vehicle_booker before insert on public.vehicle_assignments
  for each row execute function imprelio_private.record_vehicle_booker();

revoke all on function imprelio_private.record_vehicle_booker() from public, anon, authenticated;

create function public.imprelio_programme_week_v2(org uuid, week_start date, site_filter uuid default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  programme jsonb;
  equipment jsonb;
  vehicles jsonb;
begin
  programme := public.imprelio_programme_week(org, week_start, site_filter);

  select coalesce(jsonb_agg(item.value || jsonb_build_object(
    'start_time', to_char(a.start_time, 'HH24:MI'), 'end_time', to_char(a.end_time, 'HH24:MI')
  ) order by item.ordinality), '[]'::jsonb) into equipment
  from jsonb_array_elements(programme->'equipment') with ordinality as item(value, ordinality)
  join public.programme_equipment_assignments a on a.organization_id = org and a.id = (item.value->>'id')::uuid;

  select coalesce(jsonb_agg(item.value || jsonb_build_object('booked_by', a.booked_by)
    order by item.ordinality), '[]'::jsonb) into vehicles
  from jsonb_array_elements(programme->'vehicleAssignments') with ordinality as item(value, ordinality)
  join public.vehicle_assignments a on a.organization_id = org and a.id = (item.value->>'id')::uuid;

  return programme || jsonb_build_object('equipment', equipment, 'vehicleAssignments', vehicles);
end;
$$;

-- Save the daily writer as a shared routine for the paths whose base data is unchanged.
alter function public.imprelio_programme_write(uuid, jsonb) set schema imprelio_private;
alter function imprelio_private.imprelio_programme_write(uuid, jsonb) rename to programme_write_daily;
revoke all on function imprelio_private.programme_write_daily(uuid, jsonb) from public, anon, authenticated;

create function public.imprelio_programme_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if payload->>'action' in ('equipment_save', 'equipment_remove') and jsonb_typeof(payload->'id') = 'string' then
    perform imprelio_private.lock_live_records(org);
    if exists (
      select from public.programme_equipment_assignments
      where organization_id = org and id = (payload->>'id')::uuid and start_time is not null
    ) then
      raise exception 'Aggiorna Imprelio per modificare l’assegnazione oraria dell’attrezzatura.' using errcode = 'PT409';
    end if;
  end if;
  return imprelio_private.programme_write_daily(org, payload);
exception
  when invalid_text_representation then
    raise exception 'Identificativi del programma non validi.' using errcode = '22023';
end;
$$;

create function imprelio_private.programme_asset_period(payload jsonb, chosen_day date)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  first text := payload->>'start_time';
  last text := payload->>'end_time';
  period jsonb;
begin
  if num_nonnulls(first, last) = 1 or (first is not null and first >= last) then
    raise exception 'Indica l’inizio e la fine della fascia oraria nella stessa giornata.' using errcode = '22023';
  end if;
  period := jsonb_strip_nulls(jsonb_build_object(
    'start_date', chosen_day, 'end_date', chosen_day, 'start_time', first, 'end_time', last));
  perform imprelio_private.vehicle_booking_window(period);
  return period;
end;
$$;

create function imprelio_private.programme_equipment_write_v2(org uuid, payload jsonb, target uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  booked public.programme_equipment_assignments%rowtype;
  period jsonb;
  starts time;
  finishes time;
  saved jsonb;
begin
  if payload->>'action' = 'equipment_remove' then
    return imprelio_private.programme_write_daily(org, payload);
  end if;
  period := imprelio_private.programme_asset_period(payload, imprelio_private.programme_date(payload));
  starts := (period->>'start_time')::time;
  finishes := (period->>'end_time')::time;
  select * into booked from public.programme_equipment_assignments where organization_id = org and id = target;
  if booked.id is not null and
    (booked.start_time, booked.end_time) is distinct from (starts, finishes)
    and booked.updated_at is distinct from imprelio_private.programme_version(payload) then
    raise exception 'L’assegnazione dell’attrezzatura è cambiata. Ricarica e riprova.' using errcode = 'PT409';
  end if;

  saved := imprelio_private.programme_write_daily(org, payload - 'start_time' - 'end_time');
  if (booked.start_time, booked.end_time) is distinct from (starts, finishes) then
    update public.programme_equipment_assignments a
      set start_time = starts, end_time = finishes,
          updated_at = greatest(clock_timestamp(), a.updated_at + interval '1 microsecond')
      where a.organization_id = org and a.id = target returning * into booked;
    saved := to_jsonb(booked) || jsonb_build_object('quantity', booked.quantity::text);
  end if;
  return saved || jsonb_build_object('start_time', to_char(starts, 'HH24:MI'), 'end_time', to_char(finishes, 'HH24:MI'));
end;
$$;

create function imprelio_private.programme_vehicle_conflict(org uuid, vehicle uuid, target uuid, requested jsonb)
returns text language sql stable set search_path = '' as $$
  select format('Veicolo già prenotato. %s', concat_ws(' · ',
    case when a.assignee_id is not null then 'Assegnato a ' || coalesce(person.title, 'risorsa non disponibile') end,
    case when a.site_id is not null then 'Cantiere ' || coalesce(s.name, 'non disponibile') end,
    case when a.booked_by is not null then 'Prenotato da ' || a.booked_by end,
    case when slot.period->>'start_time' is null then
      case when span.start_day = span.end_day then span.start_day || ' (giornata intera)'
        else span.start_day || '–' || span.end_day end
      when span.start_day = span.end_day then span.start_day || ' ' || (slot.period->>'start_time') || '–' || (slot.period->>'end_time')
      else span.start_day || ' ' || (slot.period->>'start_time') || '–' || span.end_day || ' ' || (slot.period->>'end_time') end
  ))
  from public.vehicle_assignments a
  cross join lateral jsonb_array_elements(a.periods) as slot(period)
  cross join lateral (select to_char((slot.period->>'start_date')::date, 'DD/MM/YYYY') as start_day,
    to_char((slot.period->>'end_date')::date, 'DD/MM/YYYY') as end_day) span
  left join public.operation_records person on person.organization_id = org and person.id = a.assignee_id
    and not imprelio_private.is_trashed(org, 'operation', person.id)
  left join public.sites s on s.organization_id = org and s.id = a.site_id
    and not imprelio_private.is_trashed(org, 'site', s.id)
  where a.organization_id = org and a.vehicle_id = vehicle and a.id <> target
    and imprelio_private.vehicle_booking_window(slot.period) && imprelio_private.vehicle_booking_window(requested)
  order by imprelio_private.vehicle_booking_window(slot.period) asc, a.id
  limit 1
$$;

create function imprelio_private.programme_vehicle_write_v2(org uuid, payload jsonb, target uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  version timestamptz := imprelio_private.programme_version(payload);
  chosen_day date := imprelio_private.programme_date(payload);
  previous_day date := chosen_day;
  booked public.vehicle_assignments%rowtype;
  previous_period jsonb;
  period jsonb;
  roster uuid[];
  site uuid;
  vehicle uuid;
  assignee uuid;
  add_staff boolean := false;
  conflict text;
begin
  if payload ? 'previous_work_date' then
    previous_day := imprelio_private.programme_date(jsonb_build_object('work_date', payload->'previous_work_date'));
  end if;
  select * into booked from public.vehicle_assignments where organization_id = org and id = target;
  previous_period := booked.periods->0;

  if payload->>'action' = 'vehicle_save' then
    if jsonb_typeof(payload->'site_id') is distinct from 'string'
      or jsonb_typeof(payload->'vehicle_id') is distinct from 'string'
      or coalesce(jsonb_typeof(payload->'assignee_id'), 'null') not in ('string', 'null')
      or coalesce(jsonb_typeof(payload->'add_staff'), 'boolean') <> 'boolean' then
      raise exception 'Indica cantiere, veicolo e destinatario validi.' using errcode = '22023';
    end if;
    site := (payload->>'site_id')::uuid;
    vehicle := (payload->>'vehicle_id')::uuid;
    assignee := (payload->>'assignee_id')::uuid;
    add_staff := coalesce((payload->>'add_staff')::boolean, false);
    period := imprelio_private.programme_asset_period(payload, chosen_day);
    if booked.id is not null and assignee is not null and (booked.vehicle_id, booked.site_id, booked.assignee_id, booked.periods)
      is not distinct from (vehicle, site, assignee, jsonb_build_array(period)) then
      return to_jsonb(booked);
    end if;
  end if;

  if booked.id is not null and (booked.site_id is null or jsonb_array_length(booked.periods) <> 1
    or (previous_period->>'start_date')::date <> previous_day or (previous_period->>'end_date')::date <> previous_day) then
    raise exception 'Modifica questo periodo dalla sezione Assegnazioni veicoli.' using errcode = 'PT409';
  end if;
  if payload->>'action' = 'vehicle_remove' then
    return public.imprelio_vehicle_assignment_write_v3(org,
      jsonb_build_object('action', 'remove', 'id', target, 'expected_updated_at', version));
  end if;
  perform imprelio_private.programme_check_site(org, site);
  select coalesce(array_agg(a.assignee_id), '{}'::uuid[]) into roster
  from public.site_staff_assignments a
  join public.operation_records p on p.organization_id = org and p.id = a.assignee_id
  where a.organization_id = org and a.site_id = site
    and p.kind in ('employee','worker','crew') and not p.archived
    and not imprelio_private.is_trashed(org, 'operation', p.id)
    and exists (
      select from jsonb_array_elements(a.periods) as slot(value)
      where chosen_day between (slot.value->>'start_date')::date and (slot.value->>'end_date')::date
    );
  if assignee is null and cardinality(roster) = 1 then
    assignee := roster[1];
  end if;
  if assignee is null then
    raise exception 'Seleziona la persona o la squadra che userà il veicolo.' using errcode = 'P0002';
  end if;
  if booked.id is not null and (booked.vehicle_id, booked.site_id, booked.assignee_id, booked.periods)
    is not distinct from (vehicle, site, assignee, jsonb_build_array(period)) then
    return to_jsonb(booked);
  end if;
  if booked.updated_at is distinct from version then
    raise exception 'L’assegnazione è cambiata. Ricarica i dati e riprova.' using errcode = 'PT409';
  end if;
  if cardinality(roster) = 0 and add_staff then
    perform public.imprelio_programme_staff_write_v2(org, jsonb_build_object(
      'action', 'staff_save', 'site_id', site, 'assignee_id', assignee, 'work_date', chosen_day, 'expected_updated_at', null
    ) || (period - 'start_date' - 'end_date'));
  elsif not assignee = any(roster) then
    raise exception 'Seleziona una persona o una squadra prevista nel cantiere per questa data.' using errcode = 'P0002';
  end if;

  begin
    return public.imprelio_vehicle_assignment_write_v3(org, jsonb_build_object(
      'action', 'save', 'id', target, 'vehicle_id', vehicle, 'site_id', site, 'assignee_id', assignee,
      'expected_updated_at', version, 'periods', jsonb_build_array(period)));
  exception when exclusion_violation then
    if sqlerrm ilike '%manutenzione%' then raise; end if;
    conflict := imprelio_private.programme_vehicle_conflict(org, vehicle, target, period);
    if conflict is null then raise; end if;
    raise exception '%', conflict using errcode = '23P01';
  end;
end;
$$;

create function public.imprelio_programme_write_v2(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 65536
    or coalesce(operation, '') not in ('staff_save', 'staff_remove', 'staff_batch', 'staff_edit',
      'equipment_save', 'equipment_remove', 'vehicle_save', 'vehicle_remove') then
    raise exception 'Dati del programma non validi.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  if operation in ('staff_save', 'staff_remove', 'staff_batch', 'staff_edit') then
    return public.imprelio_programme_staff_write_v2(org, payload);
  end if;
  if jsonb_typeof(payload->'id') is distinct from 'string' then
    raise exception 'Indica l’assegnazione da aggiornare.' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  if operation in ('equipment_save', 'equipment_remove') then
    return imprelio_private.programme_equipment_write_v2(org, payload, target);
  end if;
  return imprelio_private.programme_vehicle_write_v2(org, payload, target);
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'Identificativi, date, orari o quantità del programma non validi.' using errcode = '22023';
end;
$$;

revoke all on function imprelio_private.programme_asset_period(jsonb, date),
  imprelio_private.programme_equipment_write_v2(uuid, jsonb, uuid),
  imprelio_private.programme_vehicle_conflict(uuid, uuid, uuid, jsonb),
  imprelio_private.programme_vehicle_write_v2(uuid, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.imprelio_programme_week_v2(uuid, date, uuid),
  public.imprelio_programme_write(uuid, jsonb), public.imprelio_programme_write_v2(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_programme_week_v2(uuid, date, uuid),
  public.imprelio_programme_write(uuid, jsonb), public.imprelio_programme_write_v2(uuid, jsonb) to authenticated;
$imprelio_m202611180051$;
  end if;

  if partenza < '202611180052' then
    raise notice 'Applico %', '202611180052_registro_ponteggi.sql';
    execute $imprelio_m202611180052$
create table public.site_scaffold_records (
  id uuid not null,
  organization_id uuid not null,
  site_id uuid not null,
  label text not null check (length(btrim(label)) between 1 and 160),
  area_hundredths integer not null check (area_hundredths between 1 and 100000000),
  planned_mount_on date,
  mounted_on date,
  dismantled_on date,
  rental_start_on date,
  rental_end_on date,
  monthly_rate_cents integer check (monthly_rate_cents between 0 and 1000000),
  notes text not null default '' check (length(notes) <= 2000),
  extensions jsonb not null default '[]'::jsonb,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, id),
  foreign key (organization_id, site_id) references public.sites (organization_id, id) on delete cascade,
  constraint scaffold_dismantling_dates check (
    dismantled_on is null or (mounted_on is not null and dismantled_on >= mounted_on)
  ),
  constraint scaffold_rental_dates check (
    (rental_start_on is null and rental_end_on is null and monthly_rate_cents is null)
    or (rental_start_on is not null and rental_end_on is not null and rental_end_on >= rental_start_on)
  ),
  constraint scaffold_extensions_history check (jsonb_typeof(extensions) = 'array' and jsonb_array_length(extensions) <= 100)
);

create index scaffold_records_site on public.site_scaffold_records (organization_id, site_id, id);

alter table public.site_scaffold_records enable row level security;
create policy scaffold_records_read on public.site_scaffold_records for select to authenticated using (
  imprelio_private.has_access(organization_id) and not imprelio_private.is_trashed(organization_id, 'site', site_id)
);
revoke all on public.site_scaffold_records from public, anon, authenticated;
grant select on public.site_scaffold_records to authenticated;

create function public.imprelio_scaffold_write(org uuid, site uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  version timestamptz;
  changed_at timestamptz;
  today date;
  existing public.site_scaffold_records%rowtype;
  draft public.site_scaffold_records%rowtype;
  new_end date;
  extension_note text;
  unchanged boolean;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 16000
    or coalesce(operation, '') not in ('save', 'extend', 'remove', 'restore')
    or jsonb_typeof(payload->'id') is distinct from 'string' or not (payload ? 'expected_updated_at')
    or jsonb_typeof(payload->'expected_updated_at') not in ('null', 'string') then
    raise exception 'Dati del registro non validi.' using errcode = '22023';
  end if;
  if payload->>'expected_updated_at' is not null and payload->>'expected_updated_at'
    !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt][0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?([Zz]|[+-][0-9]{2}:[0-9]{2})$' then
    raise exception 'Versione della registrazione non valida.' using errcode = '22023';
  end if;
  if exists (
    select from jsonb_each(payload) item(key, value)
    where item.key in ('planned_mount_on', 'mounted_on', 'dismantled_on', 'rental_start_on', 'rental_end_on', 'end_on')
      and item.value <> 'null'::jsonb
      and (jsonb_typeof(item.value) <> 'string' or (item.value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
  ) then
    raise exception 'Controlla le date della registrazione.' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  version := (payload->>'expected_updated_at')::timestamptz;

  perform imprelio_private.lock_live_records(org);
  if not exists (select from public.sites s where s.organization_id = org and s.id = site)
    or imprelio_private.is_trashed(org, 'site', site) then
    raise exception 'Cantiere non disponibile.' using errcode = 'P0002';
  end if;
  select * into existing from public.site_scaffold_records r where r.organization_id = org and r.id = target;
  if (existing.id is not null and existing.site_id <> site) or (existing.id is null and operation <> 'save') then
    raise exception 'Registrazione non disponibile in questo cantiere.' using errcode = 'P0002';
  end if;
  changed_at := greatest(clock_timestamp(), existing.updated_at + interval '1 microsecond');
  today := (clock_timestamp() at time zone 'Europe/Rome')::date;

  if operation = 'save' then
    if existing.removed_at is not null then
      raise exception 'Ripristina questa registrazione prima di modificarla.' using errcode = 'P0002';
    end if;
    if jsonb_typeof(payload->'label') is distinct from 'string'
      or jsonb_typeof(payload->'area_hundredths') is distinct from 'number'
      or (payload->>'area_hundredths') !~ '^[0-9]{1,9}$'
      or coalesce(jsonb_typeof(payload->'notes'), 'null') not in ('null', 'string')
      or coalesce(jsonb_typeof(payload->'monthly_rate_cents'), 'null') not in ('null', 'number')
      or (payload->>'monthly_rate_cents') !~ '^[0-9]{1,7}$' then
      raise exception 'Indica una zona, una superficie e una tariffa valide.' using errcode = '22023';
    end if;
    draft.label := btrim(payload->>'label', E' \t\n\r\f');
    draft.area_hundredths := (payload->>'area_hundredths')::integer;
    draft.planned_mount_on := (payload->>'planned_mount_on')::date;
    draft.mounted_on := (payload->>'mounted_on')::date;
    draft.dismantled_on := (payload->>'dismantled_on')::date;
    draft.rental_start_on := (payload->>'rental_start_on')::date;
    draft.rental_end_on := (payload->>'rental_end_on')::date;
    draft.monthly_rate_cents := (payload->>'monthly_rate_cents')::integer;
    draft.notes := btrim(coalesce(payload->>'notes', ''), E' \t\n\r\f');

    if length(draft.label) not between 1 and 160 or draft.area_hundredths not between 1 and 100000000
      or draft.monthly_rate_cents not between 0 and 1000000 or length(draft.notes) > 2000 then
      raise exception 'Controlla zona, superficie, tariffa e note.' using errcode = '22023';
    end if;
    if draft.mounted_on > today or draft.dismantled_on > today then
      raise exception 'Le date effettive non possono essere future.' using errcode = '22023';
    end if;
    if draft.dismantled_on is not null and (draft.mounted_on is null or draft.dismantled_on < draft.mounted_on) then
      raise exception 'Lo smontaggio richiede una data di montaggio effettivo uguale o precedente.' using errcode = '22023';
    end if;
    if (draft.rental_start_on is null) <> (draft.rental_end_on is null) or draft.rental_end_on < draft.rental_start_on
      or (draft.rental_start_on is null and draft.monthly_rate_cents is not null) then
      raise exception 'Indica inizio e fine noleggio in ordine. La tariffa richiede un periodo di noleggio.' using errcode = '22023';
    end if;
    unchanged := (existing.label, existing.area_hundredths, existing.planned_mount_on, existing.mounted_on,
      existing.dismantled_on, existing.rental_start_on, existing.rental_end_on, existing.monthly_rate_cents, existing.notes)
      is not distinct from (draft.label, draft.area_hundredths, draft.planned_mount_on, draft.mounted_on,
      draft.dismantled_on, draft.rental_start_on, draft.rental_end_on, draft.monthly_rate_cents, draft.notes);
    if unchanged and (version is null or version = existing.updated_at) then
      return to_jsonb(existing);
    end if;
    if existing.updated_at is distinct from version then
      raise exception 'La registrazione è cambiata. Aggiorna il registro e riprova.' using errcode = 'PT409';
    end if;
    if jsonb_array_length(existing.extensions) > 0 and (draft.rental_start_on, draft.rental_end_on)
      is distinct from (existing.rental_start_on, existing.rental_end_on) then
      raise exception 'Le date di un noleggio con proroghe si aggiornano dal suo storico.' using errcode = '22023';
    end if;

    if existing.id is null then
      insert into public.site_scaffold_records (organization_id, site_id, id, label, area_hundredths, planned_mount_on,
        mounted_on, dismantled_on, rental_start_on, rental_end_on, monthly_rate_cents, notes, created_at, updated_at)
      values (org, site, target, draft.label, draft.area_hundredths, draft.planned_mount_on,
        draft.mounted_on, draft.dismantled_on, draft.rental_start_on, draft.rental_end_on, draft.monthly_rate_cents, draft.notes,
        changed_at, changed_at) returning * into existing;
    else
      update public.site_scaffold_records r set label = draft.label, area_hundredths = draft.area_hundredths,
        planned_mount_on = draft.planned_mount_on, mounted_on = draft.mounted_on, dismantled_on = draft.dismantled_on,
        rental_start_on = draft.rental_start_on, rental_end_on = draft.rental_end_on,
        monthly_rate_cents = draft.monthly_rate_cents, notes = draft.notes, updated_at = changed_at
      where r.organization_id = org and r.id = target returning * into existing;
    end if;
    return to_jsonb(existing);
  end if;

  if existing.updated_at is distinct from version then
    raise exception 'La registrazione è cambiata. Aggiorna il registro e riprova.' using errcode = 'PT409';
  end if;
  if operation = 'extend' then
    new_end := (payload->>'end_on')::date;
    extension_note := btrim(coalesce(payload->>'note', ''), E' \t\n\r\f');
    if existing.removed_at is not null or existing.dismantled_on is not null or existing.rental_end_on is null then
      raise exception 'Il noleggio non è disponibile per una proroga.' using errcode = 'P0002';
    end if;
    if jsonb_array_length(existing.extensions) >= 100 then
      raise exception 'Hai raggiunto il limite di proroghe per questa registrazione.' using errcode = '22023';
    end if;
    if new_end is null or new_end <= existing.rental_end_on or length(extension_note) > 500
      or coalesce(jsonb_typeof(payload->'note'), 'null') not in ('null', 'string') then
      raise exception 'Indica una scadenza successiva a quella attuale e controlla la nota della proroga.' using errcode = '22023';
    end if;
    update public.site_scaffold_records r set rental_end_on = new_end, updated_at = changed_at,
      extensions = existing.extensions || jsonb_build_array(jsonb_build_object(
        'previous_end_on', existing.rental_end_on, 'end_on', new_end, 'note', extension_note, 'extended_at', changed_at
      ))
    where r.organization_id = org and r.id = target returning * into existing;
  elsif (existing.removed_at is null) = (operation = 'remove') then
    update public.site_scaffold_records r
    set removed_at = case when operation = 'remove' then changed_at else null end, updated_at = changed_at
    where r.organization_id = org and r.id = target returning * into existing;
  end if;
  return to_jsonb(existing);
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'Identificativi, date o importi del registro non validi.' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_scaffold_write(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_scaffold_write(uuid, uuid, jsonb) to authenticated;
$imprelio_m202611180052$;
  end if;

  if partenza < '202611180053' then
    raise notice 'Applico %', '202611180053_fasce_multiple_programma.sql';
    execute $imprelio_m202611180053$
alter table public.programme_equipment_assignments add column time_slots jsonb;
alter table public.programme_equipment_assignments add constraint programme_equipment_time_slots check (
  time_slots is null or (jsonb_typeof(time_slots) = 'array' and jsonb_array_length(time_slots) between 1 and 50)
);

create function imprelio_private.programme_day_periods(payload jsonb, chosen_day date)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  slots jsonb := payload->'time_slots';
  slot jsonb;
  period jsonb;
  result jsonb := '[]';
  previous_end timestamp;
  booking tsrange;
begin
  if slots is null or slots = 'null'::jsonb or slots = '[]'::jsonb then
    return jsonb_build_array(imprelio_private.programme_asset_period(payload, chosen_day));
  end if;
  if jsonb_typeof(slots) <> 'array' or jsonb_array_length(slots) not between 1 and 50
    or payload->>'start_time' is not null or payload->>'end_time' is not null then
    raise exception 'Inserisci da una a 50 fasce orarie.' using errcode = '22023';
  end if;
  for slot in select value from jsonb_array_elements(slots) order by value->>'start_time', value->>'end_time'
  loop
    if jsonb_typeof(slot) <> 'object' or jsonb_typeof(slot->'start_time') is distinct from 'string'
      or jsonb_typeof(slot->'end_time') is distinct from 'string' then
      raise exception 'Completa inizio e fine di ogni fascia.' using errcode = '22023';
    end if;
    period := imprelio_private.programme_asset_period(slot, chosen_day);
    booking := imprelio_private.vehicle_booking_window(period);
    if lower(booking) < previous_end then
      raise exception 'Le fasce orarie si sovrappongono.' using errcode = '23P01';
    end if;
    previous_end := upper(booking);
    result := result || jsonb_build_array(period);
  end loop;
  return result;
end;
$$;


create function imprelio_private.write_site_staff_assignment_multi(org uuid, payload jsonb, allow_hours boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  site uuid;
  assignee uuid;
  expected_version timestamptz;
  existing public.site_staff_assignments%rowtype;
  periods jsonb := payload->'periods';
  period jsonb;
  start_day date;
  end_day date;
  previous_end timestamp;
  booking tsrange;
  normalized jsonb := '[]';
  max_periods constant integer := case when allow_hours then 500 else 50 end;
  max_payload constant integer := case when allow_hours then 65536 else 16384 end;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > max_payload
    or coalesce(operation, '') not in ('save', 'remove')
    or jsonb_typeof(payload->'id') is distinct from 'string'
    or jsonb_typeof(payload->'site_id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'expected_updated_at'), 'null') not in ('null', 'string') then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  site := (payload->>'site_id')::uuid;
  expected_version := (payload->>'expected_updated_at')::timestamptz;

  perform imprelio_private.lock_live_records(org);
  perform imprelio_private.programme_check_site(org, site);

  select * into existing from public.site_staff_assignments where organization_id = org and id = target;
  if found and (existing.site_id <> site or not exists (
    select 1 from public.operation_records where organization_id = org and id = existing.assignee_id and not archived
  ) or imprelio_private.is_trashed(org, 'operation', existing.assignee_id)) then
    raise exception 'Assegnazione non disponibile per le modifiche' using errcode = 'P0002';
  end if;
  if not allow_hours and (jsonb_array_length(existing.periods) > max_periods or exists (
    select from jsonb_array_elements(existing.periods) as slot(value) where slot.value->>'start_time' is not null
  )) then
    raise exception 'Aggiorna l’applicazione per modificare questa assegnazione' using errcode = 'PT409';
  end if;

  if operation = 'remove' then
    if existing.id is not null and existing.updated_at is distinct from expected_version then
      raise exception 'L’assegnazione è stata modificata. Ricarica i periodi e riprova.' using errcode = 'PT409';
    end if;
    delete from public.site_staff_assignments where organization_id = org and site_id = site and id = target;
    return null;
  end if;

  if jsonb_typeof(payload->'assignee_id') is distinct from 'string' or jsonb_typeof(periods) is distinct from 'array' then
    raise exception 'Dati dell’assegnazione non validi' using errcode = '22023';
  end if;
  if jsonb_array_length(periods) not between 1 and max_periods then
    raise exception 'Inserisci da uno a % periodi', max_periods using errcode = '22023';
  end if;
  assignee := (payload->>'assignee_id')::uuid;
  perform imprelio_private.require_site_staff_assignee(org, assignee);

  for period in select value from jsonb_array_elements(periods) order by value->>'start_date', coalesce(value->>'start_time', '00:00'), value->>'end_date'
  loop
    if jsonb_typeof(period) is distinct from 'object'
      or jsonb_typeof(period->'start_date') is distinct from 'string'
      or jsonb_typeof(period->'end_date') is distinct from 'string'
      or (period->>'start_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or (period->>'end_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Inserisci date di inizio e fine valide' using errcode = '22023';
    end if;
    start_day := (period->>'start_date')::date;
    end_day := (period->>'end_date')::date;
    if end_day < start_day then
      raise exception 'La fine del periodo precede l’inizio' using errcode = '22023';
    end if;
    if period->>'start_time' is not null or period->>'end_time' is not null then
      if not allow_hours or start_day <> end_day then
        raise exception 'Inserisci gli orari del personale in una singola giornata' using errcode = '22023';
      end if;
      perform imprelio_private.vehicle_booking_window(period);
    end if;
    booking := imprelio_private.vehicle_booking_window(period);
    if lower(booking) < previous_end then
      raise exception 'I periodi della stessa assegnazione si sovrappongono' using errcode = '23P01';
    end if;
    previous_end := upper(booking);
    normalized := normalized || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'start_date', start_day, 'end_date', end_day, 'start_time', period->>'start_time', 'end_time', period->>'end_time')));
  end loop;

  if existing.id is null then
    if expected_version is not null then
      raise exception 'L’assegnazione è stata rimossa. Ricarica i dati del cantiere.' using errcode = 'PT409';
    end if;
    insert into public.site_staff_assignments (organization_id, id, site_id, assignee_id, periods)
      values (org, target, site, assignee, normalized) returning * into existing;
  elsif (existing.assignee_id, existing.periods) is distinct from (assignee, normalized) then
    if existing.updated_at is distinct from expected_version then
      raise exception 'L’assegnazione è stata modificata. Ricarica i periodi e riprova.' using errcode = 'PT409';
    end if;
    update public.site_staff_assignments set assignee_id = assignee, periods = normalized,
      updated_at = greatest(clock_timestamp(), existing.updated_at + interval '1 microsecond')
      where organization_id = org and id = target returning * into existing;
  end if;
  return to_jsonb(existing);
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Identificativi, date o orari dell’assegnazione non validi' using errcode = '22023';
end;
$$;

create function public.imprelio_site_staff_assignment_write_v3(org uuid, payload jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select imprelio_private.write_site_staff_assignment_multi(org, payload, true)
$$;

-- An earlier client can edit its single-slot rows without discarding newly stored shifts.
create or replace function public.imprelio_site_staff_assignment_write_v2(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then raise exception 'Azienda non accessibile.' using errcode = '42501'; end if;
  perform imprelio_private.lock_live_records(org);
  if exists (
    select from public.site_staff_assignments a cross join lateral jsonb_array_elements(a.periods) p(value)
    where a.organization_id = org and a.id = (payload->>'id')::uuid
    group by p.value->>'start_date' having count(*) > 1
  ) then raise exception 'Aggiorna Imprelio per modificare le fasce multiple.' using errcode = 'PT409'; end if;
  return imprelio_private.write_site_staff_assignment(org, payload, true);
end;
$$;

create function imprelio_private.programme_staff_put_periods(periods jsonb, chosen_day date, new_periods jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case when new_periods->0->>'start_time' is null
    then imprelio_private.programme_staff_put_day(periods, chosen_day, new_periods->0)
    else (select jsonb_agg(p.value order by p.value->>'start_date', p.value->>'start_time')
      from jsonb_array_elements(periods || new_periods) p(value)) end
$$;


create function imprelio_private.programme_staff_save_periods_v3(org uuid, site uuid, assignee uuid,
  previous public.site_staff_assignments, periods jsonb)
returns jsonb language plpgsql set search_path = '' as $$
begin
  if periods = coalesce(previous.periods, '[]'::jsonb) then return to_jsonb(previous); end if;
  if jsonb_array_length(periods) > 500 then
    raise exception 'L’assegnazione risultante supera i 500 periodi consentiti.' using errcode = '22023';
  end if;
  if periods = '[]'::jsonb then
    return public.imprelio_site_staff_assignment_write_v3(org, jsonb_build_object(
      'action', 'remove', 'id', previous.id, 'site_id', site, 'expected_updated_at', previous.updated_at));
  end if;
  return public.imprelio_site_staff_assignment_write_v3(org, jsonb_build_object(
    'action', 'save', 'id', coalesce(previous.id, gen_random_uuid()), 'site_id', site, 'assignee_id', assignee,
    'periods', periods, 'expected_updated_at', previous.updated_at));
end;
$$;

create function public.imprelio_programme_staff_write_v3(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  entries jsonb;
  entry jsonb;
  staff_group record;
  version timestamptz;
  previous_site uuid;
  previous_assignee uuid;
  previous_day date;
  previous public.site_staff_assignments%rowtype;
  current_assignment public.site_staff_assignments%rowtype;
  chosen_day date;
  destination_site uuid;
  destination_assignee uuid;
  current_period jsonb;
  new_period jsonb;
  result_periods jsonb;
  in_same_assignment boolean := false;
  result jsonb;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 1048576
    or coalesce(operation, '') not in ('staff_save', 'staff_remove', 'staff_batch', 'staff_edit') then
    raise exception 'Dati del programma del personale non validi.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);

  entries := case when operation = 'staff_batch' then payload->'entries' else jsonb_build_array(payload) end;
  if jsonb_typeof(entries) is distinct from 'array' then
    raise exception 'Seleziona le persone o squadre da inserire.' using errcode = '22023';
  end if;
  if jsonb_array_length(entries) not between 1 and 100 then
    raise exception 'Inserisci da 1 a 100 assegnazioni alla volta.' using errcode = '22023';
  end if;
  for entry in select value from jsonb_array_elements(entries)
  loop
    if jsonb_typeof(entry) is distinct from 'object'
      or entry->>'action' is distinct from (case when operation = 'staff_batch' then 'staff_save' else operation end)
      or jsonb_typeof(entry->'site_id') is distinct from 'string'
      or jsonb_typeof(entry->'assignee_id') is distinct from 'string' then
      raise exception 'Seleziona cantiere, data e persona o squadra.' using errcode = '22023';
    end if;
    chosen_day := imprelio_private.programme_date(entry);
    perform imprelio_private.programme_version(entry);
    if operation <> 'staff_remove' then
      perform imprelio_private.programme_day_periods(entry, chosen_day);
    end if;
  end loop;

  if operation = 'staff_edit' then
    if jsonb_typeof(payload->'previous_site_id') is distinct from 'string'
      or jsonb_typeof(payload->'previous_assignee_id') is distinct from 'string' then
      raise exception 'Indica l’assegnazione da modificare.' using errcode = '22023';
    end if;
    previous_site := (payload->>'previous_site_id')::uuid;
    previous_assignee := (payload->>'previous_assignee_id')::uuid;
    previous_day := imprelio_private.programme_date(jsonb_build_object('work_date', payload->'previous_work_date'));
    perform imprelio_private.programme_check_site(org, previous_site);
    perform imprelio_private.require_site_staff_assignee(org, previous_assignee);
    destination_site := (payload->>'site_id')::uuid;
    destination_assignee := (payload->>'assignee_id')::uuid;
    in_same_assignment := (previous_site, previous_assignee) = (destination_site, destination_assignee);
    select * into previous from public.site_staff_assignments
      where organization_id = org and site_id = previous_site and assignee_id = previous_assignee;
    select jsonb_agg(p.value order by p.value->>'start_time') into current_period from jsonb_array_elements(previous.periods) p(value)
      where previous_day between (p.value->>'start_date')::date and (p.value->>'end_date')::date;
    if current_period is null then
      raise exception 'L’assegnazione originale è cambiata. Ricarica il programma.' using errcode = 'PT409';
    end if;
    if in_same_assignment and previous_day = chosen_day
      and current_period = imprelio_private.programme_day_periods(payload, chosen_day) then
      return to_jsonb(previous);
    end if;
    if previous.updated_at is distinct from imprelio_private.programme_version(payload) then
      raise exception 'L’assegnazione originale è cambiata. Ricarica il programma.' using errcode = 'PT409';
    end if;
    result_periods := imprelio_private.programme_staff_remove_day(previous.periods, previous_day);
    if not in_same_assignment then
      perform imprelio_private.programme_staff_save_periods_v3(org, previous_site, previous_assignee, previous, result_periods);
    end if;
  end if;

  for staff_group in
    select (e.value->>'site_id')::uuid as site_id, (e.value->>'assignee_id')::uuid as assignee_id,
      min((e.value->>'expected_updated_at')::timestamptz) as version,
      count(distinct coalesce(e.value->>'expected_updated_at', '')) as version_count,
      jsonb_agg(e.value order by e.value->>'work_date') as requests
    from jsonb_array_elements(entries) e(value)
    group by 1, 2 order by 1, 2
  loop
    if staff_group.version_count <> 1 then
      raise exception 'Ricarica il programma prima di salvare.' using errcode = 'PT409';
    end if;
    destination_site := staff_group.site_id;
    destination_assignee := staff_group.assignee_id;
    perform imprelio_private.programme_check_site(org, destination_site);
    perform imprelio_private.require_site_staff_assignee(org, destination_assignee);
    select * into current_assignment from public.site_staff_assignments
      where organization_id = org and site_id = destination_site and assignee_id = destination_assignee;
    if not in_same_assignment then result_periods := coalesce(current_assignment.periods, '[]'); end if;
    version := staff_group.version;

    for entry in select value from jsonb_array_elements(staff_group.requests)
    loop
      chosen_day := imprelio_private.programme_date(entry);
      select jsonb_agg(p.value order by p.value->>'start_time') into current_period from jsonb_array_elements(result_periods) p(value)
        where chosen_day between (p.value->>'start_date')::date and (p.value->>'end_date')::date;
      if operation = 'staff_remove' then
        result_periods := imprelio_private.programme_staff_remove_day(result_periods, chosen_day);
      elsif current_period is null then
        new_period := imprelio_private.programme_day_periods(entry, chosen_day);
        result_periods := imprelio_private.programme_staff_put_periods(result_periods, chosen_day, new_period);
      elsif operation = 'staff_edit' or ((entry->>'start_time' is not null or jsonb_array_length(coalesce(nullif(entry->'time_slots','null'::jsonb),'[]')) > 0) and
        current_period is distinct from imprelio_private.programme_day_periods(entry, chosen_day)) then
        raise exception 'La risorsa è già in programma nel cantiere per quella data.' using errcode = '23505';
      end if;
    end loop;
    if operation <> 'staff_edit' and result_periods <> coalesce(current_assignment.periods, '[]')
      and (operation = 'staff_remove' or version is not null) and current_assignment.updated_at is distinct from version then
      raise exception 'Il programma del personale è cambiato. Ricarica e riprova.' using errcode = 'PT409';
    end if;
    result := imprelio_private.programme_staff_save_periods_v3(org, destination_site, destination_assignee, current_assignment, result_periods);
  end loop;
  return case when operation = 'staff_batch' then null else result end;
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Identificativi, date o orari del personale non validi.' using errcode = '22023';
end;
$$;

alter function public.imprelio_programme_staff_write_v2(uuid,jsonb) set schema imprelio_private;
alter function imprelio_private.imprelio_programme_staff_write_v2(uuid,jsonb) rename to programme_staff_write_single;
revoke all on function imprelio_private.programme_staff_write_single(uuid,jsonb) from public, anon, authenticated;
create function public.imprelio_programme_staff_write_v2(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org) then raise exception 'Azienda non accessibile.' using errcode = '42501'; end if;
  perform imprelio_private.lock_live_records(org);
  if exists (
    select from public.site_staff_assignments a cross join lateral jsonb_array_elements(a.periods) p(value)
    where a.organization_id = org and exists (
      select from jsonb_array_elements(case when payload->>'action'='staff_batch' then payload->'entries' else jsonb_build_array(payload) end) e(value)
      where (a.site_id::text, a.assignee_id::text) in ((e.value->>'site_id', e.value->>'assignee_id'),
        (e.value->>'previous_site_id', e.value->>'previous_assignee_id'))
    ) group by a.id,p.value->>'start_date' having count(*) > 1
  ) then raise exception 'Aggiorna Imprelio per modificare le fasce multiple.' using errcode = 'PT409'; end if;
  return imprelio_private.programme_staff_write_single(org,payload);
end;
$$;


create function imprelio_private.programme_equipment_write_v3(org uuid,payload jsonb,target uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  booked public.programme_equipment_assignments%rowtype;
  periods jsonb;
  slots jsonb;
  single_payload jsonb;
  saved jsonb;
begin
  select * into booked from public.programme_equipment_assignments where organization_id=org and id=target;
  if payload->>'action'='equipment_remove' then
    return imprelio_private.programme_write_daily(org,payload);
  end if;
  periods := imprelio_private.programme_day_periods(payload,imprelio_private.programme_date(payload));
  select jsonb_agg(p.value - 'start_date' - 'end_date' order by p.ordinality) into slots
    from jsonb_array_elements(periods) with ordinality p(value,ordinality);
  if slots->0->>'start_time' is null or jsonb_array_length(slots) = 1 then slots := null; end if;
  if booked.id is not null and booked.time_slots is distinct from slots
    and booked.updated_at is distinct from imprelio_private.programme_version(payload) then
    raise exception 'Le fasce dell’attrezzatura sono cambiate. Ricarica il programma.' using errcode='PT409';
  end if;
  single_payload := (payload - 'time_slots' - 'start_time' - 'end_time') || ((periods->0) - 'start_date' - 'end_date');
  saved := imprelio_private.programme_equipment_write_v2(org,single_payload,target);
  if booked.time_slots is distinct from slots then
    update public.programme_equipment_assignments a set time_slots=slots,
      updated_at=greatest(clock_timestamp(),a.updated_at+interval '1 microsecond')
      where organization_id=org and id=target returning * into booked;
    saved := to_jsonb(booked) || jsonb_build_object('quantity',booked.quantity::text,
      'start_time',to_char(booked.start_time,'HH24:MI'),'end_time',to_char(booked.end_time,'HH24:MI'));
  end if;
  return saved || jsonb_build_object('time_slots',slots);
end;
$$;


create function imprelio_private.programme_vehicle_write_v3(org uuid, payload jsonb, target uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  version timestamptz := imprelio_private.programme_version(payload);
  chosen_day date := imprelio_private.programme_date(payload);
  previous_day date := chosen_day;
  booked public.vehicle_assignments%rowtype;
  previous_period jsonb;
  periods jsonb;
  period jsonb;
  roster uuid[];
  site uuid;
  vehicle uuid;
  assignee uuid;
  add_staff boolean := false;
  conflict text;
begin
  if payload ? 'previous_work_date' then
    previous_day := imprelio_private.programme_date(jsonb_build_object('work_date', payload->'previous_work_date'));
  end if;
  select * into booked from public.vehicle_assignments where organization_id = org and id = target;
  previous_period := booked.periods->0;

  if payload->>'action' = 'vehicle_save' then
    if jsonb_typeof(payload->'site_id') is distinct from 'string'
      or jsonb_typeof(payload->'vehicle_id') is distinct from 'string'
      or coalesce(jsonb_typeof(payload->'assignee_id'), 'null') not in ('string', 'null')
      or coalesce(jsonb_typeof(payload->'add_staff'), 'boolean') <> 'boolean' then
      raise exception 'Indica cantiere, veicolo e destinatario validi.' using errcode = '22023';
    end if;
    site := (payload->>'site_id')::uuid;
    vehicle := (payload->>'vehicle_id')::uuid;
    assignee := (payload->>'assignee_id')::uuid;
    add_staff := coalesce((payload->>'add_staff')::boolean, false);
    periods := imprelio_private.programme_day_periods(payload, chosen_day);
    if booked.id is not null and assignee is not null and (booked.vehicle_id, booked.site_id, booked.assignee_id, booked.periods)
      is not distinct from (vehicle, site, assignee, periods) then
      return to_jsonb(booked);
    end if;
  end if;

  if booked.id is not null and (booked.site_id is null or exists (select from jsonb_array_elements(booked.periods) p(value)
      where (p.value->>'start_date')::date <> previous_day or (p.value->>'end_date')::date <> previous_day)) then
    raise exception 'Modifica questo periodo dalla sezione Assegnazioni veicoli.' using errcode = 'PT409';
  end if;
  if payload->>'action' = 'vehicle_remove' then
    return public.imprelio_vehicle_assignment_write_v3(org,
      jsonb_build_object('action', 'remove', 'id', target, 'expected_updated_at', version));
  end if;
  perform imprelio_private.programme_check_site(org, site);
  select coalesce(array_agg(a.assignee_id), '{}'::uuid[]) into roster
  from public.site_staff_assignments a
  join public.operation_records p on p.organization_id = org and p.id = a.assignee_id
  where a.organization_id = org and a.site_id = site
    and p.kind in ('employee','worker','crew') and not p.archived
    and not imprelio_private.is_trashed(org, 'operation', p.id)
    and exists (
      select from jsonb_array_elements(a.periods) as slot(value)
      where chosen_day between (slot.value->>'start_date')::date and (slot.value->>'end_date')::date
    );
  if assignee is null and cardinality(roster) = 1 then
    assignee := roster[1];
  end if;
  if assignee is null then
    raise exception 'Seleziona la persona o la squadra che userà il veicolo.' using errcode = 'P0002';
  end if;
  if booked.id is not null and (booked.vehicle_id, booked.site_id, booked.assignee_id, booked.periods)
    is not distinct from (vehicle, site, assignee, periods) then
    return to_jsonb(booked);
  end if;
  if booked.updated_at is distinct from version then
    raise exception 'L’assegnazione è cambiata. Ricarica i dati e riprova.' using errcode = 'PT409';
  end if;
  if cardinality(roster) = 0 and add_staff then
    perform public.imprelio_programme_staff_write_v3(org, jsonb_build_object(
      'action', 'staff_save', 'site_id', site, 'assignee_id', assignee, 'work_date', chosen_day, 'expected_updated_at', null
    ) || jsonb_build_object('time_slots', coalesce(payload->'time_slots', '[]'::jsonb),
      'start_time',payload->'start_time','end_time',payload->'end_time'));
  elsif not assignee = any(roster) then
    raise exception 'Seleziona una persona o una squadra prevista nel cantiere per questa data.' using errcode = 'P0002';
  end if;

  begin
    return public.imprelio_vehicle_assignment_write_v3(org, jsonb_build_object(
      'action', 'save', 'id', target, 'vehicle_id', vehicle, 'site_id', site, 'assignee_id', assignee,
      'expected_updated_at', version, 'periods', periods));
  exception when exclusion_violation then
    if sqlerrm ilike '%manutenzione%' then raise; end if;
    for period in select value from jsonb_array_elements(periods) loop
      conflict := imprelio_private.programme_vehicle_conflict(org, vehicle, target, period);
      exit when conflict is not null;
    end loop;
    if conflict is null then raise; end if;
    raise exception '%', conflict using errcode = '23P01';
  end;
end;
$$;

create function public.imprelio_programme_write_v3(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 1048576
    or coalesce(operation, '') not in ('staff_save', 'staff_remove', 'staff_batch', 'staff_edit',
      'equipment_save', 'equipment_remove', 'vehicle_save', 'vehicle_remove') then
    raise exception 'Dati del programma non validi.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  if operation in ('staff_save', 'staff_remove', 'staff_batch', 'staff_edit') then
    return public.imprelio_programme_staff_write_v3(org, payload);
  end if;
  if jsonb_typeof(payload->'id') is distinct from 'string' then
    raise exception 'Indica l’assegnazione da aggiornare.' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  if operation in ('equipment_save', 'equipment_remove') then
    return imprelio_private.programme_equipment_write_v3(org, payload, target);
  end if;
  return imprelio_private.programme_vehicle_write_v3(org, payload, target);
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'Identificativi, date, orari o quantità del programma non validi.' using errcode = '22023';
end;
$$;

alter function public.imprelio_programme_write_v2(uuid,jsonb) set schema imprelio_private;
alter function imprelio_private.imprelio_programme_write_v2(uuid,jsonb) rename to programme_write_single;
revoke all on function imprelio_private.programme_write_single(uuid,jsonb) from public,anon,authenticated;
create function public.imprelio_programme_write_v2(org uuid,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not imprelio_private.has_access(org) then raise exception 'Azienda non accessibile.' using errcode='42501'; end if;
  perform imprelio_private.lock_live_records(org);
  if payload->>'action' in ('equipment_save','equipment_remove') and exists (
    select from public.programme_equipment_assignments a where a.organization_id=org
      and a.id=(payload->>'id')::uuid and jsonb_array_length(a.time_slots)>1
  ) then raise exception 'Aggiorna Imprelio per modificare le fasce multiple.' using errcode='PT409'; end if;
  return imprelio_private.programme_write_single(org,payload);
end;
$$;

create function public.imprelio_programme_week_v3(org uuid,week_start date,site_filter uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  with programme as (select public.imprelio_programme_week_v2(org,week_start,site_filter) as data)
  select data || jsonb_build_object('equipment',coalesce((
    select jsonb_agg(e.value || jsonb_build_object('time_slots',a.time_slots) order by e.ordinality)
    from jsonb_array_elements(data->'equipment') with ordinality e(value,ordinality)
    join public.programme_equipment_assignments a on a.organization_id=org and a.id=(e.value->>'id')::uuid
  ),'[]'::jsonb)) from programme
$$;


revoke all on function imprelio_private.programme_day_periods(jsonb,date),
  imprelio_private.write_site_staff_assignment_multi(uuid,jsonb,boolean),
  imprelio_private.programme_staff_put_periods(jsonb,date,jsonb),
  imprelio_private.programme_staff_save_periods_v3(uuid,uuid,uuid,public.site_staff_assignments,jsonb),
  imprelio_private.programme_equipment_write_v3(uuid,jsonb,uuid),
  imprelio_private.programme_vehicle_write_v3(uuid,jsonb,uuid) from public,anon,authenticated;
revoke all on function public.imprelio_programme_week_v3(uuid,date,uuid),public.imprelio_programme_write_v3(uuid,jsonb),
  public.imprelio_programme_staff_write_v3(uuid,jsonb),public.imprelio_site_staff_assignment_write_v3(uuid,jsonb),
  public.imprelio_programme_write_v2(uuid,jsonb),public.imprelio_programme_staff_write_v2(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.imprelio_programme_week_v3(uuid,date,uuid),public.imprelio_programme_write_v3(uuid,jsonb),
  public.imprelio_programme_staff_write_v3(uuid,jsonb),public.imprelio_site_staff_assignment_write_v3(uuid,jsonb),
  public.imprelio_programme_write_v2(uuid,jsonb),public.imprelio_programme_staff_write_v2(uuid,jsonb) to authenticated;
$imprelio_m202611180053$;
  end if;

  if partenza < '202611180054' then
    raise notice 'Applico %', '202611180054_risorse_con_personale_programma.sql';
    execute $imprelio_m202611180054$
create function public.imprelio_programme_write_v4(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  entries jsonb := payload->'entries';
  equipment jsonb := payload->'equipment';
  vehicle jsonb := payload->'vehicle';
  entry jsonb;
  entry_site uuid;
  entry_day date;
  entry_periods jsonb;
  assignee uuid;
  recipients uuid[] := '{}';
  chosen_site uuid;
  chosen_day date;
  periods jsonb;
  slots jsonb;
  schedule jsonb;
  saved_equipment jsonb;
  saved_vehicle jsonb;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 1048576
    or payload->>'action' is distinct from 'staff_with_resources'
    or jsonb_typeof(entries) is distinct from 'array' or num_nonnulls(equipment, vehicle) = 0 then
    raise exception 'Seleziona il personale e almeno un’attrezzatura o un veicolo.' using errcode = '22023';
  end if;
  if payload - array['action', 'entries', 'equipment', 'vehicle'] <> '{}'::jsonb
    or jsonb_array_length(entries) not between 1 and 100 then
    raise exception 'Inserisci da 1 a 100 assegnazioni di personale con dati validi.' using errcode = '22023';
  end if;

  for entry in select value from jsonb_array_elements(entries)
  loop
    if jsonb_typeof(entry) is distinct from 'object' or entry->>'action' is distinct from 'staff_save'
      or jsonb_typeof(entry->'site_id') is distinct from 'string'
      or jsonb_typeof(entry->'assignee_id') is distinct from 'string' then
      raise exception 'Seleziona cantiere, data e persona o squadra.' using errcode = '22023';
    end if;
    entry_site := (entry->>'site_id')::uuid;
    assignee := (entry->>'assignee_id')::uuid;
    entry_day := imprelio_private.programme_date(entry);
    entry_periods := imprelio_private.programme_day_periods(entry, entry_day);
    if chosen_day is null then
      chosen_site := entry_site;
      chosen_day := entry_day;
      periods := entry_periods;
    elsif (entry_site, entry_day, entry_periods) is distinct from (chosen_site, chosen_day, periods) then
      raise exception 'Personale e risorse devono avere lo stesso cantiere, giorno e orari.' using errcode = '22023';
    end if;
    if assignee = any(recipients) then
      raise exception 'Seleziona ogni persona o squadra una sola volta.' using errcode = '22023';
    end if;
    recipients := array_append(recipients, assignee);
  end loop;

  if equipment is not null then
    if jsonb_typeof(equipment) is distinct from 'object' then
      raise exception 'Controlla i dati dell’attrezzatura.' using errcode = '22023';
    end if;
    if equipment - array['id', 'assignee_id', 'article_id', 'quantity'] <> '{}'::jsonb
      or jsonb_typeof(equipment->'assignee_id') is distinct from 'string'
      or not ((equipment->>'assignee_id')::uuid = any(recipients)) then
      raise exception 'Assegna l’attrezzatura a una persona o squadra selezionata.' using errcode = '22023';
    end if;
  end if;
  if vehicle is not null then
    if jsonb_typeof(vehicle) is distinct from 'object' then
      raise exception 'Controlla i dati del veicolo.' using errcode = '22023';
    end if;
    if vehicle - array['id', 'assignee_id', 'vehicle_id'] <> '{}'::jsonb
      or jsonb_typeof(vehicle->'assignee_id') is distinct from 'string'
      or not ((vehicle->>'assignee_id')::uuid = any(recipients)) then
      raise exception 'Assegna il veicolo a una persona o squadra selezionata.' using errcode = '22023';
    end if;
  end if;

  select jsonb_agg(p.value - 'start_date' - 'end_date' order by p.ordinality) into slots
    from jsonb_array_elements(periods) with ordinality p(value, ordinality);
  perform imprelio_private.lock_live_records(org);
  perform public.imprelio_programme_staff_write_v3(org, jsonb_build_object('action', 'staff_batch', 'entries', entries));

  -- An all-day addition may have become a no-op, or merged with adjacent days.
  -- Compare the hours for this day independently of the stored date range.
  if exists (
    select from unnest(recipients) recipient(id)
    left join public.site_staff_assignments a
      on a.organization_id = org and a.site_id = chosen_site and a.assignee_id = recipient.id
    where slots is distinct from (
      select jsonb_agg(jsonb_strip_nulls(p.value - 'start_date' - 'end_date') order by p.value->>'start_time')
      from jsonb_array_elements(a.periods) p(value)
      where chosen_day between (p.value->>'start_date')::date and (p.value->>'end_date')::date
    )
  ) then
    raise exception 'Gli orari del personale sono cambiati. Ricarica il programma e riprova.' using errcode = 'PT409';
  end if;

  schedule := jsonb_build_object('site_id', chosen_site, 'work_date', chosen_day,
    'time_slots', case when slots = '[{}]'::jsonb then null else slots end, 'expected_updated_at', null);
  if equipment is not null then
    saved_equipment := public.imprelio_programme_write_v3(org,
      equipment || schedule || jsonb_build_object('action', 'equipment_save'));
  end if;
  if vehicle is not null then
    saved_vehicle := public.imprelio_programme_write_v3(org,
      vehicle || schedule || jsonb_build_object('action', 'vehicle_save'));
  end if;
  return jsonb_build_object('equipment', saved_equipment, 'vehicle', saved_vehicle);
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'Identificativi, date, orari o quantità del programma non validi.' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_programme_write_v4(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_programme_write_v4(uuid,jsonb) to authenticated;
$imprelio_m202611180054$;
  end if;

  if partenza < '202611180055' then
    raise notice 'Applico %', '202611180055_supervisione_account_demo.sql';
    execute $imprelio_m202611180055$
create function public.imprelio_platform_accounts(needle text, requested_page integer, demo_only boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  page_size constant integer := 12;
  term text := lower(btrim(left(coalesce(needle, ''), 120)));
begin
  if not public.imprelio_platform_access() then
    raise exception 'Accesso riservato alla supervisione.' using errcode = '42501';
  end if;

  return (
    with accounts as (
      select member.user_id, account.email, company.id as company_id, company.name as company_name, member.role,
        coalesce(account.raw_app_meta_data->'imprelio_demo' = 'true'::jsonb, false)
          or (lower(btrim(company.name)), lower(btrim(account.email))) in (
            ('ponteggi srls', 'ponteggisrls@imprelio.it'),
            ('ponteggi tubolari', 'ponteggitubolari@imprelio.it')
          ) as demo
      from public.organization_members member
      join auth.users account on account.id = member.user_id
      join public.organizations company on company.id = member.organization_id
      where member.active and account.email_confirmed_at is not null
        and (account.banned_until is null or account.banned_until <= now())
        and nullif(btrim(account.email), '') is not null
        and (strpos(lower(account.email), term) > 0 or strpos(lower(company.name), term) > 0)
    ), matches as (
      select * from accounts where not coalesce(demo_only, false) or demo
    ), paging as (
      select count(*) as total, least(greatest(coalesce(requested_page, 1), 1),
        greatest((count(*) + page_size - 1) / page_size, 1)) as page from matches
    ), selected as (
      select * from matches order by lower(company_name), company_id, lower(email), user_id
        limit page_size offset (select (page - 1) * page_size from paging)
    )
    select jsonb_build_object('total', total, 'page', page, 'page_size', page_size,
      'accounts', coalesce((select jsonb_agg(to_jsonb(item) order by lower(item.company_name),
        item.company_id, lower(item.email), item.user_id) from selected item), '[]'::jsonb))
    from paging
  );
end;
$$;

create function public.imprelio_platform_company_v2(org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  summary jsonb;
  more_counts jsonb;
begin
  if not public.imprelio_platform_access() then
    raise exception 'Accesso riservato alla supervisione.' using errcode = '42501';
  end if;
  summary := public.imprelio_platform_company(org);
  if summary is null then
    return null;
  end if;

  -- Platform supervisors can inspect counts without being members of the company.
  with trash as (
    select entity, id from imprelio_private.trashed_records where organization_id = org
  )
  select jsonb_build_object(
    'programme_equipment', (select count(*) from public.programme_equipment_assignments allocation
      where allocation.organization_id = org
        and not exists (select from trash t where
          (t.entity = 'site' and t.id = allocation.site_id)
          or (t.entity = 'operation' and t.id in (allocation.assignee_id, allocation.article_id)))),
    'scaffold_records', count(*),
    'scaffold_rentals', count(*) filter (where scaffold.rental_start_on is not null and scaffold.rental_end_on is not null),
    'scaffold_extensions', coalesce(sum(jsonb_array_length(scaffold.extensions)), 0)
  ) into more_counts
  from public.site_scaffold_records scaffold
  where scaffold.organization_id = org and scaffold.removed_at is null
    and not exists (select from trash t where t.entity = 'site' and t.id = scaffold.site_id);

  return jsonb_set(summary, '{counts}', (summary->'counts') || more_counts);
end;
$$;

revoke all on function public.imprelio_platform_accounts(text, integer, boolean),
  public.imprelio_platform_company_v2(uuid) from public, anon, authenticated;
grant execute on function public.imprelio_platform_accounts(text, integer, boolean),
  public.imprelio_platform_company_v2(uuid) to authenticated;
$imprelio_m202611180055$;
  end if;

  if partenza < '202611180056' then
    raise notice 'Applico %', '202611180056_interventi_presenze.sql';
    execute $imprelio_m202611180056$
alter table public.interventions
  add column end_time time,
  add column assignee_ids uuid[],
  add constraint interventions_end_time check (
    end_time is null or (time is not null and time < end_time and end_time < time '24:00'
      and extract(second from time) = 0 and extract(second from end_time) = 0)
  ),
  add constraint interventions_assignees check (cardinality(assignee_ids) <= 100);

create index interventions_incomplete on public.interventions (organization_id, due_date, site_id, id)
  where time is null or end_time is null or coalesce(cardinality(assignee_ids), 0) = 0;

create function imprelio_private.write_intervention(org uuid, payload jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  target uuid := (payload->>'id')::uuid;
  site uuid := (payload->>'site_id')::uuid;
  begins_at time := (payload->>'time')::time;
  ends_at time := (payload->>'end_time')::time;
  selected uuid[];
  previous public.interventions%rowtype;
begin
  select j.* into previous from public.interventions j
    where j.organization_id = org and j.id = target and j.site_id = site;

  if payload ? 'assignee_ids' then
    if jsonb_typeof(payload->'assignee_ids') is distinct from 'array'
      or jsonb_array_length(payload->'assignee_ids') > 100 then
      raise exception 'Seleziona al massimo 100 persone o squadre.' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct value::uuid order by value::uuid), '{}'::uuid[])
      into selected from jsonb_array_elements_text(payload->'assignee_ids');
    if array_position(selected, null) is not null or exists (
      select 1 from unnest(selected) as choice(id)
      where not coalesce(choice.id = any(previous.assignee_ids), false) and not exists (
        select 1 from public.operation_records r where r.organization_id = org and r.id = choice.id
          and r.kind in ('employee', 'worker', 'crew') and not r.archived
          and not imprelio_private.is_trashed(org, 'operation', r.id)
      )
    ) then
      raise exception 'La persona o la squadra selezionata non è disponibile.' using errcode = 'P0002';
    end if;
  else
    selected := previous.assignee_ids;
  end if;

  if not (payload ? 'end_time') and begins_at < previous.end_time
    and extract(second from begins_at) = 0 then
    ends_at := previous.end_time;
  end if;
  if ends_at is not null and (begins_at is null or begins_at >= ends_at or ends_at >= time '24:00'
    or extract(second from begins_at) <> 0 or extract(second from ends_at) <> 0) then
    raise exception 'L’ora di fine deve seguire l’ora di inizio.' using errcode = '22023';
  end if;

  insert into public.interventions (id, organization_id, site_id, kind, zone, due_date, time, notes, status, end_time, assignee_ids)
    values (target, org, site, payload->>'kind', payload->>'zone', (payload->>'due_date')::date,
      begins_at, payload->>'notes', payload->>'status', ends_at, selected)
    on conflict (id) do update set kind = excluded.kind, zone = excluded.zone, due_date = excluded.due_date,
      time = excluded.time, notes = excluded.notes, status = excluded.status, end_time = excluded.end_time,
      assignee_ids = excluded.assignee_ids
    where interventions.organization_id = org and interventions.site_id = excluded.site_id;
  if not found then raise exception 'Intervento non disponibile.' using errcode = 'P0002'; end if;
end;
$$;

revoke all on function imprelio_private.write_intervention(uuid, jsonb) from public, anon, authenticated;

create or replace function public.imprelio_write(org uuid, payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare operation text := payload->>'action';
begin
  if operation in ('site', 'job', 'jobStatus') then
    if not imprelio_private.has_access(org) then
      raise exception 'Accesso negato' using errcode = '42501';
    end if;
    perform imprelio_private.lock_live_records(org);
  end if;
  if operation = 'job' then
    perform imprelio_private.write_intervention(org, payload);
    return;
  end if;
  if operation = 'site' and payload ? 'region_code' and not (
    jsonb_typeof(payload->'region_code') = 'null'
    or (jsonb_typeof(payload->'region_code') = 'string' and payload->>'region_code' ~ '^(0[1-9]|1[0-9]|20)$')
  ) then
    raise exception 'Regione non valida' using errcode = '22023';
  end if;
  perform imprelio_private.imprelio_write(org, payload);
  if operation = 'site' and payload ? 'region_code' then
    update public.sites set region_code = payload->>'region_code'
      where organization_id = org and id = (payload->>'id')::uuid
        and region_code is distinct from (payload->>'region_code');
  end if;
end;
$$;

create function public.imprelio_intervention_staff(org uuid, site uuid)
returns table (id uuid, title text, kind text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.title, r.kind
    from public.operation_records r
    where imprelio_private.has_access(org) and exists (
      select 1 from public.sites s where s.organization_id = org and s.id = site
        and not imprelio_private.is_trashed(org, 'site', s.id)
    ) and r.organization_id = org and r.kind in ('employee', 'worker', 'crew')
      and not r.archived and not imprelio_private.is_trashed(org, 'operation', r.id);
$$;

create function public.imprelio_incomplete_interventions(org uuid, from_day date)
returns table (
  intervention_id uuid, site_id uuid, site_name text, due_date date, kind text, zone text,
  missing_time boolean, missing_staff boolean, historical_count integer
) language sql stable security invoker set search_path = '' as $$
  with incomplete as (
    select j.id, j.site_id, s.name, j.due_date, j.kind, j.zone,
      (j.time is null or j.end_time is null) as missing_time,
      (coalesce(cardinality(j.assignee_ids), 0) = 0) as missing_staff
      from public.interventions j join public.sites s on s.organization_id = j.organization_id and s.id = j.site_id
      where j.organization_id = org and (j.time is null or j.end_time is null or coalesce(cardinality(j.assignee_ids), 0) = 0)
  )
  select i.id, i.site_id, i.name, i.due_date, i.kind, i.zone, i.missing_time, i.missing_staff, 0
    from incomplete i where i.due_date >= from_day
  union all
  select null, i.site_id, i.name, null, null, null, bool_or(i.missing_time), bool_or(i.missing_staff), count(*)::integer
    from incomplete i where i.due_date < from_day group by i.site_id, i.name;
$$;

revoke all on function public.imprelio_intervention_staff(uuid, uuid), public.imprelio_incomplete_interventions(uuid, date)
  from public, anon, authenticated;
grant execute on function public.imprelio_intervention_staff(uuid, uuid), public.imprelio_incomplete_interventions(uuid, date)
  to authenticated;
$imprelio_m202611180056$;
  end if;

  if partenza < '202611180057' then
    raise notice 'Applico %', '202611180057_componenti_squadre.sql';
    execute $imprelio_m202611180057$
create table public.crew_memberships (
  organization_id uuid not null references public.organizations on delete cascade,
  id uuid not null,
  crew_id uuid not null,
  person_id uuid not null,
  start_date date not null,
  end_date date,
  updated_at timestamptz not null default now(),
  primary key (organization_id, id),
  foreign key (organization_id, crew_id) references public.operation_records (organization_id, id),
  foreign key (organization_id, person_id) references public.operation_records (organization_id, id),
  check (start_date >= date '0001-01-01' and (end_date is null or end_date >= start_date)),
  exclude using gist (
    organization_id with =, crew_id with =, person_id with =,
    daterange(start_date, end_date, '[]') with &&
  )
);

create index crew_memberships_by_crew on public.crew_memberships (organization_id, crew_id, start_date desc, id);
create index crew_memberships_by_person on public.crew_memberships (organization_id, person_id, start_date);

create function imprelio_private.can_read_crew_memberships(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select imprelio_private.has_access(org)
$$;

create function imprelio_private.can_write_crew_memberships(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select imprelio_private.has_access(org, true)
$$;

alter table public.crew_memberships enable row level security;
create policy crew_memberships_read on public.crew_memberships for select to authenticated using (
  imprelio_private.can_read_crew_memberships(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', crew_id)
);
revoke all on table public.crew_memberships from public, anon, authenticated;
grant select on table public.crew_memberships to authenticated;

-- Historical rosters keep resolving archived people. Planning callers check current eligibility.
create function imprelio_private.crew_members_on(org uuid, crew uuid, work_day date)
returns table(person_id uuid) language sql stable security definer set search_path = '' as $$
  select member.person_id from public.crew_memberships member
  where member.organization_id = org and member.crew_id = crew
    and member.start_date <= work_day and (member.end_date is null or member.end_date >= work_day)
$$;

create function public.imprelio_crew_membership_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  crew uuid;
  person uuid;
  begins_on date;
  ends_on date;
  expected_version timestamptz;
  existing public.crew_memberships%rowtype;
begin
  if not imprelio_private.can_write_crew_memberships(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 2048
    or coalesce(operation, '') not in ('save', 'remove')
    or jsonb_typeof(payload->'id') is distinct from 'string'
    or jsonb_typeof(payload->'crew_id') is distinct from 'string'
    or coalesce(jsonb_typeof(payload->'expected_updated_at'), 'null') not in ('string', 'null') then
    raise exception 'Dati della squadra non validi' using errcode = '22023';
  end if;

  target := (payload->>'id')::uuid;
  crew := (payload->>'crew_id')::uuid;
  expected_version := (payload->>'expected_updated_at')::timestamptz;
  perform imprelio_private.lock_live_records(org);
  if not exists (select 1 from public.operation_records
    where organization_id = org and id = crew and kind = 'crew' and not archived)
    or imprelio_private.is_trashed(org, 'operation', crew) then
    raise exception 'Squadra non disponibile' using errcode = 'P0002';
  end if;

  select * into existing from public.crew_memberships where organization_id = org and id = target;
  if found and existing.crew_id <> crew then
    raise exception 'Componente non disponibile' using errcode = 'P0002';
  end if;
  if operation = 'remove' then
    if existing.id is not null and existing.updated_at is distinct from expected_version then
      raise exception 'Il periodo è stato modificato' using errcode = 'PT409';
    end if;
    delete from public.crew_memberships where organization_id = org and id = target;
    return null;
  end if;

  if jsonb_typeof(payload->'person_id') is distinct from 'string'
    or jsonb_typeof(payload->'start_date') is distinct from 'string'
    or (payload->>'start_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or coalesce(jsonb_typeof(payload->'end_date'), 'null') not in ('string', 'null')
    or (payload->>'end_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Inserisci una persona e date valide' using errcode = '22023';
  end if;
  person := (payload->>'person_id')::uuid;
  begins_on := (payload->>'start_date')::date;
  ends_on := (payload->>'end_date')::date;
  if ends_on < begins_on then
    raise exception 'La data di uscita precede quella di ingresso' using errcode = '22023';
  end if;
  if existing.id is not null and existing.person_id <> person then
    raise exception 'Per cambiare persona aggiungi un nuovo periodo' using errcode = '22023';
  end if;
  if existing.id is null and (not exists (select 1 from public.operation_records
    where organization_id = org and id = person and kind in ('employee', 'worker') and not archived)
    or imprelio_private.is_trashed(org, 'operation', person)) then
    raise exception 'Persona non disponibile' using errcode = 'P0002';
  end if;

  if existing.id is null then
    if expected_version is not null then
      raise exception 'Il periodo è stato rimosso' using errcode = 'PT409';
    end if;
    insert into public.crew_memberships (organization_id, id, crew_id, person_id, start_date, end_date)
      values (org, target, crew, person, begins_on, ends_on) returning * into existing;
  elsif (existing.start_date, existing.end_date) is distinct from (begins_on, ends_on) then
    if existing.updated_at is distinct from expected_version then
      raise exception 'Il periodo è stato modificato' using errcode = 'PT409';
    end if;
    update public.crew_memberships set start_date = begins_on, end_date = ends_on,
      updated_at = greatest(clock_timestamp(), existing.updated_at + interval '1 microsecond')
      where organization_id = org and id = target returning * into existing;
  end if;
  return to_jsonb(existing) - 'organization_id';
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Identificativi o date non validi' using errcode = '22023';
end;
$$;

revoke all on function imprelio_private.can_read_crew_memberships(uuid), imprelio_private.can_write_crew_memberships(uuid),
  imprelio_private.crew_members_on(uuid, uuid, date), public.imprelio_crew_membership_write(uuid, jsonb) from public, anon, authenticated;
grant execute on function imprelio_private.can_read_crew_memberships(uuid), public.imprelio_crew_membership_write(uuid, jsonb) to authenticated;
$imprelio_m202611180057$;
  end if;

  if partenza < '202611180058' then
    raise notice 'Applico %', '202611180058_permessi_operativi.sql';
    execute $imprelio_m202611180058$
-- Existing users preserve their organization and role. New operational profiles
-- are opt-in per module. Older functions guarded by has_access stay restricted.
alter table public.organization_members drop constraint organization_members_role_check;
alter table public.organization_members add constraint organization_members_role_check
  check (role in ('admin', 'coordinator', 'personnel', 'site_manager', 'accounting', 'warehouse', 'foreman'));
alter table public.organization_members add column all_sites boolean not null default false,
  add column site_ids uuid[] not null default '{}',
  add constraint organization_members_site_scope check (
    (role = 'foreman' or (not all_sites and cardinality(site_ids) = 0))
    and (not all_sites or cardinality(site_ids) = 0)
    and cardinality(site_ids) <= 500 and array_position(site_ids, null) is null
  );

alter table public.invitations add column role text not null default 'coordinator'
  check (role in ('coordinator', 'personnel', 'site_manager', 'accounting', 'warehouse', 'foreman')),
  add column all_sites boolean not null default false, add column site_ids uuid[] not null default '{}',
  add constraint invitations_site_scope check (
    (role = 'foreman' or (not all_sites and cardinality(site_ids) = 0))
    and (not all_sites or cardinality(site_ids) = 0)
    and cardinality(site_ids) <= 500 and array_position(site_ids, null) is null
  );

create function imprelio_private.organization_role(org uuid)
returns text language sql stable security definer set search_path = '' as $$
  select role from public.organization_members
  where organization_id = org and user_id = (select auth.uid()) and active
$$;

create or replace function imprelio_private.has_access(org uuid, admin_only boolean default false)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(imprelio_private.organization_role(org) = any(
    case when admin_only then array['admin'] else array['admin', 'coordinator'] end), false)
$$;

create function imprelio_private.can_manage_attendance(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(imprelio_private.organization_role(org) in ('admin', 'personnel'), false)
$$;

create function imprelio_private.can_read_attendance(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.has_access(org) or imprelio_private.can_manage_attendance(org)
$$;

create function imprelio_private.can_manage_roster(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.can_manage_attendance(org)
$$;

create function imprelio_private.can_plan(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(imprelio_private.organization_role(org) in ('admin', 'coordinator', 'site_manager', 'foreman'), false)
$$;

create function imprelio_private.can_plan_site(org uuid, site uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.organization_members m
    where m.organization_id = org and m.user_id = (select auth.uid()) and m.active and
      (m.role in ('admin', 'coordinator', 'site_manager') or
        (m.role = 'foreman' and site is not null and (m.all_sites or site = any(m.site_ids))))
  )
$$;

create function imprelio_private.can_view_site(org uuid, site uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.can_plan_site(org, site) or coalesce(
    imprelio_private.organization_role(org) in ('accounting', 'personnel', 'warehouse'), false)
$$;

create function imprelio_private.can_operate_records(org uuid, record_kind text)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.has_access(org) or coalesce(
    (case
      when record_kind in ('employee', 'worker', 'crew') then 'personnel'
      when record_kind in ('article', 'movement') then 'warehouse'
      when record_kind in ('invoice', 'order', 'ddt', 'estimate') then 'accounting'
    end) = imprelio_private.organization_role(org), false)
$$;

create function imprelio_private.can_use_accounts(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.has_access(org) or coalesce(imprelio_private.organization_role(org) = 'accounting', false)
$$;

create function imprelio_private.can_use_stock(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.has_access(org) or coalesce(imprelio_private.organization_role(org) = 'warehouse', false)
$$;

revoke all on function imprelio_private.organization_role(uuid), imprelio_private.can_manage_attendance(uuid),
  imprelio_private.can_read_attendance(uuid), imprelio_private.can_manage_roster(uuid), imprelio_private.can_plan(uuid),
  imprelio_private.can_plan_site(uuid, uuid), imprelio_private.can_view_site(uuid, uuid),
  imprelio_private.can_operate_records(uuid, text), imprelio_private.can_use_accounts(uuid),
  imprelio_private.can_use_stock(uuid) from public, anon, authenticated;
grant execute on function imprelio_private.organization_role(uuid), imprelio_private.can_manage_attendance(uuid),
  imprelio_private.can_read_attendance(uuid), imprelio_private.can_manage_roster(uuid), imprelio_private.can_plan(uuid),
  imprelio_private.can_plan_site(uuid, uuid), imprelio_private.can_view_site(uuid, uuid),
  imprelio_private.can_operate_records(uuid, text), imprelio_private.can_use_accounts(uuid),
  imprelio_private.can_use_stock(uuid) to authenticated;

create or replace function imprelio_private.can_read_crew_memberships(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.can_read_attendance(org)
$$;
create or replace function imprelio_private.can_write_crew_memberships(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select imprelio_private.can_manage_roster(org)
$$;

alter policy organizations_read on public.organizations using (imprelio_private.organization_role(id) is not null);

alter policy sites_read on public.sites using (imprelio_private.can_view_site(organization_id, id)
  and not imprelio_private.is_trashed(organization_id, 'site', id));
alter policy interventions_read on public.interventions using (imprelio_private.can_plan_site(organization_id, site_id)
  and not imprelio_private.is_trashed(organization_id, 'site', site_id));
alter policy attendance_entries_read on public.attendance_entries using (
  imprelio_private.can_read_attendance(organization_id) or
  (kind = 'work' and site_id is not null and imprelio_private.can_plan_site(organization_id, site_id))
);
alter policy operation_records_read on public.operation_records using (imprelio_private.can_operate_records(organization_id, kind)
  and not imprelio_private.is_trashed(organization_id, 'operation', id));
alter policy worker_deadlines_read on public.worker_deadlines using (
  imprelio_private.can_read_attendance(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', worker_id)
  and not imprelio_private.is_trashed(organization_id, 'worker_deadline', id));
alter policy site_staff_assignments_read on public.site_staff_assignments using (
  imprelio_private.can_plan_site(organization_id, site_id)
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', assignee_id));
alter policy programme_equipment_read on public.programme_equipment_assignments using (
  imprelio_private.can_plan_site(organization_id, site_id)
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', assignee_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', article_id));
alter policy scaffold_records_read on public.site_scaffold_records using (
  imprelio_private.can_plan_site(organization_id, site_id) and not imprelio_private.is_trashed(organization_id, 'site', site_id));
alter policy vehicle_assignments_read on public.vehicle_assignments using (
  (imprelio_private.can_use_stock(organization_id) or
    (site_id is not null and imprelio_private.can_plan_site(organization_id, site_id)))
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', assignee_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', vehicle_id));
alter policy vehicle_log_entries_read on public.vehicle_log_entries using (
  imprelio_private.can_use_stock(organization_id)
  and not imprelio_private.is_trashed(organization_id, 'operation', vehicle_id));
alter policy financial_accounts_read on public.financial_accounts using (imprelio_private.can_use_accounts(organization_id));
alter policy financial_entries_read on public.financial_entries using (imprelio_private.can_use_accounts(organization_id));
alter policy estimate_rates_access on public.estimate_rates
  using (imprelio_private.can_use_accounts(organization_id)) with check (imprelio_private.can_use_accounts(organization_id));
alter policy estimate_quotes_access on public.estimate_quotes
  using (imprelio_private.can_use_accounts(organization_id) and not imprelio_private.is_trashed(organization_id, 'site', site_id))
  with check (imprelio_private.can_use_accounts(organization_id) and not imprelio_private.is_trashed(organization_id, 'site', site_id));
alter policy estimate_pdf_files_read on public.estimate_pdf_files using (
  imprelio_private.can_use_accounts(organization_id) and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'estimate_pdf', id));
alter policy document_imports_read on public.document_imports using (
  imprelio_private.can_use_accounts(organization_id)
  and (uploaded_at is not null or created_by = auth.uid())
  and not imprelio_private.is_trashed(organization_id, 'site', site_id)
  and not imprelio_private.is_trashed(organization_id, 'document_import', id));

create or replace function imprelio_private.is_trashed(org uuid, entity text, target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select target is not null and imprelio_private.organization_role(org) is not null and exists (
    select from imprelio_private.trashed_records t
    where t.organization_id = org and t.entity = $2 and t.id = target
  )
$$;

create function imprelio_private.can_manage_site_changes(org uuid, payload jsonb)
returns boolean language sql stable set search_path = '' as $$
  select case payload->>'action'
    when 'site' then imprelio_private.has_access(org) or coalesce(imprelio_private.organization_role(org) = 'site_manager', false)
    when 'job' then imprelio_private.can_plan_site(org, (payload->>'site_id')::uuid)
    when 'jobStatus' then imprelio_private.can_plan_site(org, (payload->>'site_id')::uuid)
    else imprelio_private.has_access(org, true)
  end
$$;

create or replace function imprelio_private.programme_check_site(org uuid, site uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
  if not imprelio_private.can_plan_site(org, site) then
    raise exception 'Cantiere non accessibile per questa assegnazione.' using errcode = '42501';
  end if;
  if not exists (
    select from public.sites where organization_id = org and id = site
  ) or imprelio_private.is_trashed(org, 'site', site) then
    raise exception 'Cantiere non disponibile per questa assegnazione.' using errcode = 'P0002';
  end if;
end;
$$;

-- The weekly grid needs names, hours and basic asset information. It must not
-- grant planning users access to raw contact details or warehouse movements.
create function imprelio_private.programme_reference_records(org uuid)
returns table (organization_id uuid, id uuid, title text, kind text, status text, archived boolean, fields jsonb)
language sql stable security definer set search_path = '' as $$
  select r.organization_id, r.id, r.title, r.kind, r.status, r.archived,
    coalesce((select jsonb_object_agg(f.key, f.value) from jsonb_each(r.fields) f where f.key in (
      'category', 'unit', 'plate', 'serial_number', 'maintenance_from', 'maintenance_to',
      'role', 'qualification', 'specialty', 'team_type'
    )), '{}'::jsonb)
  from public.operation_records r where r.organization_id = org
    and imprelio_private.can_plan(org) and not imprelio_private.is_trashed(org, 'operation', r.id)
    and (r.kind in ('employee', 'worker', 'crew') or (r.kind = 'article' and r.fields->>'category' in ('equipment', 'vehicles')))
$$;

create function imprelio_private.programme_stock(org uuid, articles uuid[])
returns table(article_id uuid, millis text)
language sql stable security definer set search_path = '' as $$
  select balance.article_id, balance.millis
  from public.imprelio_stock_millis(org, articles) balance
  join public.operation_records r on r.organization_id = org and r.id = balance.article_id
    and r.fields->>'category' = 'equipment' and not imprelio_private.is_trashed(org, 'operation', r.id)
  where imprelio_private.can_plan(org)
$$;

revoke all on function imprelio_private.can_manage_site_changes(uuid,jsonb),
  imprelio_private.programme_reference_records(uuid), imprelio_private.programme_stock(uuid,uuid[]) from public, anon, authenticated;
grant execute on function imprelio_private.programme_reference_records(uuid),
  imprelio_private.programme_stock(uuid,uuid[]) to authenticated;

-- Definer writers can see rows outside RLS. Check the actual source and
-- destination rows, including removals and resource updates addressed by ID.
create function imprelio_private.check_planning_record_scope()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'vehicle_assignments' then
    if imprelio_private.can_use_stock(case when tg_op = 'DELETE' then old.organization_id else new.organization_id end) then
      if tg_op = 'DELETE' then return old; end if;
      return new;
    end if;
  end if;
  if auth.uid() is not null and (
    (tg_op <> 'INSERT' and not imprelio_private.can_plan_site(old.organization_id, old.site_id)) or
    (tg_op <> 'DELETE' and not imprelio_private.can_plan_site(new.organization_id, new.site_id))
  ) then raise exception 'Il cantiere non rientra nelle tue assegnazioni.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function imprelio_private.check_planning_record_scope() from public, anon, authenticated;
create trigger a_planning_scope before insert or update or delete on public.site_staff_assignments
  for each row execute function imprelio_private.check_planning_record_scope();
create trigger a_planning_scope before insert or update or delete on public.programme_equipment_assignments
  for each row execute function imprelio_private.check_planning_record_scope();
create trigger a_planning_scope before insert or update or delete on public.vehicle_assignments
  for each row execute function imprelio_private.check_planning_record_scope();
create trigger a_planning_scope before insert or update or delete on public.interventions
  for each row execute function imprelio_private.check_planning_record_scope();

-- Reuse the validated lifecycle and locking of the existing procedures.
-- Only this list of entry points gains role-specific access. Assembly fails if
-- an expected guard changed, so migration drift cannot silently widen access.
do $$
declare
  entry record;
  definition text;
begin
  for entry in select * from (values
    ('public.imprelio_attendance_write(uuid,jsonb)', 'imprelio_private.can_manage_attendance(org)'),
    ('public.imprelio_attendance_create_batch(uuid,jsonb)', 'imprelio_private.can_manage_attendance(org)'),
    ('public.imprelio_operation_write_checked(uuid,jsonb)', 'imprelio_private.can_operate_records(org, payload->>''kind'')'),
    ('imprelio_private.imprelio_operation_write(uuid,jsonb)', 'imprelio_private.can_operate_records(org, payload->>''kind'')'),
    ('public.imprelio_worker_deadline_write(uuid,jsonb)', 'imprelio_private.can_read_attendance(org)'),
    ('imprelio_private.imprelio_worker_deadline_write(uuid,jsonb)', 'imprelio_private.can_read_attendance(org)'),
    ('public.imprelio_finance_write(uuid,jsonb)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_client_write(uuid,jsonb)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_prepare_estimate_pdf(uuid,uuid,uuid,text,integer)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_finish_estimate_pdf(uuid,uuid)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_prepare_document(uuid,uuid,text,text,text,integer,uuid)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_finish_document(uuid,uuid,jsonb)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_attach_estimate_document(uuid,uuid,jsonb)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_create_simple_document_share(uuid,text,uuid,text)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_create_document_share(uuid,text,uuid,text,integer)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_revoke_document_share(uuid,uuid)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_create_advanced_document_share(uuid,text,uuid,text,integer,text,text)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_list_advanced_document_shares(uuid,text,uuid)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_revoke_advanced_document_share(uuid,uuid)', 'imprelio_private.can_use_accounts(org)'),
    ('public.imprelio_scaffold_write(uuid,uuid,jsonb)', 'imprelio_private.can_plan_site(org, site)'),
    ('public.imprelio_vehicle_log_save(uuid,jsonb)', 'imprelio_private.can_use_stock(org)'),
    ('imprelio_private.write_vehicle_booking(uuid,jsonb,boolean,boolean)', '(imprelio_private.can_use_stock(org) or (allow_combined and imprelio_private.can_plan(org)))'),
    ('imprelio_private.write_site_staff_assignment_multi(uuid,jsonb,boolean)', 'imprelio_private.can_plan(org)'),
    ('imprelio_private.programme_write_daily(uuid,jsonb)', 'imprelio_private.can_plan(org)'),
    ('public.imprelio_programme_staff_write_v3(uuid,jsonb)', 'imprelio_private.can_plan(org)'),
    ('public.imprelio_programme_write_v3(uuid,jsonb)', 'imprelio_private.can_plan(org)'),
    ('public.imprelio_programme_write_v4(uuid,jsonb)', 'imprelio_private.can_plan(org)'),
    ('public.imprelio_programme_week(uuid,date,uuid)', 'imprelio_private.can_plan(org)'),
    ('public.imprelio_write(uuid,jsonb)', 'imprelio_private.can_manage_site_changes(org, payload)'),
    ('public.imprelio_intervention_staff(uuid,uuid)', 'imprelio_private.can_plan_site(org, site)')
  ) t(signature, permission)
  loop
    definition := pg_catalog.pg_get_functiondef(entry.signature::regprocedure);
    if strpos(definition, 'imprelio_private.has_access(org)') = 0 then
      raise exception 'Missing organization permission in %', entry.signature;
    end if;
    execute replace(definition, 'imprelio_private.has_access(org)', entry.permission);
  end loop;

  definition := pg_catalog.pg_get_functiondef('imprelio_private.imprelio_write(uuid,jsonb)'::regprocedure);
  if strpos(definition, 'imprelio_private.has_access(org, operation in (''invite'', ''member''))') = 0 then
    raise exception 'Missing organization permission in original site writer';
  end if;
  execute replace(definition, 'imprelio_private.has_access(org, operation in (''invite'', ''member''))',
    'imprelio_private.can_manage_site_changes(org, payload)');

  definition := pg_catalog.pg_get_functiondef('public.imprelio_programme_week(uuid,date,uuid)'::regprocedure);
  definition := replace(definition, 'public.operation_records', 'imprelio_private.programme_reference_records(org)');
  execute replace(definition, 'public.imprelio_stock_millis(org,', 'imprelio_private.programme_stock(org,');

  definition := pg_catalog.pg_get_functiondef('imprelio_private.can_access_document_original(text,boolean)'::regprocedure);
  execute replace(definition, 'imprelio_private.has_access(file.organization_id)', 'imprelio_private.can_use_accounts(file.organization_id)');
end;
$$;

-- One command validates the profile and all the selected sites before saving.
create function public.imprelio_manage_membership(org uuid, payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  next_role text := payload->>'role';
  member_id uuid;
  invited_email text;
  requested_all boolean;
  requested_sites uuid[] := '{}';
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso riservato agli amministratori dell’azienda.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 25000
    or coalesce(operation, '') not in ('invite', 'member', 'memberRole') then
    raise exception 'Operazione profilo non valida.' using errcode = '22023';
  end if;

  perform imprelio_private.lock_live_records(org);
  if operation = 'member' then
    if jsonb_typeof(payload->'active') is distinct from 'boolean' then
      raise exception 'Stato profilo non valido.' using errcode = '22023';
    end if;
    member_id := (payload->>'id')::uuid;
    update public.organization_members m set active = (payload->>'active')::boolean
      where m.organization_id = org and m.user_id = member_id and m.role <> 'admin';
    if not found then raise exception 'Profilo non disponibile.' using errcode = 'P0002'; end if;
    return;
  end if;

  if next_role is null then next_role := 'coordinator'; end if;
  if next_role not in ('coordinator', 'personnel', 'site_manager', 'accounting', 'warehouse', 'foreman')
    or coalesce(jsonb_typeof(payload->'all_sites'), 'boolean') <> 'boolean'
    or coalesce(jsonb_typeof(payload->'site_ids'), 'array') <> 'array' then
    raise exception 'Ruolo o cantieri non validi.' using errcode = '22023';
  end if;
  requested_all := coalesce((payload->>'all_sites')::boolean, false);
  if jsonb_array_length(coalesce(payload->'site_ids', '[]')) > 500 then
    raise exception 'Seleziona al massimo 500 cantieri.' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct ids.value::uuid order by ids.value::uuid), '{}') into requested_sites
    from jsonb_array_elements_text(coalesce(payload->'site_ids', '[]')) ids(value);
  if (next_role <> 'foreman' and (requested_all or cardinality(requested_sites) > 0))
    or (next_role = 'foreman' and requested_all = (cardinality(requested_sites) > 0))
    or exists (
      select from unnest(requested_sites) selected(id)
      where not exists (select from public.sites s where s.organization_id = org and s.id = selected.id
        and not imprelio_private.is_trashed(org, 'site', s.id))
    ) then
    raise exception 'Seleziona cantieri validi della tua azienda.' using errcode = '22023';
  end if;

  if operation = 'invite' then
    invited_email := lower(btrim(payload->>'email'));
    if invited_email is null or length(invited_email) not between 3 and 254 or position('@' in invited_email) < 2 then
      raise exception 'Indirizzo email non valido.' using errcode = '22023';
    end if;
    if exists (select from public.organization_members m where m.organization_id = org and lower(m.email) = invited_email) then
      raise exception 'Questa persona ha già accesso all’azienda.' using errcode = '23505';
    end if;
    insert into public.invitations (organization_id, email, role, all_sites, site_ids)
      values (org, invited_email, next_role, requested_all, requested_sites)
      on conflict (organization_id, email) do nothing;
  else
    member_id := (payload->>'id')::uuid;
    update public.organization_members m set role = next_role, all_sites = requested_all, site_ids = requested_sites
      where m.organization_id = org and m.user_id = member_id and m.role <> 'admin';
    if not found then raise exception 'Profilo non disponibile.' using errcode = 'P0002'; end if;
  end if;
end;
$$;
revoke all on function public.imprelio_manage_membership(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_manage_membership(uuid, jsonb) to authenticated;

create or replace function public.claim_imprelio_invitations()
returns void language plpgsql security definer set search_path = '' as $$
declare verified_email text;
begin
  select lower(u.email) into verified_email from auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null;
  if verified_email is null then return; end if;
  with accepted as (
    delete from public.invitations where email = verified_email returning organization_id, email, role, all_sites, site_ids
  )
  insert into public.organization_members (organization_id, user_id, email, role, all_sites, site_ids)
    select organization_id, auth.uid(), email, role, all_sites, site_ids from accepted
    on conflict (organization_id, user_id) do nothing;
end;
$$;

-- Site staff and warehouse bookings need a shared selector with minimal
-- personnel information. The selected site's full data remains protected.
create function public.imprelio_assignment_subjects(org uuid, site uuid default null)
returns table (id uuid, title text, kind text, status text, archived boolean, fields jsonb)
language sql stable security definer set search_path = '' as $$
  select r.id, r.title, r.kind, r.status, r.archived,
    coalesce((select jsonb_object_agg(f.key, f.value) from jsonb_each(r.fields) f
      where f.key in ('role','qualification','specialty','team_type')), '{}'::jsonb)
  from public.operation_records r where r.organization_id = org and r.kind in ('employee','worker','crew')
    and (case when site is null then imprelio_private.can_use_stock(org)
      else imprelio_private.can_plan_site(org,site) and exists (
        select from public.sites s where s.organization_id = org and s.id = site
          and not imprelio_private.is_trashed(org, 'site', s.id)
      ) end)
    and not imprelio_private.is_trashed(org,'operation',r.id)
$$;
revoke all on function public.imprelio_assignment_subjects(uuid,uuid) from public, anon, authenticated;
grant execute on function public.imprelio_assignment_subjects(uuid,uuid) to authenticated;

-- The stock service still checks bookings across the entire organization, but
-- a foreman cannot learn the other site's name or the account that booked it.
do $$
declare definition text;
begin
  definition := pg_catalog.pg_get_functiondef('imprelio_private.programme_vehicle_conflict(uuid,uuid,uuid,jsonb)'::regprocedure);
  definition := replace(definition, 'select format(''Veicolo già prenotato. %s'', concat_ws(',
    'select case when not imprelio_private.can_plan_site(org, a.site_id) then ''Veicolo già prenotato in quella fascia.''
      else format(''Veicolo già prenotato. %s'', concat_ws(');
  execute replace(definition, E'  ))\n  from public.vehicle_assignments', E'  )) end\n  from public.vehicle_assignments');
end;
$$;

create function imprelio_private.can_use_trash(org uuid, entity text, target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select imprelio_private.has_access(org) or case entity
    when 'site' then imprelio_private.organization_role(org) = 'site_manager'
    when 'client' then imprelio_private.can_use_accounts(org)
    when 'quote' then imprelio_private.can_use_accounts(org)
    when 'estimate_pdf' then imprelio_private.can_use_accounts(org)
    when 'document_import' then imprelio_private.can_use_accounts(org)
    when 'worker_deadline' then imprelio_private.can_manage_roster(org)
    when 'operation' then imprelio_private.can_operate_records(org,
      (select r.kind from public.operation_records r where r.organization_id = org and r.id = target))
    when 'intervention' then imprelio_private.can_plan_site(org, coalesce(
      (select j.site_id from public.interventions j where j.organization_id = org and j.id = target),
      (select (t.snapshot->>'site_id')::uuid from imprelio_private.trashed_records t
        where t.organization_id = org and t.entity = 'intervention' and t.id = target)
    ))
    else false
  end is true
$$;

revoke all on function imprelio_private.can_use_trash(uuid,text,uuid) from public, anon, authenticated;

do $$
declare
  entry text;
  definition text;
begin
  foreach entry in array array['public.imprelio_trash_write(uuid,text,uuid,text)',
    'imprelio_private.trash_existing_records(uuid,text,uuid,text)',
    'imprelio_private.imprelio_trash_write(uuid,text,uuid,text)']
  loop
    definition := pg_catalog.pg_get_functiondef(entry::regprocedure);
    execute replace(definition, 'imprelio_private.has_access(org)', 'imprelio_private.can_use_trash(org, entity, target)');
  end loop;
  definition := pg_catalog.pg_get_functiondef('public.imprelio_trash_list(uuid)'::regprocedure);
  definition := replace(definition, 'not imprelio_private.has_access(org)', 'imprelio_private.organization_role(org) is null');
  execute replace(definition, 'where record.organization_id = org', 'where record.organization_id = org
    and imprelio_private.can_use_trash(org, record.entity, record.id)');
end;
$$;

-- Notification history can outlive a role or site assignment. Re-check the
-- current scope when reading a historic occurrence.
create function imprelio_private.can_read_notification(org uuid, item jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
  select imprelio_private.has_access(org) or case item->>'category'
    when 'workers' then imprelio_private.can_read_attendance(org)
    when 'vehicles' then imprelio_private.can_use_stock(org)
    when 'deadlines' then imprelio_private.can_use_accounts(org)
    when 'estimates' then imprelio_private.can_use_accounts(org)
    when 'agenda' then case
      when item->>'id' ~ '^agenda-incomplete-site:[0-9a-f-]{36}$' and pg_input_is_valid(split_part(item->>'id', ':', 2), 'uuid')
        then imprelio_private.can_plan_site(org, split_part(item->>'id', ':', 2)::uuid)
      when item->>'id' ~ '^agenda(-incomplete)?:[0-9a-f-]{36}$' and pg_input_is_valid(split_part(item->>'id', ':', 2), 'uuid')
        then imprelio_private.can_use_trash(org, 'intervention', split_part(item->>'id', ':', 2)::uuid)
      else false
    end
    else false
  end is true
$$;

revoke all on function imprelio_private.can_read_notification(uuid,jsonb) from public, anon, authenticated;
grant execute on function imprelio_private.can_read_notification(uuid,jsonb) to authenticated;
alter policy notification_history_read on public.notification_history
  using (user_id = (select auth.uid()) and imprelio_private.can_read_notification(organization_id, item));

do $$
declare definition text;
begin
  definition := pg_catalog.pg_get_functiondef('public.imprelio_record_notifications(uuid,jsonb)'::regprocedure);
  definition := replace(definition, 'not imprelio_private.has_access(org)', 'imprelio_private.organization_role(org) is null');
  execute replace(definition,
    'from jsonb_to_recordset(reminders) as row(key text, item jsonb)',
    'from jsonb_to_recordset(reminders) as row(key text, item jsonb)
    where imprelio_private.can_read_notification(org, row.item)');

  definition := pg_catalog.pg_get_functiondef('public.imprelio_pending_estimate_pdfs(uuid)'::regprocedure);
  execute replace(definition, 'if not imprelio_private.has_access(org) then',
    'if imprelio_private.organization_role(org) is not null and not imprelio_private.can_use_accounts(org) then return; end if;
  if not imprelio_private.can_use_accounts(org) then');
end;
$$;

-- A client may be linked to a visible worksite without exposing its
-- address book details to the planning module.
alter policy clients_read on public.clients using (
  imprelio_private.can_use_accounts(organization_id) and not imprelio_private.is_trashed(organization_id, 'client', id));

create function imprelio_private.client_labels(org uuid)
returns table (organization_id uuid, id uuid, name text) language sql stable security definer set search_path = '' as $$
  select c.organization_id, c.id, c.name from public.clients c
  where c.organization_id = org and not imprelio_private.is_trashed(org, 'client', c.id)
    and (imprelio_private.can_use_accounts(org) or imprelio_private.organization_role(org) = 'site_manager' or exists (
      select from public.sites s where s.organization_id = org and s.client_id = c.id
        and not imprelio_private.is_trashed(org, 'site', s.id)
        and imprelio_private.can_plan_site(org, s.id)
    ))
$$;
revoke all on function imprelio_private.client_labels(uuid) from public, anon, authenticated;
grant execute on function imprelio_private.client_labels(uuid) to authenticated;

create function public.imprelio_client_options(org uuid)
returns table (id uuid, name text) language sql stable set search_path = '' as $$
  select c.id, c.name from imprelio_private.client_labels(org) c
$$;
revoke all on function public.imprelio_client_options(uuid) from public, anon, authenticated;
grant execute on function public.imprelio_client_options(uuid) to authenticated;

do $$
declare
  entry text;
  definition text;
begin
  foreach entry in array array['public.imprelio_workspace(uuid,text,text,integer,uuid)',
    'public.imprelio_programme_week(uuid,date,uuid)']
  loop
    definition := pg_catalog.pg_get_functiondef(entry::regprocedure);
    execute replace(definition, 'public.clients', 'imprelio_private.client_labels(org)');
  end loop;
end;
$$;
$imprelio_m202611180058$;
  end if;

  if partenza < '202611180059' then
    raise notice 'Applico %', '202611180059_disponibilita_personale.sql';
    execute $imprelio_m202611180059$
create function imprelio_private.check_staff_availability()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  requested tsmultirange;
  previous tsmultirange;
  absence record;
  details jsonb;
begin
  perform imprelio_private.lock_live_records(new.organization_id);
  select range_agg(imprelio_private.vehicle_booking_window(p.value)) into requested
    from jsonb_array_elements(new.periods) p(value);

  -- Keep unchanged bookings editable when an absence was registered afterwards.
  if tg_op = 'UPDATE' then
    if (new.organization_id, new.site_id, new.assignee_id) = (old.organization_id, old.site_id, old.assignee_id) then
      select range_agg(imprelio_private.vehicle_booking_window(p.value)) into previous
        from jsonb_array_elements(old.periods) p(value);
      requested := requested - coalesce(previous, '{}'::tsmultirange);
    end if;
  end if;
  if isempty(requested) then return new; end if;

  with recipients as (
    select staff.id as person_id, requested as windows
    from public.operation_records staff
    where staff.organization_id = new.organization_id and staff.id = new.assignee_id
      and staff.kind in ('employee', 'worker') and not staff.archived
    union all
    select member.person_id, requested * tsmultirange(tsrange(
      member.start_date::timestamp, (member.end_date + 1)::timestamp, '[)'))
    from public.crew_memberships member
    where member.organization_id = new.organization_id and member.crew_id = new.assignee_id
  )
  select entry.id, entry.person_id, entry.work_date, entry.kind, entry.start_time, entry.end_time, person.title
    into absence
  from recipients recipient
  join public.operation_records person on person.organization_id = new.organization_id and person.id = recipient.person_id
    and not person.archived and not imprelio_private.is_trashed(new.organization_id, 'operation', person.id)
  cross join lateral unnest(recipient.windows) as requested_window(span)
  join public.attendance_entries entry on entry.organization_id = new.organization_id and entry.person_id = recipient.person_id
    and entry.work_date between lower(requested_window.span)::date and upper(requested_window.span)::date
    and entry.kind <> 'work'
    and requested_window.span && tsrange(entry.work_date + coalesce(entry.start_time, time '00:00'),
      entry.work_date + coalesce(entry.end_time, time '24:00'), '[)')
  order by entry.work_date, entry.start_time nulls first, person.title, entry.id
  limit 1;

  if found then
    details := jsonb_build_object('person_name', absence.title, 'work_date', absence.work_date,
      'start_time', to_char(absence.work_date + absence.start_time, 'HH24:MI'),
      'end_time', to_char(absence.work_date + absence.end_time, 'HH24:MI'));
    if imprelio_private.can_manage_attendance(new.organization_id) then
      details := details || jsonb_build_object('absence', jsonb_build_object(
        'entry_id', absence.id, 'person_id', absence.person_id, 'kind', absence.kind));
    end if;
    raise exception 'La persona non è disponibile nelle ore selezionate.' using errcode = 'PZ059', detail = details::text;
  end if;
  return new;
end;
$$;

revoke all on function imprelio_private.check_staff_availability() from public, anon, authenticated;
create trigger staff_availability before insert or update of organization_id, site_id, assignee_id, periods
  on public.site_staff_assignments for each row execute function imprelio_private.check_staff_availability();

create function public.imprelio_programme_availability(org uuid, week_start date, site_filter uuid default null)
returns table (assignment_id uuid, work_date date, absent boolean, parallel boolean)
language sql stable security definer set search_path = '' as $$
  with roster as materialized (
    select assignment.id, assignment.site_id, permitted.value as visible, day.value as work_day,
      case when assignee.kind = 'crew' then member.person_id else assignee.id end as person_id,
      tsrange(day.value + coalesce((slot.value->>'start_time')::time, time '00:00'),
        day.value + coalesce((slot.value->>'end_time')::time, time '24:00'), '[)') as span
    from public.site_staff_assignments assignment
    join public.operation_records assignee on assignee.organization_id = org and assignee.id = assignment.assignee_id
      and not assignee.archived
    cross join lateral (select imprelio_private.can_plan_site(org, assignment.site_id)
      and (site_filter is null or assignment.site_id = site_filter) as value) permitted
    cross join lateral jsonb_array_elements(assignment.periods) slot(value)
    cross join lateral (select week_start + step as value from generate_series(0, 6) step
      where week_start + step between (slot.value->>'start_date')::date and (slot.value->>'end_date')::date) day
    left join lateral imprelio_private.crew_members_on(org, assignment.assignee_id, day.value) member
      on assignee.kind = 'crew'
    where assignment.organization_id = org and imprelio_private.can_plan(org)
      and not imprelio_private.is_trashed(org, 'site', assignment.site_id)
      and not imprelio_private.is_trashed(org, 'operation', assignment.assignee_id)
  ), flags as (
    select r.id, r.work_day,
      exists (select from public.attendance_entries entry
        where entry.organization_id = org and entry.person_id = r.person_id and entry.work_date = r.work_day and entry.kind <> 'work'
          and r.span && tsrange(entry.work_date + coalesce(entry.start_time, time '00:00'),
            entry.work_date + coalesce(entry.end_time, time '24:00'), '[)')) as absent,
      exists (select from roster other
        where other.person_id = r.person_id and other.work_day = r.work_day and other.site_id <> r.site_id and other.span && r.span) as parallel
    from roster r
    join public.operation_records staff on staff.organization_id = org and staff.id = r.person_id and not staff.archived
    where r.visible and not imprelio_private.is_trashed(org, 'operation', r.person_id)
  )
  select id, work_day, bool_or(absent), bool_or(parallel)
  from flags where absent or parallel group by id, work_day
$$;

revoke all on function public.imprelio_programme_availability(uuid, date, uuid) from public, anon, authenticated;
grant execute on function public.imprelio_programme_availability(uuid, date, uuid) to authenticated;
$imprelio_m202611180059$;
  end if;

  if partenza < '202611180060' then
    raise notice 'Applico %', '202611180060_proposte_presenze.sql';
    execute $imprelio_m202611180060$
create table imprelio_private.attendance_reviews (
  organization_id uuid not null references public.organizations on delete cascade,
  proposal_id text not null,
  person_id uuid not null,
  work_date date not null,
  site_id uuid not null,
  decision text not null check (decision in ('confirm', 'dismiss')),
  replacement jsonb,
  sources jsonb not null,
  attendance_id uuid,
  reviewed_by uuid,
  reviewed_at timestamptz not null default now(),
  primary key (organization_id, proposal_id)
);

create index attendance_reviews_period on imprelio_private.attendance_reviews
  (organization_id, work_date, person_id);
alter table imprelio_private.attendance_reviews enable row level security;
revoke all on imprelio_private.attendance_reviews from public, anon, authenticated;

create table imprelio_private.attendance_changes (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations on delete cascade,
  attendance_id uuid not null,
  changed_by uuid,
  changed_at timestamptz not null default now(),
  previous_entry jsonb,
  current_entry jsonb
);
create index attendance_changes_entry on imprelio_private.attendance_changes
  (organization_id, attendance_id, id);
alter table imprelio_private.attendance_changes enable row level security;
revoke all on imprelio_private.attendance_changes from public, anon, authenticated;

create function imprelio_private.record_attendance_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old is distinct from new then
    insert into imprelio_private.attendance_changes
      (organization_id, attendance_id, changed_by, previous_entry, current_entry)
    values (coalesce(new.organization_id, old.organization_id), coalesce(new.id, old.id),
      auth.uid(), to_jsonb(old), to_jsonb(new));
  end if;
  return coalesce(new, old);
end;
$$;
create trigger attendance_track_change after insert or update or delete on public.attendance_entries
  for each row execute function imprelio_private.record_attendance_change();

alter function public.imprelio_attendance_write(uuid,jsonb) set schema imprelio_private;
revoke all on function imprelio_private.imprelio_attendance_write(uuid,jsonb) from public, anon, authenticated;

create function public.imprelio_attendance_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.can_manage_attendance(org) then
    raise exception 'Rettifica riservata alla gestione del personale.' using errcode = '42501';
  end if;
  perform imprelio_private.lock_live_records(org);
  if payload->'acknowledged_medical_change' is distinct from 'true'::jsonb
    and exists (
      select 1 from public.attendance_entries e
      where e.organization_id = org and e.id = (payload->>'id')::uuid
        and (e.kind = 'sick' or (payload->>'action' = 'save' and payload->>'kind' = 'sick'))
    ) then
    raise exception 'Conferma espressamente la rettifica della malattia.' using errcode = 'PT422';
  end if;
  return imprelio_private.imprelio_attendance_write(org, payload - 'acknowledged_medical_change');
exception when invalid_text_representation then
  raise exception 'Identificativo della registrazione non valido.' using errcode = '22023';
end;
$$;
revoke all on function public.imprelio_attendance_write(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_attendance_write(uuid,jsonb) to authenticated;

create function imprelio_private.attendance_hhmm(minutes integer)
returns text language sql immutable strict set search_path = '' as $$
  select lpad((minutes / 60)::text, 2, '0') || ':' || lpad((minutes % 60)::text, 2, '0')
$$;

-- Programma and Cantieri both write site_staff_assignments. Resources never create time candidates.
create function imprelio_private.attendance_sources(org uuid, first_day date, last_day date,
  only_person uuid)
returns table (person_id uuid, work_date date, site_id uuid, starts integer, ends integer,
  source jsonb, signature text, issue text)
language sql stable set search_path = '' as $$
  with scheduled as (
    select 'programme'::text as kind, assignment.id, assignment.site_id,
      day.value::date as work_date, assignment.assignee_id,
      (period.value->>'start_time')::time as begins, (period.value->>'end_time')::time as finishes
    from public.site_staff_assignments assignment
    cross join lateral jsonb_array_elements(assignment.periods) period(value)
    cross join lateral generate_series(
      greatest(first_day, (period.value->>'start_date')::date)::timestamp,
      least(last_day, (period.value->>'end_date')::date)::timestamp, interval '1 day') day(value)
    where assignment.organization_id = org
      and not imprelio_private.is_trashed(org, 'site', assignment.site_id)
      and (imprelio_private.can_read_attendance(org) or imprelio_private.can_plan_site(org, assignment.site_id))
    union all
    select 'intervention', job.id, job.site_id, job.due_date, assignee.id, job.time, job.end_time
    from public.interventions job left join lateral unnest(job.assignee_ids) assignee(id) on true
    where job.organization_id = org and job.due_date between first_day and last_day
      and job.status in ('scheduled', 'progress', 'done')
      and not imprelio_private.is_trashed(org, 'site', job.site_id)
      and (imprelio_private.can_read_attendance(org) or imprelio_private.can_plan_site(org, job.site_id))
  ), resolved as (
    select s.*, person.id as person_id, case
      when s.assignee_id is null or assignee.id is null then 'missing_person'
      when assignee.kind = 'crew' and member.person_id is null then 'missing_roster'
      when person.id is null or person.archived or imprelio_private.is_trashed(org, 'operation', person.id) then 'unavailable_person'
      when s.begins is null or s.finishes is null or s.finishes <= s.begins then 'missing_hours'
      end as issue
    from scheduled s
    left join public.operation_records assignee on assignee.organization_id = org and assignee.id = s.assignee_id
    left join lateral imprelio_private.crew_members_on(org, s.assignee_id, s.work_date) member
      on assignee.kind = 'crew'
    left join public.operation_records person on person.organization_id = org
      and person.id = case when assignee.kind = 'crew' then member.person_id else assignee.id end
      and person.kind in ('employee', 'worker')
    where only_person is null or person.id = only_person
  )
  select distinct r.person_id, r.work_date, r.site_id,
    (extract(epoch from r.begins) / 60)::integer, (extract(epoch from r.finishes) / 60)::integer,
    jsonb_build_object('kind', r.kind, 'id', r.id, 'site_id', r.site_id),
    md5(jsonb_build_array(r.kind, r.id, r.site_id, r.work_date, r.person_id, r.begins, r.finishes)::text), r.issue
  from resolved r
$$;

create function imprelio_private.attendance_proposals(org uuid, first_day date, last_day date,
  only_person uuid, local_now timestamp)
returns table (item jsonb, signatures text[])
language sql stable set search_path = '' as $$
  with sources as materialized (
    select * from imprelio_private.attendance_sources(org, first_day, last_day, only_person)
  ), timed as materialized (
    select * from sources where issue is null
  ), official as materialized (
    select a.person_id, a.work_date, a.kind, a.site_id,
      coalesce((extract(epoch from a.start_time) / 60)::integer, 0) as starts,
      coalesce((extract(epoch from a.end_time) / 60)::integer, 1440) as ends
    from public.attendance_entries a where a.organization_id = org
      and a.work_date between first_day and last_day
      and (only_person is null or a.person_id = only_person)
  ), reviewed_ranges as materialized (
    select r.person_id, r.work_date,
      (extract(epoch from (c.item->>'start_time')::time) / 60)::integer as starts,
      (extract(epoch from (c.item->>'end_time')::time) / 60)::integer as ends
    from imprelio_private.attendance_reviews r
    cross join lateral (select r.sources->'proposal' as item) c
    where r.organization_id = org and r.work_date between first_day and last_day
      and (only_person is null or r.person_id = only_person)
  ), boundaries as (
    select t.person_id, t.work_date, t.starts as minute from timed t
    union select t.person_id, t.work_date, t.ends from timed t
    union select a.person_id, a.work_date, a.starts from official a
    union select a.person_id, a.work_date, a.ends from official a
    union select r.person_id, r.work_date, r.starts from reviewed_ranges r
    union select r.person_id, r.work_date, r.ends from reviewed_ranges r
  ), segments as (
    select b.person_id, b.work_date, b.minute as starts,
      lead(b.minute) over (partition by b.person_id, b.work_date order by b.minute) as ends
    from boundaries b
  ), contributions as materialized (
    select x.person_id, x.work_date, t.site_id, x.starts, x.ends, t.ends as source_end, t.source, t.signature
    from segments x
    join timed t on (t.person_id, t.work_date) = (x.person_id, x.work_date)
      and t.starts <= x.starts and t.ends >= x.ends
    where not exists (select 1 from imprelio_private.attendance_reviews r
      where r.organization_id = org and r.person_id = x.person_id and r.work_date = x.work_date
        and (r.sources->'proposal'->>'site_id')::uuid = t.site_id
        and (extract(epoch from (r.sources->'proposal'->>'start_time')::time) / 60)::integer <= x.starts
        and (extract(epoch from (r.sources->'proposal'->>'end_time')::time) / 60)::integer >= x.ends
        and (r.sources->'signatures') ? t.signature)
  ), with_competition as (
    select c.*, min(c.site_id::text) over slot <> max(c.site_id::text) over slot as conflicts
    from contributions c
    window slot as (partition by c.person_id, c.work_date, c.starts, c.ends)
  ), covered as (
    select x.person_id, x.work_date, x.site_id, x.starts, x.ends,
      case
        when not bool_or(x.work_date + make_interval(mins => x.source_end) <= local_now) then 'planned'
        when a.kind is not null or x.conflicts then 'conflict'
        else 'pending'
      end as status,
      case when a.kind = 'work' then 'confirmed_elsewhere'
        when a.kind is not null then 'registered_absence'
        when x.conflicts then 'multiple_sites' end as reason,
      jsonb_agg(distinct jsonb_build_object('ref', x.source, 'signature', x.signature)) as refs
    from with_competition x
    left join lateral (
      select a.kind, a.site_id from public.attendance_entries a
      where a.organization_id = org and a.person_id = x.person_id and a.work_date = x.work_date
        and coalesce((extract(epoch from a.start_time) / 60)::integer, 0) <= x.starts
        and coalesce((extract(epoch from a.end_time) / 60)::integer, 1440) >= x.ends
      limit 1
    ) a on true
    where x.ends is not null
      and not (a.kind is not distinct from 'work' and a.site_id is not distinct from x.site_id)
    group by x.person_id, x.work_date, x.site_id, x.starts, x.ends, x.conflicts, a.kind
  ), islands as (
    select c.*, sum(gap) over (
      partition by person_id, work_date, site_id, status, reason order by starts) as island
    from (
      select c.*, case when lag(ends) over
        (partition by person_id, work_date, site_id, status, reason order by starts) = starts then 0 else 1 end as gap
      from covered c
    ) c
  ), candidates as (
    select c.person_id, c.work_date, c.site_id, min(c.starts) as starts, max(c.ends) as ends, c.status, c.reason,
      jsonb_agg(distinct t.value->'ref' order by t.value->'ref') as refs,
      array_agg(distinct t.value->>'signature' order by t.value->>'signature') as fingerprints
    from islands c cross join lateral jsonb_array_elements(c.refs) t(value)
    group by c.person_id, c.work_date, c.site_id, c.status, c.reason, c.island
    union all
    select s.person_id, s.work_date, s.site_id, s.starts, s.ends, 'incomplete', s.issue,
      jsonb_build_array(s.source), array[s.signature]
    from sources s where s.issue is not null
  ), identified as (
    select c.*, md5(jsonb_build_array(org, c.person_id, c.work_date, c.site_id, c.starts, c.ends,
      c.fingerprints, c.reason)::text) as proposal_id
    from candidates c
  ), current_signatures as (
    select t.person_id, t.work_date, jsonb_agg(t.signature) as signatures
    from timed t group by t.person_id, t.work_date
  ), changed as (
    select r.proposal_id, r.person_id, r.work_date, r.site_id, r.sources
    from imprelio_private.attendance_reviews r
    join public.attendance_entries a on a.organization_id = org and a.id = r.attendance_id
    left join current_signatures s on s.person_id = r.person_id and s.work_date = r.work_date
    where r.organization_id = org and r.decision = 'confirm' and r.work_date between first_day and last_day
      and (only_person is null or r.person_id = only_person)
      and (imprelio_private.can_read_attendance(org) or imprelio_private.can_plan_site(org, r.site_id))
      and not (coalesce(s.signatures, '[]'::jsonb) @> (r.sources->'signatures'))
  )
  select jsonb_build_object('id', p.proposal_id, 'person_id', coalesce(p.person_id::text, ''),
    'work_date', p.work_date, 'site_id', p.site_id, 'start_time', imprelio_private.attendance_hhmm(p.starts),
    'end_time', imprelio_private.attendance_hhmm(p.ends), 'status', p.status, 'reason', p.reason, 'sources', p.refs),
    p.fingerprints
  from identified p
  where not exists (select 1 from imprelio_private.attendance_reviews r
    where r.organization_id = org and r.proposal_id = p.proposal_id)
  union all
  select jsonb_build_object('id', md5(c.proposal_id || ':changed'), 'person_id', c.person_id,
    'work_date', c.work_date, 'site_id', c.site_id, 'start_time', null, 'end_time', null,
    'status', 'incomplete', 'reason', 'source_changed', 'sources', c.sources->'refs'), array[]::text[]
  from changed c
$$;

create function public.imprelio_attendance_proposals(org uuid, date_from date, date_to date,
  person uuid default null, site uuid default null, chosen_day date default null, after_id text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
  local_now timestamp := statement_timestamp() at time zone 'Europe/Rome';
  cursor_day date;
  cursor_id text := after_id;
begin
  if not (imprelio_private.can_read_attendance(org)
    or (site is not null and imprelio_private.can_plan_site(org, site))) then
    raise exception 'Presenze non accessibili.' using errcode = '42501';
  end if;
  if date_from is null or date_to is null or date_to - date_from not between 0 and 30
    or (chosen_day is not null and chosen_day not between date_from and date_to)
    or (after_id is not null and after_id !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2}~)?[0-9a-f]{32}$') then
    raise exception 'Periodo non valido.' using errcode = '22023';
  end if;
  if strpos(after_id, '~') > 0 then
    cursor_day := split_part(after_id, '~', 1)::date;
    cursor_id := split_part(after_id, '~', 2);
    if cursor_day not between date_from and date_to or (chosen_day is not null and cursor_day <> chosen_day) then
      raise exception 'Pagina non disponibile per il periodo selezionato.' using errcode = '22023';
    end if;
  end if;
  with proposals as materialized (
    select distinct p.item from imprelio_private.attendance_proposals(org,
      case when after_id is not null then coalesce(chosen_day, cursor_day, date_from) else date_from end,
      case when after_id is not null then coalesce(chosen_day, date_to) else date_to end, person, local_now) p
    where site is null or (p.item->>'site_id')::uuid = site
  ), current_page as (
    select item, item->>'work_date' as work_day, item->>'id' as id from proposals
    where (chosen_day is null or item->>'work_date' = chosen_day::text)
      and (cursor_id is null or
        (cursor_day is null and item->>'id' > cursor_id) or
        (cursor_day is not null and (item->>'work_date', item->>'id') > (cursor_day::text, cursor_id)))
    order by work_day, id limit 501
  ), page_data as (
    select item, work_day || '~' || id as cursor, row_number() over (order by work_day, id) as position from current_page
  ), day_counts as (
    select item->>'work_date' as work_day, jsonb_build_object(
      'planned', count(*) filter (where item->>'status' = 'planned'),
      'pending', count(*) filter (where item->>'status' = 'pending'),
      'issue', count(*) filter (where item->>'status' in ('conflict', 'incomplete'))) as counts
    from proposals where after_id is null group by item->>'work_date'
  )
  select jsonb_build_object('proposals', coalesce(jsonb_agg(item order by position) filter (where position <= 500), '[]'::jsonb),
    'next', case when count(*) > 500 then max(cursor) filter (where position = 500) end,
    'counts', coalesce((select jsonb_object_agg(d.work_day, d.counts) from day_counts d), '{}'::jsonb),
    'confirmedMinutes', case when after_id is null then coalesce((select sum(extract(epoch from (a.end_time - a.start_time)) / 60)
      from public.attendance_entries a where a.organization_id = org and a.kind = 'work'
        and a.work_date between date_from and date_to
        and (person is null or a.person_id = person) and (site is null or a.site_id = site)), 0) end)
  into result from page_data;
  return result;
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'Data della pagina non valida.' using errcode = '22023';
end;
$$;

create function public.imprelio_review_attendance_proposals(org uuid, decision text, items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  proposal jsonb;
  request_item jsonb;
  replacement jsonb;
  saved jsonb;
  previous imprelio_private.attendance_reviews%rowtype;
  source_signatures text[];
  unique_ids text[] := array[]::text[];
  entries jsonb := '[]'::jsonb;
  target text;
  day date;
  person uuid;
  local_now timestamp := statement_timestamp() at time zone 'Europe/Rome';
  starts text;
  ends text;
  site uuid;
begin
  if not imprelio_private.can_manage_attendance(org) then
    raise exception 'Conferma riservata alla gestione del personale.' using errcode = '42501';
  end if;
  if decision is null or decision not in ('confirm', 'dismiss') or jsonb_typeof(items) is distinct from 'array' then
    raise exception 'Richiesta non valida.' using errcode = '22023';
  end if;
  if jsonb_array_length(items) not between 1 and 400 or octet_length(items::text) > 160000 then
    raise exception 'Numero di fasce non valido.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  -- Resolve one snapshot per requested day. Earlier confirmations in this same
  -- batch may split later rows; validate the selection before making any change.
  with targets as (
    select (i.value->>'work_date')::date as work_day,
      case when count(distinct i.value->>'person_id') = 1 then min(i.value->>'person_id')::uuid end as person_id
    from jsonb_array_elements(items) i(value) group by (i.value->>'work_date')::date
  ), candidates as (
    select p.item, p.signatures
    from targets t cross join lateral imprelio_private.attendance_proposals(
      org, t.work_day, t.work_day, t.person_id, local_now) p
  )
  select coalesce(jsonb_object_agg(c.item->>'id', jsonb_build_object('item', c.item, 'signatures', c.signatures)), '{}'::jsonb)
  into saved from candidates c
  where (c.item->>'id') in (select i.value->>'id' from jsonb_array_elements(items) i(value));

  for request_item in select value from jsonb_array_elements(items) loop
    target := request_item->>'id';
    day := (request_item->>'work_date')::date;
    person := (request_item->>'person_id')::uuid;
    replacement := nullif(request_item->'replacement', 'null'::jsonb);
    if target is null or target !~ '^[0-9a-f]{32}$' or target = any(unique_ids) or day is null or person is null
      or (replacement is not null and (decision = 'dismiss' or jsonb_typeof(replacement) <> 'object')) then
      raise exception 'Fascia selezionata non valida.' using errcode = '22023';
    end if;
    unique_ids := array_append(unique_ids, target);
    select * into previous from imprelio_private.attendance_reviews r
      where r.organization_id = org and r.proposal_id = target;
    if found then
      if previous.decision <> decision or previous.replacement is distinct from replacement
        or previous.person_id <> person or previous.work_date <> day then
        raise exception 'Fascia già verificata. Aggiorna il calendario.' using errcode = 'PT409';
      end if;
      if previous.attendance_id is not null then
        entries := entries || coalesce((select jsonb_agg(to_jsonb(a) - 'organization_id')
          from public.attendance_entries a where a.organization_id = org and a.id = previous.attendance_id), '[]'::jsonb);
      end if;
      continue;
    end if;
    proposal := saved->target->'item';
    if proposal is null or proposal->>'person_id' <> person::text or proposal->>'work_date' <> day::text
      or proposal->>'status' not in ('pending', 'conflict') then
      raise exception 'Le fasce selezionate sono cambiate. Aggiorna il calendario.' using errcode = 'PT409';
    end if;
    if decision = 'confirm' and proposal->>'status' = 'conflict' and replacement is null then
      raise exception 'Risolvi il conflitto prima di confermare.' using errcode = 'PT409';
    end if;
    select array_agg(x.value) into source_signatures from jsonb_array_elements_text(saved->target->'signatures') x(value);
    site := coalesce((replacement->>'site_id')::uuid, (proposal->>'site_id')::uuid);
    starts := coalesce(replacement->>'start_time', proposal->>'start_time');
    ends := coalesce(replacement->>'end_time', proposal->>'end_time');
    if decision = 'confirm' then
      if day + ends::time > local_now then
        raise exception 'La fascia deve essere terminata.' using errcode = 'PT409';
      end if;
      with entry as (
        select public.imprelio_attendance_write(org, jsonb_build_object(
          'action', 'save', 'id', gen_random_uuid(), 'person_id', person, 'work_date', day,
          'kind', 'work', 'start_time', starts, 'end_time', ends, 'workplace', 'site', 'site_id', site)) - 'organization_id' as value
      ) select entries || entry.value into entries from entry;
    end if;
    insert into imprelio_private.attendance_reviews
      (organization_id, proposal_id, person_id, work_date, site_id, decision, replacement, sources, attendance_id, reviewed_by)
    values (org, target, person, day, site, decision, replacement,
      jsonb_build_object('refs', proposal->'sources', 'signatures', source_signatures, 'proposal', proposal),
      case when decision = 'confirm' then (entries->-1->>'id')::uuid end, auth.uid());
  end loop;
  return entries;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Data, orario o identificativo non valido.' using errcode = '22023';
end;
$$;

revoke all on function imprelio_private.record_attendance_change(),
  imprelio_private.attendance_hhmm(integer),
  imprelio_private.attendance_sources(uuid,date,date,uuid),
  imprelio_private.attendance_proposals(uuid,date,date,uuid,timestamp)
  from public, anon, authenticated;
revoke all on function public.imprelio_attendance_proposals(uuid,date,date,uuid,uuid,date,text),
  public.imprelio_review_attendance_proposals(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_attendance_proposals(uuid,date,date,uuid,uuid,date,text),
  public.imprelio_review_attendance_proposals(uuid,text,jsonb) to authenticated;
$imprelio_m202611180060$;
  end if;

  if partenza < '202611180061' then
    raise notice 'Applico %', '202611180061_consuntivo_cantieri.sql';
    execute $imprelio_m202611180061$
create table imprelio_private.site_period_budgets (
  organization_id uuid not null,
  site_id uuid not null,
  date_from date not null,
  date_to date not null,
  revenue_cents bigint not null check (revenue_cents between 0 and 999999999999),
  cost_cents bigint not null check (cost_cents between 0 and 999999999999),
  updated_at timestamptz not null default now(),
  primary key (organization_id, site_id, date_from, date_to),
  foreign key (organization_id, site_id) references public.sites (organization_id, id) on delete cascade,
  check (date_from <= date_to)
);

create table imprelio_private.person_hourly_costs (
  organization_id uuid not null,
  person_id uuid not null,
  effective_from date not null,
  hourly_cents bigint not null check (hourly_cents between 0 and 999999999),
  updated_at timestamptz not null default now(),
  primary key (organization_id, person_id, effective_from),
  foreign key (organization_id, person_id) references public.operation_records (organization_id, id) on delete cascade
);

create table imprelio_private.site_cost_changes (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations on delete cascade,
  source text not null,
  prior jsonb,
  saved jsonb,
  actor uuid,
  changed_at timestamptz not null default now()
);

alter table imprelio_private.site_period_budgets enable row level security;
alter table imprelio_private.person_hourly_costs enable row level security;
alter table imprelio_private.site_cost_changes enable row level security;
revoke all on imprelio_private.site_period_budgets, imprelio_private.person_hourly_costs,
  imprelio_private.site_cost_changes from public, anon, authenticated;

create function imprelio_private.can_manage_site_costs(org uuid)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(imprelio_private.organization_role(org) in ('admin','accounting'), false)
$$;

create function imprelio_private.record_site_cost_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old is distinct from new and exists (
    select from public.organizations o where o.id = coalesce(new.organization_id, old.organization_id)
  ) then
    insert into imprelio_private.site_cost_changes (organization_id, source, prior, saved, actor)
    values (coalesce(new.organization_id, old.organization_id), tg_table_name, to_jsonb(old), to_jsonb(new), auth.uid());
  end if;
  return coalesce(new, old);
end;
$$;

create trigger site_period_budgets_history after insert or update or delete on imprelio_private.site_period_budgets
  for each row execute function imprelio_private.record_site_cost_change();
create trigger person_hourly_costs_history after insert or update or delete on imprelio_private.person_hourly_costs
  for each row execute function imprelio_private.record_site_cost_change();

create function public.imprelio_site_cost_report(org uuid, target_site uuid, start_date date, end_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if not imprelio_private.can_manage_site_costs(org) then
    raise exception 'Consuntivo non accessibile.' using errcode = '42501';
  end if;
  if start_date is null or end_date is null or end_date < start_date then
    raise exception 'Controlla le date del periodo.' using errcode = '22023';
  end if;
  if not exists (select from public.sites s where s.organization_id = org and s.id = target_site
    and not imprelio_private.is_trashed(org, 'site', target_site)) then
    raise exception 'Cantiere non disponibile.' using errcode = 'P0002';
  end if;

  with invoices as (
    select coalesce(sum(r.net) filter (where r.direction = 'outgoing'), 0)::text as revenue_cents,
      coalesce(sum(r.net) filter (where r.direction = 'incoming'), 0)::text as expenses_cents,
      count(*) filter (where r.direction = 'outgoing' and r.net is not null) as revenue_count,
      count(*) filter (where r.direction = 'incoming' and r.net is not null) as expenses_count,
      count(*) filter (where r.incomplete) as incomplete_count
    from imprelio_private.report_invoices(org, start_date, end_date, target_site, current_date, 'issued') r
  ), budget as (
    select b.revenue_cents::text, b.cost_cents::text from imprelio_private.site_period_budgets b
    where (b.organization_id, b.site_id, b.date_from, b.date_to) = (org, target_site, start_date, end_date)
  ), days as (
    select a.person_id, a.work_date, sum(extract(epoch from (a.end_time - a.start_time)) / 60)::bigint as minutes
    from public.attendance_entries a where a.organization_id = org and a.site_id = target_site
      and a.kind = 'work' and a.workplace = 'site' and a.work_date between start_date and end_date
      and a.work_date + a.end_time <= (statement_timestamp() at time zone 'Europe/Rome')
    group by a.person_id, a.work_date
  ), labor as (
    select d.person_id, sum(d.minutes)::bigint as minutes,
      coalesce(sum(d.minutes) filter (where cost.hourly_cents is null), 0)::bigint as unpriced_minutes,
      coalesce(sum(round(d.minutes::numeric * cost.hourly_cents / 60)), 0)::text as cost_cents
    from days d
    left join lateral (
      select c.hourly_cents from imprelio_private.person_hourly_costs c
      where c.organization_id = org and c.person_id = d.person_id and c.effective_from <= d.work_date
      order by c.effective_from desc limit 1
    ) cost on true
    group by d.person_id
  ), people as (
    select l.*, r.title as name, coalesce((
      select jsonb_agg(jsonb_build_object('effective_from', c.effective_from, 'hourly_cents', c.hourly_cents::text)
        order by c.effective_from desc)
      from imprelio_private.person_hourly_costs c
      where c.organization_id = org and c.person_id = l.person_id
    ), '[]'::jsonb) as rates
    from labor l join public.operation_records r on r.organization_id = org and r.id = l.person_id
  )
  select jsonb_build_object('invoices', (select to_jsonb(i) from invoices i), 'budget', (select to_jsonb(b) from budget b),
    'people', coalesce((select jsonb_agg(to_jsonb(p) order by p.name, p.person_id) from people p), '[]'::jsonb)) into result;
  return result;
end;
$$;

create function public.imprelio_write_site_cost(org uuid, payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  site uuid;
  person uuid;
  first_day date;
  last_day date;
  revenue bigint;
  cost bigint;
begin
  if not imprelio_private.can_manage_site_costs(org) then
    raise exception 'Consuntivo non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 1024 then
    raise exception 'Dati non validi.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  if operation = 'budget' then
    site := (payload->>'site_id')::uuid;
    first_day := imprelio_private.report_iso_date(payload->>'date_from');
    last_day := imprelio_private.report_iso_date(payload->>'date_to');
    revenue := (payload->>'revenue_cents')::bigint;
    cost := (payload->>'cost_cents')::bigint;
    if first_day is null or last_day is null or last_day < first_day
      or revenue is null or revenue not between 0 and 999999999999
      or cost is null or cost not between 0 and 999999999999 then
      raise exception 'Controlla date e importi.' using errcode = '22023';
    end if;
    if not exists (select from public.sites s where s.organization_id = org and s.id = site
      and not imprelio_private.is_trashed(org, 'site', site)) then
      raise exception 'Cantiere non disponibile.' using errcode = 'P0002';
    end if;
    insert into imprelio_private.site_period_budgets as existing
      (organization_id, site_id, date_from, date_to, revenue_cents, cost_cents)
    values (org, site, first_day, last_day, revenue, cost)
    on conflict (organization_id, site_id, date_from, date_to)
    do update set revenue_cents = excluded.revenue_cents, cost_cents = excluded.cost_cents, updated_at = clock_timestamp()
    where (existing.revenue_cents, existing.cost_cents) is distinct from (excluded.revenue_cents, excluded.cost_cents);
  elsif operation in ('rate', 'remove_rate') then
    person := (payload->>'person_id')::uuid;
    first_day := imprelio_private.report_iso_date(payload->>'effective_from');
    cost := (payload->>'hourly_cents')::bigint;
    if first_day is null or (operation = 'rate' and (cost is null or cost not between 0 and 999999999)) then
      raise exception 'Controlla data e tariffa.' using errcode = '22023';
    end if;
    if not exists (select from public.operation_records r where r.organization_id = org and r.id = person
      and r.kind in ('employee','worker')) then
      raise exception 'Persona non disponibile.' using errcode = 'P0002';
    end if;
    if operation = 'remove_rate' then
      delete from imprelio_private.person_hourly_costs as existing
      where (existing.organization_id, existing.person_id, existing.effective_from) = (org, person, first_day);
    else
      insert into imprelio_private.person_hourly_costs as existing (organization_id, person_id, effective_from, hourly_cents)
      values (org, person, first_day, cost)
      on conflict (organization_id, person_id, effective_from)
      do update set hourly_cents = excluded.hourly_cents, updated_at = clock_timestamp()
      where existing.hourly_cents <> excluded.hourly_cents;
    end if;
  else
    raise exception 'Operazione non valida.' using errcode = '22023';
  end if;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Dati non validi.' using errcode = '22023';
end;
$$;

revoke all on function imprelio_private.can_manage_site_costs(uuid),
  imprelio_private.record_site_cost_change(), public.imprelio_site_cost_report(uuid,uuid,date,date),
  public.imprelio_write_site_cost(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_site_cost_report(uuid,uuid,date,date),
  public.imprelio_write_site_cost(uuid,jsonb) to authenticated;
$imprelio_m202611180061$;
  end if;

  if partenza < '202611180062' then
    raise notice 'Applico %', '202611180062_backup_ripristino.sql';
    execute $imprelio_m202611180062$
create function public.imprelio_restore_backup(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  dataset text;
  entry jsonb;
  result jsonb := '{}';
  target uuid;
  linked uuid;
  written uuid;
  selected uuid[];
  name_key text;
  processed_ids uuid[];
  client_ids uuid[] := '{}';
  client_names text[] := '{}';
  site_ids uuid[] := '{}';
  ready integer;
  duplicates integer;
  blocked integer;
  apply_restore boolean;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Il ripristino è riservato agli amministratori' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 2500000
    or ((payload->>'source_org')::uuid) is distinct from org
    or coalesce(payload->>'operation', '') not in ('preview', 'restore') then
    raise exception 'Backup incompatibile con questa azienda' using errcode = '22023';
  end if;
  apply_restore := payload->>'operation' = 'restore';
  if apply_restore then perform imprelio_private.lock_live_records(org); end if;

  foreach dataset in array array['clients', 'sites', 'interventions'] loop
    if jsonb_typeof(payload->dataset) is distinct from 'array' or jsonb_array_length(payload->dataset) > 1000 then
      raise exception 'Dati del ripristino non validi' using errcode = '22023';
    end if;
    ready := 0;
    duplicates := 0;
    blocked := 0;
    processed_ids := '{}';
    for entry in select value from jsonb_array_elements(payload->dataset) loop
      target := (entry->>'id')::uuid;
      if target is null or target = any(processed_ids) then
        raise exception 'Identificativi del ripristino non validi' using errcode = '22023';
      end if;
      processed_ids := array_append(processed_ids, target);

      if dataset = 'clients' then
        if exists (select 1 from public.clients c where c.organization_id = org and c.id = target) then
          duplicates := duplicates + 1;
          continue;
        end if;
        name_key := lower(btrim(entry->>'name'));
        if name_key = any(client_names) or exists (select 1 from public.clients c where c.organization_id = org and lower(c.name) = name_key) then
          duplicates := duplicates + 1;
          continue;
        end if;
        if apply_restore then
          written := null;
          insert into public.clients (id, organization_id, name, contact_name, email, phone, address, notes)
          values (target, org, btrim(entry->>'name'), coalesce(entry->>'contact_name', ''), lower(coalesce(entry->>'email', '')),
            coalesce(entry->>'phone', ''), coalesce(entry->>'address', ''), coalesce(entry->>'notes', ''))
          on conflict do nothing returning id into written;
          if written is null then blocked := blocked + 1; continue; end if;
        end if;
        client_names := array_append(client_names, name_key);
        client_ids := array_append(client_ids, target);
      elsif dataset = 'sites' then
        if exists (select 1 from public.sites s where s.organization_id = org and s.id = target) then
          duplicates := duplicates + 1;
          continue;
        end if;
        linked := (entry->>'client_id')::uuid;
        if linked is null or imprelio_private.is_trashed(org, 'client', linked)
          or (not (linked = any(client_ids)) and not exists (select 1 from public.clients c where c.organization_id = org and c.id = linked)) then
          blocked := blocked + 1;
          continue;
        end if;
        if apply_restore then
          written := null;
          insert into public.sites (id, organization_id, client_id, name, city, address, manager, status, region_code)
          values (target, org, linked, btrim(entry->>'name'), btrim(entry->>'city'), coalesce(entry->>'address', ''),
            coalesce(entry->>'manager', ''), entry->>'status', entry->>'region_code')
          on conflict do nothing returning id into written;
          if written is null then blocked := blocked + 1; continue; end if;
        end if;
        site_ids := array_append(site_ids, target);
      else
        if exists (select 1 from public.interventions j where j.organization_id = org and j.id = target)
          or imprelio_private.is_trashed(org, 'intervention', target) then
          duplicates := duplicates + 1;
          continue;
        end if;
        linked := (entry->>'site_id')::uuid;
        select coalesce(array_agg(distinct value::uuid), '{}'::uuid[])
          into selected from jsonb_array_elements_text(coalesce(entry->'assignee_ids', '[]'::jsonb));
        if linked is null or imprelio_private.is_trashed(org, 'site', linked)
          or (not (linked = any(site_ids)) and not exists (select 1 from public.sites s where s.organization_id = org and s.id = linked))
          or exists (select 1 from unnest(selected) p(id) where not exists (
            select 1 from public.operation_records r where r.organization_id = org and r.id = p.id
              and r.kind in ('crew', 'employee', 'worker') and not imprelio_private.is_trashed(org, 'operation', r.id)
          )) then
          blocked := blocked + 1;
          continue;
        end if;
        if apply_restore then
          written := null;
          insert into public.interventions (id, organization_id, site_id, kind, zone, due_date, time, notes, status, end_time, assignee_ids)
          values (target, org, linked, entry->>'kind', coalesce(entry->>'zone', ''), (entry->>'due_date')::date,
            (entry->>'time')::time, coalesce(entry->>'notes', ''), entry->>'status', (entry->>'end_time')::time, selected)
          on conflict do nothing returning id into written;
          if written is null then blocked := blocked + 1; continue; end if;
        end if;
      end if;
      ready := ready + 1;
    end loop;
    result := result || jsonb_build_object(dataset, jsonb_build_object('ready', ready, 'duplicates', duplicates, 'blocked', blocked));
  end loop;
  return result;
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or check_violation or not_null_violation then
    raise exception 'Controlla i dati del ripristino' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_restore_backup(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_restore_backup(uuid, jsonb) to authenticated;
$imprelio_m202611180062$;
  end if;

  if partenza < '202611180063' then
    raise notice 'Applico %', '202611180063_cronologia_modifiche.sql';
    execute $imprelio_m202611180063$
create table public.workspace_change_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  occurred_at timestamptz not null default clock_timestamp(),
  actor_id uuid,
  actor_label text,
  category text not null check (category in ('assignments', 'pricing', 'documents', 'directory')),
  entity text not null,
  record_id uuid not null,
  record_label text not null,
  action text not null check (action in ('insert', 'update', 'delete', 'trash', 'restore')),
  before_values jsonb not null,
  after_values jsonb not null
);

create index workspace_change_events_recent on public.workspace_change_events (organization_id, occurred_at desc, id desc);
create index workspace_change_events_category on public.workspace_change_events (organization_id, category, occurred_at desc, id desc);
alter table public.workspace_change_events enable row level security;
revoke all on public.workspace_change_events from public, anon, authenticated;
grant select on public.workspace_change_events to authenticated;
create policy workspace_change_events_admin_read on public.workspace_change_events for select to authenticated
  using (imprelio_private.has_access(organization_id, true));

create function imprelio_private.workspace_audit_fields(row_data jsonb, keys text[])
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(value.key, value.value), '{}'::jsonb)
    from jsonb_each(row_data) value where value.key = any(keys)
$$;

create function imprelio_private.workspace_audit_amounts(lines jsonb, price_key text)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'quantity', case when line.value->>'quantity' ~ '^[0-9]{1,12}([.][0-9]{1,3})?$' then line.value->>'quantity' end,
    'price', case when line.value->>price_key ~ '^[0-9]{1,12}([.][0-9]{1,3})?$' then line.value->>price_key end
  )) order by line.ordinality), '[]'::jsonb) from jsonb_array_elements(lines) with ordinality line(value, ordinality)
$$;

create function imprelio_private.audit_workspace_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  previous jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}'::jsonb end;
  current_row jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}'::jsonb end;
  record_data jsonb := case when tg_op = 'DELETE' then previous else current_row end;
  organization uuid := (record_data->>'organization_id')::uuid;
  actor uuid := (select auth.uid());
  author text;
  entity_name text := tg_table_name;
  event_category text := tg_argv[0];
  event_action text := lower(tg_op);
  keys text[] := string_to_array(tg_argv[1], ',');
  old_values jsonb;
  new_values jsonb;
  changes_old jsonb;
  changes_new jsonb;
  label text;
  nested_keys text[];
begin
  if not exists (select from public.organizations where id = organization) then return null; end if;

  if tg_table_name = 'trashed_records' then
    entity_name := record_data->>'entity';
    case entity_name
      when 'operation' then
        event_category := case record_data#>>'{snapshot,kind}'
          when 'invoice' then 'documents' when 'order' then 'documents' when 'ddt' then 'documents'
          when 'estimate' then 'documents' else 'directory' end;
      when 'site' then event_category := 'directory';
      when 'client' then event_category := 'directory';
      when 'estimate_pdf' then event_category := 'documents';
      when 'document_import' then event_category := 'documents';
      else return null; -- Restored quotes and interventions also pass through their own table triggers.
    end case;
    event_action := case when tg_op = 'DELETE' then 'restore' else 'trash' end;
    old_values := jsonb_build_object('trashed', tg_op = 'DELETE');
    new_values := jsonb_build_object('trashed', tg_op <> 'DELETE');
    record_data := record_data->'snapshot' || jsonb_build_object('id', record_data->'id');
  else
    if tg_table_name in ('document_imports', 'estimate_pdf_files') then
      -- Upload reservations are temporary. Only finalized files belong in the register.
      if previous->>'uploaded_at' is null and current_row->>'uploaded_at' is null then return null; end if;
      if tg_op = 'UPDATE' and previous->>'uploaded_at' is null then
        event_action := 'insert';
        previous := '{}'::jsonb;
      end if;
    end if;
    old_values := imprelio_private.workspace_audit_fields(previous, keys);
    new_values := imprelio_private.workspace_audit_fields(current_row, keys);

    if tg_table_name = 'operation_records' then
      entity_name := record_data->>'kind';
      event_category := case when entity_name in ('invoice', 'order', 'ddt', 'estimate') then 'documents' else 'directory' end;
      case entity_name
        when 'employee' then nested_keys := array['code', 'role', 'phone', 'email'];
        when 'worker' then nested_keys := array['code', 'qualification', 'phone', 'email'];
        when 'crew' then nested_keys := array['team_type', 'company', 'specialty', 'contact', 'headcount', 'phone', 'email'];
        when 'article' then nested_keys := array['code', 'category', 'unit', 'stock_min', 'location', 'plate', 'serial_number', 'vehicle_category'];
        when 'invoice' then nested_keys := array['direction', 'party', 'due_date', 'paid_date', 'vat'];
        when 'order' then nested_keys := array['supplier', 'expected_date', 'destination', 'vat'];
        when 'ddt' then nested_keys := array['recipient', 'direction', 'sender', 'destination', 'carrier', 'packages'];
        when 'estimate' then nested_keys := array['revision'];
        else return null;
      end case;
      old_values := old_values || imprelio_private.workspace_audit_fields(previous->'fields', nested_keys);
      new_values := new_values || imprelio_private.workspace_audit_fields(current_row->'fields', nested_keys);
    end if;
    if entity_name in ('invoice', 'order', 'ddt', 'estimate', 'estimate_quotes') then
      if previous ? 'lines' then
        old_values := old_values || jsonb_build_object('amounts', imprelio_private.workspace_audit_amounts(previous->'lines',
          case when entity_name = 'estimate_quotes' then 'price' else 'unit_price' end));
      end if;
      if current_row ? 'lines' then
        new_values := new_values || jsonb_build_object('amounts', imprelio_private.workspace_audit_amounts(current_row->'lines',
          case when entity_name = 'estimate_quotes' then 'price' else 'unit_price' end));
      end if;
    end if;
  end if;

  if old_values = new_values then return null; end if;
  select coalesce(jsonb_object_agg(field.key, field.value), '{}'::jsonb) into changes_old
    from jsonb_each(old_values) field where field.value is distinct from new_values->field.key;
  select coalesce(jsonb_object_agg(field.key, field.value), '{}'::jsonb) into changes_new
    from jsonb_each(new_values) field where field.value is distinct from old_values->field.key;
  select coalesce(nullif(member.profile_alias, ''), member.email) into author
    from public.organization_members member where member.organization_id = organization and member.user_id = actor;
  label := coalesce(record_data->>'title', record_data->>'label', record_data->>'name', record_data->>'file_name',
    case when entity_name = 'interventions' then nullif(record_data->>'zone', '') end);
  if label is null and event_category = 'assignments' then
    select title into label from public.operation_records where organization_id = organization
      and id = coalesce(record_data->>'assignee_id', record_data->>'person_id', record_data->>'vehicle_id')::uuid;
  end if;
  insert into public.workspace_change_events (organization_id, actor_id, actor_label, category, entity, record_id,
    record_label, action, before_values, after_values)
  values (organization, actor, author, event_category, entity_name, (record_data->>'id')::uuid, coalesce(label, ''), event_action, changes_old, changes_new);
  return null;
end;
$$;

revoke all on function imprelio_private.workspace_audit_fields(jsonb, text[]), imprelio_private.workspace_audit_amounts(jsonb, text),
  imprelio_private.audit_workspace_change() from public, anon, authenticated;

create trigger workspace_audit after insert or update or delete on public.site_staff_assignments
  for each row execute function imprelio_private.audit_workspace_change('assignments', 'site_id,assignee_id,periods');
create trigger workspace_audit after insert or update or delete on public.crew_memberships
  for each row execute function imprelio_private.audit_workspace_change('assignments', 'crew_id,person_id,start_date,end_date');
create trigger workspace_audit after insert or update or delete on public.programme_equipment_assignments
  for each row execute function imprelio_private.audit_workspace_change('assignments', 'site_id,assignee_id,article_id,work_date,start_time,end_time,time_slots,quantity');
create trigger workspace_audit after insert or update or delete on public.vehicle_assignments
  for each row execute function imprelio_private.audit_workspace_change('assignments', 'site_id,assignee_id,vehicle_id,periods');
create trigger workspace_audit after insert or update or delete on public.interventions
  for each row execute function imprelio_private.audit_workspace_change('assignments', 'site_id,kind,zone,due_date,time,end_time,status,assignee_ids');
create trigger workspace_audit after insert or update or delete on public.estimate_rates
  for each row execute function imprelio_private.audit_workspace_change('pricing', 'label,code,phrase,unit,kind,months,price');
create trigger workspace_audit after insert or update or delete on public.estimate_quotes
  for each row execute function imprelio_private.audit_workspace_change('documents', 'site_id,title,source_name');
create trigger workspace_audit after insert or update or delete on public.estimate_pdf_files
  for each row execute function imprelio_private.audit_workspace_change('documents', 'site_id,file_name,size_bytes,uploaded_at');
create trigger workspace_audit after insert or update or delete on public.document_imports
  for each row execute function imprelio_private.audit_workspace_change('documents', 'site_id,kind,file_name,mime_type,size_bytes,uploaded_at');
create trigger workspace_audit after insert or update or delete on public.clients
  for each row execute function imprelio_private.audit_workspace_change('directory', 'name,contact_name,email,phone,address');
create trigger workspace_audit after insert or update or delete on public.sites
  for each row execute function imprelio_private.audit_workspace_change('directory', 'name,address,city,manager,status,client_id,region_code');
create trigger workspace_audit after insert or update or delete on public.operation_records
  for each row execute function imprelio_private.audit_workspace_change('directory', 'site_id,title,status,record_date,archived');
create trigger workspace_audit after insert or delete on imprelio_private.trashed_records
  for each row execute function imprelio_private.audit_workspace_change('directory', '');
$imprelio_m202611180063$;
  end if;

  if partenza < '202611180064' then
    raise notice 'Applico %', '202611180064_attrezzature_multiple_programma.sql';
    execute $imprelio_m202611180064$
create function public.imprelio_programme_write_v5(org uuid, payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  items jsonb := payload->'equipment_items';
  item jsonb;
  first_saved jsonb;
  schedule jsonb;
  saved jsonb;
begin
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 1048576
    or payload - array['action', 'entries', 'equipment_items', 'vehicle'] <> '{}'::jsonb
    or jsonb_typeof(items) is distinct from 'array' then
    raise exception 'Controlla i dati delle attrezzature.' using errcode = '22023';
  end if;
  if jsonb_array_length(items) not between 1 and 20 then
    raise exception 'Inserisci da 1 a 20 attrezzature per salvataggio.' using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) is distinct from 'object' or item - array['id','assignee_id','article_id','quantity'] <> '{}'::jsonb
      or jsonb_typeof(item->'id') is distinct from 'string' or jsonb_typeof(item->'assignee_id') is distinct from 'string'
      or jsonb_typeof(item->'article_id') is distinct from 'string' or jsonb_typeof(item->'quantity') is distinct from 'string' then
      raise exception 'Controlla attrezzatura, quantità e destinatario.' using errcode = '22023';
    end if;
  end loop;
  if exists (
    select from jsonb_array_elements(items) i(value) group by (i.value->>'id')::uuid having count(*) > 1
  ) or exists (
    select from jsonb_array_elements(items) i(value)
      group by (i.value->>'assignee_id')::uuid, (i.value->>'article_id')::uuid having count(*) > 1
  ) then
    raise exception 'Per la stessa persona o squadra somma le quantità in una sola riga per attrezzatura.' using errcode = '22023';
  end if;

  -- The existing bundle acquires the company lock, checks permissions, writes the
  -- staff only once and validates the optional vehicle and first equipment item.
  first_saved := public.imprelio_programme_write_v4(org,
    (payload - 'equipment_items') || jsonb_build_object('equipment', items->0));
  schedule := jsonb_build_object('action', 'equipment_save',
    'site_id', first_saved #> '{equipment,site_id}', 'work_date', first_saved #> '{equipment,work_date}',
    'start_time', first_saved #> '{equipment,start_time}', 'end_time', first_saved #> '{equipment,end_time}',
    'time_slots', first_saved #> '{equipment,time_slots}', 'expected_updated_at', null);
  if schedule->>'time_slots' is not null then schedule := schedule - 'start_time' - 'end_time'; end if;
  saved := jsonb_build_array(first_saved->'equipment');
  for item in select value from jsonb_array_elements(items) with ordinality i(value, position) where position > 1 order by position loop
    if not exists (select from jsonb_array_elements(payload->'entries') e(value)
      where (e.value->>'assignee_id')::uuid = (item->>'assignee_id')::uuid) then
      raise exception 'Assegna l’attrezzatura a una persona o squadra selezionata.' using errcode = '22023';
    end if;
    saved := saved || jsonb_build_array(public.imprelio_programme_write_v3(org, item || schedule));
  end loop;
  return jsonb_build_object('equipment_items', saved, 'vehicle', first_saved->'vehicle');
exception
  when invalid_text_representation then
    raise exception 'Identificativi del programma non validi.' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_programme_write_v5(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_programme_write_v5(uuid,jsonb) to authenticated;
$imprelio_m202611180064$;
  end if;

  if partenza < '202611180065' then
    raise notice 'Applico %', '202611180065_sovrapposizioni_calendario_programma.sql';
    execute $imprelio_m202611180065$
alter table public.interventions
  add column equipment_ids uuid[] check (cardinality(equipment_ids) <= 100 and array_position(equipment_ids, null) is null),
  add column vehicle_ids uuid[] check (cardinality(vehicle_ids) <= 100 and array_position(vehicle_ids, null) is null);

create function public.imprelio_intervention_resources(org uuid, site uuid)
returns table (id uuid, title text, kind text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.title, case r.fields->>'category' when 'vehicles' then 'vehicle' else 'equipment' end
  from public.operation_records r
  where r.organization_id = org and r.kind = 'article' and r.status = 'active' and not r.archived
    and r.fields->>'category' in ('equipment', 'vehicles')
    and not imprelio_private.is_trashed(org, 'operation', r.id)
    and imprelio_private.can_plan_site(org, site) and exists (
      select from public.sites s where s.organization_id = org and s.id = site
        and not imprelio_private.is_trashed(org, 'site', s.id)
    )
$$;

-- A crew reserves both its own identity and the time of its members on that date.
create function imprelio_private.schedule_resource_ids(org uuid, work_day date, staff uuid[], equipment uuid[], vehicles uuid[])
returns table (resource_kind text, resource_id uuid)
language sql stable set search_path = '' as $$
  select case a.kind when 'crew' then 'crew' else 'person' end, a.id
  from public.operation_records a
  where a.organization_id = org and a.id = any(staff) and a.kind in ('crew','worker','employee')
    and not imprelio_private.is_trashed(org, 'operation', a.id)
  union
  select 'person', p.id
  from public.operation_records a
  cross join lateral imprelio_private.crew_members_on(org, a.id, work_day) member
  join public.operation_records p on p.organization_id = org and p.id = member.person_id
  where a.organization_id = org and a.id = any(staff) and a.kind = 'crew'
    and not imprelio_private.is_trashed(org, 'operation', a.id)
    and not imprelio_private.is_trashed(org, 'operation', p.id)
  union
  select 'equipment', id from unnest(equipment) ids(id)
  union
  select 'vehicle', id from unnest(vehicles) ids(id)
$$;

create function imprelio_private.check_schedule_conflicts(org uuid, requests jsonb, mutation jsonb, intervention uuid default null)
returns void language plpgsql stable set search_path = '' as $$
declare
  submitted text := mutation->>'confirm_conflicts';
  token text;
  details jsonb;
  total integer;
begin
  if mutation ? 'confirm_conflicts' and (jsonb_typeof(mutation->'confirm_conflicts') is distinct from 'string'
    or submitted !~ '^[0-9a-f]{32}$') then
    raise exception 'Conferma delle sovrapposizioni non valida.' using errcode = '22023';
  end if;
  if requests is null or requests = '[]'::jsonb then return; end if;

  with requested as materialized (
    select item.site_id, item.work_date, r.resource_kind, r.resource_id,
      tsrange(item.work_date + coalesce(slot.start_time, time '00:00'),
        item.work_date + coalesce(slot.end_time, time '24:00'), '[)') as span
    from jsonb_to_recordset(requests) item(site_id uuid, work_date date, periods jsonb,
      assignee_ids uuid[], equipment_ids uuid[], vehicle_ids uuid[])
    cross join lateral jsonb_to_recordset(item.periods) slot(start_time time, end_time time)
    cross join lateral imprelio_private.schedule_resource_ids(org, item.work_date,
      item.assignee_ids, item.equipment_ids, item.vehicle_ids) r
  ), days as (
    select distinct work_date from requested
  ), calendar_slots as (
    select 'intervention'::text as source, j.id, j.site_id, j.due_date as work_date,
      tsrange(j.due_date + j.time, j.due_date + j.end_time, '[)') as span, r.resource_kind, r.resource_id
    from days d
    join public.interventions j on j.organization_id = org and j.due_date = d.work_date
    cross join lateral imprelio_private.schedule_resource_ids(org, j.due_date,
      j.assignee_ids, j.equipment_ids, j.vehicle_ids) r
    where j.id is distinct from intervention and j.time is not null and j.end_time is not null
      and not imprelio_private.is_trashed(org, 'site', j.site_id)
      and not imprelio_private.is_trashed(org, 'intervention', j.id)
  ), programme_staff_slots as (
    select 'programme'::text, a.id, a.site_id, d.work_date,
      tsrange(d.work_date + coalesce(slot.start_time, time '00:00'),
        d.work_date + coalesce(slot.end_time, time '24:00'), '[)'), r.resource_kind, r.resource_id
    from public.site_staff_assignments a
    cross join lateral jsonb_to_recordset(a.periods) slot(start_date date, end_date date, start_time time, end_time time)
    join days d on d.work_date between slot.start_date and slot.end_date
    cross join lateral imprelio_private.schedule_resource_ids(org, d.work_date, array[a.assignee_id], null, null) r
    where intervention is not null and a.organization_id = org
      and not imprelio_private.is_trashed(org, 'site', a.site_id)
  ), programme_equipment_slots as (
    select 'programme'::text, a.id, a.site_id, a.work_date,
      tsrange(a.work_date + coalesce(slot.start_time, time '00:00'),
        a.work_date + coalesce(slot.end_time, time '24:00'), '[)'), 'equipment'::text, a.article_id
    from days d
    join public.programme_equipment_assignments a on a.organization_id = org and a.work_date = d.work_date
    cross join lateral jsonb_to_recordset(coalesce(a.time_slots,
      jsonb_build_array(jsonb_build_object('start_time', a.start_time, 'end_time', a.end_time)))) slot(start_time time, end_time time)
    where intervention is not null
      and not imprelio_private.is_trashed(org, 'site', a.site_id)
      and not imprelio_private.is_trashed(org, 'operation', a.assignee_id)
  ), programme_vehicle_slots as (
    select 'programme'::text, a.id, a.site_id, d.work_date,
      imprelio_private.vehicle_booking_window(p.value) * tsrange(d.work_date::timestamp, (d.work_date + 1)::timestamp, '[)'),
      'vehicle'::text, a.vehicle_id
    from public.vehicle_assignments a
    cross join lateral jsonb_array_elements(a.periods) p(value)
    join days d on d.work_date between (p.value->>'start_date')::date and (p.value->>'end_date')::date
    where intervention is not null and a.organization_id = org
      and not imprelio_private.is_trashed(org, 'site', a.site_id)
  ), scheduled as (
    select * from calendar_slots union all select * from programme_staff_slots
    union all select * from programme_equipment_slots union all select * from programme_vehicle_slots
  ), matches as (
    select distinct s.*
    from scheduled s join requested r using (work_date, resource_kind, resource_id)
    where s.span && r.span and s.site_id is distinct from r.site_id
  ), ordered as (
    select m.*, row_number() over (order by m.work_date, lower(m.span), upper(m.span),
      m.source, m.id, m.resource_kind, m.resource_id) as position
    from matches m
  )
  select md5(jsonb_build_array(org, auth.uid(), mutation - 'confirm_conflicts', jsonb_agg(
      jsonb_build_array(m.source, m.id, m.site_id, m.work_date, m.span, m.resource_kind, m.resource_id) order by m.position))::text),
    jsonb_agg(jsonb_build_object(
      'source', m.source, 'source_id', case when access.permitted then m.id end,
      'resource_kind', m.resource_kind, 'resource_id', m.resource_id, 'resource_title', reference.title,
      'site_id', case when access.permitted then m.site_id end,
      'site_title', case when m.site_id is null then 'Senza cantiere' when access.permitted then s.name else 'Altro cantiere' end,
      'date', m.work_date,
      'start_time', case when m.span <> tsrange(m.work_date::timestamp, (m.work_date + 1)::timestamp, '[)')
        then to_char(lower(m.span), 'HH24:MI') end,
      'end_time', case when m.span = tsrange(m.work_date::timestamp, (m.work_date + 1)::timestamp, '[)') then null
        when upper(m.span)::date > m.work_date then '24:00' else to_char(upper(m.span), 'HH24:MI') end
    ) order by m.position) filter (where m.position <= 100), count(*)::integer
    into token, details, total
  from ordered m
  join public.operation_records reference on reference.organization_id = org and reference.id = m.resource_id
  left join public.sites s on s.organization_id = org and s.id = m.site_id
  cross join lateral (select case when m.site_id is null then imprelio_private.can_use_stock(org)
    else imprelio_private.can_plan_site(org, m.site_id) end as permitted) access;

  if total > 0 and submitted is distinct from token then
    raise exception 'Alcune risorse sono già impegnate nella fascia scelta.' using errcode = 'P0420',
      detail = jsonb_build_object('token', token, 'conflicts', details, 'total', total)::text;
  end if;
end;
$$;

create function imprelio_private.intervention_resources(org uuid, incoming jsonb, previous uuid[], category text)
returns uuid[] language plpgsql stable set search_path = '' as $$
declare selected uuid[];
begin
  if incoming is null then return previous; end if;
  if jsonb_typeof(incoming) is distinct from 'array' or jsonb_array_length(incoming) > 100 then
    raise exception 'Seleziona al massimo 100 risorse per tipo.' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct value::uuid order by value::uuid), '{}'::uuid[]) into selected
  from jsonb_array_elements_text(incoming);
  if array_position(selected, null) is not null or exists (
    select from unnest(selected) choice(id)
    where not coalesce(choice.id = any(previous), false) and not exists (
      select from public.operation_records r where r.organization_id = org and r.id = choice.id
        and r.kind = 'article' and r.fields->>'category' = category and r.status = 'active'
        and not r.archived and not imprelio_private.is_trashed(org, 'operation', r.id)
    )
  ) then raise exception 'L’attrezzatura o il veicolo selezionato non è disponibile.' using errcode = 'P0002'; end if;
  return selected;
end;
$$;

create or replace function imprelio_private.write_intervention(org uuid, payload jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  target uuid := (payload->>'id')::uuid;
  site uuid := (payload->>'site_id')::uuid;
  work_day date := (payload->>'due_date')::date;
  begins_at time := (payload->>'time')::time;
  ends_at time := (payload->>'end_time')::time;
  selected uuid[];
  equipment uuid[];
  vehicles uuid[];
  maintained text;
  previous public.interventions%rowtype;
begin
  select j.* into previous from public.interventions j
    where j.organization_id = org and j.id = target and j.site_id = site;

  if payload ? 'assignee_ids' then
    if jsonb_typeof(payload->'assignee_ids') is distinct from 'array'
      or jsonb_array_length(payload->'assignee_ids') > 100 then
      raise exception 'Seleziona al massimo 100 persone o squadre.' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct value::uuid order by value::uuid), '{}'::uuid[])
      into selected from jsonb_array_elements_text(payload->'assignee_ids');
    if array_position(selected, null) is not null or exists (
      select 1 from unnest(selected) as choice(id)
      where not coalesce(choice.id = any(previous.assignee_ids), false) and not exists (
        select 1 from public.operation_records r where r.organization_id = org and r.id = choice.id
          and r.kind in ('employee', 'worker', 'crew') and not r.archived
          and not imprelio_private.is_trashed(org, 'operation', r.id)
      )
    ) then
      raise exception 'La persona o la squadra selezionata non è disponibile.' using errcode = 'P0002';
    end if;
  else
    selected := previous.assignee_ids;
  end if;

  if not (payload ? 'end_time') and begins_at < previous.end_time
    and extract(second from begins_at) = 0 then
    ends_at := previous.end_time;
  end if;
  if ends_at is not null and (begins_at is null or begins_at >= ends_at or ends_at >= time '24:00'
    or extract(second from begins_at) <> 0 or extract(second from ends_at) <> 0) then
    raise exception 'L’ora di fine deve seguire l’ora di inizio.' using errcode = '22023';
  end if;

  equipment := imprelio_private.intervention_resources(org, payload->'equipment_ids', previous.equipment_ids, 'equipment');
  vehicles := imprelio_private.intervention_resources(org, payload->'vehicle_ids', previous.vehicle_ids, 'vehicles');

  if (work_day, begins_at, ends_at, coalesce(selected, '{}'::uuid[]), coalesce(equipment, '{}'::uuid[]), coalesce(vehicles, '{}'::uuid[]))
    is distinct from (previous.due_date, previous.time, previous.end_time, coalesce(previous.assignee_ids, '{}'::uuid[]),
      coalesce(previous.equipment_ids, '{}'::uuid[]), coalesce(previous.vehicle_ids, '{}'::uuid[])) then
    select r.title into maintained from public.operation_records r
    where r.organization_id = org and r.id = any(vehicles)
      and imprelio_private.vehicle_maintenance_period(r.fields) @> work_day
    order by r.id limit 1;
    if maintained is not null then
      raise exception 'Veicolo in manutenzione nel giorno scelto. %', maintained using errcode = '23P01';
    end if;
    if begins_at is not null and ends_at is not null then
      perform imprelio_private.check_schedule_conflicts(org, jsonb_build_array(jsonb_build_object(
        'site_id', site, 'work_date', work_day, 'periods', jsonb_build_array(jsonb_build_object('start_time', begins_at, 'end_time', ends_at)),
        'assignee_ids', selected, 'equipment_ids', equipment, 'vehicle_ids', vehicles)), payload, target);
    end if;
  end if;

  insert into public.interventions (id, organization_id, site_id, kind, zone, due_date, time, notes, status, end_time,
    assignee_ids, equipment_ids, vehicle_ids)
    values (target, org, site, payload->>'kind', payload->>'zone', work_day, begins_at, payload->>'notes',
      payload->>'status', ends_at, selected, equipment, vehicles)
    on conflict (id) do update set kind = excluded.kind, zone = excluded.zone, due_date = excluded.due_date,
      time = excluded.time, notes = excluded.notes, status = excluded.status, end_time = excluded.end_time,
      assignee_ids = excluded.assignee_ids, equipment_ids = excluded.equipment_ids, vehicle_ids = excluded.vehicle_ids
    where interventions.organization_id = org and interventions.site_id = excluded.site_id;
  if not found then raise exception 'Intervento non disponibile.' using errcode = 'P0002'; end if;
end;
$$;

create function imprelio_private.programme_conflict_requests(payload jsonb)
returns jsonb language sql stable set search_path = '' as $$
  with subjects as (
    select row.value as item, jsonb_build_array(row.value->'assignee_id') as staff, null::jsonb as equipment, null::jsonb as vehicles
    from jsonb_array_elements(case payload->>'action'
      when 'staff_with_resources' then payload->'entries' when 'staff_batch' then payload->'entries'
      when 'staff_save' then jsonb_build_array(payload) when 'staff_edit' then jsonb_build_array(payload)
      else '[]'::jsonb end) row(value)
    union all
    select payload, null, jsonb_build_array(payload->'article_id'), null where payload->>'action' = 'equipment_save'
    union all
    select payload, case when (payload->>'add_staff')::boolean then jsonb_build_array(payload->'assignee_id') end,
      null, jsonb_build_array(payload->'vehicle_id') where payload->>'action' = 'vehicle_save'
    union all
    select payload #> '{entries,0}', null,
      case when payload ? 'equipment_items' then (select jsonb_agg(e.value->'article_id')
        from jsonb_array_elements(payload->'equipment_items') e(value))
        when payload ? 'equipment' then jsonb_build_array(payload #> '{equipment,article_id}') end,
      case when payload ? 'vehicle' then jsonb_build_array(payload #> '{vehicle,vehicle_id}') end
    where payload->>'action' = 'staff_with_resources'
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'site_id', item->>'site_id', 'work_date', item->>'work_date',
    'periods', imprelio_private.programme_day_periods(item, (item->>'work_date')::date),
    'assignee_ids', staff, 'equipment_ids', equipment, 'vehicle_ids', vehicles)), '[]'::jsonb)
  from subjects
$$;

create function public.imprelio_programme_write_v6(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  unconfirmed jsonb := payload - 'confirm_conflicts';
  saved jsonb;
begin
  if not imprelio_private.can_plan(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  perform imprelio_private.lock_live_records(org);
  if operation = 'staff_with_resources' then
    if payload ? 'equipment_items' then
      saved := public.imprelio_programme_write_v5(org, unconfirmed);
    else
      saved := public.imprelio_programme_write_v4(org, unconfirmed);
    end if;
  else
    saved := public.imprelio_programme_write_v3(org, unconfirmed);
  end if;
  -- The existing writers validate maintenance, absences, permissions and stock first.
  -- A warning aborts this transaction, including all writes in a resource bundle.
  perform imprelio_private.check_schedule_conflicts(org, imprelio_private.programme_conflict_requests(unconfirmed), payload);
  return saved;
end;
$$;

revoke all on function imprelio_private.schedule_resource_ids(uuid,date,uuid[],uuid[],uuid[]),
  imprelio_private.check_schedule_conflicts(uuid,jsonb,jsonb,uuid), imprelio_private.intervention_resources(uuid,jsonb,uuid[],text),
  imprelio_private.write_intervention(uuid,jsonb), imprelio_private.programme_conflict_requests(jsonb)
  from public, anon, authenticated;
revoke all on function public.imprelio_intervention_resources(uuid,uuid), public.imprelio_programme_write_v6(uuid,jsonb)
  from public, anon, authenticated;
grant execute on function public.imprelio_intervention_resources(uuid,uuid), public.imprelio_programme_write_v6(uuid,jsonb)
  to authenticated;
$imprelio_m202611180065$;
  end if;

  if partenza < '202611180066' then
    raise notice 'Applico %', '202611180066_priorita_interventi_presenze.sql';
    execute $imprelio_m202611180066$
create or replace function imprelio_private.attendance_proposals(org uuid, first_day date, last_day date,
  only_person uuid, local_now timestamp)
returns table (item jsonb, signatures text[])
language sql stable set search_path = '' as $$
  with sources as materialized (
    select * from imprelio_private.attendance_sources(org, first_day, last_day, only_person)
  ), timed as materialized (
    select * from sources where issue is null
  ), official as materialized (
    select a.person_id, a.work_date, a.kind, a.site_id,
      coalesce((extract(epoch from a.start_time) / 60)::integer, 0) as starts,
      coalesce((extract(epoch from a.end_time) / 60)::integer, 1440) as ends
    from public.attendance_entries a where a.organization_id = org
      and a.work_date between first_day and last_day
      and (only_person is null or a.person_id = only_person)
  ), reviewed_ranges as materialized (
    select r.person_id, r.work_date,
      (extract(epoch from (c.item->>'start_time')::time) / 60)::integer as starts,
      (extract(epoch from (c.item->>'end_time')::time) / 60)::integer as ends
    from imprelio_private.attendance_reviews r
    cross join lateral (select r.sources->'proposal' as item) c
    where r.organization_id = org and r.work_date between first_day and last_day
      and (only_person is null or r.person_id = only_person)
  ), boundaries as (
    select t.person_id, t.work_date, t.starts as minute from timed t
    union select t.person_id, t.work_date, t.ends from timed t
    union select a.person_id, a.work_date, a.starts from official a
    union select a.person_id, a.work_date, a.ends from official a
    union select r.person_id, r.work_date, r.starts from reviewed_ranges r
    union select r.person_id, r.work_date, r.ends from reviewed_ranges r
  ), segments as (
    select b.person_id, b.work_date, b.minute as starts,
      lead(b.minute) over (partition by b.person_id, b.work_date order by b.minute) as ends
    from boundaries b
  ), slot_sources as (
    select x.person_id, x.work_date, t.site_id, x.starts, x.ends, t.ends as source_end, t.source, t.signature,
      min(t.site_id::text) filter (where t.source->>'kind' = 'intervention') over slot as first_intervention_site,
      max(t.site_id::text) filter (where t.source->>'kind' = 'intervention') over slot as last_intervention_site
    from segments x
    join timed t on (t.person_id, t.work_date) = (x.person_id, x.work_date)
      and t.starts <= x.starts and t.ends >= x.ends
    window slot as (partition by x.person_id, x.work_date, x.starts, x.ends)
  ), contributions as materialized (
    select x.person_id, x.work_date, x.site_id, x.starts, x.ends, x.source_end, x.source, x.signature
    from slot_sources x
    -- Give the intervention priority only in shared minutes. Compare with all intervention sources
    -- before excluding reviewed entries, so confirming a shift cannot restore lower-priority hours.
    where (x.source->>'kind' = 'intervention' or x.first_intervention_site is null
      or (x.first_intervention_site = x.site_id::text and x.last_intervention_site = x.site_id::text))
      and not exists (select 1 from imprelio_private.attendance_reviews r
      where r.organization_id = org and r.person_id = x.person_id and r.work_date = x.work_date
        and (r.sources->'proposal'->>'site_id')::uuid = x.site_id
        and (extract(epoch from (r.sources->'proposal'->>'start_time')::time) / 60)::integer <= x.starts
        and (extract(epoch from (r.sources->'proposal'->>'end_time')::time) / 60)::integer >= x.ends
        and (r.sources->'signatures') ? x.signature)
  ), with_competition as (
    select c.*, min(c.site_id::text) over slot <> max(c.site_id::text) over slot as conflicts
    from contributions c
    window slot as (partition by c.person_id, c.work_date, c.starts, c.ends)
  ), covered as (
    select x.person_id, x.work_date, x.site_id, x.starts, x.ends,
      case
        when not bool_or(x.work_date + make_interval(mins => x.source_end) <= local_now) then 'planned'
        when a.kind is not null or x.conflicts then 'conflict'
        else 'pending'
      end as status,
      case when a.kind = 'work' then 'confirmed_elsewhere'
        when a.kind is not null then 'registered_absence'
        when x.conflicts then 'multiple_sites' end as reason,
      jsonb_agg(distinct jsonb_build_object('ref', x.source, 'signature', x.signature)) as refs
    from with_competition x
    left join lateral (
      select a.kind, a.site_id from public.attendance_entries a
      where a.organization_id = org and a.person_id = x.person_id and a.work_date = x.work_date
        and coalesce((extract(epoch from a.start_time) / 60)::integer, 0) <= x.starts
        and coalesce((extract(epoch from a.end_time) / 60)::integer, 1440) >= x.ends
      limit 1
    ) a on true
    where x.ends is not null
      and not (a.kind is not distinct from 'work' and a.site_id is not distinct from x.site_id)
    group by x.person_id, x.work_date, x.site_id, x.starts, x.ends, x.conflicts, a.kind
  ), islands as (
    select c.*, sum(gap) over (
      partition by person_id, work_date, site_id, status, reason order by starts) as island
    from (
      select c.*, case when lag(ends) over
        (partition by person_id, work_date, site_id, status, reason order by starts) = starts then 0 else 1 end as gap
      from covered c
    ) c
  ), candidates as (
    select c.person_id, c.work_date, c.site_id, min(c.starts) as starts, max(c.ends) as ends, c.status, c.reason,
      jsonb_agg(distinct t.value->'ref' order by t.value->'ref') as refs,
      array_agg(distinct t.value->>'signature' order by t.value->>'signature') as fingerprints
    from islands c cross join lateral jsonb_array_elements(c.refs) t(value)
    group by c.person_id, c.work_date, c.site_id, c.status, c.reason, c.island
    union all
    select s.person_id, s.work_date, s.site_id, s.starts, s.ends, 'incomplete', s.issue,
      jsonb_build_array(s.source), array[s.signature]
    from sources s where s.issue is not null
  ), identified as (
    select c.*, md5(jsonb_build_array(org, c.person_id, c.work_date, c.site_id, c.starts, c.ends,
      c.fingerprints, c.reason)::text) as proposal_id
    from candidates c
  ), current_signatures as (
    select t.person_id, t.work_date, jsonb_agg(t.signature) as signatures
    from timed t group by t.person_id, t.work_date
  ), changed as (
    select r.proposal_id, r.person_id, r.work_date, r.site_id, r.sources
    from imprelio_private.attendance_reviews r
    join public.attendance_entries a on a.organization_id = org and a.id = r.attendance_id
    left join current_signatures s on s.person_id = r.person_id and s.work_date = r.work_date
    where r.organization_id = org and r.decision = 'confirm' and r.work_date between first_day and last_day
      and (only_person is null or r.person_id = only_person)
      and (imprelio_private.can_read_attendance(org) or imprelio_private.can_plan_site(org, r.site_id))
      and not (coalesce(s.signatures, '[]'::jsonb) @> (r.sources->'signatures'))
  )
  select jsonb_build_object('id', p.proposal_id, 'person_id', coalesce(p.person_id::text, ''),
    'work_date', p.work_date, 'site_id', p.site_id, 'start_time', imprelio_private.attendance_hhmm(p.starts),
    'end_time', imprelio_private.attendance_hhmm(p.ends), 'status', p.status, 'reason', p.reason, 'sources', p.refs),
    p.fingerprints
  from identified p
  where not exists (select 1 from imprelio_private.attendance_reviews r
    where r.organization_id = org and r.proposal_id = p.proposal_id)
  union all
  select jsonb_build_object('id', md5(c.proposal_id || ':changed'), 'person_id', c.person_id,
    'work_date', c.work_date, 'site_id', c.site_id, 'start_time', null, 'end_time', null,
    'status', 'incomplete', 'reason', 'source_changed', 'sources', c.sources->'refs'), array[]::text[]
  from changed c
$$;
$imprelio_m202611180066$;
  end if;

  if partenza < '202611180067' then
    raise notice 'Applico %', '202611180067_ripristino_risorse_interventi.sql';
    execute $imprelio_m202611180067$
create or replace function public.imprelio_restore_backup(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  dataset text;
  entry jsonb;
  result jsonb := '{}';
  target uuid;
  linked uuid;
  written uuid;
  selected uuid[];
  equipment uuid[];
  vehicles uuid[];
  name_key text;
  processed_ids uuid[];
  client_ids uuid[] := '{}';
  client_names text[] := '{}';
  site_ids uuid[] := '{}';
  ready integer;
  duplicates integer;
  blocked integer;
  apply_restore boolean;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Il ripristino è riservato agli amministratori' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 2500000
    or ((payload->>'source_org')::uuid) is distinct from org
    or coalesce(payload->>'operation', '') not in ('preview', 'restore') then
    raise exception 'Backup incompatibile con questa azienda' using errcode = '22023';
  end if;
  apply_restore := payload->>'operation' = 'restore';
  if apply_restore then perform imprelio_private.lock_live_records(org); end if;

  foreach dataset in array array['clients', 'sites', 'interventions'] loop
    if jsonb_typeof(payload->dataset) is distinct from 'array' or jsonb_array_length(payload->dataset) > 1000 then
      raise exception 'Dati del ripristino non validi' using errcode = '22023';
    end if;
    ready := 0;
    duplicates := 0;
    blocked := 0;
    processed_ids := '{}';
    for entry in select value from jsonb_array_elements(payload->dataset) loop
      target := (entry->>'id')::uuid;
      if target is null or target = any(processed_ids) then
        raise exception 'Identificativi del ripristino non validi' using errcode = '22023';
      end if;
      processed_ids := array_append(processed_ids, target);

      if dataset = 'clients' then
        if exists (select 1 from public.clients c where c.organization_id = org and c.id = target) then
          duplicates := duplicates + 1;
          continue;
        end if;
        name_key := lower(btrim(entry->>'name'));
        if name_key = any(client_names) or exists (select 1 from public.clients c where c.organization_id = org and lower(c.name) = name_key) then
          duplicates := duplicates + 1;
          continue;
        end if;
        if apply_restore then
          written := null;
          insert into public.clients (id, organization_id, name, contact_name, email, phone, address, notes)
          values (target, org, btrim(entry->>'name'), coalesce(entry->>'contact_name', ''), lower(coalesce(entry->>'email', '')),
            coalesce(entry->>'phone', ''), coalesce(entry->>'address', ''), coalesce(entry->>'notes', ''))
          on conflict do nothing returning id into written;
          if written is null then blocked := blocked + 1; continue; end if;
        end if;
        client_names := array_append(client_names, name_key);
        client_ids := array_append(client_ids, target);
      elsif dataset = 'sites' then
        if exists (select 1 from public.sites s where s.organization_id = org and s.id = target) then
          duplicates := duplicates + 1;
          continue;
        end if;
        linked := (entry->>'client_id')::uuid;
        if linked is null or imprelio_private.is_trashed(org, 'client', linked)
          or (not (linked = any(client_ids)) and not exists (select 1 from public.clients c where c.organization_id = org and c.id = linked)) then
          blocked := blocked + 1;
          continue;
        end if;
        if apply_restore then
          written := null;
          insert into public.sites (id, organization_id, client_id, name, city, address, manager, status, region_code)
          values (target, org, linked, btrim(entry->>'name'), btrim(entry->>'city'), coalesce(entry->>'address', ''),
            coalesce(entry->>'manager', ''), entry->>'status', entry->>'region_code')
          on conflict do nothing returning id into written;
          if written is null then blocked := blocked + 1; continue; end if;
        end if;
        site_ids := array_append(site_ids, target);
      else
        if exists (select 1 from public.interventions j where j.organization_id = org and j.id = target)
          or imprelio_private.is_trashed(org, 'intervention', target) then
          duplicates := duplicates + 1;
          continue;
        end if;
        linked := (entry->>'site_id')::uuid;
        select coalesce(array_agg(distinct value::uuid), '{}'::uuid[])
          into selected from jsonb_array_elements_text(coalesce(entry->'assignee_ids', '[]'::jsonb));
        select coalesce(array_agg(distinct value::uuid), '{}'::uuid[])
          into equipment from jsonb_array_elements_text(coalesce(entry->'equipment_ids', '[]'::jsonb));
        select coalesce(array_agg(distinct value::uuid), '{}'::uuid[])
          into vehicles from jsonb_array_elements_text(coalesce(entry->'vehicle_ids', '[]'::jsonb));
        if linked is null or imprelio_private.is_trashed(org, 'site', linked)
          or (not (linked = any(site_ids)) and not exists (select 1 from public.sites s where s.organization_id = org and s.id = linked))
          or exists (select 1 from unnest(selected) p(id) where not exists (
            select 1 from public.operation_records r where r.organization_id = org and r.id = p.id
              and r.kind in ('crew', 'employee', 'worker') and not imprelio_private.is_trashed(org, 'operation', r.id)
          ))
          or exists (
            select 1
            from (select id, 'equipment' as category from unnest(equipment) ids(id)
                  union all select id, 'vehicles' from unnest(vehicles) ids(id)) resource
            where not exists (select 1 from public.operation_records r
              where r.organization_id = org and r.id = resource.id and r.kind = 'article'
                and r.fields->>'category' = resource.category and not imprelio_private.is_trashed(org, 'operation', r.id))
          ) then
          blocked := blocked + 1;
          continue;
        end if;
        if apply_restore then
          written := null;
          insert into public.interventions (id, organization_id, site_id, kind, zone, due_date, time, notes, status, end_time, assignee_ids, equipment_ids, vehicle_ids)
          values (target, org, linked, entry->>'kind', coalesce(entry->>'zone', ''), (entry->>'due_date')::date,
            (entry->>'time')::time, coalesce(entry->>'notes', ''), entry->>'status', (entry->>'end_time')::time, selected, equipment, vehicles)
          on conflict do nothing returning id into written;
          if written is null then blocked := blocked + 1; continue; end if;
        end if;
      end if;
      ready := ready + 1;
    end loop;
    result := result || jsonb_build_object(dataset, jsonb_build_object('ready', ready, 'duplicates', duplicates, 'blocked', blocked));
  end loop;
  return result;
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or check_violation or not_null_violation then
    raise exception 'Controlla i dati del ripristino' using errcode = '22023';
end;
$$;
$imprelio_m202611180067$;
  end if;

  if partenza < '202611180068' then
    raise notice 'Applico %', '202611180068_blocchi_disponibilita_operativa.sql';
    execute $imprelio_m202611180068$
create function imprelio_private.raise_schedule_block(problem jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  raise exception 'La risorsa non è disponibile nella fascia scelta.' using errcode = 'PZ068',
    detail = jsonb_strip_nulls(problem)::text;
end;
$$;

create function imprelio_private.check_scheduling_availability(org uuid, requests jsonb)
returns void language plpgsql stable set search_path = '' as $$
declare problem jsonb;
begin
  with requested as materialized (
    select item.work_date, item.assignee_ids, item.equipment_ids, item.vehicle_ids,
      tsrange(item.work_date + coalesce(slot.start_time, time '00:00'),
        item.work_date + coalesce(slot.end_time, time '24:00'), '[)') as span
    from jsonb_to_recordset(requests) item(work_date date, periods jsonb,
      assignee_ids uuid[], equipment_ids uuid[], vehicle_ids uuid[])
    cross join lateral jsonb_to_recordset(item.periods) slot(start_time time, end_time time)
  ), absences as (
    select jsonb_build_object('resource_kind', 'person', 'reason', 'absence',
      'resource_name', person.title, 'work_date', a.work_date,
      'start_time', to_char(a.start_time, 'HH24:MI'), 'end_time', to_char(a.end_time, 'HH24:MI'),
      'absence_kind', case when imprelio_private.can_manage_attendance(org) then a.kind end) as value,
      a.work_date, a.start_time, person.title
    from requested r
    cross join lateral imprelio_private.schedule_resource_ids(org, r.work_date, r.assignee_ids, null, null) s
    join public.attendance_entries a on a.organization_id = org and a.person_id = s.resource_id
      and a.work_date = r.work_date and a.kind in ('vacation', 'leave', 'sick', 'rest', 'other')
      and r.span && tsrange(a.work_date + coalesce(a.start_time, time '00:00'),
        a.work_date + coalesce(a.end_time, time '24:00'), '[)')
    join public.operation_records person on person.organization_id = org and person.id = s.resource_id and not person.archived
    where s.resource_kind = 'person'
  ), blocked_staff as (
    select jsonb_build_object('resource_kind', 'person', 'reason', 'unavailable',
      'resource_name', coalesce(person.title, 'Persona o squadra selezionata'), 'work_date', r.work_date) as value,
      r.work_date, person.title
    from requested r cross join lateral unnest(r.assignee_ids) selected(id)
    left join public.operation_records person on person.organization_id = org and person.id = selected.id
      and person.kind in ('employee', 'worker', 'crew')
      and not imprelio_private.is_trashed(org, 'operation', person.id)
    where selected.id is not null and (person.id is null or person.archived
      or (person.kind = 'crew' and person.status = 'unavailable')
      or (person.kind in ('worker', 'employee') and person.status <> 'active'))
  ), assets as (
    select distinct r.work_date, choice.id, choice.kind
    from requested r
    cross join lateral (select e as id, 'equipment'::text as kind from unnest(r.equipment_ids) e
      union all select v, 'vehicle' from unnest(r.vehicle_ids) v) choice
    where choice.id is not null
  ), asset_state as (
    select a.*, r.title, r.status, r.archived,
      case when a.kind = 'vehicle' then imprelio_private.vehicle_maintenance_period(r.fields) end as maintenance
    from assets a left join public.operation_records r on r.organization_id = org and r.id = a.id
      and r.kind = 'article' and r.fields->>'category' = case when a.kind = 'vehicle' then 'vehicles' else 'equipment' end
      and not imprelio_private.is_trashed(org, 'operation', r.id)
  ), blocked_assets as (
    select jsonb_build_object('resource_kind', asset.kind,
      'resource_name', coalesce(asset.title, case when asset.kind = 'vehicle' then 'Veicolo selezionato' else 'Attrezzatura selezionata' end),
      'reason', case when asset.maintenance @> asset.work_date then 'maintenance' else 'unavailable' end,
      'work_date', asset.work_date,
      'maintenance_from', case when asset.maintenance @> asset.work_date then lower(asset.maintenance) end,
      'maintenance_to', case when asset.maintenance @> asset.work_date then upper(asset.maintenance) - 1 end) as value,
      asset.work_date, asset.title
    from asset_state asset
    where asset.maintenance @> asset.work_date or asset.status is distinct from 'active' or asset.archived
  )
  select value into problem
  from (select value, work_date, start_time, title, 0 as priority from absences
    union all select value, work_date, null, title, 1 from blocked_staff
    union all select value, work_date, null, title, 1 from blocked_assets) blocks
  order by work_date, priority, start_time nulls first, title, value
  limit 1;
  if problem is not null then perform imprelio_private.raise_schedule_block(problem); end if;
end;
$$;

-- Check the saved rows in this transaction. Looking at every reservation start
-- within a requested slot captures the actual peak, including disjoint periods.
create function imprelio_private.check_scheduling_stock(org uuid, requests jsonb, intervention uuid default null)
returns void language plpgsql set search_path = '' as $$
declare problem jsonb;
begin
  with wanted as materialized (
    select distinct item.work_date, article.id as article_id,
      tsrange(item.work_date + coalesce(slot.start_time, time '00:00'),
        item.work_date + coalesce(slot.end_time, time '24:00'), '[)') as span
    from jsonb_to_recordset(requests) item(work_date date, periods jsonb, equipment_ids uuid[])
    cross join lateral jsonb_to_recordset(item.periods) slot(start_time time, end_time time)
    cross join lateral unnest(item.equipment_ids) article(id)
    where article.id is not null
  ), article_days as (
    select distinct work_date, article_id from wanted
  ), programme as (
    select a.article_id, a.work_date, a.site_id, a.quantity,
      tsrange(a.work_date + coalesce(slot.start_time, time '00:00'),
        a.work_date + coalesce(slot.end_time, time '24:00'), '[)') as span
    from article_days d join public.programme_equipment_assignments a
      on a.organization_id = org and a.article_id = d.article_id and a.work_date = d.work_date
    cross join lateral jsonb_to_recordset(coalesce(a.time_slots,
      jsonb_build_array(jsonb_build_object('start_time', a.start_time, 'end_time', a.end_time)))) slot(start_time time, end_time time)
    where not imprelio_private.is_trashed(org, 'site', a.site_id)
      and not imprelio_private.is_trashed(org, 'operation', a.assignee_id)
  ), calendar as (
    select d.article_id, j.due_date as work_date, j.site_id, 1::numeric as quantity,
      case when j.time is not null and j.end_time is not null
        then tsrange(j.due_date + j.time, j.due_date + j.end_time, '[)')
        else tsrange(j.due_date::timestamp, (j.due_date + 1)::timestamp, '[)') end as span
    from article_days d join public.interventions j
      on j.organization_id = org and j.due_date = d.work_date and d.article_id = any(j.equipment_ids)
    where (j.id = intervention or (j.time is not null and j.end_time is not null))
      and not imprelio_private.is_trashed(org, 'site', j.site_id)
      and not imprelio_private.is_trashed(org, 'intervention', j.id)
  ), reservations as materialized (
    select p.*, true as planned from programme p union all select c.*, false from calendar c
  ), boundaries as (
    select article_id, work_date, lower(span) as instant from reservations
    union select article_id, work_date, upper(span) from reservations
    union select article_id, work_date, lower(span) from wanted
    union select article_id, work_date, upper(span) from wanted
  ), points as (
    select b.*
    from boundaries b where exists (
      select from wanted w where (w.article_id, w.work_date) = (b.article_id, b.work_date) and w.span @> b.instant
    )
  ), sites as (
    -- Calendar and Programme may describe the same allocation at one worksite.
    select p.article_id, p.work_date, p.instant, r.site_id, greatest(
      coalesce(sum(r.quantity) filter (where r.planned), 0),
      coalesce(sum(r.quantity) filter (where not r.planned), 0)) as demand
    from points p join reservations r on r.article_id = p.article_id and r.work_date = p.work_date and r.span @> p.instant
    group by p.article_id, p.work_date, p.instant, r.site_id
  ), totals as (
    select article_id, work_date, instant, sum(demand) as demand from sites group by article_id, work_date, instant
  ), stock as (
    select * from public.imprelio_stock_millis(org, array(select distinct article_id from wanted))
  )
  select jsonb_build_object('resource_name', item.title, 'resource_kind', 'equipment',
    'reason', 'insufficient_stock', 'work_date', t.work_date, 'start_time', to_char(t.instant, 'HH24:MI'),
    'end_time', case when next_boundary.instant::date > t.work_date then '24:00' else to_char(next_boundary.instant, 'HH24:MI') end)
    into problem
  from totals t join stock using (article_id)
  join public.operation_records item on item.organization_id = org and item.id = t.article_id
  cross join lateral (select min(b.instant) as instant from boundaries b
    where (b.article_id, b.work_date) = (t.article_id, t.work_date) and b.instant > t.instant) next_boundary
  where t.demand * 1000 > stock.millis::numeric
  order by t.work_date, t.instant, item.title, item.id
  limit 1;
  if problem is not null then perform imprelio_private.raise_schedule_block(problem); end if;
end;
$$;

create or replace function imprelio_private.intervention_resources(org uuid, incoming jsonb, previous uuid[], category text)
returns uuid[] language plpgsql stable set search_path = '' as $$
declare selected uuid[];
begin
  if incoming is null then return previous; end if;
  if jsonb_typeof(incoming) is distinct from 'array' or jsonb_array_length(incoming) > 100 then
    raise exception 'Seleziona al massimo 100 risorse per tipo.' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct value::uuid order by value::uuid), '{}'::uuid[]) into selected
  from jsonb_array_elements_text(incoming);
  if array_position(selected, null) is not null or exists (
    select from unnest(selected) choice(id)
    where not coalesce(choice.id = any(previous), false) and not exists (
      select from public.operation_records r where r.organization_id = org and r.id = choice.id
        and r.kind = 'article' and r.fields->>'category' = category
    )
  ) then raise exception 'L’attrezzatura o il veicolo selezionato non è disponibile.' using errcode = 'P0002'; end if;
  return selected;
end;
$$;

create or replace function imprelio_private.write_intervention(org uuid, payload jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  target uuid := (payload->>'id')::uuid;
  site uuid := (payload->>'site_id')::uuid;
  work_day date := (payload->>'due_date')::date;
  begins_at time := (payload->>'time')::time;
  ends_at time := (payload->>'end_time')::time;
  selected uuid[];
  equipment uuid[];
  vehicles uuid[];
  requests jsonb;
  previous public.interventions%rowtype;
begin
  select j.* into previous from public.interventions j
    where j.organization_id = org and j.id = target and j.site_id = site;

  if payload ? 'assignee_ids' then
    if jsonb_typeof(payload->'assignee_ids') is distinct from 'array'
      or jsonb_array_length(payload->'assignee_ids') > 100 then
      raise exception 'Seleziona al massimo 100 persone o squadre.' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct value::uuid order by value::uuid), '{}'::uuid[])
      into selected from jsonb_array_elements_text(payload->'assignee_ids');
    if array_position(selected, null) is not null then
      raise exception 'La persona o la squadra selezionata non è disponibile.' using errcode = 'P0002';
    end if;
  else
    selected := previous.assignee_ids;
  end if;

  if not (payload ? 'end_time') and begins_at < previous.end_time
    and extract(second from begins_at) = 0 then
    ends_at := previous.end_time;
  end if;
  if ends_at is not null and (begins_at is null or begins_at >= ends_at or ends_at >= time '24:00'
    or extract(second from begins_at) <> 0 or extract(second from ends_at) <> 0) then
    raise exception 'L’ora di fine deve seguire l’ora di inizio.' using errcode = '22023';
  end if;

  equipment := imprelio_private.intervention_resources(org, payload->'equipment_ids', previous.equipment_ids, 'equipment');
  vehicles := imprelio_private.intervention_resources(org, payload->'vehicle_ids', previous.vehicle_ids, 'vehicles');

  if (work_day, begins_at, ends_at, coalesce(selected, '{}'::uuid[]), coalesce(equipment, '{}'::uuid[]), coalesce(vehicles, '{}'::uuid[]))
    is distinct from (previous.due_date, previous.time, previous.end_time, coalesce(previous.assignee_ids, '{}'::uuid[]),
      coalesce(previous.equipment_ids, '{}'::uuid[]), coalesce(previous.vehicle_ids, '{}'::uuid[])) then
    requests := jsonb_build_array(jsonb_build_object(
      'site_id', site, 'work_date', work_day, 'periods', jsonb_build_array(case when ends_at is null then '{}'::jsonb
        else jsonb_build_object('start_time', begins_at, 'end_time', ends_at) end),
      'assignee_ids', selected, 'equipment_ids', equipment, 'vehicle_ids', vehicles));
    perform imprelio_private.check_scheduling_availability(org, requests);
  end if;

  insert into public.interventions (id, organization_id, site_id, kind, zone, due_date, time, notes, status, end_time,
    assignee_ids, equipment_ids, vehicle_ids)
    values (target, org, site, payload->>'kind', payload->>'zone', work_day, begins_at, payload->>'notes',
      payload->>'status', ends_at, selected, equipment, vehicles)
    on conflict (id) do update set kind = excluded.kind, zone = excluded.zone, due_date = excluded.due_date,
      time = excluded.time, notes = excluded.notes, status = excluded.status, end_time = excluded.end_time,
      assignee_ids = excluded.assignee_ids, equipment_ids = excluded.equipment_ids, vehicle_ids = excluded.vehicle_ids
    where interventions.organization_id = org and interventions.site_id = excluded.site_id;
  if not found then raise exception 'Intervento non disponibile.' using errcode = 'P0002'; end if;
  if requests is not null then
    perform imprelio_private.check_scheduling_stock(org, requests, target);
    if ends_at is not null then perform imprelio_private.check_schedule_conflicts(org, requests, payload, target); end if;
  end if;
end;
$$;

create function imprelio_private.programme_availability_requests(payload jsonb, saved jsonb, requests jsonb)
returns jsonb language sql stable set search_path = '' as $$
  select case when payload->>'action' in ('equipment_save', 'vehicle_save') then
    requests || jsonb_build_array((requests->0) || jsonb_build_object(
      'assignee_ids', jsonb_build_array(coalesce(nullif(saved->'assignee_id', 'null'), payload->'assignee_id')),
      'equipment_ids', null, 'vehicle_ids', null))
    else requests end
$$;

create or replace function public.imprelio_programme_write_v6(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  unconfirmed jsonb := payload - 'confirm_conflicts';
  saved jsonb;
  requests jsonb;
  absence_detail text;
  absence jsonb;
begin
  if not imprelio_private.can_plan(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  perform imprelio_private.lock_live_records(org);
  begin
    if operation = 'staff_with_resources' then
      if payload ? 'equipment_items' then
        saved := public.imprelio_programme_write_v5(org, unconfirmed);
      else
        saved := public.imprelio_programme_write_v4(org, unconfirmed);
      end if;
    else
      saved := public.imprelio_programme_write_v3(org, unconfirmed);
    end if;
  exception
    when sqlstate 'PZ059' then
      get stacked diagnostics absence_detail = pg_exception_detail;
      absence := absence_detail::jsonb;
      perform imprelio_private.raise_schedule_block(jsonb_build_object(
        'resource_kind', 'person', 'resource_name', absence->'person_name', 'reason', 'absence',
        'work_date', absence->'work_date', 'start_time', absence->'start_time', 'end_time', absence->'end_time',
        'absence_kind', absence#>'{absence,kind}'));
    when sqlstate 'P0002' or exclusion_violation then
      -- Translate existing maintenance and unavailable-resource failures into the
      -- structured response. A conflicting warehouse booking retains its own guard.
      if operation in ('staff_save', 'staff_edit', 'staff_batch', 'equipment_save', 'vehicle_save', 'staff_with_resources') then
        requests := imprelio_private.programme_conflict_requests(unconfirmed);
        perform imprelio_private.check_scheduling_availability(org,
          imprelio_private.programme_availability_requests(unconfirmed, null, requests));
      end if;
      raise;
  end;
  requests := imprelio_private.programme_conflict_requests(unconfirmed);
  perform imprelio_private.check_scheduling_availability(org,
    imprelio_private.programme_availability_requests(unconfirmed, saved, requests));
  perform imprelio_private.check_scheduling_stock(org, requests);
  perform imprelio_private.check_schedule_conflicts(org, requests, payload);
  return saved;
end;
$$;

revoke all on function imprelio_private.raise_schedule_block(jsonb), imprelio_private.check_scheduling_availability(uuid,jsonb),
  imprelio_private.check_scheduling_stock(uuid,jsonb,uuid), imprelio_private.programme_availability_requests(jsonb,jsonb,jsonb)
  from public, anon, authenticated;
$imprelio_m202611180068$;
  end if;

  if partenza < '202611180069' then
    raise notice 'Applico %', '202611180069_occupazioni_e_assenze_parziali.sql';
    execute $imprelio_m202611180069$
create table imprelio_private.schedule_absence_exclusions (
  organization_id uuid not null references public.organizations on delete cascade,
  source_kind text not null check (source_kind in ('programme', 'intervention')),
  source_key text not null,
  source_id uuid,
  person_id uuid not null,
  work_date date not null,
  windows tsmultirange not null check (not isempty(windows)),
  pending xid8,
  primary key (organization_id, source_kind, source_key, person_id, work_date)
);

alter table imprelio_private.schedule_absence_exclusions enable row level security;
revoke all on imprelio_private.schedule_absence_exclusions from public, anon, authenticated;
create index schedule_absence_exclusions_lookup on imprelio_private.schedule_absence_exclusions
  (organization_id, source_kind, source_id, person_id, work_date) where pending is null;

create function imprelio_private.schedule_exclusion_windows(org uuid, source_kind text, source_id uuid, work_day date, person uuid)
returns tsmultirange language sql stable set search_path = '' as $$
  select coalesce((select e.windows from imprelio_private.schedule_absence_exclusions e
    where e.organization_id = org and e.source_kind = $2 and e.source_id = $3
      and e.person_id = person and e.work_date = work_day and e.pending is null), '{}'::tsmultirange)
$$;

create function imprelio_private.current_schedule_absences(org uuid, person uuid, work_day date)
returns tsmultirange language sql stable set search_path = '' as $$
  select coalesce(range_agg(tsrange(work_day + coalesce(a.start_time, time '00:00'),
    work_day + coalesce(a.end_time, time '24:00'), '[)')), '{}'::tsmultirange)
  from public.attendance_entries a where a.organization_id = org and a.person_id = person
    and a.work_date = work_day and a.kind <> 'work'
$$;

create function imprelio_private.schedule_request_people(org uuid, requests jsonb, intervention uuid)
returns table(source_key text, site_id uuid, work_date date, person_id uuid, resource_kind text, span tsrange)
language sql stable set search_path = '' as $$
  select coalesce(intervention::text, item.site_id::text || '/' || assignee.id::text), item.site_id, item.work_date,
    person.resource_id, person.resource_kind,
    tsrange(item.work_date + coalesce(slot.start_time, time '00:00'), item.work_date + coalesce(slot.end_time, time '24:00'), '[)')
  from jsonb_to_recordset(requests) item(site_id uuid, work_date date, periods jsonb, assignee_ids uuid[])
  cross join lateral jsonb_to_recordset(item.periods) slot(start_time time, end_time time)
  cross join lateral unnest(item.assignee_ids) assignee(id)
  cross join lateral imprelio_private.schedule_resource_ids(org, item.work_date, array[assignee.id], null, null) person
$$;

create function imprelio_private.schedule_absence_review(org uuid, requests jsonb, intervention uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  day_blocks jsonb;
  fully_absent jsonb;
  summaries jsonb;
  warnings jsonb;
begin
  with requested as (
    select p.source_key, p.work_date, p.person_id, range_agg(p.span) as scheduled
    from imprelio_private.schedule_request_people(org, requests, intervention) p
    join public.operation_records person on person.organization_id = org and person.id = p.person_id and not person.archived
    where p.resource_kind = 'person' group by p.source_key, p.work_date, p.person_id
  ), partials as (
    select r.*, r.scheduled * imprelio_private.current_schedule_absences(org, r.person_id, r.work_date) as excluded
    from requested r
  ), by_person as (
    select work_date, person_id, range_agg(scheduled) as scheduled, range_agg(excluded) as excluded
    from partials group by work_date, person_id
  )
  select coalesce((select jsonb_agg(to_jsonb(p) order by p.work_date, p.source_key, p.person_id) from partials p
      where not isempty(p.excluded)), '[]'::jsonb),
    coalesce((select jsonb_agg(to_jsonb(p) order by p.work_date, p.person_id) from by_person p
      where not isempty(p.excluded)), '[]'::jsonb)
  into summaries, day_blocks;

  select jsonb_build_object('resource_kind', 'person', 'reason', 'absence', 'resource_name', person.title,
    'work_date', b.work_date, 'start_time', to_char(a.start_time, 'HH24:MI'), 'end_time', to_char(a.end_time, 'HH24:MI'),
    'absence_kind', case when imprelio_private.can_manage_attendance(org) then a.kind end)
  into fully_absent
  from jsonb_to_recordset(day_blocks) b(work_date date, person_id uuid, scheduled tsmultirange, excluded tsmultirange)
  join public.operation_records person on person.organization_id = org and person.id = b.person_id
  left join lateral (
    select att.kind, att.start_time, att.end_time from public.attendance_entries att
    where att.organization_id = org and att.work_date = b.work_date and att.person_id = b.person_id and att.kind <> 'work'
      and b.scheduled && tsmultirange(tsrange(b.work_date + coalesce(att.start_time, time '00:00'),
        b.work_date + coalesce(att.end_time, time '24:00'), '[)'))
    order by att.start_time nulls first, att.id limit 1
  ) a on true
  where isempty(b.scheduled - b.excluded)
  order by b.work_date, person.title, b.person_id limit 1;
  if fully_absent is not null then perform imprelio_private.raise_schedule_block(fully_absent); end if;

  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'source', 'absence', 'resource_kind', 'person', 'resource_id', b.person_id,
    'resource_title', person.title, 'site_title', 'Assenza parziale', 'date', b.work_date,
    'start_time', to_char(lower(absent.span), 'HH24:MI'), 'end_time',
      case when upper(absent.span)::date > b.work_date then '24:00' else to_char(upper(absent.span), 'HH24:MI') end,
    'absence_kind', case when imprelio_private.can_manage_attendance(org) then cause.kind end,
    'available_slots', available.slots)) || jsonb_build_object('source_id', null, 'site_id', null)
    order by b.work_date, lower(absent.span), person.title, b.person_id), '[]'::jsonb)
  into warnings
  from jsonb_to_recordset(day_blocks) b(work_date date, person_id uuid, scheduled tsmultirange, excluded tsmultirange)
  join public.operation_records person on person.organization_id = org and person.id = b.person_id
  cross join lateral unnest(b.excluded) absent(span)
  left join lateral (
    select case when count(distinct att.kind) = 1 then min(att.kind) end as kind
    from public.attendance_entries att
    where att.organization_id = org and att.work_date = b.work_date and att.person_id = b.person_id and att.kind <> 'work'
      and tsrange(b.work_date + coalesce(att.start_time, time '00:00'),
        b.work_date + coalesce(att.end_time, time '24:00'), '[)') && absent.span
  ) cause on true
  cross join lateral (select jsonb_agg(jsonb_build_object('start_time', to_char(lower(remaining.span), 'HH24:MI'),
    'end_time', case when upper(remaining.span)::date > b.work_date then '24:00' else to_char(upper(remaining.span), 'HH24:MI') end)
    order by lower(remaining.span)) as slots from unnest(b.scheduled - b.excluded) remaining(span)) available;
  return jsonb_build_object('exclusions', summaries, 'warnings', warnings);
end;
$$;

create function imprelio_private.confirm_schedule_absences(org uuid, mutation jsonb, review jsonb)
returns void language plpgsql stable set search_path = '' as $$
declare
  warnings jsonb := review->'warnings';
  token text := md5(jsonb_build_array(org, auth.uid(), mutation - 'confirm_conflicts', review)::text);
  summary jsonb;
begin
  if mutation ? 'confirm_conflicts' and (jsonb_typeof(mutation->'confirm_conflicts') is distinct from 'string'
    or (mutation->>'confirm_conflicts') !~ '^[0-9a-f]{32}$') then
    raise exception 'Conferma delle assenze parziali non valida.' using errcode = '22023';
  end if;
  if jsonb_array_length(warnings) > 0 and mutation->>'confirm_conflicts' is distinct from token then
    select jsonb_agg(value order by position) into summary
    from jsonb_array_elements(warnings) with ordinality as item(value, position) where position <= 100;
    raise exception 'Il personale è disponibile solo per una parte della fascia.' using errcode = 'P0420',
      detail = jsonb_build_object('token', token, 'conflicts', summary, 'total', jsonb_array_length(warnings))::text;
  end if;
end;
$$;

create function imprelio_private.stage_schedule_exclusions(org uuid, source text, intervention uuid, review jsonb)
returns void language sql set search_path = '' as $$
  insert into imprelio_private.schedule_absence_exclusions as saved
    (organization_id, source_kind, source_key, source_id, person_id, work_date, windows, pending)
  select org, source, item.source_key, coalesce(intervention, previous.id), item.person_id, item.work_date,
    item.excluded, pg_current_xact_id()
  from jsonb_to_recordset(review->'exclusions') item(source_key text, person_id uuid, work_date date, excluded tsmultirange)
  left join public.site_staff_assignments previous on source = 'programme' and previous.organization_id = org
    and item.source_key = previous.site_id::text || '/' || previous.assignee_id::text
  on conflict (organization_id, source_kind, source_key, person_id, work_date) do update
    set source_id = excluded.source_id, pending = excluded.pending,
      windows = case when saved.source_id is not distinct from excluded.source_id
        then saved.windows + excluded.windows else excluded.windows end
$$;

create function imprelio_private.finish_schedule_exclusions(org uuid, source text)
returns void language plpgsql set search_path = '' as $$
begin
  if source = 'programme' then
    update imprelio_private.schedule_absence_exclusions e set source_id = a.id, pending = null
    from public.site_staff_assignments a where a.organization_id = org and e.organization_id = org
      and e.source_kind = 'programme' and e.source_key = a.site_id::text || '/' || a.assignee_id::text
      and e.pending = pg_current_xact_id_if_assigned();
  else
    update imprelio_private.schedule_absence_exclusions e set pending = null where e.organization_id = org
      and e.source_kind = 'intervention' and e.pending = pg_current_xact_id_if_assigned();
  end if;
  delete from imprelio_private.schedule_absence_exclusions e where e.organization_id = org
    and e.source_kind = source and e.pending = pg_current_xact_id_if_assigned();
end;
$$;

-- Keep advanced Programme confirmation private to the transaction. Existing
-- roster writers are still blocked by 059 unless the exact range was staged.
create or replace function imprelio_private.check_staff_availability()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  requested tsmultirange;
  previous tsmultirange;
  absence record;
  details jsonb;
begin
  perform imprelio_private.lock_live_records(new.organization_id);
  select range_agg(imprelio_private.vehicle_booking_window(p.value)) into requested
    from jsonb_array_elements(new.periods) p(value);
  if tg_op = 'UPDATE' then
    if (new.organization_id, new.site_id, new.assignee_id) = (old.organization_id, old.site_id, old.assignee_id) then
      select range_agg(imprelio_private.vehicle_booking_window(p.value)) into previous
        from jsonb_array_elements(old.periods) p(value);
      requested := requested - coalesce(previous, '{}'::tsmultirange);
    end if;
  end if;
  if isempty(requested) then return new; end if;

  with recipients as (
    select staff.id as person_id, requested as windows
    from public.operation_records staff
    where staff.organization_id = new.organization_id and staff.id = new.assignee_id
      and staff.kind in ('employee', 'worker') and not staff.archived
    union all
    select member.person_id, requested * tsmultirange(tsrange(
      member.start_date::timestamp, (member.end_date + 1)::timestamp, '[)'))
    from public.crew_memberships member
    where member.organization_id = new.organization_id and member.crew_id = new.assignee_id
  )
  select entry.id, entry.person_id, entry.work_date, entry.kind, entry.start_time, entry.end_time, person.title
    into absence
  from recipients recipient
  join public.operation_records person on person.organization_id = new.organization_id and person.id = recipient.person_id
    and not person.archived and not imprelio_private.is_trashed(new.organization_id, 'operation', person.id)
  cross join lateral unnest(recipient.windows) as requested_window(span)
  join public.attendance_entries entry on entry.organization_id = new.organization_id and entry.person_id = recipient.person_id
    and entry.work_date between lower(requested_window.span)::date and upper(requested_window.span)::date
    and entry.kind <> 'work'
    and requested_window.span && tsrange(entry.work_date + coalesce(entry.start_time, time '00:00'),
      entry.work_date + coalesce(entry.end_time, time '24:00'), '[)')
  where not exists (
    select from imprelio_private.schedule_absence_exclusions x where x.organization_id = new.organization_id
      and x.source_kind = 'programme' and x.source_key = new.site_id::text || '/' || new.assignee_id::text
      and x.person_id = recipient.person_id and x.work_date = entry.work_date and x.pending = pg_current_xact_id_if_assigned()
      and x.windows @> (requested_window.span * tsrange(entry.work_date + coalesce(entry.start_time, time '00:00'),
        entry.work_date + coalesce(entry.end_time, time '24:00'), '[)'))
  )
  order by entry.work_date, entry.start_time nulls first, person.title, entry.id limit 1;

  if found then
    details := jsonb_build_object('person_name', absence.title, 'work_date', absence.work_date,
      'start_time', to_char(absence.work_date + absence.start_time, 'HH24:MI'),
      'end_time', to_char(absence.work_date + absence.end_time, 'HH24:MI'));
    if imprelio_private.can_manage_attendance(new.organization_id) then
      details := details || jsonb_build_object('absence', jsonb_build_object(
        'entry_id', absence.id, 'person_id', absence.person_id, 'kind', absence.kind));
    end if;
    raise exception 'La persona non è disponibile nelle ore selezionate.' using errcode = 'PZ059', detail = details::text;
  end if;
  return new;
end;
$$;

create function imprelio_private.check_schedule_occupations(org uuid, requests jsonb, intervention uuid default null)
returns void language plpgsql set search_path = '' as $$
declare problem jsonb;
begin
  with requested_people as materialized (
    select p.source_key, p.site_id, p.work_date, p.resource_kind, p.person_id as resource_id,
      tsmultirange(p.span) - case when p.resource_kind = 'person' then
        imprelio_private.current_schedule_absences(org, p.person_id, p.work_date) +
          imprelio_private.schedule_exclusion_windows(org, case when intervention is null then 'programme' else 'intervention' end,
            coalesce(intervention, a.id), p.work_date, p.person_id) else '{}'::tsmultirange end as spans
    from imprelio_private.schedule_request_people(org, requests, intervention) p
    left join public.site_staff_assignments a on intervention is null and a.organization_id = org
      and p.source_key = a.site_id::text || '/' || a.assignee_id::text
  ), requested as materialized (
    select * from requested_people
    union all
    select null, item.site_id, item.work_date, 'vehicle', vehicle.id,
      tsmultirange(tsrange(item.work_date + coalesce(slot.start_time, time '00:00'),
        item.work_date + coalesce(slot.end_time, time '24:00'), '[)'))
    from jsonb_to_recordset(requests) item(site_id uuid, work_date date, periods jsonb, vehicle_ids uuid[])
    cross join lateral jsonb_to_recordset(item.periods) slot(start_time time, end_time time)
    cross join lateral unnest(item.vehicle_ids) vehicle(id)
    where vehicle.id is not null
  ), days as (
    select distinct work_date from requested where not isempty(spans)
  ), calendar as (
    select 'intervention'::text as source, j.id, j.id::text as source_key, j.site_id, j.due_date as work_date,
      r.resource_kind, r.resource_id, tsmultirange(tsrange(j.due_date + j.time, j.due_date + j.end_time, '[)')) as spans
    from days d join public.interventions j on j.organization_id = org and j.due_date = d.work_date
    cross join lateral imprelio_private.schedule_resource_ids(org, d.work_date, j.assignee_ids, null, j.vehicle_ids) r
    where j.id is distinct from intervention and j.time is not null and j.end_time is not null
      and not imprelio_private.is_trashed(org, 'site', j.site_id)
      and not imprelio_private.is_trashed(org, 'intervention', j.id)
  ), staffing as (
    select 'programme'::text, a.id, a.site_id::text || '/' || a.assignee_id::text, a.site_id, d.work_date,
      r.resource_kind, r.resource_id, tsmultirange(tsrange(d.work_date + coalesce(slot.start_time, time '00:00'),
        d.work_date + coalesce(slot.end_time, time '24:00'), '[)'))
    from public.site_staff_assignments a
    cross join lateral jsonb_to_recordset(a.periods) slot(start_date date, end_date date, start_time time, end_time time)
    join days d on d.work_date between slot.start_date and slot.end_date
    cross join lateral imprelio_private.schedule_resource_ids(org, d.work_date, array[a.assignee_id], null, null) r
    where a.organization_id = org and not imprelio_private.is_trashed(org, 'site', a.site_id)
  ), vehicle_assignments as (
    select 'programme'::text, a.id, a.id::text, a.site_id, d.work_date, 'vehicle'::text, a.vehicle_id,
      tsmultirange(imprelio_private.vehicle_booking_window(p.value) *
        tsrange(d.work_date::timestamp, (d.work_date + 1)::timestamp, '[)'))
    from public.vehicle_assignments a cross join lateral jsonb_array_elements(a.periods) p(value)
    join days d on d.work_date between (p.value->>'start_date')::date and (p.value->>'end_date')::date
    where intervention is not null and a.organization_id = org and not imprelio_private.is_trashed(org, 'site', a.site_id)
  ), sources as (
    select * from calendar union all select * from staffing union all select * from vehicle_assignments
  ), actual as (
    select s.*, s.spans - case when s.resource_kind = 'person' then
      imprelio_private.current_schedule_absences(org, s.resource_id, s.work_date) +
      imprelio_private.schedule_exclusion_windows(org, s.source, s.id, s.work_date, s.resource_id)
      else '{}'::tsmultirange end as actual_spans
    from sources s
  ), matching as (
    select s.*, other.span
    from actual s join requested r using (work_date, resource_kind, resource_id)
    cross join lateral unnest(s.actual_spans) other(span)
    where r.spans && tsmultirange(other.span)
      and (s.source = case when intervention is null then 'programme' else 'intervention' end
        or s.site_id is distinct from r.site_id)
      and (intervention is not null or s.source <> 'programme' or s.source_key is distinct from r.source_key)
  )
  select jsonb_build_object('resource_kind', case when m.resource_kind = 'crew' then 'person' else m.resource_kind end,
    'reason', 'occupied', 'resource_name', person.title, 'work_date', m.work_date,
    'site_title', case when m.site_id is null then 'Senza cantiere' when imprelio_private.can_plan_site(org, m.site_id)
      then site.name else 'Altro cantiere' end,
    'start_time', to_char(lower(m.span), 'HH24:MI'), 'end_time',
      case when upper(m.span)::date > m.work_date then '24:00' else to_char(upper(m.span), 'HH24:MI') end)
  into problem
  from matching m join public.operation_records person on person.organization_id = org and person.id = m.resource_id
  left join public.sites site on site.organization_id = org and site.id = m.site_id
  order by m.work_date, lower(m.span), person.title, m.id limit 1;
  if problem is not null then perform imprelio_private.raise_schedule_block(problem); end if;
end;
$$;

create or replace function imprelio_private.check_scheduling_availability(org uuid, requests jsonb)
returns void language plpgsql stable set search_path = '' as $$
declare problem jsonb;
begin
  with requested as materialized (
    select item.work_date, item.assignee_ids, item.equipment_ids, item.vehicle_ids,
      tsrange(item.work_date + coalesce(slot.start_time, time '00:00'),
        item.work_date + coalesce(slot.end_time, time '24:00'), '[)') as span
    from jsonb_to_recordset(requests) item(work_date date, periods jsonb,
      assignee_ids uuid[], equipment_ids uuid[], vehicle_ids uuid[])
    cross join lateral jsonb_to_recordset(item.periods) slot(start_time time, end_time time)
  ), blocked_staff as (
    select jsonb_build_object('resource_kind', 'person', 'reason', 'unavailable',
      'resource_name', coalesce(person.title, 'Persona o squadra selezionata'), 'work_date', r.work_date) as value,
      r.work_date, person.title
    from requested r cross join lateral unnest(r.assignee_ids) selected(id)
    left join public.operation_records person on person.organization_id = org and person.id = selected.id
      and person.kind in ('employee', 'worker', 'crew')
      and not imprelio_private.is_trashed(org, 'operation', person.id)
    where selected.id is not null and (person.id is null or person.archived
      or (person.kind = 'crew' and person.status = 'unavailable')
      or (person.kind in ('worker', 'employee') and person.status <> 'active'))
  ), assets as (
    select distinct r.work_date, choice.id, choice.kind
    from requested r
    cross join lateral (select e as id, 'equipment'::text as kind from unnest(r.equipment_ids) e
      union all select v, 'vehicle' from unnest(r.vehicle_ids) v) choice
    where choice.id is not null
  ), asset_state as (
    select a.*, r.title, r.status, r.archived,
      case when a.kind = 'vehicle' then imprelio_private.vehicle_maintenance_period(r.fields) end as maintenance
    from assets a left join public.operation_records r on r.organization_id = org and r.id = a.id
      and r.kind = 'article' and r.fields->>'category' = case when a.kind = 'vehicle' then 'vehicles' else 'equipment' end
      and not imprelio_private.is_trashed(org, 'operation', r.id)
  ), blocked_assets as (
    select jsonb_build_object('resource_kind', asset.kind,
      'resource_name', coalesce(asset.title, case when asset.kind = 'vehicle' then 'Veicolo selezionato' else 'Attrezzatura selezionata' end),
      'reason', case when asset.maintenance @> asset.work_date then 'maintenance' else 'unavailable' end,
      'work_date', asset.work_date,
      'maintenance_from', case when asset.maintenance @> asset.work_date then lower(asset.maintenance) end,
      'maintenance_to', case when asset.maintenance @> asset.work_date then upper(asset.maintenance) - 1 end) as value,
      asset.work_date, asset.title
    from asset_state asset
    where asset.maintenance @> asset.work_date or asset.status is distinct from 'active' or asset.archived
  )
  select value into problem
  from (select value, work_date, title from blocked_staff
    union all select value, work_date, title from blocked_assets) blocks
  order by work_date, title, value
  limit 1;
  if problem is not null then perform imprelio_private.raise_schedule_block(problem); end if;
end;
$$;

create or replace function imprelio_private.write_intervention(org uuid, payload jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  target uuid := (payload->>'id')::uuid;
  site uuid := (payload->>'site_id')::uuid;
  work_day date := (payload->>'due_date')::date;
  begins_at time := (payload->>'time')::time;
  ends_at time := (payload->>'end_time')::time;
  selected uuid[];
  equipment uuid[];
  vehicles uuid[];
  requests jsonb;
  review jsonb;
  previous public.interventions%rowtype;
begin
  select j.* into previous from public.interventions j
    where j.organization_id = org and j.id = target and j.site_id = site;

  if payload ? 'assignee_ids' then
    if jsonb_typeof(payload->'assignee_ids') is distinct from 'array'
      or jsonb_array_length(payload->'assignee_ids') > 100 then
      raise exception 'Seleziona al massimo 100 persone o squadre.' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct value::uuid order by value::uuid), '{}'::uuid[])
      into selected from jsonb_array_elements_text(payload->'assignee_ids');
    if array_position(selected, null) is not null then
      raise exception 'La persona o la squadra selezionata non è disponibile.' using errcode = 'P0002';
    end if;
  else
    selected := previous.assignee_ids;
  end if;

  if not (payload ? 'end_time') and begins_at < previous.end_time
    and extract(second from begins_at) = 0 then
    ends_at := previous.end_time;
  end if;
  if ends_at is not null and (begins_at is null or begins_at >= ends_at or ends_at >= time '24:00'
    or extract(second from begins_at) <> 0 or extract(second from ends_at) <> 0) then
    raise exception 'L’ora di fine deve seguire l’ora di inizio.' using errcode = '22023';
  end if;

  equipment := imprelio_private.intervention_resources(org, payload->'equipment_ids', previous.equipment_ids, 'equipment');
  vehicles := imprelio_private.intervention_resources(org, payload->'vehicle_ids', previous.vehicle_ids, 'vehicles');

  if (work_day, begins_at, ends_at, coalesce(selected, '{}'::uuid[]), coalesce(equipment, '{}'::uuid[]), coalesce(vehicles, '{}'::uuid[]))
    is distinct from (previous.due_date, previous.time, previous.end_time, coalesce(previous.assignee_ids, '{}'::uuid[]),
      coalesce(previous.equipment_ids, '{}'::uuid[]), coalesce(previous.vehicle_ids, '{}'::uuid[])) then
    requests := jsonb_build_array(jsonb_build_object(
      'site_id', site, 'work_date', work_day, 'periods', jsonb_build_array(case when ends_at is null then '{}'::jsonb
        else jsonb_build_object('start_time', begins_at, 'end_time', ends_at) end),
      'assignee_ids', selected, 'equipment_ids', equipment, 'vehicle_ids', vehicles));
    perform imprelio_private.check_scheduling_availability(org, requests);
    review := imprelio_private.schedule_absence_review(org, requests, target);
    perform imprelio_private.stage_schedule_exclusions(org, 'intervention', target, review);
  end if;

  insert into public.interventions (id, organization_id, site_id, kind, zone, due_date, time, notes, status, end_time,
    assignee_ids, equipment_ids, vehicle_ids)
    values (target, org, site, payload->>'kind', payload->>'zone', work_day, begins_at, payload->>'notes',
      payload->>'status', ends_at, selected, equipment, vehicles)
    on conflict (id) do update set kind = excluded.kind, zone = excluded.zone, due_date = excluded.due_date,
      time = excluded.time, notes = excluded.notes, status = excluded.status, end_time = excluded.end_time,
      assignee_ids = excluded.assignee_ids, equipment_ids = excluded.equipment_ids, vehicle_ids = excluded.vehicle_ids
    where interventions.organization_id = org and interventions.site_id = excluded.site_id;
  if not found then raise exception 'Intervento non disponibile.' using errcode = 'P0002'; end if;
  if requests is not null then
    perform imprelio_private.check_scheduling_stock(org, requests, target);
    perform imprelio_private.finish_schedule_exclusions(org, 'intervention');
    delete from imprelio_private.schedule_absence_exclusions e where e.organization_id = org
      and e.source_kind = 'intervention' and e.source_id = target and e.work_date <> work_day;
    if ends_at is not null then perform imprelio_private.check_schedule_occupations(org, requests, target); end if;
    perform imprelio_private.confirm_schedule_absences(org, payload, review);
  end if;
end;
$$;

create or replace function public.imprelio_programme_write_v6(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  unconfirmed jsonb := payload - 'confirm_conflicts';
  saved jsonb;
  requests jsonb;
  availability jsonb;
  review jsonb;
  requested_site uuid;
  absence_detail text;
  absence jsonb;
begin
  if not imprelio_private.can_plan(org) then
    raise exception 'Azienda non accessibile.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 1048576 then
    raise exception 'Dati del programma non validi.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  requests := imprelio_private.programme_conflict_requests(unconfirmed);
  for requested_site in select distinct (item->>'site_id')::uuid from jsonb_array_elements(requests) item loop
    perform imprelio_private.programme_check_site(org, requested_site);
  end loop;
  if operation = 'staff_edit' then
    perform imprelio_private.programme_check_site(org, (unconfirmed->>'previous_site_id')::uuid);
  end if;
  availability := imprelio_private.programme_availability_requests(unconfirmed, null, requests);
  perform imprelio_private.check_scheduling_availability(org, availability);
  review := imprelio_private.schedule_absence_review(org, availability, null);
  perform imprelio_private.stage_schedule_exclusions(org, 'programme', null, review);
  begin
    if operation = 'staff_with_resources' then
      if payload ? 'equipment_items' then
        saved := public.imprelio_programme_write_v5(org, unconfirmed);
      else
        saved := public.imprelio_programme_write_v4(org, unconfirmed);
      end if;
    else
      saved := public.imprelio_programme_write_v3(org, unconfirmed);
    end if;
  exception
    when sqlstate 'PZ059' then
      get stacked diagnostics absence_detail = pg_exception_detail;
      absence := absence_detail::jsonb;
      perform imprelio_private.raise_schedule_block(jsonb_build_object(
        'resource_kind', 'person', 'resource_name', absence->'person_name', 'reason', 'absence',
        'work_date', absence->'work_date', 'start_time', absence->'start_time', 'end_time', absence->'end_time',
        'absence_kind', absence#>'{absence,kind}'));
  end;
  availability := imprelio_private.programme_availability_requests(unconfirmed, saved, requests);
  perform imprelio_private.check_scheduling_availability(org, availability);
  review := imprelio_private.schedule_absence_review(org, availability, null);
  perform imprelio_private.stage_schedule_exclusions(org, 'programme', null, review);
  perform imprelio_private.finish_schedule_exclusions(org, 'programme');
  if operation = 'staff_remove' or (
    operation = 'staff_edit' and (unconfirmed->>'previous_site_id', unconfirmed->>'previous_assignee_id', unconfirmed->>'previous_work_date')
      is distinct from (unconfirmed->>'site_id', unconfirmed->>'assignee_id', unconfirmed->>'work_date')
  ) then
    delete from imprelio_private.schedule_absence_exclusions e where e.organization_id = org and e.source_kind = 'programme'
      and e.source_key = coalesce(unconfirmed->>'previous_site_id', unconfirmed->>'site_id')
        || '/' || coalesce(unconfirmed->>'previous_assignee_id', unconfirmed->>'assignee_id')
      and e.work_date = coalesce(unconfirmed->>'previous_work_date', unconfirmed->>'work_date')::date;
  end if;
  perform imprelio_private.check_scheduling_stock(org, requests);
  perform imprelio_private.check_schedule_occupations(org, requests);
  perform imprelio_private.confirm_schedule_absences(org, payload, review);
  return saved;
end;
$$;


revoke all on function imprelio_private.schedule_exclusion_windows(uuid,text,uuid,date,uuid),
  imprelio_private.current_schedule_absences(uuid,uuid,date), imprelio_private.schedule_request_people(uuid,jsonb,uuid),
  imprelio_private.schedule_absence_review(uuid,jsonb,uuid), imprelio_private.confirm_schedule_absences(uuid,jsonb,jsonb),
  imprelio_private.stage_schedule_exclusions(uuid,text,uuid,jsonb), imprelio_private.finish_schedule_exclusions(uuid,text),
  imprelio_private.check_schedule_occupations(uuid,jsonb,uuid)
  from public, anon, authenticated;
$imprelio_m202611180069$;
  end if;

  if partenza < '202611180070' then
    raise notice 'Applico %', '202611180070_presenze_fasce_effettive.sql';
    execute $imprelio_m202611180070$
create or replace function imprelio_private.attendance_proposals(org uuid, first_day date, last_day date,
  only_person uuid, local_now timestamp)
returns table (item jsonb, signatures text[])
language sql stable set search_path = '' as $$
  with sources as materialized (
    select * from imprelio_private.attendance_sources(org, first_day, last_day, only_person)
  ), official as materialized (
    select a.person_id, a.work_date, a.kind, a.site_id,
      coalesce((extract(epoch from a.start_time) / 60)::integer, 0) as starts,
      coalesce((extract(epoch from a.end_time) / 60)::integer, 1440) as ends
    from public.attendance_entries a where a.organization_id = org
      and a.work_date between first_day and last_day
      and (only_person is null or a.person_id = only_person)
  ), recorded_absences as (
    select a.person_id, a.work_date, range_agg(tsrange(
      a.work_date + make_interval(mins => a.starts), a.work_date + make_interval(mins => a.ends), '[)')) as spans
    from official a where a.kind <> 'work'
    group by a.person_id, a.work_date
  ), timed as materialized (
    -- Attendance uses the actual working pieces. An accepted omission still applies after
    -- an operator later adjusts or removes the absence in the personnel register.
    select s.person_id, s.work_date, s.site_id, s.source, s.signature,
      (extract(epoch from (lower(piece.span) - s.work_date::timestamp)) / 60)::integer as starts,
      (extract(epoch from (upper(piece.span) - s.work_date::timestamp)) / 60)::integer as ends
    from sources s
    left join recorded_absences a using (person_id, work_date)
    cross join lateral unnest(
      case when s.issue is null then tsmultirange(tsrange(
        s.work_date + make_interval(mins => s.starts), s.work_date + make_interval(mins => s.ends), '[)'))
        - coalesce(a.spans, '{}'::tsmultirange)
        - coalesce(imprelio_private.schedule_exclusion_windows(org, s.source->>'kind',
          (s.source->>'id')::uuid, s.work_date, s.person_id), '{}'::tsmultirange)
      else '{}'::tsmultirange end
    ) piece(span)
  ), reviewed_ranges as materialized (
    select r.person_id, r.work_date,
      (extract(epoch from (c.item->>'start_time')::time) / 60)::integer as starts,
      (extract(epoch from (c.item->>'end_time')::time) / 60)::integer as ends
    from imprelio_private.attendance_reviews r
    cross join lateral (select r.sources->'proposal' as item) c
    where r.organization_id = org and r.work_date between first_day and last_day
      and (only_person is null or r.person_id = only_person)
  ), boundaries as (
    select t.person_id, t.work_date, t.starts as minute from timed t
    union select t.person_id, t.work_date, t.ends from timed t
    union select a.person_id, a.work_date, a.starts from official a
    union select a.person_id, a.work_date, a.ends from official a
    union select r.person_id, r.work_date, r.starts from reviewed_ranges r
    union select r.person_id, r.work_date, r.ends from reviewed_ranges r
  ), segments as (
    select b.person_id, b.work_date, b.minute as starts,
      lead(b.minute) over (partition by b.person_id, b.work_date order by b.minute) as ends
    from boundaries b
  ), slot_sources as (
    select x.person_id, x.work_date, t.site_id, x.starts, x.ends, t.ends as source_end, t.source, t.signature,
      min(t.site_id::text) filter (where t.source->>'kind' = 'intervention') over slot as first_intervention_site,
      max(t.site_id::text) filter (where t.source->>'kind' = 'intervention') over slot as last_intervention_site
    from segments x
    join timed t on (t.person_id, t.work_date) = (x.person_id, x.work_date)
      and t.starts <= x.starts and t.ends >= x.ends
    window slot as (partition by x.person_id, x.work_date, x.starts, x.ends)
  ), contributions as materialized (
    select x.person_id, x.work_date, x.site_id, x.starts, x.ends, x.source_end, x.source, x.signature
    from slot_sources x
    -- Give the intervention priority only in shared minutes. Compare with all intervention sources
    -- before excluding reviewed entries, so confirming a shift cannot restore lower-priority hours.
    where (x.source->>'kind' = 'intervention' or x.first_intervention_site is null
      or (x.first_intervention_site = x.site_id::text and x.last_intervention_site = x.site_id::text))
      and not exists (select 1 from imprelio_private.attendance_reviews r
      where r.organization_id = org and r.person_id = x.person_id and r.work_date = x.work_date
        and (r.sources->'proposal'->>'site_id')::uuid = x.site_id
        and (extract(epoch from (r.sources->'proposal'->>'start_time')::time) / 60)::integer <= x.starts
        and (extract(epoch from (r.sources->'proposal'->>'end_time')::time) / 60)::integer >= x.ends
        and (r.sources->'signatures') ? x.signature)
  ), with_competition as (
    select c.*, min(c.site_id::text) over slot <> max(c.site_id::text) over slot as conflicts
    from contributions c
    window slot as (partition by c.person_id, c.work_date, c.starts, c.ends)
  ), covered as (
    select x.person_id, x.work_date, x.site_id, x.starts, x.ends,
      case
        when not bool_or(x.work_date + make_interval(mins => x.source_end) <= local_now) then 'planned'
        when a.kind is not null or x.conflicts then 'conflict'
        else 'pending'
      end as status,
      case when a.kind = 'work' then 'confirmed_elsewhere'
        when x.conflicts then 'multiple_sites' end as reason,
      jsonb_agg(distinct jsonb_build_object('ref', x.source, 'signature', x.signature)) as refs
    from with_competition x
    left join lateral (
      select a.kind, a.site_id from public.attendance_entries a
      where a.organization_id = org and a.person_id = x.person_id and a.work_date = x.work_date and a.kind = 'work'
        and coalesce((extract(epoch from a.start_time) / 60)::integer, 0) <= x.starts
        and coalesce((extract(epoch from a.end_time) / 60)::integer, 1440) >= x.ends
      limit 1
    ) a on true
    where x.ends is not null
      and not (a.kind is not distinct from 'work' and a.site_id is not distinct from x.site_id)
    group by x.person_id, x.work_date, x.site_id, x.starts, x.ends, x.conflicts, a.kind
  ), islands as (
    select c.*, sum(gap) over (
      partition by person_id, work_date, site_id, status, reason order by starts) as island
    from (
      select c.*, case when lag(ends) over
        (partition by person_id, work_date, site_id, status, reason order by starts) = starts then 0 else 1 end as gap
      from covered c
    ) c
  ), candidates as (
    select c.person_id, c.work_date, c.site_id, min(c.starts) as starts, max(c.ends) as ends, c.status, c.reason,
      jsonb_agg(distinct t.value->'ref' order by t.value->'ref') as refs,
      array_agg(distinct t.value->>'signature' order by t.value->>'signature') as fingerprints
    from islands c cross join lateral jsonb_array_elements(c.refs) t(value)
    group by c.person_id, c.work_date, c.site_id, c.status, c.reason, c.island
    union all
    select s.person_id, s.work_date, s.site_id, s.starts, s.ends, 'incomplete', s.issue,
      jsonb_build_array(s.source), array[s.signature]
    from sources s where s.issue is not null
  ), identified as (
    select c.*, md5(jsonb_build_array(org, c.person_id, c.work_date, c.site_id, c.starts, c.ends,
      c.fingerprints, c.reason)::text) as proposal_id
    from candidates c
  ), current_signatures as (
    select t.person_id, t.work_date, jsonb_agg(t.signature) as signatures
    from timed t group by t.person_id, t.work_date
  ), changed as (
    select r.proposal_id, r.person_id, r.work_date, r.site_id, r.sources
    from imprelio_private.attendance_reviews r
    join public.attendance_entries a on a.organization_id = org and a.id = r.attendance_id
    left join current_signatures s on s.person_id = r.person_id and s.work_date = r.work_date
    where r.organization_id = org and r.decision = 'confirm' and r.work_date between first_day and last_day
      and (only_person is null or r.person_id = only_person)
      and (imprelio_private.can_read_attendance(org) or imprelio_private.can_plan_site(org, r.site_id))
      and not (coalesce(s.signatures, '[]'::jsonb) @> (r.sources->'signatures'))
  )
  select jsonb_build_object('id', p.proposal_id, 'person_id', coalesce(p.person_id::text, ''),
    'work_date', p.work_date, 'site_id', p.site_id, 'start_time', imprelio_private.attendance_hhmm(p.starts),
    'end_time', imprelio_private.attendance_hhmm(p.ends), 'status', p.status, 'reason', p.reason, 'sources', p.refs),
    p.fingerprints
  from identified p
  where not exists (select 1 from imprelio_private.attendance_reviews r
    where r.organization_id = org and r.proposal_id = p.proposal_id)
  union all
  select jsonb_build_object('id', md5(c.proposal_id || ':changed'), 'person_id', c.person_id,
    'work_date', c.work_date, 'site_id', c.site_id, 'start_time', null, 'end_time', null,
    'status', 'incomplete', 'reason', 'source_changed', 'sources', c.sources->'refs'), array[]::text[]
  from changed c
$$;
$imprelio_m202611180070$;
  end if;

  if partenza < '202611180071' then
    raise notice 'Applico %', '202611180071_dettaglio_fasce_presenze.sql';
    execute $imprelio_m202611180071$
create or replace function imprelio_private.attendance_proposals(org uuid, first_day date, last_day date,
  only_person uuid, local_now timestamp)
returns table (item jsonb, signatures text[])
language sql stable set search_path = '' as $$
  with sources as materialized (
    select * from imprelio_private.attendance_sources(org, first_day, last_day, only_person)
  ), official as materialized (
    select a.person_id, a.work_date, a.kind, a.site_id,
      coalesce((extract(epoch from a.start_time) / 60)::integer, 0) as starts,
      coalesce((extract(epoch from a.end_time) / 60)::integer, 1440) as ends
    from public.attendance_entries a where a.organization_id = org
      and a.work_date between first_day and last_day
      and (only_person is null or a.person_id = only_person)
  ), recorded_absences as (
    select a.person_id, a.work_date, range_agg(tsrange(
      a.work_date + make_interval(mins => a.starts), a.work_date + make_interval(mins => a.ends), '[)')) as spans
    from official a where a.kind <> 'work'
    group by a.person_id, a.work_date
  ), timed as materialized (
    -- Attendance uses the actual working pieces. An accepted omission still applies after
    -- an operator later adjusts or removes the absence in the personnel register.
    select s.person_id, s.work_date, s.site_id, s.source, s.signature,
      (extract(epoch from (lower(piece.span) - s.work_date::timestamp)) / 60)::integer as starts,
      (extract(epoch from (upper(piece.span) - s.work_date::timestamp)) / 60)::integer as ends
    from sources s
    left join recorded_absences a using (person_id, work_date)
    cross join lateral unnest(
      case when s.issue is null then tsmultirange(tsrange(
        s.work_date + make_interval(mins => s.starts), s.work_date + make_interval(mins => s.ends), '[)'))
        - coalesce(a.spans, '{}'::tsmultirange)
        - coalesce(imprelio_private.schedule_exclusion_windows(org, s.source->>'kind',
          (s.source->>'id')::uuid, s.work_date, s.person_id), '{}'::tsmultirange)
      else '{}'::tsmultirange end
    ) piece(span)
  ), reviewed_ranges as materialized (
    select r.person_id, r.work_date,
      (extract(epoch from (c.item->>'start_time')::time) / 60)::integer as starts,
      (extract(epoch from (c.item->>'end_time')::time) / 60)::integer as ends
    from imprelio_private.attendance_reviews r
    cross join lateral (select r.sources->'proposal' as item) c
    where r.organization_id = org and r.work_date between first_day and last_day
      and (only_person is null or r.person_id = only_person)
  ), boundaries as (
    select t.person_id, t.work_date, t.starts as minute from timed t
    union select t.person_id, t.work_date, t.ends from timed t
    union select a.person_id, a.work_date, a.starts from official a
    union select a.person_id, a.work_date, a.ends from official a
    union select r.person_id, r.work_date, r.starts from reviewed_ranges r
    union select r.person_id, r.work_date, r.ends from reviewed_ranges r
  ), segments as (
    select b.person_id, b.work_date, b.minute as starts,
      lead(b.minute) over (partition by b.person_id, b.work_date order by b.minute) as ends
    from boundaries b
  ), slot_sources as (
    select x.person_id, x.work_date, t.site_id, x.starts, x.ends, t.ends as source_end, t.source, t.signature,
      min(t.site_id::text) filter (where t.source->>'kind' = 'intervention') over slot as first_intervention_site,
      max(t.site_id::text) filter (where t.source->>'kind' = 'intervention') over slot as last_intervention_site
    from segments x
    join timed t on (t.person_id, t.work_date) = (x.person_id, x.work_date)
      and t.starts <= x.starts and t.ends >= x.ends
    window slot as (partition by x.person_id, x.work_date, x.starts, x.ends)
  ), contributions as materialized (
    select x.person_id, x.work_date, x.site_id, x.starts, x.ends, x.source_end, x.source, x.signature
    from slot_sources x
    -- Give the intervention priority only in shared minutes. Compare with all intervention sources
    -- before excluding reviewed entries, so confirming a shift cannot restore lower-priority hours.
    where (x.source->>'kind' = 'intervention' or x.first_intervention_site is null
      or (x.first_intervention_site = x.site_id::text and x.last_intervention_site = x.site_id::text))
      and not exists (select 1 from imprelio_private.attendance_reviews r
      where r.organization_id = org and r.person_id = x.person_id and r.work_date = x.work_date
        and (r.sources->'proposal'->>'site_id')::uuid = x.site_id
        and (extract(epoch from (r.sources->'proposal'->>'start_time')::time) / 60)::integer <= x.starts
        and (extract(epoch from (r.sources->'proposal'->>'end_time')::time) / 60)::integer >= x.ends
        and (r.sources->'signatures') ? x.signature)
  ), with_competition as (
    select c.*, min(c.site_id::text) over slot <> max(c.site_id::text) over slot as conflicts
    from contributions c
    window slot as (partition by c.person_id, c.work_date, c.starts, c.ends)
  ), covered as (
    select x.person_id, x.work_date, x.site_id, x.starts, x.ends,
      case
        when not bool_or(x.work_date + make_interval(mins => x.source_end) <= local_now) then 'planned'
        when a.kind is not null or x.conflicts then 'conflict'
        else 'pending'
      end as status,
      case when a.kind = 'work' then 'confirmed_elsewhere'
        when x.conflicts then 'multiple_sites' end as reason,
      jsonb_agg(distinct jsonb_build_object('ref', x.source, 'signature', x.signature)) as refs
    from with_competition x
    left join lateral (
      select a.kind, a.site_id from public.attendance_entries a
      where a.organization_id = org and a.person_id = x.person_id and a.work_date = x.work_date and a.kind = 'work'
        and coalesce((extract(epoch from a.start_time) / 60)::integer, 0) <= x.starts
        and coalesce((extract(epoch from a.end_time) / 60)::integer, 1440) >= x.ends
      limit 1
    ) a on true
    where x.ends is not null
      and not (a.kind is not distinct from 'work' and a.site_id is not distinct from x.site_id)
    group by x.person_id, x.work_date, x.site_id, x.starts, x.ends, x.conflicts, a.kind
  ), islands as (
    select c.*, sum(gap) over (
      partition by person_id, work_date, site_id, status, reason order by starts) as island
    from (
      select c.*, case when lag(ends) over
        (partition by person_id, work_date, site_id, status, reason order by starts) = starts then 0 else 1 end as gap
      from covered c
    ) c
  ), candidates as (
    select c.person_id, c.work_date, c.site_id, min(c.starts) as starts, max(c.ends) as ends, c.status, c.reason,
      jsonb_agg(distinct t.value->'ref' order by t.value->'ref') as refs,
      array_agg(distinct t.value->>'signature' order by t.value->>'signature') as fingerprints,
      array_agg(distinct int4range(c.starts, c.ends, '[)')) as periods
    from islands c cross join lateral jsonb_array_elements(c.refs) t(value)
    group by c.person_id, c.work_date, c.site_id, c.status, c.reason, c.island
    union all
    select s.person_id, s.work_date, s.site_id, s.starts, s.ends, 'incomplete', s.issue,
      jsonb_build_array(s.source), array[s.signature], null::int4range[]
    from sources s where s.issue is not null
  ), identified as (
    select c.*, md5(jsonb_build_array(org, c.person_id, c.work_date, c.site_id, c.starts, c.ends,
      c.fingerprints, c.reason)::text) as proposal_id
    from candidates c
  ), current_signatures as (
    select t.person_id, t.work_date, jsonb_agg(t.signature) as signatures
    from timed t group by t.person_id, t.work_date
  ), changed as (
    select r.proposal_id, r.person_id, r.work_date, r.site_id, r.sources
    from imprelio_private.attendance_reviews r
    left join current_signatures s on s.person_id = r.person_id and s.work_date = r.work_date
    where r.organization_id = org and r.decision = 'confirm' and r.work_date between first_day and last_day
      and (only_person is null or r.person_id = only_person)
      and (imprelio_private.can_read_attendance(org) or imprelio_private.can_plan_site(org, r.site_id))
      and (exists (select from public.attendance_entries a
        where a.organization_id = org and a.id = r.attendance_id)
        or exists (select from jsonb_array_elements(coalesce(r.sources->'confirmed_entries', '[]'::jsonb)) entry(value)
          join public.attendance_entries a on a.organization_id = org and a.id = (entry.value->>'id')::uuid))
      and not (coalesce(s.signatures, '[]'::jsonb) @> (r.sources->'signatures'))
  )
  select jsonb_build_object('id', p.proposal_id, 'person_id', coalesce(p.person_id::text, ''),
    'work_date', p.work_date, 'site_id', p.site_id, 'start_time', imprelio_private.attendance_hhmm(p.starts),
    'end_time', imprelio_private.attendance_hhmm(p.ends), 'status', p.status, 'reason', p.reason, 'sources', p.refs,
    'periods', coalesce((select jsonb_agg(jsonb_build_object(
      'start_time', imprelio_private.attendance_hhmm(lower(slot.span)),
      'end_time', imprelio_private.attendance_hhmm(upper(slot.span))) order by lower(slot.span))
      from unnest(p.periods) slot(span)), '[]'::jsonb)),
    p.fingerprints
  from identified p
  where not exists (select 1 from imprelio_private.attendance_reviews r
    where r.organization_id = org and r.proposal_id = p.proposal_id)
  union all
  select jsonb_build_object('id', md5(c.proposal_id || ':changed'), 'person_id', c.person_id,
    'work_date', c.work_date, 'site_id', c.site_id, 'start_time', null, 'end_time', null,
    'status', 'incomplete', 'reason', 'source_changed', 'sources', c.sources->'refs'), array[]::text[]
  from changed c
$$;

-- A narrowed correction keeps the original breakpoints. A deliberate extension
-- describes a new actual working period, so it is recorded as a single slot.
create function imprelio_private.attendance_confirmation_periods(proposal jsonb, proposed_start time, proposed_end time)
returns table (starts time, ends time) language sql immutable set search_path = '' as $$
  with slices as (
    select greatest(slot.start_time, proposed_start) as starts, least(slot.end_time, proposed_end) as ends
    from jsonb_to_recordset(coalesce(proposal->'periods', '[]'::jsonb)) slot(start_time time, end_time time)
    where proposed_start >= (proposal->>'start_time')::time and proposed_end <= (proposal->>'end_time')::time
      and slot.start_time < proposed_end and slot.end_time > proposed_start
  )
  select starts, ends from slices
  union all select proposed_start, proposed_end where not exists (select from slices)
  order by starts, ends
$$;

revoke all on function imprelio_private.attendance_confirmation_periods(jsonb,time,time) from public, anon, authenticated;

create or replace function public.imprelio_review_attendance_proposals(org uuid, decision text, items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  proposal jsonb;
  request_item jsonb;
  replacement jsonb;
  saved jsonb;
  previous imprelio_private.attendance_reviews%rowtype;
  source_signatures text[];
  unique_ids text[] := array[]::text[];
  entries jsonb := '[]'::jsonb;
  confirmed_entries jsonb;
  entry jsonb;
  slot record;
  target text;
  day date;
  person uuid;
  local_now timestamp := statement_timestamp() at time zone 'Europe/Rome';
  starts text;
  ends text;
  site uuid;
begin
  if not imprelio_private.can_manage_attendance(org) then
    raise exception 'Conferma riservata alla gestione del personale.' using errcode = '42501';
  end if;
  if decision is null or decision not in ('confirm', 'dismiss') or jsonb_typeof(items) is distinct from 'array' then
    raise exception 'Richiesta non valida.' using errcode = '22023';
  end if;
  if jsonb_array_length(items) not between 1 and 400 or octet_length(items::text) > 160000 then
    raise exception 'Numero di fasce non valido.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  -- Resolve one snapshot per requested day. Earlier confirmations in this same
  -- batch may split later rows; validate the selection before making any change.
  with targets as (
    select (i.value->>'work_date')::date as work_day,
      case when count(distinct i.value->>'person_id') = 1 then min(i.value->>'person_id')::uuid end as person_id
    from jsonb_array_elements(items) i(value) group by (i.value->>'work_date')::date
  ), candidates as (
    select p.item, p.signatures
    from targets t cross join lateral imprelio_private.attendance_proposals(
      org, t.work_day, t.work_day, t.person_id, local_now) p
  )
  select coalesce(jsonb_object_agg(c.item->>'id', jsonb_build_object('item', c.item, 'signatures', c.signatures)), '{}'::jsonb)
  into saved from candidates c
  where (c.item->>'id') in (select i.value->>'id' from jsonb_array_elements(items) i(value));

  for request_item in select value from jsonb_array_elements(items) loop
    target := request_item->>'id';
    day := (request_item->>'work_date')::date;
    person := (request_item->>'person_id')::uuid;
    replacement := nullif(request_item->'replacement', 'null'::jsonb);
    if target is null or target !~ '^[0-9a-f]{32}$' or target = any(unique_ids) or day is null or person is null
      or (replacement is not null and (decision = 'dismiss' or jsonb_typeof(replacement) <> 'object')) then
      raise exception 'Fascia selezionata non valida.' using errcode = '22023';
    end if;
    unique_ids := array_append(unique_ids, target);
    select * into previous from imprelio_private.attendance_reviews r
      where r.organization_id = org and r.proposal_id = target;
    if found then
      if previous.decision <> decision or previous.replacement is distinct from replacement
        or previous.person_id <> person or previous.work_date <> day then
        raise exception 'Fascia già verificata. Aggiorna il calendario.' using errcode = 'PT409';
      end if;
      if previous.attendance_id is not null then
        if previous.sources ? 'confirmed_entries' then
          select jsonb_agg(to_jsonb(a) - 'organization_id' order by expected.position) into confirmed_entries
          from jsonb_array_elements(previous.sources->'confirmed_entries') with ordinality expected(value, position)
          join public.attendance_entries a on a.organization_id = org and a.id = (expected.value->>'id')::uuid;
          if confirmed_entries is distinct from previous.sources->'confirmed_entries' then
            raise exception 'Le presenze confermate sono cambiate. Aggiorna il calendario.' using errcode = 'PT409';
          end if;
        else
          select jsonb_agg(to_jsonb(a) - 'organization_id') into confirmed_entries
          from public.attendance_entries a where a.organization_id = org and a.id = previous.attendance_id;
          if confirmed_entries is null then
            raise exception 'La presenza già confermata è stata rimossa. Aggiorna il calendario.' using errcode = 'PT409';
          end if;
        end if;
        entries := entries || confirmed_entries;
      end if;
      continue;
    end if;
    proposal := saved->target->'item';
    if proposal is null or proposal->>'person_id' <> person::text or proposal->>'work_date' <> day::text
      or proposal->>'status' not in ('pending', 'conflict') then
      raise exception 'Le fasce selezionate sono cambiate. Aggiorna il calendario.' using errcode = 'PT409';
    end if;
    if decision = 'confirm' and proposal->>'status' = 'conflict' and replacement is null then
      raise exception 'Risolvi il conflitto prima di confermare.' using errcode = 'PT409';
    end if;
    select array_agg(x.value) into source_signatures from jsonb_array_elements_text(saved->target->'signatures') x(value);
    site := coalesce((replacement->>'site_id')::uuid, (proposal->>'site_id')::uuid);
    starts := coalesce(replacement->>'start_time', proposal->>'start_time');
    ends := coalesce(replacement->>'end_time', proposal->>'end_time');
    confirmed_entries := '[]'::jsonb;
    if decision = 'confirm' then
      if starts is null or ends is null or starts !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or ends !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or starts >= ends then
        raise exception 'Inserisci un orario di inizio e di fine valido.' using errcode = '22023';
      end if;
      if day + ends::time > local_now then
        raise exception 'La fascia deve essere terminata.' using errcode = 'PT409';
      end if;
      for slot in select * from imprelio_private.attendance_confirmation_periods(proposal, starts::time, ends::time)
      loop
        entry := public.imprelio_attendance_write(org, jsonb_build_object(
          'action', 'save', 'id', gen_random_uuid(), 'person_id', person, 'work_date', day,
          'kind', 'work', 'start_time', to_char(slot.starts, 'HH24:MI'), 'end_time', to_char(slot.ends, 'HH24:MI'),
          'workplace', 'site', 'site_id', site)) - 'organization_id';
        confirmed_entries := confirmed_entries || jsonb_build_array(entry);
      end loop;
      entries := entries || confirmed_entries;
    end if;
    insert into imprelio_private.attendance_reviews
      (organization_id, proposal_id, person_id, work_date, site_id, decision, replacement, sources, attendance_id, reviewed_by)
    values (org, target, person, day, site, decision, replacement,
      jsonb_build_object('refs', proposal->'sources', 'signatures', source_signatures, 'proposal', proposal,
        'confirmed_entries', confirmed_entries),
      case when decision = 'confirm' then (confirmed_entries->0->>'id')::uuid end, auth.uid());
  end loop;
  return entries;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Data, orario o identificativo non valido.' using errcode = '22023';
end;
$$;
$imprelio_m202611180071$;
  end if;

  if partenza < '202611180072' then
    raise notice 'Applico %', '202611180072_recapiti_azienda.sql';
    execute $imprelio_m202611180072$
create function imprelio_private.company_additional_phones_valid(numbers text[])
returns boolean language sql immutable set search_path = '' as $$
  select cardinality(numbers) <= 12
    and not exists (
      select from unnest(numbers) as phone(number)
      where number is null or length(number) > 50 or btrim(number) <> number
        or number !~ '^[+0-9() ./-]+$' or number !~ '[0-9]'
    );
$$;
revoke all on function imprelio_private.company_additional_phones_valid(text[]) from public, anon, authenticated;

alter table public.company_settings
  add column additional_phones text[] not null default array[]::text[]
    check (imprelio_private.company_additional_phones_valid(additional_phones)),
  add column website text not null default '' check (length(website) <= 500 and (
    website = '' or (website !~ '[[:space:][:cntrl:]]' and strpos(website, chr(92)) = 0
      and website ~* '^https?://[A-Z0-9_-]+([.][A-Z0-9_-]+)+[.]?(:[0-9]{1,5})?([/?#].*)?$'
      and coalesce((substring(lower(website) from '^https?://[a-z0-9._-]+:([0-9]{1,5})([/?#]|$)'))::int <= 65535, true))
  )),
  add column operational_address text not null default '' check (length(operational_address) <= 250),
  add column legal_representative text not null default '' check (length(legal_representative) <= 140),
  add column rea_number text not null default '' check (length(rea_number) <= 40 and rea_number ~ '^[A-Z0-9 ./-]*$');

create or replace function public.imprelio_save_company_settings(org uuid, payload jsonb, expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  required_keys constant text[] := array['legal_name','vat_number','tax_code','address','email','pec','phone','sdi_code'];
  contact_keys constant text[] := array['additional_phones','website','operational_address','legal_representative','rea_number'];
  current_profile public.company_settings%rowtype;
  phones text[];
  updated_profile jsonb;
  result jsonb;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Impostazioni riservate agli amministratori aziendali' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 8192 then
    raise exception 'Dati aziendali non validi' using errcode = '22023';
  end if;
  if not (payload ?& required_keys) or payload - required_keys - contact_keys <> '{}'::jsonb
    or exists (
      select from jsonb_each(payload) as field
      where field.key <> 'additional_phones' and jsonb_typeof(field.value) <> 'string'
    ) then
    raise exception 'Dati aziendali incompleti o non validi' using errcode = '22023';
  end if;
  if payload ? 'additional_phones' then
    if jsonb_typeof(payload->'additional_phones') <> 'array' then
      raise exception 'I numeri di telefono aggiuntivi devono essere una lista' using errcode = '22023';
    end if;
    if jsonb_array_length(payload->'additional_phones') > 12 or exists (
      select from jsonb_array_elements(payload->'additional_phones') as phone(value)
      where jsonb_typeof(phone.value) <> 'string'
    ) then
      raise exception 'Numeri di telefono aggiuntivi non validi' using errcode = '22023';
    end if;
    phones := array(
      select btrim(phone.number)
      from jsonb_array_elements_text(payload->'additional_phones') with ordinality as phone(number, position)
      order by phone.position
    );
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:company-settings:' || org::text, 0));
  select * into current_profile from public.company_settings where organization_id = org;
  updated_profile := jsonb_build_object(
    'legal_name', btrim(payload->>'legal_name'), 'vat_number', btrim(payload->>'vat_number'),
    'tax_code', upper(btrim(payload->>'tax_code')), 'address', btrim(payload->>'address'),
    'email', lower(btrim(payload->>'email')), 'pec', lower(btrim(payload->>'pec')),
    'phone', btrim(payload->>'phone'), 'sdi_code', upper(btrim(payload->>'sdi_code')),
    'additional_phones', coalesce(phones, current_profile.additional_phones, array[]::text[]),
    'website', coalesce(btrim(payload->>'website'), current_profile.website, ''),
    'operational_address', coalesce(btrim(payload->>'operational_address'), current_profile.operational_address, ''),
    'legal_representative', coalesce(btrim(payload->>'legal_representative'), current_profile.legal_representative, ''),
    'rea_number', coalesce(upper(btrim(payload->>'rea_number')), current_profile.rea_number, '')
  );

  if current_profile.organization_id is null or to_jsonb(current_profile) - array['organization_id','updated_at'] <> updated_profile then
    if current_profile.updated_at is distinct from expected_updated_at then
      raise exception 'I dati aziendali sono stati aggiornati. Ricarica prima di salvarli.' using errcode = 'PT409';
    end if;

    insert into public.company_settings as current_settings (
      organization_id, legal_name, vat_number, tax_code, address, email, pec, phone, sdi_code,
      additional_phones, website, operational_address, legal_representative, rea_number
    )
    select org, profile.legal_name, profile.vat_number, profile.tax_code, profile.address,
      profile.email, profile.pec, profile.phone, profile.sdi_code, profile.additional_phones,
      profile.website, profile.operational_address, profile.legal_representative, profile.rea_number
    from jsonb_populate_record(null::public.company_settings, updated_profile) as profile
    on conflict (organization_id) do update set legal_name = excluded.legal_name, vat_number = excluded.vat_number,
      tax_code = excluded.tax_code, address = excluded.address, email = excluded.email, pec = excluded.pec,
      phone = excluded.phone, sdi_code = excluded.sdi_code, additional_phones = excluded.additional_phones,
      website = excluded.website, operational_address = excluded.operational_address,
      legal_representative = excluded.legal_representative, rea_number = excluded.rea_number,
      updated_at = greatest(clock_timestamp(), current_settings.updated_at + interval '1 microsecond')
    returning * into current_profile;
  end if;

  result := to_jsonb(current_profile) - 'organization_id';
  -- Le versioni precedenti convalidano la forma della risposta e inviano solo i campi originali.
  if not (payload ?| contact_keys) then
    return result - contact_keys;
  end if;
  return result;
end;
$$;
revoke all on function public.imprelio_save_company_settings(uuid,jsonb,timestamptz) from public, anon, authenticated;
grant execute on function public.imprelio_save_company_settings(uuid,jsonb,timestamptz) to authenticated;
$imprelio_m202611180072$;
  end if;

  if partenza < '202611180073' then
    raise notice 'Applico %', '202611180073_segnalazioni.sql';
    execute $imprelio_m202611180073$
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
$imprelio_m202611180073$;
  end if;

  if partenza < '202611180074' then
    raise notice 'Applico %', '202611180074_email_segnalazioni.sql';
    execute $imprelio_m202611180074$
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
$imprelio_m202611180074$;
  end if;

  if partenza < '202611180075' then
    raise notice 'Applico %', '202611180075_contabilita_archivio_backup.sql';
    execute $imprelio_m202611180075$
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
$imprelio_m202611180075$;
  end if;

  if partenza < '202611180076' then
    raise notice 'Applico %', '202611180076_disponibilita_scorte_e_veicoli.sql';
    execute $imprelio_m202611180076$
-- Check closing balances by movement date. Legacy deficits may be repaired
-- incrementally, but a write cannot create or deepen a negative balance.
create function imprelio_private.check_dated_stock()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  previous_article text;
  previous_day date;
  previous_delta numeric;
  next_article text;
  next_day date;
  next_delta numeric;
  failing_day date;
  org uuid := coalesce(new.organization_id, old.organization_id);
begin
  if tg_op <> 'INSERT' and old.kind = 'movement' and not old.archived then
    previous_article := old.fields->>'article_id';
    previous_day := old.record_date;
    if btrim(old.fields->>'quantity') ~ '^[0-9]{1,9}([.,][0-9]{1,3})?$' then
      previous_delta := (case old.fields->>'direction' when 'in' then 1 when 'out' then -1 end)
        * replace(btrim(old.fields->>'quantity'), ',', '.')::numeric;
    end if;
  end if;
  if tg_op <> 'DELETE' and new.kind = 'movement' and not new.archived then
    next_article := new.fields->>'article_id';
    next_day := new.record_date;
    if btrim(new.fields->>'quantity') ~ '^[0-9]{1,9}([.,][0-9]{1,3})?$' then
      next_delta := (case new.fields->>'direction' when 'in' then 1 when 'out' then -1 end)
        * replace(btrim(new.fields->>'quantity'), ',', '.')::numeric;
    end if;
  end if;
  if previous_article is not distinct from next_article and previous_day is not distinct from next_day
    and previous_delta is not distinct from next_delta then return null; end if;
  perform imprelio_private.lock_live_records(org);

  with ledger as (
    select m.fields->>'article_id' as article, m.record_date as day,
      case when btrim(m.fields->>'quantity') ~ '^[0-9]{1,9}([.,][0-9]{1,3})?$' then
        (case m.fields->>'direction' when 'in' then 1 when 'out' then -1 end)
        * replace(btrim(m.fields->>'quantity'), ',', '.')::numeric end as delta,
      0::numeric as change
    from public.operation_records m
    where m.organization_id = org and m.kind = 'movement' and not m.archived
      and m.record_date is not null and m.fields->>'article_id' in (previous_article, next_article)
    union all select previous_article, previous_day, 0, -previous_delta
      where previous_article is not null and previous_day is not null and previous_delta is not null
    union all select next_article, next_day, 0, next_delta
      where next_article is not null and next_day is not null and next_delta is not null
  ), daily as (
    select article, day, sum(coalesce(delta, 0)) as delta, sum(change) as change from ledger group by article, day
  ), balances as (
    select day, sum(delta) over w as after, sum(delta - change) over w as before
    from daily window w as (partition by article order by day rows unbounded preceding)
  )
  select min(day) into failing_day from balances where after < least(before, 0);
  if failing_day is not null then
    raise exception 'Stock insufficiente alla data del movimento' using errcode = 'P0001', detail = failing_day::text;
  end if;
  return null;
end;
$$;
revoke all on function imprelio_private.check_dated_stock() from public, anon, authenticated;
create trigger operation_records_dated_stock after insert or update or delete on public.operation_records
  for each row when (pg_trigger_depth() = 0) execute function imprelio_private.check_dated_stock();

-- The two-argument API continues to return effective stock today in Italy.
create function public.imprelio_stock_millis(org uuid, articles uuid[], stock_day date)
returns table(article_id uuid, millis text)
language sql stable security invoker set search_path = '' as $$
  select a.id, coalesce(sum(case when m.fields->>'direction' in ('in', 'out')
    and btrim(m.fields->>'quantity') ~ '^[0-9]{1,9}([.,][0-9]{1,3})?$'
    then (case m.fields->>'direction' when 'in' then 1 else -1 end)
      * replace(btrim(m.fields->>'quantity'), ',', '.')::numeric * 1000 end), 0)::numeric(40,0)::text
  from public.operation_records a
  left join public.operation_records m on m.organization_id = org and m.kind = 'movement' and not m.archived
    and m.fields->>'article_id' = a.id::text and m.record_date <= stock_day
  where a.organization_id = org and a.id = any(articles) and a.kind = 'article'
    and a.fields->>'category' is distinct from 'vehicles'
  group by a.id
$$;
revoke all on function public.imprelio_stock_millis(uuid,uuid[],date) from public, anon;
grant execute on function public.imprelio_stock_millis(uuid,uuid[],date) to authenticated;

create or replace function public.imprelio_stock_millis(org uuid, articles uuid[])
returns table(article_id uuid, millis text)
language sql stable security invoker set search_path = '' as $$
  select * from public.imprelio_stock_millis(org, articles, (now() at time zone 'Europe/Rome')::date)
$$;

-- Keep the surrounding page and reservation logic from versions 038 and 068.
do $$
declare
  definition text;
  old_stock text := 'select * from public.imprelio_stock_millis(org, array(select distinct article_id from wanted))';
  old_join text := 'from totals t join stock using (article_id)';
  old_page text := 'array(select id from visible)))';
begin
  definition := pg_catalog.pg_get_functiondef('imprelio_private.check_scheduling_stock(uuid,jsonb,uuid)'::regprocedure);
  if strpos(definition, old_stock) = 0 or strpos(definition, old_join) = 0 then
    raise exception 'Definizione delle scorte nel Programma inattesa';
  end if;
  definition := replace(definition, old_stock, $stock$
    select requested.work_date, available.*
    from (select work_date, array_agg(article_id) as ids from article_days group by work_date) requested
    cross join lateral public.imprelio_stock_millis(org, requested.ids, requested.work_date) available
  $stock$);
  execute replace(definition, old_join, 'from totals t join stock using (article_id, work_date)');

  definition := pg_catalog.pg_get_functiondef('public.imprelio_warehouse_page(uuid,text,boolean,boolean,uuid,uuid,uuid,text,text,integer,date,uuid)'::regprocedure);
  if strpos(definition, old_page) = 0 then raise exception 'Definizione delle scorte nella pagina Magazzino inattesa'; end if;
  execute replace(definition, old_page, 'array(select id from visible), today))');
end;
$$;

create function imprelio_private.programme_stock_for_week(org uuid, articles uuid[], week_start date)
returns table(article_id uuid, quantities jsonb)
language sql stable security definer set search_path = '' as $$
  select balance.article_id, jsonb_object_agg(week_start + days.offset_day, (balance.millis::numeric / 1000)::numeric(40,3)::text)
  from generate_series(0, 6) days(offset_day)
  cross join lateral public.imprelio_stock_millis(org, articles, week_start + days.offset_day) balance
  join public.operation_records r on r.organization_id = org and r.id = balance.article_id
    and r.fields->>'category' = 'equipment' and not imprelio_private.is_trashed(org, 'operation', r.id)
  where imprelio_private.can_plan(org) and (imprelio_private.organization_role(org) <> 'foreman' or exists (
    select from public.sites s where s.organization_id = org and imprelio_private.can_plan_site(org, s.id)
      and not imprelio_private.is_trashed(org, 'site', s.id)))
  group by balance.article_id
$$;
revoke all on function imprelio_private.programme_stock_for_week(uuid,uuid[],date) from public, anon, authenticated;
grant execute on function imprelio_private.programme_stock_for_week(uuid,uuid[],date) to authenticated;

create or replace function public.imprelio_programme_week_v3(org uuid, week_start date, site_filter uuid default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with programme as (select public.imprelio_programme_week_v2(org, week_start, site_filter) as data),
  articles as (select a.value, a.ordinality, (a.value->>'id')::uuid as id
    from programme cross join lateral jsonb_array_elements(data->'articles') with ordinality a(value, ordinality)),
  quantities as (select * from imprelio_private.programme_stock_for_week(org, array(select id from articles), week_start))
  select data || jsonb_build_object('equipment', coalesce((
    select jsonb_agg(e.value || jsonb_build_object('time_slots', a.time_slots) order by e.ordinality)
    from jsonb_array_elements(data->'equipment') with ordinality e(value, ordinality)
    join public.programme_equipment_assignments a on a.organization_id = org and a.id = (e.value->>'id')::uuid
  ), '[]'::jsonb), 'articles', coalesce((
    select jsonb_agg(a.value || jsonb_build_object('quantities_by_day', coalesce(q.quantities, '{}'::jsonb)) order by a.ordinality)
    from articles a left join quantities q on q.article_id = a.id
  ), '[]'::jsonb)) from programme
$$;

-- Calendar and Programme can describe one deployment at a site. A booking
-- without an identified operator can be reused there. Where both sides name
-- people or crews, they must refer to the same person or crew on that date.
create function imprelio_private.same_vehicle_deployment(org uuid, work_day date, booking_site uuid,
  booking_assignee uuid, calendar_site uuid, calendar_staff uuid[])
returns boolean language sql stable set search_path = '' as $$
  select booking_site is not distinct from calendar_site and (
    booking_assignee is null or coalesce(cardinality(calendar_staff), 0) = 0 or exists (
      select from imprelio_private.schedule_resource_ids(org, work_day, array[booking_assignee], null, null) booked
      join imprelio_private.schedule_resource_ids(org, work_day, calendar_staff, null, null) calendar
        using (resource_kind, resource_id)
    ))
$$;
revoke all on function imprelio_private.same_vehicle_deployment(uuid,date,uuid,uuid,uuid,uuid[]) from public, anon, authenticated;

create function imprelio_private.vehicle_calendar_booking(org uuid, vehicle_id uuid, destination uuid, assignee uuid, requested tsrange[])
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('resource_kind', 'vehicle', 'reason', 'occupied', 'resource_name', vehicle.title,
    'work_date', j.due_date, 'start_time', to_char(j.time, 'HH24:MI'), 'end_time', to_char(j.end_time, 'HH24:MI'),
    'site_title', case when imprelio_private.can_plan_site(org, j.site_id)
      or imprelio_private.can_use_stock(org) then site.name else 'Altro cantiere' end)
  from unnest(requested) booking(span)
  join public.interventions j on j.organization_id = org
    and j.due_date between lower(booking.span)::date and upper(booking.span)::date
    and vehicle_id = any(j.vehicle_ids)
    and not imprelio_private.same_vehicle_deployment(org, j.due_date, destination, assignee, j.site_id, j.assignee_ids)
    and j.time is not null and j.end_time is not null
    and tsrange(j.due_date + j.time, j.due_date + j.end_time, '[)') && booking.span
  join public.operation_records vehicle on vehicle.organization_id = j.organization_id and vehicle.id = vehicle_id
  join public.sites site on site.organization_id = j.organization_id and site.id = j.site_id
  where not imprelio_private.is_trashed(org, 'site', j.site_id)
    and not imprelio_private.is_trashed(org, 'intervention', j.id)
  order by j.due_date, j.time, j.id limit 1
$$;
revoke all on function imprelio_private.vehicle_calendar_booking(uuid,uuid,uuid,uuid,tsrange[]) from public, anon, authenticated;

create function imprelio_private.check_vehicle_calendar_booking()
returns trigger language plpgsql security definer set search_path = '' as $$
declare problem jsonb;
begin
  if tg_op = 'UPDATE' and (new.vehicle_id, new.site_id, new.assignee_id, new.periods)
    is not distinct from (old.vehicle_id, old.site_id, old.assignee_id, old.periods) then return new; end if;
  perform imprelio_private.lock_live_records(new.organization_id);
  problem := imprelio_private.vehicle_calendar_booking(new.organization_id, new.vehicle_id, new.site_id, new.assignee_id,
    array(select imprelio_private.vehicle_booking_window(p.value) from jsonb_array_elements(new.periods) p(value)));
  if problem is not null then perform imprelio_private.raise_schedule_block(problem); end if;
  return new;
end;
$$;
revoke all on function imprelio_private.check_vehicle_calendar_booking() from public, anon, authenticated;
create trigger vehicle_booking_calendar before insert or update of vehicle_id, site_id, assignee_id, periods on public.vehicle_assignments
  for each row execute function imprelio_private.check_vehicle_calendar_booking();

create or replace function imprelio_private.check_vehicle_maintenance()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  maintenance daterange := imprelio_private.vehicle_maintenance_period(new.fields);
  maintenance_window tsrange;
begin
  if maintenance is null then return new; end if;
  if tg_op = 'UPDATE' and maintenance is not distinct from imprelio_private.vehicle_maintenance_period(old.fields) then
    return new;
  end if;
  perform imprelio_private.lock_live_records(new.organization_id);
  maintenance_window := tsrange(lower(maintenance)::timestamp, upper(maintenance)::timestamp, '[)');
  if exists (
    select 1 from public.vehicle_assignments a cross join lateral jsonb_array_elements(a.periods) booked(period)
    where a.organization_id = new.organization_id and a.vehicle_id = new.id
      and imprelio_private.vehicle_booking_window(booked.period) && maintenance_window
  ) or imprelio_private.vehicle_calendar_booking(new.organization_id, new.id, null, null, array[maintenance_window]) is not null then
    raise exception 'Il periodo di manutenzione si sovrappone a un’assegnazione del veicolo' using errcode = '23P01';
  end if;
  return new;
end;
$$;

-- Apply the same rule when the operator starts on the Calendar side.
do $$
declare
  definition text := pg_catalog.pg_get_functiondef('imprelio_private.check_schedule_occupations(uuid,jsonb,uuid)'::regprocedure);
  old_match text := 'or s.site_id is distinct from r.site_id)';
begin
  if strpos(definition, old_match) = 0 then raise exception 'Definizione delle occupazioni del Calendario inattesa'; end if;
  execute replace(definition, old_match, $rule$
    or s.site_id is distinct from r.site_id
    or (intervention is not null and s.source = 'programme' and s.resource_kind = 'vehicle' and exists (
      select from public.vehicle_assignments booked
      join public.interventions pending on pending.organization_id = org and pending.id = intervention
      where booked.organization_id = org and booked.id = s.id
        and not imprelio_private.same_vehicle_deployment(org, s.work_date, booked.site_id, booked.assignee_id,
          pending.site_id, pending.assignee_ids)
    )))
  $rule$);
end;
$$;

-- The active application calls v6. Its owner still invokes these routines
-- internally where the common availability checks run inside the same lock.
revoke all on function public.imprelio_programme_write(uuid,jsonb), public.imprelio_programme_write_v2(uuid,jsonb),
  public.imprelio_programme_write_v3(uuid,jsonb), public.imprelio_programme_write_v4(uuid,jsonb),
  public.imprelio_programme_write_v5(uuid,jsonb), public.imprelio_programme_staff_write_v2(uuid,jsonb),
  public.imprelio_programme_staff_write_v3(uuid,jsonb) from public, anon, authenticated;
$imprelio_m202611180076$;
  end if;

  if partenza < '202611180077' then
    raise notice 'Applico %', '202611180077_rettifica_presenze_storiche.sql';
    execute $imprelio_m202611180077$
alter table imprelio_private.attendance_changes
  add column reason text,
  add column reopened_reviews jsonb not null default '[]'::jsonb;

create index attendance_changes_reopened_day on imprelio_private.attendance_changes
  (organization_id, id desc)
  where reopened_reviews <> '[]'::jsonb;

-- Keep the earlier confirmation in the same private audit trail as the removal.
-- The primary entry also identifies confirmations created before grouped slots.
create function imprelio_private.attendance_review_contains(target uuid, first_entry uuid, details jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(target = first_entry, false) or coalesce(
    (details->'confirmed_entries') @> jsonb_build_array(jsonb_build_object('id', target)), false)
$$;
revoke all on function imprelio_private.attendance_review_contains(uuid,uuid,jsonb) from public, anon, authenticated;

-- Reopen slots deleted before this migration when a prior removal is in the audit trail.
with missing as materialized (
  select r.organization_id, r.proposal_id, h.id as change_id, to_jsonb(r) as review
  from imprelio_private.attendance_reviews r
  cross join lateral (
    with entry_ids as (
      select r.attendance_id as id
      union select (item.value->>'id')::uuid
        from jsonb_array_elements(coalesce(r.sources->'confirmed_entries', '[]'::jsonb)) item(value)
    )
    select c.id from imprelio_private.attendance_changes c
    join entry_ids e on e.id = c.attendance_id
    where c.organization_id = r.organization_id and c.current_entry is null and c.previous_entry is not null
      and not exists (select from public.attendance_entries e
        where e.organization_id = c.organization_id and e.id = c.attendance_id)
    order by c.id desc limit 1
  ) h
  where r.decision = 'confirm' and r.attendance_id is not null
), grouped as (
  select change_id, jsonb_agg(review order by proposal_id) as reviews from missing group by change_id
), logged as (
  update imprelio_private.attendance_changes c set reopened_reviews = grouped.reviews
  from grouped where c.id = grouped.change_id returning c.id
)
delete from imprelio_private.attendance_reviews r using missing, logged
where logged.id = missing.change_id and (r.organization_id, r.proposal_id) = (missing.organization_id, missing.proposal_id);

create or replace function imprelio_private.imprelio_attendance_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  person uuid;
  attendance_day date;
  entry_kind text := payload->>'kind';
  start_text text := payload->>'start_time';
  end_text text := payload->>'end_time';
  begins_at time;
  ends_at time;
  place text := payload->>'workplace';
  site uuid;
  saved jsonb;
begin
  if not imprelio_private.can_manage_attendance(org) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;

  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 2048
    or coalesce(operation, '') not in ('save', 'remove')
    or jsonb_typeof(payload->'id') is distinct from 'string' then
    raise exception 'Dati della presenza non validi' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;

  -- Coordinate overlap checks and staff archives with the operation records writer.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:operations:' || org::text, 0));

  if exists (
    select 1 from public.attendance_entries as entry
    join public.operation_records as staff on staff.organization_id = entry.organization_id and staff.id = entry.person_id
    where entry.organization_id = org and entry.id = target
      and (staff.kind not in ('employee', 'worker')
        or imprelio_private.is_trashed(org, 'operation', staff.id)
        or (staff.archived and operation = 'save'
          and entry.person_id is distinct from (payload->>'person_id')::uuid))
  ) then
    raise exception 'Persona non disponibile' using errcode = 'P0002';
  end if;

  if operation = 'remove' then
    delete from public.attendance_entries where organization_id = org and id = target;
    return null;
  end if;

  if jsonb_typeof(payload->'person_id') is distinct from 'string'
    or jsonb_typeof(payload->'work_date') is distinct from 'string'
    or (payload->>'work_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or coalesce(entry_kind, '') not in ('work', 'vacation', 'leave', 'sick', 'rest', 'other')
    or coalesce(jsonb_typeof(payload->'workplace'), 'null') not in ('null', 'string')
    or coalesce(jsonb_typeof(payload->'site_id'), 'null') not in ('null', 'string') then
    raise exception 'Dati della presenza non validi' using errcode = '22023';
  end if;
  person := (payload->>'person_id')::uuid;
  attendance_day := (payload->>'work_date')::date;
  site := (payload->>'site_id')::uuid;

  if coalesce(jsonb_typeof(payload->'start_time'), 'null') not in ('null', 'string')
    or coalesce(jsonb_typeof(payload->'end_time'), 'null') not in ('null', 'string')
    or (start_text is null) <> (end_text is null)
    or start_text !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or end_text !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Inserisci un orario di inizio e uno di fine validi' using errcode = '22023';
  end if;
  begins_at := start_text::time;
  ends_at := end_text::time;
  if begins_at >= ends_at then
    raise exception 'L’orario di fine deve essere successivo all’inizio' using errcode = '22023';
  end if;

  if entry_kind = 'work' then
    if begins_at is null or coalesce(place, '') not in ('site', 'warehouse', 'office')
      or ((place = 'site') <> (site is not null)) then
      raise exception 'Indica l’orario e il luogo di lavoro' using errcode = '22023';
    end if;
  elsif place is not null or site is not null then
    raise exception 'Il luogo di lavoro si applica alle presenze lavorate' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.operation_records staff
    where staff.organization_id = org and staff.id = person and staff.kind in ('employee', 'worker')
      and not imprelio_private.is_trashed(org, 'operation', staff.id)
      -- While archived, the record version is the timestamp of that archive action.
      and (not staff.archived
        or attendance_day + coalesce(ends_at, time '24:00') <= staff.updated_at at time zone 'Europe/Rome')
  ) then
    raise exception 'Persona non disponibile' using errcode = 'P0002';
  end if;
  if site is not null and not exists (
    select 1 from public.sites where organization_id = org and id = site
  ) then
    raise exception 'Cantiere non disponibile' using errcode = 'P0002';
  end if;

  insert into public.attendance_entries as entry (id, organization_id, person_id, work_date, kind, start_time, end_time, workplace, site_id)
  values (target, org, person, attendance_day, entry_kind, begins_at, ends_at, place, site)
  on conflict (organization_id, id) do update
    set person_id = excluded.person_id, work_date = excluded.work_date, kind = excluded.kind,
      start_time = excluded.start_time, end_time = excluded.end_time, workplace = excluded.workplace,
      site_id = excluded.site_id, updated_at = greatest(clock_timestamp(), entry.updated_at + interval '1 microsecond')
    where (entry.person_id, entry.work_date, entry.kind, entry.start_time, entry.end_time, entry.workplace, entry.site_id)
      is distinct from (excluded.person_id, excluded.work_date, excluded.kind, excluded.start_time,
        excluded.end_time, excluded.workplace, excluded.site_id)
  returning to_jsonb(entry) into saved;
  if not found then
    select to_jsonb(entry) into saved
    from public.attendance_entries as entry where entry.organization_id = org and entry.id = target;
  end if;
  return saved;
exception
  when exclusion_violation then
    raise exception 'La registrazione si sovrappone a una presenza o assenza di questa persona' using errcode = '23P01';
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Dati della presenza non validi' using errcode = '22023';
end;
$$;

create or replace function public.imprelio_attendance_write(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := payload->>'action';
  target uuid;
  previous public.attendance_entries%rowtype;
  corrected public.attendance_entries%rowtype;
  correction text := nullif(btrim(payload->>'correction_reason'), '');
  saved jsonb;
  change_id bigint;
  reopened jsonb;
begin
  if not imprelio_private.can_manage_attendance(org) then
    raise exception 'Rettifica riservata alla gestione del personale.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 4096
    or coalesce(jsonb_typeof(payload->'correction_reason'),'null') not in ('string', 'null')
    or (correction is not null and char_length(correction) not between 3 and 300)
    or coalesce(jsonb_typeof(payload->'expected_updated_at'),'null') not in ('string', 'null') then
    raise exception 'Dati della rettifica non validi.' using errcode = '22023';
  end if;
  target := (payload->>'id')::uuid;
  perform imprelio_private.lock_live_records(org);
  select * into previous from public.attendance_entries e where e.organization_id = org and e.id = target;
  if payload ? 'expected_updated_at' and (previous.id is not null or operation = 'save')
    and previous.updated_at is distinct from (payload->>'expected_updated_at')::timestamptz then
    raise exception 'La registrazione è cambiata. Aggiorna il calendario.' using errcode = 'PT409';
  end if;
  if previous.id is not null and payload->'acknowledged_medical_change' is distinct from 'true'::jsonb
    and (previous.kind = 'sick' or (operation = 'save' and payload->>'kind' = 'sick')) then
    raise exception 'Conferma espressamente la rettifica della malattia.' using errcode = 'PT422';
  end if;

  saved := imprelio_private.imprelio_attendance_write(org,
    payload - array['acknowledged_medical_change', 'correction_reason', 'expected_updated_at']);
  if previous.id is null or saved is not distinct from to_jsonb(previous) then return saved; end if;

  select c.id into strict change_id from imprelio_private.attendance_changes c
    where c.organization_id = org and c.attendance_id = target order by c.id desc limit 1;
  if previous.kind = 'work' then
    corrected := jsonb_populate_record(null::public.attendance_entries, saved);
  end if;
  -- Reconsider the proposal when its official coverage was lost. The
  -- proposal calculation still subtracts the official slots left in place.
  if previous.kind = 'work' and (operation = 'remove'
    or (previous.person_id, previous.work_date, previous.kind, previous.workplace, previous.site_id)
      is distinct from (corrected.person_id, corrected.work_date, corrected.kind, corrected.workplace, corrected.site_id)
    or previous.start_time < corrected.start_time or previous.end_time > corrected.end_time) then
    with withdrawn as (
      delete from imprelio_private.attendance_reviews r
      where r.organization_id = org and r.decision = 'confirm' and imprelio_private.attendance_review_contains(target, r.attendance_id, r.sources)
      returning to_jsonb(r) as reviewed
    )
    select jsonb_agg(reviewed) into reopened from withdrawn;
  end if;
  update imprelio_private.attendance_changes set reason = coalesce(correction, case
      when reopened is not null and operation = 'remove' then 'Rimozione di una presenza confermata'
      when reopened is not null then 'Rettifica di una presenza confermata' end),
    reopened_reviews = coalesce(reopened, '[]'::jsonb) where id = change_id;
  return saved;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Data o identificativo della registrazione non valido.' using errcode = '22023';
end;
$$;

create or replace function imprelio_private.attendance_sources(org uuid, first_day date, last_day date,
  only_person uuid)
returns table (person_id uuid, work_date date, site_id uuid, starts integer, ends integer,
  source jsonb, signature text, issue text)
language sql stable set search_path = '' as $$
  with scheduled as (
    select 'programme'::text as kind, assignment.id, assignment.site_id,
      day.value::date as work_date, assignment.assignee_id,
      (period.value->>'start_time')::time as begins, (period.value->>'end_time')::time as finishes
    from public.site_staff_assignments assignment
    cross join lateral jsonb_array_elements(assignment.periods) period(value)
    cross join lateral generate_series(
      greatest(first_day, (period.value->>'start_date')::date)::timestamp,
      least(last_day, (period.value->>'end_date')::date)::timestamp, interval '1 day') day(value)
    where assignment.organization_id = org
      and not imprelio_private.is_trashed(org, 'site', assignment.site_id)
      and (imprelio_private.can_read_attendance(org) or imprelio_private.can_plan_site(org, assignment.site_id))
    union all
    select 'intervention', job.id, job.site_id, job.due_date, assignee.id, job.time, job.end_time
    from public.interventions job left join lateral unnest(job.assignee_ids) assignee(id) on true
    where job.organization_id = org and job.due_date between first_day and last_day
      and job.status in ('scheduled', 'progress', 'done')
      and not imprelio_private.is_trashed(org, 'site', job.site_id)
      and (imprelio_private.can_read_attendance(org) or imprelio_private.can_plan_site(org, job.site_id))
  ), resolved as (
    select s.*, person.id as person_id, case
      when s.assignee_id is null or assignee.id is null then 'missing_person'
      when assignee.kind = 'crew' and member.person_id is null then 'missing_roster'
      when person.id is null or imprelio_private.is_trashed(org, 'operation', person.id) then 'unavailable_person'
      when s.begins is null or s.finishes is null or s.finishes <= s.begins then 'missing_hours'
      when person.archived and s.work_date + s.finishes > (person.updated_at at time zone 'Europe/Rome')
        then 'unavailable_person'
      end as issue
    from scheduled s
    left join public.operation_records assignee on assignee.organization_id = org and assignee.id = s.assignee_id
    left join lateral imprelio_private.crew_members_on(org, s.assignee_id, s.work_date) member
      on assignee.kind = 'crew'
    left join public.operation_records person on person.organization_id = org
      and person.id = case when assignee.kind = 'crew' then member.person_id else assignee.id end
      and person.kind in ('employee', 'worker')
    where only_person is null or person.id = only_person
  )
  select distinct r.person_id, r.work_date, r.site_id,
    (extract(epoch from r.begins) / 60)::integer, (extract(epoch from r.finishes) / 60)::integer,
    jsonb_build_object('kind', r.kind, 'id', r.id, 'site_id', r.site_id),
    md5(jsonb_build_array(r.kind, r.id, r.site_id, r.work_date, r.person_id, r.begins, r.finishes)::text), r.issue
  from resolved r
$$;

create or replace function imprelio_private.attendance_proposals(org uuid, first_day date, last_day date,
  only_person uuid, local_now timestamp)
returns table (item jsonb, signatures text[])
language sql stable set search_path = '' as $$
  with sources as materialized (
    select * from imprelio_private.attendance_sources(org, first_day, last_day, only_person)
  ), official as materialized (
    select a.person_id, a.work_date, a.kind, a.site_id,
      coalesce((extract(epoch from a.start_time) / 60)::integer, 0) as starts,
      coalesce((extract(epoch from a.end_time) / 60)::integer, 1440) as ends
    from public.attendance_entries a where a.organization_id = org
      and a.work_date between first_day and last_day
      and (only_person is null or a.person_id = only_person)
  ), recorded_absences as (
    select a.person_id, a.work_date, range_agg(tsrange(
      a.work_date + make_interval(mins => a.starts), a.work_date + make_interval(mins => a.ends), '[)')) as spans
    from official a where a.kind <> 'work'
    group by a.person_id, a.work_date
  ), timed as materialized (
    -- Attendance uses the actual working pieces. An accepted omission still applies after
    -- an operator later adjusts or removes the absence in the personnel register.
    select s.person_id, s.work_date, s.site_id, s.source, s.signature,
      (extract(epoch from (lower(piece.span) - s.work_date::timestamp)) / 60)::integer as starts,
      (extract(epoch from (upper(piece.span) - s.work_date::timestamp)) / 60)::integer as ends
    from sources s
    left join recorded_absences a using (person_id, work_date)
    cross join lateral unnest(
      case when s.issue is null then tsmultirange(tsrange(
        s.work_date + make_interval(mins => s.starts), s.work_date + make_interval(mins => s.ends), '[)'))
        - coalesce(a.spans, '{}'::tsmultirange)
        - coalesce(imprelio_private.schedule_exclusion_windows(org, s.source->>'kind',
          (s.source->>'id')::uuid, s.work_date, s.person_id), '{}'::tsmultirange)
      else '{}'::tsmultirange end
    ) piece(span)
  ), reviewed_ranges as materialized (
    select r.person_id, r.work_date,
      (extract(epoch from (c.item->>'start_time')::time) / 60)::integer as starts,
      (extract(epoch from (c.item->>'end_time')::time) / 60)::integer as ends
    from imprelio_private.attendance_reviews r
    cross join lateral (select r.sources->'proposal' as item) c
    where r.organization_id = org and r.work_date between first_day and last_day
      and (only_person is null or r.person_id = only_person)
  ), boundaries as (
    select t.person_id, t.work_date, t.starts as minute from timed t
    union select t.person_id, t.work_date, t.ends from timed t
    union select a.person_id, a.work_date, a.starts from official a
    union select a.person_id, a.work_date, a.ends from official a
    union select r.person_id, r.work_date, r.starts from reviewed_ranges r
    union select r.person_id, r.work_date, r.ends from reviewed_ranges r
  ), segments as (
    select b.person_id, b.work_date, b.minute as starts,
      lead(b.minute) over (partition by b.person_id, b.work_date order by b.minute) as ends
    from boundaries b
  ), slot_sources as (
    select x.person_id, x.work_date, t.site_id, x.starts, x.ends, t.ends as source_end, t.source, t.signature,
      min(t.site_id::text) filter (where t.source->>'kind' = 'intervention') over slot as first_intervention_site,
      max(t.site_id::text) filter (where t.source->>'kind' = 'intervention') over slot as last_intervention_site
    from segments x
    join timed t on (t.person_id, t.work_date) = (x.person_id, x.work_date)
      and t.starts <= x.starts and t.ends >= x.ends
    window slot as (partition by x.person_id, x.work_date, x.starts, x.ends)
  ), contributions as materialized (
    select x.person_id, x.work_date, x.site_id, x.starts, x.ends, x.source_end, x.source, x.signature
    from slot_sources x
    -- Give the intervention priority only in shared minutes. Compare with all intervention sources
    -- before excluding reviewed entries, so confirming a shift cannot restore lower-priority hours.
    where (x.source->>'kind' = 'intervention' or x.first_intervention_site is null
      or (x.first_intervention_site = x.site_id::text and x.last_intervention_site = x.site_id::text))
      and not exists (select 1 from imprelio_private.attendance_reviews r
      where r.organization_id = org and r.person_id = x.person_id and r.work_date = x.work_date
        and (r.sources->'proposal'->>'site_id')::uuid = x.site_id
        and (extract(epoch from (r.sources->'proposal'->>'start_time')::time) / 60)::integer <= x.starts
        and (extract(epoch from (r.sources->'proposal'->>'end_time')::time) / 60)::integer >= x.ends
        and (r.sources->'signatures') ? x.signature)
  ), with_competition as (
    select c.*, min(c.site_id::text) over slot <> max(c.site_id::text) over slot as conflicts
    from contributions c
    window slot as (partition by c.person_id, c.work_date, c.starts, c.ends)
  ), covered as (
    select x.person_id, x.work_date, x.site_id, x.starts, x.ends,
      case
        when not bool_or(x.work_date + make_interval(mins => x.source_end) <= local_now) then 'planned'
        when a.kind is not null or x.conflicts then 'conflict'
        else 'pending'
      end as status,
      case when a.kind = 'work' then 'confirmed_elsewhere'
        when x.conflicts then 'multiple_sites' end as reason,
      jsonb_agg(distinct jsonb_build_object('ref', x.source, 'signature', x.signature)) as refs
    from with_competition x
    left join lateral (
      select a.kind, a.site_id from public.attendance_entries a
      where a.organization_id = org and a.person_id = x.person_id and a.work_date = x.work_date and a.kind = 'work'
        and coalesce((extract(epoch from a.start_time) / 60)::integer, 0) <= x.starts
        and coalesce((extract(epoch from a.end_time) / 60)::integer, 1440) >= x.ends
      limit 1
    ) a on true
    where x.ends is not null
      and not (a.kind is not distinct from 'work' and a.site_id is not distinct from x.site_id)
    group by x.person_id, x.work_date, x.site_id, x.starts, x.ends, x.conflicts, a.kind
  ), islands as (
    select c.*, sum(gap) over (
      partition by person_id, work_date, site_id, status, reason order by starts) as island
    from (
      select c.*, case when lag(ends) over
        (partition by person_id, work_date, site_id, status, reason order by starts) = starts then 0 else 1 end as gap
      from covered c
    ) c
  ), candidates as (
    select c.person_id, c.work_date, c.site_id, min(c.starts) as starts, max(c.ends) as ends, c.status, c.reason,
      jsonb_agg(distinct t.value->'ref' order by t.value->'ref') as refs,
      array_agg(distinct t.value->>'signature' order by t.value->>'signature') as fingerprints,
      array_agg(distinct int4range(c.starts, c.ends, '[)')) as periods
    from islands c cross join lateral jsonb_array_elements(c.refs) t(value)
    group by c.person_id, c.work_date, c.site_id, c.status, c.reason, c.island
    union all
    select s.person_id, s.work_date, s.site_id, s.starts, s.ends, 'incomplete', s.issue,
      jsonb_build_array(s.source), array[s.signature], null::int4range[]
    from sources s where s.issue is not null
  ), reopened as (
    select r.person_id, r.work_date, max(h.id) as revision
    from imprelio_private.attendance_changes h
    cross join lateral jsonb_to_recordset(h.reopened_reviews) r(person_id uuid, work_date date)
    where h.organization_id = org and h.reopened_reviews <> '[]'::jsonb
      and r.work_date between first_day and last_day and (only_person is null or r.person_id = only_person)
    group by r.person_id, r.work_date
  ), identified as (
    select c.*, md5(jsonb_build_array(org, c.person_id, c.work_date, c.site_id, c.starts, c.ends,
      c.fingerprints, c.reason)::text || coalesce(':reopened:' || h.revision::text, '')) as proposal_id
    from candidates c left join reopened h on h.person_id = c.person_id and h.work_date = c.work_date
  ), current_signatures as (
    select t.person_id, t.work_date, jsonb_agg(t.signature) as signatures
    from timed t group by t.person_id, t.work_date
  ), changed as (
    select r.proposal_id, r.person_id, r.work_date, r.site_id, r.sources
    from imprelio_private.attendance_reviews r
    left join current_signatures s on s.person_id = r.person_id and s.work_date = r.work_date
    where r.organization_id = org and r.decision = 'confirm' and r.work_date between first_day and last_day
      and (only_person is null or r.person_id = only_person)
      and (imprelio_private.can_read_attendance(org) or imprelio_private.can_plan_site(org, r.site_id))
      and (exists (select from public.attendance_entries a
        where a.organization_id = org and a.id = r.attendance_id)
        or exists (select from jsonb_array_elements(coalesce(r.sources->'confirmed_entries', '[]'::jsonb)) entry(value)
          join public.attendance_entries a on a.organization_id = org and a.id = (entry.value->>'id')::uuid))
      and not (coalesce(s.signatures, '[]'::jsonb) @> (r.sources->'signatures'))
  )
  select jsonb_build_object('id', p.proposal_id, 'person_id', coalesce(p.person_id::text, ''),
    'work_date', p.work_date, 'site_id', p.site_id, 'start_time', imprelio_private.attendance_hhmm(p.starts),
    'end_time', imprelio_private.attendance_hhmm(p.ends), 'status', p.status, 'reason', p.reason, 'sources', p.refs,
    'periods', coalesce((select jsonb_agg(jsonb_build_object(
      'start_time', imprelio_private.attendance_hhmm(lower(slot.span)),
      'end_time', imprelio_private.attendance_hhmm(upper(slot.span))) order by lower(slot.span))
      from unnest(p.periods) slot(span)), '[]'::jsonb)),
    p.fingerprints
  from identified p
  where not exists (select 1 from imprelio_private.attendance_reviews r
    where r.organization_id = org and r.proposal_id = p.proposal_id)
  union all
  select jsonb_build_object('id', md5(c.proposal_id || ':changed'), 'person_id', c.person_id,
    'work_date', c.work_date, 'site_id', c.site_id, 'start_time', null, 'end_time', null,
    'status', 'incomplete', 'reason', 'source_changed', 'sources', c.sources->'refs'), array[]::text[]
  from changed c
$$;

-- Changing the selected day can reuse the previously requested monthly totals.
create function public.imprelio_attendance_proposal_page(org uuid, date_from date, date_to date,
  person uuid, site uuid, chosen_day date, after_id text, include_summary boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
  local_now timestamp := statement_timestamp() at time zone 'Europe/Rome';
  cursor_day date;
  cursor_id text := after_id;
  with_summary boolean := after_id is null and include_summary is distinct from false;
begin
  if not (imprelio_private.can_read_attendance(org)
    or (site is not null and imprelio_private.can_plan_site(org, site))) then
    raise exception 'Presenze non accessibili.' using errcode = '42501';
  end if;
  if date_from is null or date_to is null or date_to - date_from not between 0 and 30
    or (chosen_day is not null and chosen_day not between date_from and date_to)
    or (after_id is not null and after_id !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2}~)?[0-9a-f]{32}$') then
    raise exception 'Periodo non valido.' using errcode = '22023';
  end if;
  if strpos(after_id, '~') > 0 then
    cursor_day := split_part(after_id, '~', 1)::date;
    cursor_id := split_part(after_id, '~', 2);
    if cursor_day not between date_from and date_to or (chosen_day is not null and cursor_day <> chosen_day) then
      raise exception 'Pagina non disponibile per il periodo selezionato.' using errcode = '22023';
    end if;
  end if;
  with proposals as materialized (
    select distinct p.item from imprelio_private.attendance_proposals(org,
      case when not with_summary then coalesce(chosen_day, cursor_day, date_from) else date_from end,
      case when not with_summary then coalesce(chosen_day, date_to) else date_to end, person, local_now) p
    where site is null or (p.item->>'site_id')::uuid = site
  ), current_page as (
    select item, item->>'work_date' as work_day, item->>'id' as id from proposals
    where (chosen_day is null or item->>'work_date' = chosen_day::text)
      and (cursor_id is null or
        (cursor_day is null and item->>'id' > cursor_id) or
        (cursor_day is not null and (item->>'work_date', item->>'id') > (cursor_day::text, cursor_id)))
    order by work_day, id limit 501
  ), page_data as (
    select item, work_day || '~' || id as cursor, row_number() over (order by work_day, id) as position from current_page
  ), day_counts as (
    select item->>'work_date' as work_day, jsonb_build_object(
      'planned', count(*) filter (where item->>'status' = 'planned'),
      'pending', count(*) filter (where item->>'status' = 'pending'),
      'issue', count(*) filter (where item->>'status' in ('conflict', 'incomplete'))) as counts
    from proposals where with_summary group by item->>'work_date'
  )
  select jsonb_build_object('proposals', coalesce(jsonb_agg(item order by position) filter (where position <= 500), '[]'::jsonb),
    'next', case when count(*) > 500 then max(cursor) filter (where position = 500) end,
    'counts', coalesce((select jsonb_object_agg(d.work_day, d.counts) from day_counts d), '{}'::jsonb),
    'confirmedMinutes', case when with_summary then coalesce((select sum(extract(epoch from (a.end_time - a.start_time)) / 60)
      from public.attendance_entries a where a.organization_id = org and a.kind = 'work'
        and a.work_date between date_from and date_to
        and (person is null or a.person_id = person) and (site is null or a.site_id = site)), 0) end)
  into result from page_data;
  return result;
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'Data della pagina non valida.' using errcode = '22023';
end;
$$;
revoke all on function public.imprelio_attendance_proposal_page(uuid,date,date,uuid,uuid,date,text,boolean)
  from public, anon, authenticated;
grant execute on function public.imprelio_attendance_proposal_page(uuid,date,date,uuid,uuid,date,text,boolean) to authenticated;

create or replace function public.imprelio_attendance_proposals(org uuid, date_from date, date_to date,
  person uuid default null, site uuid default null, chosen_day date default null, after_id text default null)
returns jsonb language sql stable set search_path = '' as $$
  select public.imprelio_attendance_proposal_page(org, date_from, date_to, person, site, chosen_day, after_id, true)
$$;
$imprelio_m202611180077$;
  end if;

  if partenza < '202611180078' then
    raise notice 'Applico %', '202611180078_accessi_documenti_prezzari.sql';
    execute $imprelio_m202611180078$
-- Contabilità may manage estimates and read catalogs enabled for its company.
-- Catalog publication, import and settings retain their administrator guards.
do $$
declare
  signature text;
  definition text;
begin
  foreach signature in array array[
    'imprelio_private.imprelio_finish_estimate_pdf(uuid,uuid)',
    'imprelio_private.regional_pricing_enabled(uuid)',
    'public.imprelio_regional_catalog_search(uuid,text,uuid,text)',
    'public.imprelio_offline_regional_revision(uuid)',
    'public.imprelio_offline_regional_catalogs(uuid,uuid)',
    'public.imprelio_offline_regional_entries(uuid,uuid)',
    'public.imprelio_offline_regional_manifest(uuid)',
    'public.imprelio_offline_regional_block(uuid,uuid,text,uuid)'
  ] loop
    definition := pg_catalog.pg_get_functiondef(signature::regprocedure);
    if strpos(definition, 'imprelio_private.has_access(org)') = 0 then
      raise exception 'Missing organization permission in %', signature;
    end if;
    execute replace(definition, 'imprelio_private.has_access(org)', 'imprelio_private.can_use_accounts(org)');
  end loop;
end;
$$;

-- Sharing runs through a service session. Resolve the file and its Cestino
-- status without consulting the session's company memberships.
create or replace function imprelio_private.share_document_metadata(org uuid, file_source text, file_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select case file_source
    when 'intake' then (
      select jsonb_build_object('file_name', file.file_name, 'mime_type', file.mime_type, 'size_bytes', file.size_bytes)
      from public.document_imports as file
      where file.organization_id = org and file.id = file_id and file.uploaded_at is not null
        and not exists (
          select from imprelio_private.trashed_records t where t.organization_id = org
            and ((t.entity = 'document_import' and t.id = file.id) or (t.entity = 'site' and t.id = file.site_id))
        )
    )
    when 'estimate-pdf' then (
      select jsonb_build_object('file_name', file.file_name, 'mime_type', 'application/pdf', 'size_bytes', file.size_bytes)
      from public.estimate_pdf_files as file
      where file.organization_id = org and file.id = file_id and file.uploaded_at is not null
        and not exists (
          select from imprelio_private.trashed_records t where t.organization_id = org
            and ((t.entity = 'estimate_pdf' and t.id = file.id) or (t.entity = 'site' and t.id = file.site_id))
        )
    )
  end;
$$;

create function imprelio_private.document_share_issuer_allowed(org uuid, issuer_id uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select from public.organization_members m where m.organization_id = org and m.user_id = issuer_id
      and m.active and m.role in ('admin', 'coordinator', 'accounting')
  )
$$;
revoke all on function imprelio_private.document_share_issuer_allowed(uuid, uuid) from public, anon, authenticated, service_role;

-- A member change and share creation take the same company lock. Revalidate
-- after obtaining it so a waiting request cannot mint a link after revocation.
do $$
declare
  signature text;
  definition text;
  lock_clause text := 'perform imprelio_private.lock_live_records(org);';
begin
  foreach signature in array array[
    'public.imprelio_create_simple_document_share(uuid,text,uuid,text)',
    'public.imprelio_create_document_share(uuid,text,uuid,text,integer)',
    'public.imprelio_create_advanced_document_share(uuid,text,uuid,text,integer,text,text)'
  ] loop
    definition := pg_catalog.pg_get_functiondef(signature::regprocedure);
    if strpos(definition, lock_clause) = 0 then raise exception 'Missing share lock in %', signature; end if;
    execute replace(definition, lock_clause, lock_clause || E'\n  '
      || 'if not imprelio_private.document_share_issuer_allowed(org, auth.uid()) then '
      || 'raise exception ''Accesso negato'' using errcode = ''42501''; end if;');
  end loop;
end;
$$;

create or replace function public.imprelio_resolve_advanced_document_share(digest text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select imprelio_private.share_document_metadata(s.organization_id, s.source, s.document_id)
    || jsonb_build_object('organization_id', s.organization_id, 'source', s.source, 'document_id', s.document_id,
      'expires_at', s.expires_at, 'mode', s.mode, 'recipient_email', s.recipient_email)
  from imprelio_private.document_shares s
  where digest ~ '^[0-9a-f]{64}$' and s.token_digest = digest and s.revoked_at is null
    and (s.expires_at is null or s.expires_at > now())
    and imprelio_private.document_share_issuer_allowed(s.organization_id, s.created_by)
$$;

-- Restoring a discarded file or re-enabling a member does not reactivate old links.
create function imprelio_private.revoke_shares_on_trash()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.entity = 'site' then
    update imprelio_private.document_shares s set revoked_at = clock_timestamp()
    where s.organization_id = new.organization_id and s.revoked_at is null
      and ((s.source = 'intake' and exists (
        select from public.document_imports f where f.organization_id = new.organization_id
          and f.id = s.document_id and f.site_id = new.id
      )) or (s.source = 'estimate-pdf' and exists (
        select from public.estimate_pdf_files f where f.organization_id = new.organization_id
          and f.id = s.document_id and f.site_id = new.id
      )));
  else
    update imprelio_private.document_shares s set revoked_at = clock_timestamp()
    where s.organization_id = new.organization_id and s.document_id = new.id and s.revoked_at is null
      and s.source = (case new.entity when 'document_import' then 'intake' else 'estimate-pdf' end);
  end if;
  return new;
end;
$$;
revoke all on function imprelio_private.revoke_shares_on_trash() from public, anon, authenticated, service_role;
create trigger revoke_shares_on_trash after insert on imprelio_private.trashed_records
  for each row when (new.entity in ('site', 'document_import', 'estimate_pdf'))
  execute function imprelio_private.revoke_shares_on_trash();

create function imprelio_private.revoke_shares_on_membership_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.document_share_issuer_allowed(old.organization_id, old.user_id) then
    update imprelio_private.document_shares s set revoked_at = clock_timestamp()
    where s.organization_id = old.organization_id and s.created_by = old.user_id and s.revoked_at is null;
  end if;
  return null;
end;
$$;
revoke all on function imprelio_private.revoke_shares_on_membership_change() from public, anon, authenticated, service_role;
create trigger revoke_shares_on_membership_change after update of active, role or delete on public.organization_members
  for each row execute function imprelio_private.revoke_shares_on_membership_change();

update imprelio_private.document_shares s set revoked_at = clock_timestamp()
where s.revoked_at is null and (
  not imprelio_private.document_share_issuer_allowed(s.organization_id, s.created_by)
  or imprelio_private.share_document_metadata(s.organization_id, s.source, s.document_id) is null
);

-- Legacy and current invitations share one expiry rule, anchored to their issue time.
alter table public.invitations add column expires_at timestamptz generated always as (
  ((created_at at time zone 'UTC') + interval '7 days') at time zone 'UTC'
) stored;
create index invitations_claim on public.invitations (email, expires_at);

create or replace function public.claim_imprelio_invitations()
returns void language plpgsql security definer set search_path = '' as $$
declare verified_email text;
begin
  select lower(u.email) into verified_email from auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= statement_timestamp());
  if verified_email is null then return; end if;
  with accepted as (
    delete from public.invitations where email = verified_email and expires_at > statement_timestamp()
      returning organization_id, email, role, all_sites, site_ids
  )
  insert into public.organization_members (organization_id, user_id, email, role, all_sites, site_ids)
    select organization_id, auth.uid(), email, role, all_sites, site_ids from accepted
    on conflict (organization_id, user_id) do nothing;
end;
$$;

create function public.imprelio_cancel_invitation(org uuid, candidate text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Accesso riservato agli amministratori dell’azienda.' using errcode = '42501';
  end if;
  if candidate is null or length(candidate) not between 3 and 254 or position('@' in candidate) < 2 then
    raise exception 'Indirizzo email non valido.' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  delete from public.invitations where organization_id = org and email = lower(btrim(candidate));
end;
$$;
revoke all on function public.imprelio_cancel_invitation(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_cancel_invitation(uuid, text) to authenticated;

do $$
declare definition text;
begin
  definition := pg_catalog.pg_get_functiondef('public.imprelio_manage_membership(uuid,jsonb)'::regprocedure);
  if strpos(definition, 'on conflict (organization_id, email) do nothing;') = 0 then
    raise exception 'Missing invitation renewal clause';
  end if;
  execute replace(definition, 'on conflict (organization_id, email) do nothing;',
    'on conflict (organization_id, email) do update set created_at = statement_timestamp(),
       role = excluded.role, all_sites = excluded.all_sites, site_ids = excluded.site_ids;');

  definition := pg_catalog.pg_get_functiondef('imprelio_private.imprelio_write(uuid,jsonb)'::regprocedure);
  if strpos(definition, 'insert into public.invitations (organization_id, email) values (org, invited_email) on conflict do nothing;') = 0 then
    raise exception 'Missing legacy invitation clause';
  end if;
  execute replace(definition, 'insert into public.invitations (organization_id, email) values (org, invited_email) on conflict do nothing;',
    'perform public.imprelio_manage_membership(org, payload);');

  definition := pg_catalog.pg_get_functiondef('public.imprelio_platform_company(uuid)'::regprocedure);
  if strpos(definition, 'count(*) from public.invitations where organization_id = org') = 0 then
    raise exception 'Missing platform invitation count';
  end if;
  execute replace(definition, 'count(*) from public.invitations where organization_id = org',
    'count(*) from public.invitations where organization_id = org and expires_at > statement_timestamp()');
end;
$$;

-- Foremen can choose a new resource for an authorized site with its short
-- name and operational availability. Optional personal and vehicle details
-- belong to users with the corresponding company-wide modules.
create or replace function imprelio_private.programme_reference_records(org uuid)
returns table (organization_id uuid, id uuid, title text, kind text, status text, archived boolean, fields jsonb)
language sql stable security definer set search_path = '' as $$
  select r.organization_id, r.id, r.title, r.kind, r.status, r.archived,
    coalesce((select jsonb_object_agg(f.key, f.value) from jsonb_each(r.fields) f where
      f.key in ('category', 'unit', 'maintenance_from', 'maintenance_to', 'team_type')
      or (f.key in ('plate', 'serial_number') and imprelio_private.can_use_stock(org))
      or (f.key in ('role', 'qualification', 'specialty') and imprelio_private.can_read_attendance(org))
    ), '{}'::jsonb)
  from public.operation_records r where r.organization_id = org
    and imprelio_private.can_plan(org) and not imprelio_private.is_trashed(org, 'operation', r.id)
    and (imprelio_private.organization_role(org) <> 'foreman' or exists (
      select from public.sites s where s.organization_id = org and imprelio_private.can_plan_site(org, s.id)
        and not imprelio_private.is_trashed(org, 'site', s.id)
    ))
    and (r.kind in ('employee', 'worker', 'crew') or (r.kind = 'article' and r.fields->>'category' in ('equipment', 'vehicles')))
$$;

create or replace function public.imprelio_assignment_subjects(org uuid, site uuid default null)
returns table (id uuid, title text, kind text, status text, archived boolean, fields jsonb)
language sql stable security definer set search_path = '' as $$
  select r.id, r.title, r.kind, r.status, r.archived,
    coalesce((select jsonb_object_agg(f.key, f.value) from jsonb_each(r.fields) f where
      f.key = 'team_type' or (f.key in ('role','qualification','specialty') and (
        imprelio_private.can_read_attendance(org) or imprelio_private.can_use_stock(org)
      ))
    ), '{}'::jsonb)
  from public.operation_records r where r.organization_id = org and r.kind in ('employee','worker','crew')
    and (case when site is null then imprelio_private.can_use_stock(org)
      else imprelio_private.can_plan_site(org,site) and exists (
        select from public.sites s where s.organization_id = org and s.id = site
          and not imprelio_private.is_trashed(org, 'site', s.id)
      ) end)
    and not imprelio_private.is_trashed(org,'operation',r.id)
$$;

create or replace function imprelio_private.programme_stock(org uuid, articles uuid[])
returns table(article_id uuid, millis text)
language sql stable security definer set search_path = '' as $$
  select balance.article_id, balance.millis
  from public.imprelio_stock_millis(org, articles) balance
  join public.operation_records r on r.organization_id = org and r.id = balance.article_id
    and r.fields->>'category' = 'equipment' and not imprelio_private.is_trashed(org, 'operation', r.id)
  where imprelio_private.can_plan(org)
    and (imprelio_private.organization_role(org) <> 'foreman' or exists (
      select from public.sites s where s.organization_id = org and imprelio_private.can_plan_site(org, s.id)
        and not imprelio_private.is_trashed(org, 'site', s.id)
    ))
$$;
$imprelio_m202611180078$;
  end if;

  if partenza < '202611180079' then
    raise notice 'Applico %', '202611180079_privacy_segnalazioni.sql';
    execute $imprelio_m202611180079$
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
$imprelio_m202611180079$;
  end if;

  if partenza < '202611180080' then
    raise notice 'Applico %', '202611180080_ripristino_disponibilita_interventi.sql';
    execute $imprelio_m202611180080$
-- Reuse Calendar checks for live interventions when restoring an application backup.
create or replace function public.imprelio_restore_backup(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  dataset text;
  entry jsonb;
  result jsonb := '{}';
  target uuid;
  linked uuid;
  written uuid;
  selected uuid[];
  equipment uuid[];
  vehicles uuid[];
  name_key text;
  processed_ids uuid[];
  ready integer;
  duplicates integer;
  blocked integer;
  availability_blocked integer;
  preview boolean;
  preview_site_number bigint;
  local_now timestamp := statement_timestamp() at time zone 'Europe/Rome';
  work_day date;
  starts_at time;
  ends_at time;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Il ripristino è riservato agli amministratori' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 2500000
    or ((payload->>'source_org')::uuid) is distinct from org
    or coalesce(payload->>'operation', '') not in ('preview', 'restore') then
    raise exception 'Backup incompatibile con questa azienda' using errcode = '22023';
  end if;
  preview := payload->>'operation' = 'preview';

  -- A subtransaction gives the preview the same checks and ordering as the
  -- actual restore. All trial changes, including audit entries, roll back.
  begin
    if preview and jsonb_typeof(payload->'sites') = 'array' and jsonb_array_length(payload->'sites') > 0 then
      -- Preview numbers are unique, invisible and leave the real identity sequence alone.
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:backup:preview-sites', 0));
      select least(coalesce(min(s.number), 0), 0) - 1 into preview_site_number from public.sites s;
    end if;
    perform imprelio_private.lock_live_records(org);

    foreach dataset in array array['clients', 'sites', 'interventions'] loop
      if jsonb_typeof(payload->dataset) is distinct from 'array' or jsonb_array_length(payload->dataset) > 1000 then
        raise exception 'Dati del ripristino non validi' using errcode = '22023';
      end if;
      ready := 0;
      duplicates := 0;
      blocked := 0;
      availability_blocked := 0;
      processed_ids := '{}';
      for entry in select value from jsonb_array_elements(payload->dataset) loop
        target := (entry->>'id')::uuid;
        if target is null or target = any(processed_ids) then
          raise exception 'Identificativi del ripristino non validi' using errcode = '22023';
        end if;
        processed_ids := array_append(processed_ids, target);

        if dataset = 'clients' then
          if exists (select 1 from public.clients c where c.organization_id = org and c.id = target) then
            duplicates := duplicates + 1;
            continue;
          end if;
          name_key := lower(btrim(entry->>'name'));
          if exists (select 1 from public.clients c where c.organization_id = org and lower(c.name) = name_key) then
            duplicates := duplicates + 1;
            continue;
          end if;
          written := null;
          insert into public.clients (id, organization_id, name, contact_name, email, phone, address, notes)
          values (target, org, btrim(entry->>'name'), coalesce(entry->>'contact_name', ''), lower(coalesce(entry->>'email', '')),
            coalesce(entry->>'phone', ''), coalesce(entry->>'address', ''), coalesce(entry->>'notes', ''))
          on conflict do nothing returning id into written;
          if written is null then blocked := blocked + 1; continue; end if;
        elsif dataset = 'sites' then
          if exists (select 1 from public.sites s where s.organization_id = org and s.id = target) then
            duplicates := duplicates + 1;
            continue;
          end if;
          linked := (entry->>'client_id')::uuid;
          if linked is null or imprelio_private.is_trashed(org, 'client', linked)
            or not exists (select 1 from public.clients c where c.organization_id = org and c.id = linked) then
            blocked := blocked + 1;
            continue;
          end if;
          written := null;
          if preview then
            insert into public.sites (id, organization_id, number, client_id, name, city, address, manager, status, region_code)
            overriding system value
            values (target, org, preview_site_number, linked, btrim(entry->>'name'), btrim(entry->>'city'), coalesce(entry->>'address', ''),
              coalesce(entry->>'manager', ''), entry->>'status', entry->>'region_code')
            on conflict do nothing returning id into written;
            preview_site_number := preview_site_number - 1;
          else
            insert into public.sites (id, organization_id, client_id, name, city, address, manager, status, region_code)
            values (target, org, linked, btrim(entry->>'name'), btrim(entry->>'city'), coalesce(entry->>'address', ''),
              coalesce(entry->>'manager', ''), entry->>'status', entry->>'region_code')
            on conflict do nothing returning id into written;
          end if;
          if written is null then blocked := blocked + 1; continue; end if;
        else
          if exists (select 1 from public.interventions j where j.organization_id = org and j.id = target)
            or imprelio_private.is_trashed(org, 'intervention', target) then
            duplicates := duplicates + 1;
            continue;
          end if;
          linked := (entry->>'site_id')::uuid;
          select coalesce(array_agg(distinct value::uuid), '{}'::uuid[])
            into selected from jsonb_array_elements_text(coalesce(entry->'assignee_ids', '[]'::jsonb));
          select coalesce(array_agg(distinct value::uuid), '{}'::uuid[])
            into equipment from jsonb_array_elements_text(coalesce(entry->'equipment_ids', '[]'::jsonb));
          select coalesce(array_agg(distinct value::uuid), '{}'::uuid[])
            into vehicles from jsonb_array_elements_text(coalesce(entry->'vehicle_ids', '[]'::jsonb));
          if linked is null or imprelio_private.is_trashed(org, 'site', linked)
            or not exists (select 1 from public.sites s where s.organization_id = org and s.id = linked)
            or exists (select 1 from unnest(selected) p(id) where not exists (
              select 1 from public.operation_records r where r.organization_id = org and r.id = p.id
                and r.kind in ('crew', 'employee', 'worker') and not imprelio_private.is_trashed(org, 'operation', r.id)
            ))
            or exists (
              select 1
              from (select id, 'equipment' as category from unnest(equipment) ids(id)
                    union all select id, 'vehicles' from unnest(vehicles) ids(id)) resource
              where not exists (select 1 from public.operation_records r
                where r.organization_id = org and r.id = resource.id and r.kind = 'article'
                  and r.fields->>'category' = resource.category and not imprelio_private.is_trashed(org, 'operation', r.id))
            ) then
            blocked := blocked + 1;
            continue;
          end if;
          work_day := (entry->>'due_date')::date;
          starts_at := (entry->>'time')::time;
          ends_at := (entry->>'end_time')::time;
          if work_day < local_now::date or (work_day = local_now::date and ends_at <= local_now::time) then
            -- A concluded interval is historical data, even if its staff or assets have since been archived.
            written := null;
            insert into public.interventions (id, organization_id, site_id, kind, zone, due_date, time, notes, status, end_time, assignee_ids, equipment_ids, vehicle_ids)
            values (target, org, linked, entry->>'kind', coalesce(entry->>'zone', ''), work_day,
              starts_at, coalesce(entry->>'notes', ''), entry->>'status', ends_at, selected, equipment, vehicles)
            on conflict do nothing returning id into written;
            if written is null then blocked := blocked + 1; continue; end if;
          else
            begin
              perform imprelio_private.write_intervention(org, jsonb_build_object(
                'id', target, 'site_id', linked, 'kind', entry->>'kind', 'zone', coalesce(entry->>'zone', ''),
                'due_date', work_day, 'time', starts_at, 'end_time', ends_at, 'notes', coalesce(entry->>'notes', ''),
                'status', entry->>'status', 'assignee_ids', selected, 'equipment_ids', equipment, 'vehicle_ids', vehicles));
            exception when sqlstate 'PZ068' or sqlstate 'P0420' then
              availability_blocked := availability_blocked + 1;
              blocked := blocked + 1;
              continue;
            when sqlstate 'P0002' then
              blocked := blocked + 1;
              continue;
            end;
          end if;
        end if;
        ready := ready + 1;
      end loop;
      result := result || jsonb_build_object(dataset, jsonb_build_object('ready', ready, 'duplicates', duplicates, 'blocked', blocked));
      if availability_blocked > 0 then
        result := jsonb_set(result, array[dataset, 'availability_blocked'], to_jsonb(availability_blocked));
      end if;
    end loop;
    if preview then raise sqlstate 'PZ080'; end if;
  exception when sqlstate 'PZ080' then
    if not preview then raise; end if;
  end;
  return result;
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or check_violation or not_null_violation then
    raise exception 'Controlla i dati del ripristino' using errcode = '22023';
end;
$$;
$imprelio_m202611180080$;
  end if;

  if partenza < '202611180081' then
    raise notice 'Applico %', '202611180081_stato_promemoria_agenda.sql';
    execute $imprelio_m202611180081$
create table imprelio_private.agenda_push_service (
  singleton boolean primary key default true check (singleton),
  checked_at timestamptz not null,
  failed boolean not null,
  last_success_at timestamptz
);

alter table imprelio_private.agenda_push_service enable row level security;
revoke all on imprelio_private.agenda_push_service from public, anon, authenticated, service_role;

-- Only the cron endpoint records a check, including runs with no reminders due.
create function public.imprelio_record_agenda_push_check(succeeded boolean)
returns void language sql security definer set search_path = '' as $$
  insert into imprelio_private.agenda_push_service as status (checked_at, failed, last_success_at)
  values (now(), not succeeded, case when succeeded then now() end)
  on conflict (singleton) do update set
    checked_at = excluded.checked_at,
    failed = excluded.failed,
    last_success_at = coalesce(excluded.last_success_at, status.last_success_at)
  where status.checked_at <= excluded.checked_at;
$$;

revoke all on function public.imprelio_record_agenda_push_check(boolean) from public, anon, authenticated;
grant execute on function public.imprelio_record_agenda_push_check(boolean) to service_role;

create or replace function public.imprelio_pwa_push_preferences(org uuid, device uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  preferences text[];
  service imprelio_private.agenda_push_service%rowtype;
begin
  if not imprelio_private.has_access(org) then
    raise exception 'Azienda non accessibile' using errcode = '42501';
  end if;
  select sub.categories into preferences from public.pwa_push_subscriptions sub
    where sub.organization_id = org and sub.user_id = auth.uid() and sub.device_id = device;
  select * into service from imprelio_private.agenda_push_service where singleton;
  return jsonb_build_object(
    'enabled', coalesce((select enabled from public.pwa_push_settings where organization_id = org), false),
    'subscribed', preferences is not null,
    'categories', coalesce(preferences, array['agenda','workers','vehicles','deadlines']),
    'agendaReminders', jsonb_build_object(
      'state', case
        when service.checked_at is null then 'waiting'
        when service.checked_at < now() - interval '5 minutes' then 'delayed'
        when service.failed then 'failed'
        else 'working'
      end,
      'lastSuccessAt', service.last_success_at
    )
  );
end;
$$;
$imprelio_m202611180081$;
  end if;

  if partenza < '202611180082' then
    raise notice 'Applico %', '202611180082_paginazione_verifica_presenze.sql';
    execute $imprelio_m202611180082$
create function public.imprelio_attendance_month_review(org uuid, date_from date, date_to date,
  person uuid, site uuid, review_state text, requested_page integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
  local_now timestamp := statement_timestamp() at time zone 'Europe/Rome';
  page_size constant integer := 50;
begin
  if not (imprelio_private.can_read_attendance(org)
    or (site is not null and imprelio_private.can_plan_site(org, site))) then
    raise exception 'Presenze non accessibili.' using errcode = '42501';
  end if;
  if date_from is null or date_to is null or date_to - date_from not between 0 and 30
    or review_state is null or review_state not in ('all', 'pending', 'issues', 'planned')
    or requested_page is null or requested_page < 1 then
    raise exception 'Periodo o pagina non validi.' using errcode = '22023';
  end if;

  with proposals as materialized (
    select distinct p.item from imprelio_private.attendance_proposals(org, date_from, date_to, person, local_now) p
    where site is null or (p.item->>'site_id')::uuid = site
  ), classified as materialized (
    select item, item->>'status' as status, item->>'reason' as reason,
      extract(epoch from ((item->>'end_time')::time - (item->>'start_time')::time)) / 60 as minutes
    from proposals
  ), summary as (
    select count(*) filter (where review_state = 'all' or review_state = status
      or (review_state = 'issues' and (reason is not null or status in ('conflict', 'incomplete')))) as total,
      coalesce(sum(minutes) filter (where status = 'pending'), 0) as pending_minutes,
      coalesce(sum(minutes) filter (where status = 'planned' and reason is null), 0) as planned_minutes,
      count(*) filter (where status = 'planned' and item->>'work_date' = local_now::date::text) > 0 as has_today_plans
    from classified
  ), pagination as (
    select summary.*, least(requested_page, greatest(1, (summary.total - 1) / page_size + 1)) as page
    from summary
  ), records as (
    select c.item, c.item->>'work_date' as work_day, lower(coalesce(r.title, '')) as person_name,
      c.item->>'person_id' as person_id, c.item->>'start_time' as starts, c.item->>'id' as id
    from classified c
    left join public.operation_records r on r.organization_id = org and r.id = nullif(c.item->>'person_id', '')::uuid
    where review_state = 'all' or review_state = c.status
      or (review_state = 'issues' and (c.reason is not null or c.status in ('conflict', 'incomplete')))
    order by work_day, person_name, person_id, starts nulls first, id
    limit page_size offset ((select page from pagination) - 1) * page_size
  )
  select jsonb_build_object(
    'proposals', coalesce((select jsonb_agg(r.item order by r.work_day, r.person_name, r.person_id, r.starts nulls first, r.id)
      from records r), '[]'::jsonb),
    'counts', '{}'::jsonb, 'next', null,
    'confirmedMinutes', coalesce((select sum(extract(epoch from (a.end_time - a.start_time)) / 60)
      from public.attendance_entries a where a.organization_id = org and a.kind = 'work'
        and a.work_date between date_from and date_to
        and (person is null or a.person_id = person) and (site is null or a.site_id = site)), 0),
    'monthReview', jsonb_build_object('page', p.page, 'total', p.total,
      'pendingMinutes', p.pending_minutes, 'plannedMinutes', p.planned_minutes, 'hasTodayPlans', p.has_today_plans))
  into result from pagination p;
  return result;
end;
$$;
revoke all on function public.imprelio_attendance_month_review(uuid,date,date,uuid,uuid,text,integer)
  from public, anon, authenticated;
grant execute on function public.imprelio_attendance_month_review(uuid,date,date,uuid,uuid,text,integer) to authenticated;
$imprelio_m202611180082$;
  end if;

  if partenza < '202611180083' then
    raise notice 'Applico %', '202611180083_notifiche_noleggi_ponteggi.sql';
    execute $imprelio_m202611180083$
create index scaffold_open_rental_deadlines
  on public.site_scaffold_records (organization_id, rental_end_on, id)
  where rental_end_on is not null and dismantled_on is null and removed_at is null;

alter table public.notification_history
  drop constraint notification_history_item_check,
  add constraint notification_history_item_check check (
    jsonb_typeof(item) = 'object'
    and item ?& array['id','category','priority','title','detail','status','date','href','actionLabel']
    and item - array['id','category','priority','title','detail','status','date','href','actionLabel'] = '{}'::jsonb
    and jsonb_typeof(item->'id') = 'string' and length(item->>'id') between 1 and 180
    and jsonb_typeof(item->'category') = 'string'
    and jsonb_typeof(item->'priority') = 'string' and item->>'priority' in ('urgent','soon','info')
    and jsonb_typeof(item->'title') = 'string' and length(item->>'title') between 1 and 300
    and jsonb_typeof(item->'detail') = 'string' and length(item->>'detail') <= 350
    and jsonb_typeof(item->'status') = 'string' and length(item->>'status') between 1 and 80
    and jsonb_typeof(item->'actionLabel') = 'string' and length(item->>'actionLabel') between 1 and 100
    and (item->'date' = 'null'::jsonb or (
      jsonb_typeof(item->'date') = 'string'
      and item->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and (item->>'date')::date >= '0001-01-01'::date
    ))
    and jsonb_typeof(item->'href') = 'string' and length(item->>'href') <= 300
    and case when item->>'category' = 'scaffolds' then
      item->>'href' ~ '^/cantieri/[0-9a-f-]{36}[?]ponteggio=[0-9a-f-]{36}#registro-ponteggi$'
    else
      item->>'category' in ('agenda','deadlines','estimates','workers','vehicles')
      and item->>'href' ~ '^/(agenda|gestione/(amministrazione|computi-metrici|preventivi-computo|magazzino|operai/[0-9a-f-]{36}/scadenze))([?][a-zA-Z0-9_=&%-]+)?(#archivio-pdf)?$'
    end
  );

-- Recheck access to the actual cantiere every time history is read or written.
-- An older deadline remains in history after an extension or a dismantling.
create or replace function imprelio_private.can_read_notification(org uuid, item jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when item->>'category' = 'scaffolds' then
    exists (
      select from public.site_scaffold_records r
      where r.organization_id = org and r.id = case
        when item->>'id' ~ '^scaffold-rental:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
          then split_part(item->>'id', ':', 2)::uuid end
        and item->>'href' = '/cantieri/' || r.site_id || '?ponteggio=' || r.id || '#registro-ponteggi'
        and imprelio_private.can_plan_site(org, r.site_id)
        and not imprelio_private.is_trashed(org, 'site', r.site_id)
    )
  else imprelio_private.has_access(org) or case item->>'category'
    when 'workers' then imprelio_private.can_read_attendance(org)
    when 'vehicles' then imprelio_private.can_use_stock(org)
    when 'deadlines' then imprelio_private.can_use_accounts(org)
    when 'estimates' then imprelio_private.can_use_accounts(org)
    when 'agenda' then case
      when item->>'id' ~ '^agenda-incomplete-site:[0-9a-f-]{36}$' and pg_input_is_valid(split_part(item->>'id', ':', 2), 'uuid')
        then imprelio_private.can_plan_site(org, split_part(item->>'id', ':', 2)::uuid)
      when item->>'id' ~ '^agenda(-incomplete)?:[0-9a-f-]{36}$' and pg_input_is_valid(split_part(item->>'id', ':', 2), 'uuid')
        then imprelio_private.can_use_trash(org, 'intervention', split_part(item->>'id', ':', 2)::uuid)
      else false
    end
    else false
  end end is true
$$;
$imprelio_m202611180083$;
  end if;

  if partenza < '202611180084' then
    raise notice 'Applico %', '202611180084_offline_ruoli_operativi.sql';
    execute $imprelio_m202611180084$
alter policy pwa_offline_policy_read on public.pwa_offline_policies
  using (imprelio_private.can_plan(organization_id));

alter policy pwa_offline_device_read on public.pwa_offline_devices
  using (imprelio_private.can_plan(organization_id)
    and (user_id = (select auth.uid()) or imprelio_private.has_access(organization_id, true)));

-- Keep the existing per-company lock and device approval and revocation rules.
do $$
declare
  previous text := pg_catalog.pg_get_functiondef('public.imprelio_pwa_offline_manage(uuid,text,uuid,text,text)'::regprocedure);
  definition text;
begin
  definition := replace(previous, 'if not imprelio_private.has_access(org, false) then',
    'if not imprelio_private.can_plan(org) then');
  definition := replace(definition,
    'where m.organization_id = org and m.user_id = d.user_id and m.active',
    'where m.organization_id = org and m.user_id = d.user_id and m.active
            and m.role in (''admin'', ''coordinator'', ''site_manager'', ''foreman'')');
  if previous = definition or strpos(definition, 'if not imprelio_private.can_plan(org) then') = 0
    or strpos(definition, 'and m.role in (''admin'', ''coordinator'', ''site_manager'', ''foreman'')') = 0 then
    raise exception 'Definizione di imprelio_pwa_offline_manage inattesa';
  end if;
  execute definition;
end;
$$;
$imprelio_m202611180084$;
  end if;

  if partenza < '202611180085' then
    raise notice 'Applico %', '202611180085_password_profili_demo.sql';
    execute $imprelio_m202611180085$
-- Auth credentials apply to the entire account, even when the supervisor is viewing one company.
create function imprelio_private.demo_password_targets(org uuid, subject uuid)
returns table (user_id uuid, email text, password_configured boolean)
language sql stable set search_path = '' as $$
  select account.id, account.email::text,
    nullif(account.encrypted_password, '') is not null
      and (account.raw_user_meta_data->'imprelio_password_pending') is distinct from 'true'::jsonb
      -- GoTrue may set a random password hash on creation even when no password was supplied.
      and (account.last_sign_in_at is not null
        or (account.raw_user_meta_data->'imprelio_demo_password_configured') is not distinct from 'true'::jsonb)
  from public.organization_members as member
  join public.organizations as company on company.id = member.organization_id
  join auth.users as account on account.id = member.user_id
  where member.organization_id = org and member.active
    and (subject is null or account.id = subject)
    and account.email_confirmed_at is not null and nullif(btrim(account.email), '') is not null
    and (account.banned_until is null or account.banned_until <= now())
    and lower(btrim(account.email)) not like '%@imprelio.local'
    and lower(btrim(account.email)) <> 'admin@imprelio.it'
    and not exists (select from imprelio_private.platform_admins as owner where owner.user_id = account.id)
    and (account.raw_app_meta_data->'imprelio_demo' = 'true'::jsonb
      or (lower(btrim(company.name)), lower(btrim(account.email))) in (
        ('ponteggi srls', 'ponteggisrls@imprelio.it'),
        ('ponteggi tubolari', 'ponteggitubolari@imprelio.it')
      ))
    and not exists (
      select from public.organization_members as other
      where other.user_id = account.id and other.organization_id <> org
    )
    and not exists (
      select from public.invitations as other
      where other.email = lower(btrim(account.email)) and other.organization_id <> org and other.expires_at > now()
    );
$$;
revoke all on function imprelio_private.demo_password_targets(uuid, uuid) from public, anon, authenticated;

create function public.imprelio_platform_demo_password_targets(org uuid)
returns table (user_id uuid, email text, password_configured boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.imprelio_platform_access() or not exists (
    select from auth.users as owner where owner.id = (select auth.uid())
      and lower(btrim(owner.email)) in ('admin@imprelio.local', 'admin@imprelio.it')
      and (owner.banned_until is null or owner.banned_until <= now())
  ) then
    raise exception 'Accesso riservato al proprietario di Imprelio.' using errcode = '42501';
  end if;
  return query select target.user_id, target.email, target.password_configured
    from imprelio_private.demo_password_targets(org, null) as target
    where target.user_id <> (select auth.uid()) order by lower(target.email), target.user_id;
end;
$$;

create function public.imprelio_demo_password_self_eligible(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from imprelio_private.demo_password_targets(org, (select auth.uid())) as target
    where target.user_id = (select auth.uid())
  );
$$;

revoke all on function public.imprelio_platform_demo_password_targets(uuid),
  public.imprelio_demo_password_self_eligible(uuid) from public, anon, authenticated;
grant execute on function public.imprelio_platform_demo_password_targets(uuid),
  public.imprelio_demo_password_self_eligible(uuid) to authenticated;
$imprelio_m202611180085$;
  end if;

  if partenza < '202611180086' then
    raise notice 'Applico %', '202611180086_recupero_password_membri.sql';
    execute $imprelio_m202611180086$
-- Send recovery mail to the confirmed Auth address of the selected membership.
create function public.imprelio_member_password_recovery_email(org uuid, member uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
begin
  if not imprelio_private.has_access(org, true) or not exists (
    select from auth.users as operator
    where operator.id = actor and operator.email_confirmed_at is not null
      and (operator.banned_until is null or operator.banned_until <= now())
  ) then
    raise exception 'Operazione riservata agli amministratori attivi dell’azienda.' using errcode = '42501';
  end if;

  return (
    select lower(btrim(account.email))
    from public.organization_members as membership
    join auth.users as account on account.id = membership.user_id
    where membership.organization_id = org and membership.user_id = member and membership.active
      and membership.user_id <> actor and membership.role <> 'admin'
      and account.email_confirmed_at is not null and (account.banned_until is null or account.banned_until <= now())
      and imprelio_private.valid_share_recipient(lower(btrim(account.email)))
      and lower(btrim(account.email)) not like '%.local'
      and lower(btrim(account.email)) <> 'admin@imprelio.it'
      and not exists (select from imprelio_private.platform_admins as owner where owner.user_id = account.id)
  );
end;
$$;

revoke all on function public.imprelio_member_password_recovery_email(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.imprelio_member_password_recovery_email(uuid, uuid) to authenticated;
$imprelio_m202611180086$;
  end if;

  if partenza < '202611180087' then
    raise notice 'Applico %', '202611180087_registro_documenti.sql';
    execute $imprelio_m202611180087$
-- Keep original records and objects authoritative. The registry extends them in place.
create table public.document_registry (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  source text not null check (source in ('intake', 'estimate-pdf', 'estimate-quote', 'operation')),
  source_id uuid not null,
  kind text not null check (kind in ('invoice', 'order', 'ddt', 'quote', 'estimate', 'other')),
  site_id uuid,
  file_name text,
  mime_type text,
  size_bytes integer check (size_bytes between 1 and 26214400),
  page_count integer check (page_count > 0),
  uploaded_by uuid,
  uploaded_at timestamptz,
  record_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived boolean not null default false,
  operational_status text,
  base_title text not null check (length(base_title) between 1 and 250),
  title text check (length(title) between 1 and 250),
  description text not null default '' check (length(description) <= 2000),
  author text not null default '' check (length(author) <= 160),
  notes text not null default '' check (length(notes) <= 2000),
  tags text[] not null default '{}' check (cardinality(tags) <= 20 and array_position(tags, null) is null),
  structured jsonb not null default '{}' check (jsonb_typeof(structured) = 'object'),
  extracted jsonb not null default '{}' check (jsonb_typeof(extracted) = 'object'),
  status text not null check (status in ('pending', 'processing', 'ready', 'error', 'review')),
  checksum text check (checksum ~ '^[0-9a-f]{64}$'),
  extractor_version text check (length(extractor_version) between 1 and 80),
  processing_error text,
  search_excluded boolean not null default false,
  unique (organization_id, id),
  unique (organization_id, source, source_id)
);

create index document_registry_page on public.document_registry (organization_id, created_at desc, id);
create index document_registry_site on public.document_registry (organization_id, site_id, created_at desc);
create index document_registry_digest on public.document_registry (organization_id, checksum, extractor_version)
  where status = 'ready' and not search_excluded;

create table public.document_content (
  organization_id uuid not null,
  document_id uuid not null,
  page_number integer not null check (page_number between 1 and 1000),
  native_text text not null default '' check (length(native_text) <= 24000),
  ocr_text text not null default '' check (length(ocr_text) <= 24000),
  truncated boolean not null default false,
  primary key (organization_id, document_id, page_number),
  foreign key (organization_id, document_id) references public.document_registry (organization_id, id) on delete cascade
);

create table public.document_links (
  organization_id uuid not null,
  document_id uuid not null,
  target_type text not null check (target_type in ('site', 'client', 'intervention', 'operation')),
  target_id uuid not null,
  primary key (organization_id, document_id, target_type, target_id),
  foreign key (organization_id, document_id) references public.document_registry (organization_id, id) on delete cascade
);
create index document_links_target on public.document_links (organization_id, target_type, target_id, document_id);

-- The invoker queries the live source with its RLS. Explicit role and trash checks also
-- protect the same function when called by a security-definer mutation.
create function imprelio_private.can_read_document_source(org uuid, source_name text, source_key uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case source_name
    when 'intake' then imprelio_private.can_use_accounts(org) and exists (
      select from public.document_imports f where f.organization_id = org and f.id = source_key
        and f.uploaded_at is not null and not imprelio_private.is_trashed(org, 'document_import', f.id)
        and not imprelio_private.is_trashed(org, 'site', f.site_id))
    when 'estimate-pdf' then imprelio_private.can_use_accounts(org) and exists (
      select from public.estimate_pdf_files f where f.organization_id = org and f.id = source_key
        and f.uploaded_at is not null and not imprelio_private.is_trashed(org, 'estimate_pdf', f.id)
        and not imprelio_private.is_trashed(org, 'site', f.site_id))
    when 'estimate-quote' then imprelio_private.can_use_accounts(org) and exists (
      select from public.estimate_quotes r where r.organization_id = org and r.id = source_key
        and not imprelio_private.is_trashed(org, 'quote', r.id)
        and not imprelio_private.is_trashed(org, 'site', r.site_id))
    when 'operation' then exists (
      select from public.operation_records r where r.organization_id = org and r.id = source_key
        and r.kind in ('invoice', 'order', 'ddt', 'estimate')
        and imprelio_private.can_operate_records(org, r.kind)
        and not imprelio_private.is_trashed(org, 'operation', r.id)
        and not imprelio_private.is_trashed(org, 'site', r.site_id))
    else false
  end
$$;

create function imprelio_private.can_read_document_link(org uuid, target_type text, target_key uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case target_type
    when 'client' then imprelio_private.can_use_accounts(org) and exists (
      select from public.clients c where c.organization_id = org and c.id = target_key
        and not imprelio_private.is_trashed(org, 'client', c.id))
    when 'site' then imprelio_private.can_view_site(org, target_key) and exists (
      select from public.sites s where s.organization_id = org and s.id = target_key
        and not imprelio_private.is_trashed(org, 'site', s.id))
    when 'intervention' then exists (
      select from public.interventions i where i.organization_id = org and i.id = target_key
        and imprelio_private.can_plan_site(org, i.site_id)
        and not imprelio_private.is_trashed(org, 'intervention', i.id)
        and not imprelio_private.is_trashed(org, 'site', i.site_id))
    when 'operation' then imprelio_private.can_read_document_source(org, 'operation', target_key)
    else false
  end
$$;

alter table public.document_registry enable row level security;
alter table public.document_content enable row level security;
alter table public.document_links enable row level security;
revoke all on public.document_registry, public.document_content, public.document_links from public, anon, authenticated;
grant select on public.document_registry, public.document_content, public.document_links to authenticated, service_role;
revoke all on function imprelio_private.can_read_document_source(uuid,text,uuid),
  imprelio_private.can_read_document_link(uuid,text,uuid) from public, anon, authenticated;
grant execute on function imprelio_private.can_read_document_source(uuid,text,uuid),
  imprelio_private.can_read_document_link(uuid,text,uuid) to authenticated;

create policy document_registry_read on public.document_registry for select to authenticated
  using (imprelio_private.can_read_document_source(organization_id, source, source_id));
create policy document_content_read on public.document_content for select to authenticated
  using (exists (select from public.document_registry r
    where r.organization_id = document_content.organization_id and r.id = document_content.document_id
      and not r.search_excluded));
create policy document_links_read on public.document_links for select to authenticated
  using (imprelio_private.can_read_document_link(organization_id, target_type, target_id)
    and exists (select from public.document_registry r
      where r.organization_id = document_links.organization_id and r.id = document_links.document_id));

-- Only the financial document sources are indexed. Personnel, deadlines, feedback,
-- attendance and technical data are never projected into the registry.
create view imprelio_private.document_source_rows with (security_invoker = true) as
select f.organization_id, 'intake'::text as source, f.id as source_id, f.kind, f.site_id,
  f.file_name, f.mime_type, f.size_bytes, f.created_by as uploaded_by, f.uploaded_at,
  null::date as record_date, f.created_at, f.uploaded_at as updated_at, false as archived,
  null::text as operational_status, coalesce(nullif(f.extraction #>> '{fields,title}', ''), f.file_name) as base_title,
  coalesce((f.extraction->'fields') - 'text', '{}'::jsonb) as structured, 'pending'::text as status
from public.document_imports f where f.uploaded_at is not null
union all
select f.organization_id, 'estimate-pdf', f.id, 'estimate', f.site_id, f.file_name, 'application/pdf', f.size_bytes,
  null::uuid, f.uploaded_at, null::date, f.created_at, f.uploaded_at, false, null::text,
  coalesce(nullif(f.document_extraction #>> '{fields,title}', ''), f.file_name),
  coalesce((f.document_extraction->'fields') - 'text', '{}'::jsonb), 'pending'
from public.estimate_pdf_files f where f.uploaded_at is not null
union all
select r.organization_id, 'estimate-quote', r.id, 'quote', r.site_id, r.source_name, null::text, null::integer,
  null::uuid, null::timestamptz, null::date, r.created_at, r.created_at, false, null::text, r.title,
  jsonb_build_object('lines', r.lines), 'ready'
from public.estimate_quotes r
union all
select r.organization_id, 'operation', r.id, r.kind, r.site_id, null::text, null::text, null::integer,
  null::uuid, null::timestamptz, r.record_date, r.updated_at, r.updated_at, r.archived, r.status, r.title,
  jsonb_build_object('fields', coalesce((
    select jsonb_object_agg(f.key, f.value) from jsonb_each(r.fields) f
    where f.key in ('party', 'supplier', 'sender', 'recipient', 'destination', 'reason', 'carrier',
      'packages', 'vat', 'notes', 'revision', 'due_date', 'paid_date', 'expected_date', 'direction')
  ), '{}'::jsonb), 'lines', r.lines), 'ready'
from public.operation_records r where r.kind in ('invoice', 'order', 'ddt', 'estimate');
revoke all on imprelio_private.document_source_rows from public, anon, authenticated, service_role;

create function imprelio_private.sync_document_registry()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  source_name text := case tg_table_name
    when 'document_imports' then 'intake'
    when 'estimate_pdf_files' then 'estimate-pdf'
    when 'estimate_quotes' then 'estimate-quote'
    when 'operation_records' then 'operation'
  end;
begin
  insert into public.document_registry (organization_id, source, source_id, kind, site_id, file_name, mime_type,
    size_bytes, uploaded_by, uploaded_at, record_date, created_at, updated_at, archived,
    operational_status, base_title, structured, status)
  select r.* from imprelio_private.document_source_rows r
    where r.organization_id = new.organization_id and r.source = source_name and r.source_id = new.id
  on conflict (organization_id, source, source_id) do update
    set site_id = excluded.site_id, base_title = excluded.base_title, structured = excluded.structured,
      record_date = excluded.record_date, updated_at = clock_timestamp(),
      file_name = excluded.file_name, operational_status = excluded.operational_status,
      archived = case when excluded.source = 'operation' then excluded.archived else document_registry.archived end;
  return new;
end;
$$;
revoke all on function imprelio_private.sync_document_registry() from public, anon, authenticated, service_role;

create trigger document_registry_from_intake after insert or update on public.document_imports
  for each row when (new.uploaded_at is not null) execute function imprelio_private.sync_document_registry();
create trigger document_registry_from_estimate after insert or update on public.estimate_pdf_files
  for each row when (new.uploaded_at is not null) execute function imprelio_private.sync_document_registry();
create trigger document_registry_from_quote after insert or update on public.estimate_quotes
  for each row execute function imprelio_private.sync_document_registry();
create trigger document_registry_from_operation after insert or update on public.operation_records
  for each row when (new.kind in ('invoice', 'order', 'ddt', 'estimate')) execute function imprelio_private.sync_document_registry();

-- Register existing records without opening or reprocessing any Storage object.
insert into public.document_registry (organization_id, source, source_id, kind, site_id, file_name, mime_type,
    size_bytes, uploaded_by, uploaded_at, record_date, created_at, updated_at, archived,
    operational_status, base_title, structured, status)
select r.* from imprelio_private.document_source_rows r
on conflict (organization_id, source, source_id) do nothing;

create function public.imprelio_document_can_edit(org uuid, document_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select imprelio_private.can_use_accounts(org) and exists (
    select from public.document_registry r where r.organization_id = org and r.id = document_id
      and imprelio_private.can_read_document_source(org, r.source, r.source_id))
$$;

create function public.imprelio_document_update(org uuid, document_id uuid, metadata jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.imprelio_document_can_edit(org, document_id) then
    raise exception 'Documento non accessibile' using errcode = '42501';
  end if;
  if jsonb_typeof(metadata) is distinct from 'object' or octet_length(metadata::text) > 16000
    or (metadata - array['title','description','author','notes','tags','search_excluded','archived']) <> '{}'::jsonb
    or exists (select from jsonb_each(metadata) item where
      (item.key in ('title','description','author','notes') and jsonb_typeof(item.value) <> 'string') or
      (item.key in ('search_excluded','archived') and jsonb_typeof(item.value) <> 'boolean'))
    or (metadata ? 'tags' and jsonb_typeof(metadata->'tags') <> 'array') then
    raise exception 'Metadati non validi' using errcode = '22023';
  end if;
  if metadata ? 'tags' and exists (
    select from jsonb_array_elements(metadata->'tags') as tag
    where jsonb_typeof(tag) <> 'string' or length(btrim(tag #>> '{}')) not between 1 and 60) then
    raise exception 'Tag non validi' using errcode = '22023';
  end if;
  perform imprelio_private.lock_live_records(org);
  if not public.imprelio_document_can_edit(org, document_id) then
    raise exception 'Documento non accessibile' using errcode = '42501';
  end if;
  update public.document_registry r set
    title = case when metadata ? 'title' then nullif(btrim(metadata->>'title'), '') else r.title end,
    description = coalesce(btrim(metadata->>'description'), r.description),
    author = coalesce(btrim(metadata->>'author'), r.author),
    notes = coalesce(btrim(metadata->>'notes'), r.notes),
    tags = case when metadata ? 'tags' then array(
      select distinct btrim(value) from jsonb_array_elements_text(metadata->'tags') order by 1) else r.tags end,
    search_excluded = coalesce((metadata->>'search_excluded')::boolean, r.search_excluded),
    archived = case when r.source <> 'operation' then coalesce((metadata->>'archived')::boolean, r.archived) else r.archived end,
    updated_at = clock_timestamp()
  where r.organization_id = org and r.id = document_id;
end;
$$;

create function public.imprelio_document_link(org uuid, document_id uuid, target_type text, target_id uuid, remove boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.imprelio_document_can_edit(org, document_id) then
    raise exception 'Documento non accessibile' using errcode = '42501';
  end if;
  perform imprelio_private.lock_live_records(org);
  perform from public.document_registry r where (r.organization_id, r.id) = (org, document_id) for update;
  if not public.imprelio_document_can_edit(org, document_id) then
    raise exception 'Documento non accessibile' using errcode = '42501';
  end if;
  if not remove and not imprelio_private.can_read_document_link(org, target_type, target_id) then
    raise exception 'Collegamento non disponibile' using errcode = '42501';
  end if;
  if not remove and not exists (select from public.document_links l
    where (l.organization_id, l.document_id, l.target_type, l.target_id) = (org, $2, $3, $4))
    and 100 <= (select count(*) from public.document_links l where l.organization_id = org and l.document_id = $2) then
    raise exception 'Numero massimo di collegamenti raggiunto' using errcode = '22023';
  end if;
  if remove then
    delete from public.document_links d where (d.organization_id, d.document_id, d.target_type, d.target_id) = (org, $2, $3, $4);
  else
    insert into public.document_links values (org, document_id, target_type, target_id) on conflict do nothing;
  end if;
end;
$$;

revoke all on function public.imprelio_document_can_edit(uuid,uuid),
  public.imprelio_document_update(uuid,uuid,jsonb), public.imprelio_document_link(uuid,uuid,text,uuid,boolean)
  from public, anon, authenticated;
grant execute on function public.imprelio_document_can_edit(uuid,uuid),
  public.imprelio_document_update(uuid,uuid,jsonb), public.imprelio_document_link(uuid,uuid,text,uuid,boolean)
  to authenticated;

create function imprelio_private.delete_document_registry()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_argv[0] = 'estimate-quote' and (exists (
    select from imprelio_private.trashed_records t
    where (t.organization_id,t.entity,t.id) = (old.organization_id,'quote',old.id)
  ) or exists (select from public.estimate_quotes q where (q.organization_id,q.id) = (old.organization_id,old.id)))
  then return old; end if;
  delete from public.document_registry r where (r.organization_id,r.source,r.source_id) =
    (old.organization_id,tg_argv[0],old.id);
  return old;
end;
$$;
revoke all on function imprelio_private.delete_document_registry() from public, anon, authenticated, service_role;
create trigger delete_document_registry_intake after delete on public.document_imports
  for each row execute function imprelio_private.delete_document_registry('intake');
create trigger delete_document_registry_estimate after delete on public.estimate_pdf_files
  for each row execute function imprelio_private.delete_document_registry('estimate-pdf');
create constraint trigger delete_document_registry_quote after delete on public.estimate_quotes
  deferrable initially deferred for each row execute function imprelio_private.delete_document_registry('estimate-quote');
create trigger delete_document_registry_operation after delete on public.operation_records
  for each row when (old.kind in ('invoice','order','ddt','estimate')) execute function imprelio_private.delete_document_registry('operation');
$imprelio_m202611180087$;
  end if;

  if partenza < '202611180088' then
    raise notice 'Applico %', '202611180088_ricerca_documenti.sql';
    execute $imprelio_m202611180088$
create extension if not exists pg_trgm with schema extensions;

create function imprelio_private.document_metadata_text(display_title text, file_name text, description text, author text,
  notes text, tags text[], structured jsonb, extracted jsonb)
returns text language sql immutable parallel safe set search_path = '' as $$
  select lower(coalesce(display_title, '') || ' ' || coalesce(file_name, '') || ' ' || description || ' ' ||
    author || ' ' || notes || ' ' || array_to_string(tags, ' ') || ' ' ||
    structured::text || ' ' || coalesce((extracted->'fields')::text, ''))
$$;
revoke all on function imprelio_private.document_metadata_text(text,text,text,text,text,text[],jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function imprelio_private.document_metadata_text(text,text,text,text,text,text[],jsonb,jsonb) to authenticated;

-- Supabase usually installs extensions in extensions, while existing installations may use another schema.
do $$
declare
  trgm_schema text;
begin
  select n.nspname into strict trgm_schema from pg_catalog.pg_extension e join pg_catalog.pg_namespace n on n.oid = e.extnamespace
    where e.extname = 'pg_trgm';
  execute format('create index document_registry_metadata_trgm on public.document_registry using gin
    (imprelio_private.document_metadata_text(coalesce(title,base_title),file_name,description,author,notes,tags,structured,extracted) %I.gin_trgm_ops)
    where not search_excluded', trgm_schema);
  execute format('create index document_content_native_trgm on public.document_content using gin (lower(native_text) %I.gin_trgm_ops)
    where native_text <> %L', trgm_schema, '');
  execute format('create index document_content_ocr_trgm on public.document_content using gin (lower(ocr_text) %I.gin_trgm_ops)
    where ocr_text <> %L', trgm_schema, '');
  execute format('create index document_related_clients_trgm on public.clients using gin (lower(name) %I.gin_trgm_ops)', trgm_schema);
  execute format('create index document_related_sites_trgm on public.sites using gin (lower(name || %L || city || %L || address) %I.gin_trgm_ops)',
    ' ', ' ', trgm_schema);
  execute format('create index document_related_interventions_trgm on public.interventions using gin (lower(zone || %L || notes) %I.gin_trgm_ops)',
    ' ', trgm_schema);
end;
$$;

create index document_registry_exact_title on public.document_registry
  (organization_id, lower(coalesce(title,base_title)), created_at desc, id) where not search_excluded;

create function imprelio_private.document_snippet(body text, term text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select case when position > 80 then '…' else '' end
    || substring(body from greatest(1, position - 79) for 280)
    || case when length(body) > greatest(1, position - 79) + 279 then '…' else '' end
  from (select strpos(lower(body), lower(term)) as position) hit
$$;
revoke all on function imprelio_private.document_snippet(text,text) from public, anon, authenticated;
grant execute on function imprelio_private.document_snippet(text,text) to authenticated;

-- Use explicit, set-based access checks inside the search so that PostgreSQL can
-- use trigram indexes before evaluating document visibility. Table RLS stays in
-- effect for direct reads. Every source and link is confined to the same tenant.
create function imprelio_private.document_search_live(r public.document_registry)
returns boolean language sql stable as $$
  select not exists (select from imprelio_private.trashed_records t
      where t.organization_id = r.organization_id and t.entity = 'site' and t.id = r.site_id)
    and (case r.source
      when 'intake' then exists (select from public.document_imports f
        where f.organization_id = r.organization_id and f.id = r.source_id and f.uploaded_at is not null)
      when 'estimate-pdf' then exists (select from public.estimate_pdf_files f
        where f.organization_id = r.organization_id and f.id = r.source_id and f.uploaded_at is not null)
      when 'estimate-quote' then exists (select from public.estimate_quotes q
        where q.organization_id = r.organization_id and q.id = r.source_id)
      when 'operation' then exists (select from public.operation_records o
        where o.organization_id = r.organization_id and o.id = r.source_id and o.kind in ('invoice','order','ddt','estimate'))
      else false end)
    and not exists (select from imprelio_private.trashed_records t
      where t.organization_id = r.organization_id and t.id = r.source_id and t.entity = case r.source
        when 'intake' then 'document_import' when 'estimate-pdf' then 'estimate_pdf'
        when 'estimate-quote' then 'quote' when 'operation' then 'operation' end)
$$;
revoke all on function imprelio_private.document_search_live(public.document_registry) from public, anon, authenticated, service_role;

create function public.imprelio_search_documents(org uuid, term text default '', filters jsonb default '{}', page integer default 1)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  member_role text := imprelio_private.organization_role(org);
  accounts_allowed boolean := imprelio_private.can_use_accounts(org);
  can_plan_all boolean := member_role in ('admin','coordinator','site_manager');
  can_see_all_sites boolean := can_plan_all or member_role in ('accounting','personnel','warehouse');
  assigned_sites uuid[] := '{}';
  can_plan_assigned boolean := member_role = 'foreman';
  all_assigned boolean := false;
  needle text := lower(btrim(coalesce(term, '')));
  pattern text;
  page_num integer := coalesce(page, 1);
  candidate_limit integer;
  filter_kind text := nullif(filters->>'kind', '');
  filter_site uuid := nullif(filters->>'site_id', '')::uuid;
  filter_client uuid := nullif(filters->>'client_id', '')::uuid;
  filter_status text := nullif(filters->>'status', '');
  filter_match text := nullif(filters->>'match_source', '');
  filter_start date := nullif(filters->>'start_date', '')::date;
  filter_end date := nullif(filters->>'end_date', '')::date;
begin
  if member_role is null then
    raise exception 'Azienda non accessibile' using errcode = '42501';
  end if;
  if length(needle) > 250 or page_num not between 1 and 1000 or jsonb_typeof(filters) is distinct from 'object'
    or (filter_start is not null and filter_end is not null and filter_start > filter_end)
    or coalesce(filter_match, '') not in ('','metadata','native','ocr','linked') then
    raise exception 'Ricerca non valida' using errcode = '22023';
  end if;

  candidate_limit := 12 * page_num + 1;
  if can_plan_assigned then
    select m.all_sites, m.site_ids into all_assigned, assigned_sites
    from public.organization_members m where m.organization_id = org and m.user_id = auth.uid() and m.active;
  end if;

  -- Skip content, related records and ranking for the default listing. The list
  -- can scan the organization/date index directly and asks for one extra result.
  if needle = '' then
    return (
      with listing as materialized (
        select r.id, r.source, r.source_id, r.kind, coalesce(r.title, r.base_title) as title,
          ''::text as snippet, 'metadata'::text as match_source, null::integer as page_number,
          r.created_at, r.status, r.site_id, r.archived
        from public.document_registry r
        where r.organization_id = org and accounts_allowed and imprelio_private.document_search_live(r)
          and (filter_kind is null or r.kind = filter_kind)
          and (filter_status is null or r.status = filter_status)
          and (filter_site is null or r.site_id = filter_site)
          and (filter_start is null or coalesce(r.record_date, (r.created_at at time zone 'UTC')::date) >= filter_start)
          and (filter_end is null or coalesce(r.record_date, (r.created_at at time zone 'UTC')::date) <= filter_end)
          and (filter_client is null or exists (select from public.sites s
            where s.organization_id = org and s.id = r.site_id and s.client_id = filter_client
              and not exists (select from imprelio_private.trashed_records t where t.organization_id = org
                and t.entity = 'client' and t.id = filter_client))
            or exists (select from public.document_links l where l.organization_id = org and l.document_id = r.id
              and l.target_type = 'client' and l.target_id = filter_client
              and exists (select from public.clients c where c.organization_id = org and c.id = filter_client)
              and not exists (select from imprelio_private.trashed_records t where t.organization_id = org
                and t.entity = 'client' and t.id = filter_client)))
        order by r.created_at desc, r.id limit 13 offset (page_num - 1) * 12
      )
      select jsonb_build_object('page', page_num, 'has_more', (select count(*) > 12 from listing), 'results',
        coalesce((select jsonb_agg(to_jsonb(row) order by row.created_at desc, row.id)
          from (select * from listing order by created_at desc, id limit 12) row), '[]'::jsonb))
    );
  end if;

  pattern := '%' || replace(replace(replace(needle, chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%';
  return (
    with documents as not materialized (
      select r.* from public.document_registry r
      where accounts_allowed and r.organization_id = org and not r.search_excluded and imprelio_private.document_search_live(r)
        and (filter_kind is null or r.kind = filter_kind)
        and (filter_status is null or r.status = filter_status)
        and (filter_site is null or r.site_id = filter_site)
        and (filter_start is null or coalesce(r.record_date, (r.created_at at time zone 'UTC')::date) >= filter_start)
        and (filter_end is null or coalesce(r.record_date, (r.created_at at time zone 'UTC')::date) <= filter_end)
        and (filter_client is null or exists (select from public.sites s
          where s.organization_id = org and s.id = r.site_id and s.client_id = filter_client
              and not exists (select from imprelio_private.trashed_records t where t.organization_id = org
                and t.entity = 'client' and t.id = filter_client))
          or exists (select from public.document_links l where l.organization_id = org and l.document_id = r.id
            and l.target_type = 'client' and l.target_id = filter_client
              and exists (select from public.clients c where c.organization_id = org and c.id = filter_client)
              and not exists (select from imprelio_private.trashed_records t where t.organization_id = org
                and t.entity = 'client' and t.id = filter_client)))
    ), exact_metadata as materialized (
      select r.id from documents r
      where (filter_match is null or filter_match = 'metadata')
        and lower(coalesce(r.title,r.base_title)) = needle
      order by r.created_at desc, r.id limit candidate_limit
    ), missing_metadata as materialized (
      select candidate_limit - count(*) as amount from exact_metadata
    ), recent_metadata as materialized (
      select r.* from documents r
      where (filter_match is null or filter_match = 'metadata') and (select amount > 0 from missing_metadata)
        and lower(coalesce(r.title,r.base_title)) <> needle
      order by r.created_at desc, r.id limit least(512, greatest(64, candidate_limit * 3))
    ), metadata_probe as materialized (
      select r.id from recent_metadata r
      where imprelio_private.document_metadata_text(coalesce(r.title,r.base_title),r.file_name,
          r.description,r.author,r.notes,r.tags,r.structured,r.extracted) like pattern
      order by r.created_at desc, r.id limit (select amount from missing_metadata)
    ), metadata_ids as materialized (
      select id, 0 as priority from exact_metadata
      union all
      select id, 1 from metadata_probe
      where (select count(*) from metadata_probe) >= (select amount from missing_metadata)
      union all
      (select r.id, 1 from documents r
      where (filter_match is null or filter_match = 'metadata')
        and (select count(*) from metadata_probe) < (select amount from missing_metadata)
        and lower(coalesce(r.title,r.base_title)) <> needle
        and imprelio_private.document_metadata_text(coalesce(r.title,r.base_title),r.file_name,
          r.description,r.author,r.notes,r.tags,r.structured,r.extracted) like pattern
      order by r.created_at desc, r.id limit (select amount from missing_metadata))
    ), metadata_matches as materialized (
      select r.id, r.source, r.source_id, r.kind, coalesce(r.title, r.base_title) as title,
        null::text as body, 'metadata'::text as match_source, null::integer as page_number,
        r.created_at, r.status, r.site_id, r.archived, m.priority
      from metadata_ids m join public.document_registry r on r.organization_id = org and r.id = m.id
    ), missing_content as materialized (
      select candidate_limit - count(*) as amount from metadata_matches
    ), recent as materialized (
      -- A probe bounded by document count makes very broad text queries cheap.
      -- Using the same ordering as the final page makes a full probe exact.
      select r.id, r.source, r.source_id, r.kind, coalesce(r.title,r.base_title) as title,
        r.created_at, r.status, r.site_id, r.archived
      from documents r
      where (select amount > 0 from missing_content) and coalesce(filter_match,'native') in ('native','ocr')
        and not exists (select from metadata_matches m where m.id = r.id)
      order by r.created_at desc, r.id limit least(512, greatest(64, candidate_limit * 3))
    ), native_recent as materialized (
      select r.id, r.source, r.source_id, r.kind, r.title, null::text as body, 'native'::text as match_source,
        c.page_number, r.created_at, r.status, r.site_id, r.archived, 2 as priority
      from recent r cross join lateral (
        select c.page_number from public.document_content c
        where c.organization_id = org and c.document_id = r.id and c.native_text <> '' and lower(c.native_text) like pattern
        order by c.page_number limit 1
      ) c
      where filter_match is null or filter_match = 'native'
      order by r.created_at desc, r.id limit (select amount from missing_content)
    ), native_matches as materialized (
      select * from native_recent where (select count(*) from native_recent) >= (select amount from missing_content)
      union all
      (select m.* from (
        select distinct on (r.id) r.id, r.source, r.source_id, r.kind, coalesce(r.title, r.base_title),
          null::text, 'native'::text, c.page_number, r.created_at, r.status, r.site_id, r.archived, 2
        from public.document_content c join documents r on r.id = c.document_id
        where (select count(*) from native_recent) < (select amount from missing_content)
          and c.organization_id = org and (filter_match is null or filter_match = 'native')
          and c.native_text <> '' and lower(c.native_text) like pattern
          and not exists (select from metadata_matches m where m.id = r.id)
        order by r.id, c.page_number
      ) m order by m.created_at desc, m.id limit (select amount from missing_content))
    ), missing_ocr as materialized (
      select (select amount from missing_content) - count(*) as amount from native_matches
    ), ocr_recent as materialized (
      select r.id, r.source, r.source_id, r.kind, r.title, null::text as body, 'ocr'::text as match_source,
        c.page_number, r.created_at, r.status, r.site_id, r.archived, 3 as priority
      from recent r cross join lateral (
        select c.page_number from public.document_content c
        where c.organization_id = org and c.document_id = r.id and c.ocr_text <> '' and lower(c.ocr_text) like pattern
        order by c.page_number limit 1
      ) c
      where (filter_match is null or filter_match = 'ocr')
        and not exists (select from native_matches m where m.id = r.id)
      order by r.created_at desc, r.id limit (select amount from missing_ocr)
    ), ocr_matches as materialized (
      select * from ocr_recent where (select count(*) from ocr_recent) >= (select amount from missing_ocr)
      union all
      (select m.* from (
        select distinct on (r.id) r.id, r.source, r.source_id, r.kind, coalesce(r.title, r.base_title),
          null::text, 'ocr'::text, c.page_number, r.created_at, r.status, r.site_id, r.archived, 3
        from public.document_content c join documents r on r.id = c.document_id
        where (select count(*) from ocr_recent) < (select amount from missing_ocr)
          and c.organization_id = org and (filter_match is null or filter_match = 'ocr')
          and c.ocr_text <> '' and lower(c.ocr_text) like pattern
          and not exists (select from metadata_matches m where m.id = r.id)
          and not exists (select from native_matches m where m.id = r.id)
        order by r.id, c.page_number
      ) m order by m.created_at desc, m.id limit (select amount from missing_ocr))
    ), missing_related as materialized (
      select (select amount from missing_ocr) > count(*) as keep_searching from ocr_matches
    ), related as materialized (
      select 'client'::text as kind, c.id, c.name as title, c.name as detail, null::uuid as site_id, c.id as client_id
      from public.clients c where accounts_allowed and c.organization_id = org and lower(c.name) like pattern
        and not exists (select from imprelio_private.trashed_records t
          where (t.organization_id,t.entity,t.id) = (org,'client',c.id))
        and (select keep_searching from missing_related) and (filter_match is null or filter_match = 'linked')
      union all
      select 'site', s.id, s.name, s.name || ' ' || s.city || ' ' || s.address, s.id, s.client_id
      from public.sites s where s.organization_id = org
        and (can_see_all_sites or (can_plan_assigned and (all_assigned or s.id = any(assigned_sites))))
        and not exists (select from imprelio_private.trashed_records t
          where (t.organization_id,t.entity,t.id) = (org,'site',s.id))
        and (lower(s.name || ' ' || s.city || ' ' || s.address) like pattern or exists (
          select from public.clients c where accounts_allowed and c.organization_id = org and c.id = s.client_id
            and lower(c.name) like pattern and not exists (select from imprelio_private.trashed_records t
              where (t.organization_id,t.entity,t.id) = (org,'client',c.id))))
        and (select keep_searching from missing_related) and (filter_match is null or filter_match = 'linked')
      union all
      select 'intervention', i.id, coalesce(nullif(i.zone, ''), 'Intervento'), i.zone || ' ' || i.notes, i.site_id, null::uuid
      from public.interventions i where i.organization_id = org and lower(i.zone || ' ' || i.notes) like pattern
        and (can_plan_all or (can_plan_assigned and (all_assigned or i.site_id = any(assigned_sites))))
        and not exists (select from imprelio_private.trashed_records t where t.organization_id = org
          and ((t.entity = 'intervention' and t.id = i.id) or (t.entity = 'site' and t.id = i.site_id)))
        and (select keep_searching from missing_related) and (filter_match is null or filter_match = 'linked')
      union all
      select 'operation', r.source_id, r.base_title,
        imprelio_private.document_metadata_text(coalesce(r.title,r.base_title),r.file_name,r.description,r.author,r.notes,r.tags,r.structured,r.extracted),
        r.site_id, null::uuid
      from public.document_registry r
      where accounts_allowed and r.organization_id = org and r.source = 'operation' and not r.search_excluded
        and imprelio_private.document_search_live(r)
        and (select keep_searching from missing_related) and (filter_match is null or filter_match = 'linked')
        and imprelio_private.document_metadata_text(coalesce(r.title,r.base_title),r.file_name,r.description,r.author,r.notes,r.tags,r.structured,r.extracted) like pattern
    ), linked_ids as not materialized (
      select l.document_id, a.title, a.detail from related a join public.document_links l
        on l.organization_id = org and l.target_id = a.id and l.target_type = a.kind
      union all
      select r.id, a.title, a.detail from related a join documents r on r.site_id = a.id and a.kind = 'site'
    ), linked_matches as not materialized (
      select r.id, r.source, r.source_id, r.kind, coalesce(r.title,r.base_title),
        l.detail, 'linked'::text, null::integer,
        r.created_at, r.status, r.site_id, r.archived, 4
      from linked_ids l join documents r on r.id = l.document_id
    ), all_matches as (
      select * from metadata_matches union all select * from native_matches union all select * from ocr_matches
      union all select * from linked_matches
    ), best as (
      select distinct on (id) * from all_matches order by id, priority, page_number, body
    ), report as materialized (
      select * from (
        select * from best
        union all
        select null::uuid, a.kind, a.id, a.kind, a.title, a.detail,
          'linked'::text, null::integer, null::timestamptz, null::text, a.site_id, false, 5
        from related a where a.kind <> 'operation' and (filter_kind is null or a.kind = filter_kind)
          and (filter_site is null or a.site_id = filter_site) and (filter_client is null or a.client_id = filter_client)
          and filter_status is null and filter_start is null and filter_end is null
      ) r order by priority, created_at desc nulls last, id, source, source_id
      limit 13 offset (page_num - 1) * 12
    )
    select jsonb_build_object('page', page_num, 'has_more', (select count(*) > 12 from report), 'results',
      coalesce((select jsonb_agg(
          (to_jsonb(r) - 'priority' - 'body') || jsonb_build_object('snippet', imprelio_private.document_snippet(
            coalesce(case r.match_source
              when 'metadata' then imprelio_private.document_metadata_text(coalesce(d.title,d.base_title),d.file_name,
                d.description,d.author,d.notes,d.tags,d.structured,d.extracted)
              when 'native' then c.native_text
              when 'ocr' then c.ocr_text
              else r.body end, ''), needle))
          order by r.priority, r.created_at desc nulls last, r.id, r.source, r.source_id)
        from (select * from report order by priority, created_at desc nulls last, id, source, source_id limit 12) r
        left join public.document_registry d on d.organization_id = org and d.id = r.id and r.match_source = 'metadata'
        left join public.document_content c on c.organization_id = org and c.document_id = r.id and c.page_number = r.page_number),
        '[]'::jsonb))
  );
end;
$$;
revoke all on function public.imprelio_search_documents(uuid,text,jsonb,integer) from public, anon, authenticated;
grant execute on function public.imprelio_search_documents(uuid,text,jsonb,integer) to authenticated;
$imprelio_m202611180088$;
  end if;

  if partenza < '202611180089' then
    raise notice 'Applico %', '202611180089_indicizzazione_documenti.sql';
    execute $imprelio_m202611180089$
create table public.document_processing_queue (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  document_id uuid not null,
  state text not null default 'pending' check (state in ('pending','processing','ready','review','error')),
  attempts integer not null default 0 check (attempts between 0 and 5),
  next_page integer not null default 1 check (next_page between 1 and 1001),
  lease_token uuid,
  lease_until timestamptz,
  available_at timestamptz not null default now(),
  checksum text check (checksum ~ '^[0-9a-f]{64}$'),
  extractor_version text check (length(extractor_version) between 1 and 80),
  error_code text,
  updated_at timestamptz not null default now(),
  unique (organization_id, document_id),
  foreign key (organization_id, document_id) references public.document_registry (organization_id, id) on delete cascade,
  check ((state = 'processing') = (lease_token is not null and lease_until is not null))
);
create index document_processing_next on public.document_processing_queue (available_at, id) where state = 'pending';
create index document_processing_active on public.document_processing_queue (lease_until) where state = 'processing';
alter table public.document_processing_queue enable row level security;
revoke all on public.document_processing_queue from public, anon, authenticated, service_role;

create table imprelio_private.document_index_settings (
  organization_id uuid primary key references public.organizations on delete cascade,
  paused boolean not null
);
alter table imprelio_private.document_index_settings enable row level security;
revoke all on imprelio_private.document_index_settings from public, anon, authenticated, service_role;

create function imprelio_private.enqueue_document_index()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.document_processing_queue (organization_id, document_id)
  values (new.organization_id, new.id) on conflict (organization_id, document_id) do nothing;
  return new;
end;
$$;
revoke all on function imprelio_private.enqueue_document_index() from public, anon, authenticated, service_role;
create trigger document_registry_queue after insert on public.document_registry
  for each row when (new.uploaded_at is not null and not new.search_excluded) execute function imprelio_private.enqueue_document_index();
create trigger document_registry_reinclude after update of search_excluded on public.document_registry
  for each row when (old.search_excluded and not new.search_excluded and new.uploaded_at is not null)
  execute function imprelio_private.enqueue_document_index();

insert into public.document_processing_queue (organization_id, document_id)
select r.organization_id, r.id from public.document_registry r where r.uploaded_at is not null and not r.search_excluded
on conflict (organization_id, document_id) do nothing;

-- The worker has no user identity. Its internal guard uses exact source
-- identities and the trash markers before it releases any key or saves data.
create function imprelio_private.document_indexable(r public.document_registry)
returns boolean language sql stable set search_path = '' as $$
  select r.uploaded_at is not null and not r.search_excluded
    and (case r.source
      when 'intake' then exists (select from public.document_imports f
        where (f.organization_id, f.id) = (r.organization_id, r.source_id) and f.uploaded_at is not null)
      when 'estimate-pdf' then exists (select from public.estimate_pdf_files f
        where (f.organization_id, f.id) = (r.organization_id, r.source_id) and f.uploaded_at is not null)
      else false end)
    and not exists (select from imprelio_private.trashed_records t where t.organization_id = r.organization_id
      and ((t.entity = 'site' and t.id = r.site_id)
        or (t.entity = case r.source when 'intake' then 'document_import' else 'estimate_pdf' end and t.id = r.source_id)))
$$;
revoke all on function imprelio_private.document_indexable(public.document_registry) from public, anon, authenticated, service_role;

create function public.imprelio_document_claim()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job public.document_processing_queue%rowtype;
  doc public.document_registry%rowtype;
  instant timestamptz := clock_timestamp();
begin
  -- Exactly one lease at a time, including separate cron invocations and tenants.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('imprelio:document-index-worker', 0));
  if exists (select from public.document_processing_queue q where q.state = 'processing' and q.lease_until > instant) then
    return null;
  end if;
  with expired as (
    update public.document_processing_queue q set
      state = case when q.attempts >= 4 then 'error' else 'pending' end,
      attempts = least(q.attempts + 1, 5), lease_token = null, lease_until = null, error_code = 'temporary_failure',
      available_at = instant + interval '30 seconds', updated_at = instant
    where q.state = 'processing' and q.lease_until <= instant
    returning q.organization_id, q.document_id, q.state
  )
  update public.document_registry r set status = x.state, processing_error = 'temporary_failure', updated_at = instant
    from expired x where (r.organization_id, r.id) = (x.organization_id, x.document_id);

  select q.* into job
  from public.document_processing_queue q join public.document_registry r
    on (r.organization_id, r.id) = (q.organization_id, q.document_id)
  where q.state = 'pending' and q.available_at <= instant and imprelio_private.document_indexable(r)
    and not exists (select from imprelio_private.document_index_settings s where s.organization_id = q.organization_id and s.paused)
  order by q.available_at, q.id limit 1 for update of q skip locked;
  if not found then return null; end if;
  update public.document_processing_queue q set state = 'processing', lease_token = gen_random_uuid(),
    lease_until = instant + interval '120 seconds', updated_at = instant
    where q.id = job.id returning * into job;
  update public.document_registry r set status = 'processing', updated_at = instant
    where (r.organization_id, r.id) = (job.organization_id, job.document_id) returning * into doc;
  return jsonb_build_object('id', job.id, 'organization_id', job.organization_id,
    'document_id', job.document_id, 'lease_token', job.lease_token, 'attempts', job.attempts, 'next_page', job.next_page,
    'bucket', case doc.source when 'intake' then 'document-originals' else 'estimate-source-pdfs' end,
    'object_key', doc.organization_id::text || '/' || doc.source_id::text ||
      case doc.source when 'intake' then imprelio_private.document_file_suffix(doc.mime_type) else '.pdf' end,
    'file_name', doc.file_name, 'mime_type', doc.mime_type, 'size_bytes', doc.size_bytes);
end;
$$;

create function imprelio_private.lock_document_job(job_id uuid, token uuid)
returns public.document_processing_queue language plpgsql security definer set search_path = '' as $$
declare
  job public.document_processing_queue%rowtype;
begin
  select q.* into job from public.document_processing_queue q join public.document_registry r
    on (r.organization_id, r.id) = (q.organization_id, q.document_id)
  where q.id = job_id and q.state = 'processing' and q.lease_token = token and q.lease_until > clock_timestamp()
    and imprelio_private.document_indexable(r)
  for update of q, r;
  if not found then raise exception 'Elaborazione non disponibile' using errcode = '42501'; end if;
  return job;
end;
$$;
revoke all on function imprelio_private.lock_document_job(uuid,uuid) from public, anon, authenticated, service_role;

create function public.imprelio_document_duplicate(job_id uuid, token uuid, sha256 text, version text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job public.document_processing_queue%rowtype := imprelio_private.lock_document_job(job_id, token);
  prior public.document_registry%rowtype;
begin
  if sha256 is null or sha256 !~ '^[0-9a-f]{64}$' or coalesce(length(version), 0) not between 1 and 80 then
    raise exception 'Versione estrattore non valida' using errcode = '22023';
  end if;
  if job.checksum is distinct from sha256 or job.extractor_version is distinct from version then
    delete from public.document_content c where (c.organization_id, c.document_id) = (job.organization_id, job.document_id);
    update public.document_processing_queue q set checksum = sha256, extractor_version = version, next_page = 1,
      lease_until = clock_timestamp() + interval '120 seconds' where q.id = job.id returning * into job;
    update public.document_registry r set extracted = '{}', page_count = null, checksum = null, extractor_version = null
      where (r.organization_id, r.id) = (job.organization_id, job.document_id);
  end if;

  select r.* into prior from public.document_registry r
    where r.organization_id = job.organization_id and r.id <> job.document_id and r.status = 'ready'
      and r.checksum = sha256 and r.extractor_version = version and not r.search_excluded
      and imprelio_private.document_indexable(r)
    order by r.id limit 1;
  if prior.id is null then
    return jsonb_build_object('duplicate', false, 'next_page', job.next_page);
  end if;

  insert into public.document_content (organization_id, document_id, page_number, native_text, ocr_text, truncated)
    select c.organization_id, job.document_id, c.page_number, c.native_text, c.ocr_text, c.truncated
    from public.document_content c where (c.organization_id, c.document_id) = (prior.organization_id, prior.id)
  on conflict (organization_id, document_id, page_number) do update
    set native_text = excluded.native_text, ocr_text = excluded.ocr_text, truncated = excluded.truncated;
  update public.document_registry r set status = 'ready', checksum = sha256, extractor_version = version,
    page_count = prior.page_count, extracted = prior.extracted, processing_error = null, updated_at = clock_timestamp()
    where (r.organization_id, r.id) = (job.organization_id, job.document_id);
  update public.document_processing_queue q set state = 'ready', error_code = null, updated_at = clock_timestamp(),
    lease_token = null, lease_until = null, next_page = least(coalesce(prior.page_count, 0) + 1, 1001)
    where q.id = job.id;
  return jsonb_build_object('duplicate', true, 'next_page', least(coalesce(prior.page_count, 0) + 1, 1001));
end;
$$;

create function public.imprelio_document_checkpoint(job_id uuid, token uuid, page_number integer, native_text text, ocr_text text,
  truncated boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  job public.document_processing_queue%rowtype := imprelio_private.lock_document_job(job_id, token);
begin
  if job.checksum is null or page_number is null or page_number < 1 or page_number > least(job.next_page, 1000)
    or length(coalesce(native_text, '')) > 24000 or length(coalesce(ocr_text, '')) > 24000 then
    raise exception 'Pagina non valida' using errcode = '22023';
  end if;
  insert into public.document_content as c (organization_id, document_id, page_number, native_text, ocr_text, truncated)
    values (job.organization_id, job.document_id, page_number, coalesce(native_text, ''), coalesce(ocr_text, ''), coalesce(truncated, false))
    on conflict on constraint document_content_pkey do update set
      native_text = excluded.native_text, ocr_text = excluded.ocr_text, truncated = excluded.truncated;
  update public.document_processing_queue q set next_page = greatest(q.next_page, page_number + 1),
    lease_until = clock_timestamp() + interval '120 seconds', updated_at = clock_timestamp() where q.id = job.id;
end;
$$;

create function public.imprelio_document_yield(job_id uuid, token uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare job public.document_processing_queue%rowtype := imprelio_private.lock_document_job(job_id, token);
begin
  update public.document_processing_queue q set state = 'pending', lease_token = null, lease_until = null,
    available_at = clock_timestamp(), updated_at = clock_timestamp() where q.id = job.id;
  update public.document_registry r set status = 'pending', updated_at = clock_timestamp()
    where (r.organization_id, r.id) = (job.organization_id, job.document_id);
end;
$$;

create function public.imprelio_document_finish(job_id uuid, token uuid, sha256 text, version text, page_count integer,
  extracted jsonb, error_code text default null, retryable boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  job public.document_processing_queue%rowtype := imprelio_private.lock_document_job(job_id, token);
  outcome text;
  code text := error_code;
begin
  if error_code is not null and error_code not in ('unsupported_format','encrypted','invalid_format','extraction_limit',
      'original_missing','temporary_failure','processing_failed','empty_content','size_mismatch') then
    code := 'processing_failed';
  end if;
  if (sha256 is not null and sha256 !~ '^[0-9a-f]{64}$') or coalesce(length(version), 0) not between 1 and 80
    or (page_count is not null and (page_count < 1 or page_count < job.next_page - 1))
    or jsonb_typeof(extracted) is distinct from 'object' or octet_length(extracted::text) > 262144
    or (code is null and (sha256 is null or sha256 is distinct from job.checksum
      or version is distinct from job.extractor_version or page_count is distinct from job.next_page - 1)) then
    raise exception 'Risultato non valido' using errcode = '22023';
  end if;
  outcome := case when code is null then 'ready'
    when coalesce(retryable,false) and job.attempts < 4 then 'pending'
    when code = 'extraction_limit' or code = 'empty_content' then 'review'
    else 'error' end;
  update public.document_processing_queue q set state = outcome, error_code = code,
    attempts = least(q.attempts + case when code is null then 0 else 1 end, 5), lease_token = null, lease_until = null,
    available_at = clock_timestamp() + (interval '1 minute' * (2 ^ least(job.attempts, 4))), updated_at = clock_timestamp()
    where q.id = job.id;
  update public.document_registry r set status = outcome, checksum = coalesce(sha256, r.checksum), extractor_version = version,
    page_count = coalesce($5, r.page_count), extracted = case when $6 = '{}'::jsonb then r.extracted else $6 end,
    processing_error = code, updated_at = clock_timestamp()
    where (r.organization_id, r.id) = (job.organization_id, job.document_id);
end;
$$;

create function public.imprelio_document_index_status(org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Ruolo amministratore richiesto' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object('paused', coalesce((select s.paused from imprelio_private.document_index_settings s where s.organization_id = org), false),
      'pending', count(*) filter (where q.state = 'pending'),
      'processing', count(*) filter (where q.state = 'processing'),
      'ready', count(*) filter (where q.state = 'ready'),
      'review', count(*) filter (where q.state = 'review'),
      'error', count(*) filter (where q.state = 'error'),
      'ocr_pages', coalesce(sum(p.ocr_pages), 0),
      'bytes', coalesce(sum(r.size_bytes), 0) + coalesce(sum(p.text_bytes), 0),
      'estimated_seconds', count(*) filter (where q.state in ('pending','processing')) * 30,
      'issues', coalesce((select jsonb_agg(to_jsonb(problem)) from (
        select d.id, coalesce(d.title,d.base_title) as title, j.state as status, j.error_code
        from public.document_processing_queue j join public.document_registry d
          on (d.organization_id,d.id) = (j.organization_id,j.document_id)
        where j.organization_id = org and j.state in ('error','review') and imprelio_private.document_indexable(d)
        order by j.updated_at desc, j.id limit 12
      ) problem), '[]'::jsonb))
    from public.document_processing_queue q join public.document_registry r
      on (r.organization_id, r.id) = (q.organization_id, q.document_id)
    left join lateral (select count(*) filter (where c.ocr_text <> '') as ocr_pages,
      sum(octet_length(c.native_text) + octet_length(c.ocr_text)) as text_bytes
      from public.document_content c where (c.organization_id, c.document_id) = (r.organization_id, r.id)) p on true
    where q.organization_id = org and imprelio_private.document_indexable(r)
  );
end;
$$;

create function public.imprelio_document_index_control(org uuid, action text, document_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare touched integer := 0;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Ruolo amministratore richiesto' using errcode = '42501';
  end if;
  if action in ('pause', 'resume') then
    insert into imprelio_private.document_index_settings values (org, action = 'pause')
      on conflict (organization_id) do update set paused = excluded.paused;
  elsif action = 'backfill' then
    insert into public.document_registry (organization_id, source, source_id, kind, site_id, file_name, mime_type,
      size_bytes, uploaded_by, uploaded_at, record_date, created_at, updated_at, archived,
      operational_status, base_title, structured, status)
    select s.* from imprelio_private.document_source_rows s where s.organization_id = org
      and not exists (select from public.document_registry r
        where (r.organization_id, r.source, r.source_id) = (s.organization_id, s.source, s.source_id))
    order by s.created_at, s.source, s.source_id limit 500 on conflict (organization_id, source, source_id) do nothing;
    get diagnostics touched = row_count;
  elsif action in ('retry', 'retry_all') and (action <> 'retry' or document_id is not null) then
    with restarted as (
      update public.document_processing_queue q set state = 'pending', attempts = 0, available_at = clock_timestamp(),
        next_page = 1, checksum = null, extractor_version = null, error_code = null, updated_at = clock_timestamp()
      from public.document_registry r
      where (r.organization_id, r.id) = (q.organization_id, q.document_id) and q.organization_id = org
        and ((action = 'retry_all' and q.state in ('error','review')) or (action = 'retry' and q.document_id = $3))
        and q.state <> 'processing' and imprelio_private.document_indexable(r)
      returning q.organization_id, q.document_id
    )
    update public.document_registry r set status = 'pending', processing_error = null, updated_at = clock_timestamp()
      from restarted s where (r.organization_id, r.id) = (s.organization_id, s.document_id);
    get diagnostics touched = row_count;
  else
    raise exception 'Comando non valido' using errcode = '22023';
  end if;
  return jsonb_build_object('affected', touched);
end;
$$;

revoke all on function public.imprelio_document_claim(),
  public.imprelio_document_duplicate(uuid,uuid,text,text), public.imprelio_document_checkpoint(uuid,uuid,integer,text,text,boolean),
  public.imprelio_document_yield(uuid,uuid), public.imprelio_document_finish(uuid,uuid,text,text,integer,jsonb,text,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.imprelio_document_claim(),
  public.imprelio_document_duplicate(uuid,uuid,text,text), public.imprelio_document_checkpoint(uuid,uuid,integer,text,text,boolean),
  public.imprelio_document_yield(uuid,uuid), public.imprelio_document_finish(uuid,uuid,text,text,integer,jsonb,text,boolean)
  to service_role;
revoke all on function public.imprelio_document_index_status(uuid), public.imprelio_document_index_control(uuid,text,uuid)
  from public, anon, authenticated;
grant execute on function public.imprelio_document_index_status(uuid), public.imprelio_document_index_control(uuid,text,uuid)
  to authenticated;

-- Confirm an imported draft and create its link in the same transaction.
create function public.imprelio_create_document_draft(org uuid, document_id uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  source_doc public.document_registry%rowtype;
  linked_operation uuid;
  requested_id uuid;
  saved jsonb;
  recognized_kind text;
begin
  if not public.imprelio_document_can_edit(org, document_id) then
    raise exception 'Documento non accessibile' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 65536
    or payload->>'action' is distinct from 'save'
    or payload->>'status' is distinct from 'draft'
    or payload->>'expected_updated_at' is not null
    or coalesce(payload->>'kind', '') not in ('invoice', 'order', 'ddt')
    or jsonb_typeof(payload->'id') is distinct from 'string' then
    raise exception 'Dati della bozza non validi' using errcode = '22023';
  end if;
  requested_id := (payload->>'id')::uuid;
  perform imprelio_private.lock_live_records(org);
  select * into source_doc from public.document_registry r
    where r.organization_id = org and r.id = document_id for update;
  if not found or source_doc.source <> 'intake'
    or source_doc.search_excluded or source_doc.archived or source_doc.status not in ('ready', 'review')
    or not imprelio_private.can_read_document_source(org, source_doc.source, source_doc.source_id) then
    raise exception 'Documento non disponibile per creare una bozza' using errcode = 'P0002';
  end if;
  recognized_kind := source_doc.extracted->>'kind';
  if recognized_kind is distinct from payload->>'kind' then
    raise exception 'Tipo di bozza non valido' using errcode = '22023';
  end if;
  select l.target_id into linked_operation from public.document_links l
    where l.organization_id = org and l.document_id = source_doc.id and l.target_type = 'operation'
      and imprelio_private.can_read_document_link(org, l.target_type, l.target_id)
    order by (l.target_id = requested_id) desc, l.target_id limit 1;
  if found then
    if linked_operation = requested_id then
      select to_jsonb(r) - 'organization_id' into saved from public.operation_records r
        where r.organization_id = org and r.id = linked_operation and r.kind = recognized_kind;
      if found then return saved; end if;
    end if;
    raise exception 'Esiste già una scheda collegata' using errcode = 'PT409';
  end if;
  saved := public.imprelio_operation_write_checked(org, payload);
  if saved is null then raise exception 'Bozza non salvata' using errcode = 'P0002'; end if;
  perform public.imprelio_document_link(org, document_id, 'operation', requested_id, false);
  return saved;
exception when invalid_text_representation then
  raise exception 'Dati della bozza non validi' using errcode = '22023';
end;
$$;
revoke all on function public.imprelio_create_document_draft(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_create_document_draft(uuid,uuid,jsonb) to authenticated;
$imprelio_m202611180089$;
  end if;

  if partenza < '202611180090' then
    raise notice 'Applico %', '202611180090_formati_originali_documentali.sql';
    execute $imprelio_m202611180090$
-- Keep the existing private bucket and reservation protocol for every supported original.
create or replace function imprelio_private.document_file_suffix(mime text)
returns text language sql immutable set search_path = '' as $$
  select case mime
    when 'application/pdf' then '.pdf'
    when 'image/jpeg' then '.jpg'
    when 'image/png' then '.png'
    when 'image/webp' then '.webp'
    when 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' then '.docx'
    when 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' then '.xlsx'
    when 'text/csv' then '.csv'
    when 'text/plain' then '.txt'
    when 'application/xml' then '.xml'
  end;
$$;

alter table public.document_imports
  drop constraint document_imports_mime_type_check,
  add constraint document_imports_mime_type_check
    check (imprelio_private.document_file_suffix(mime_type) is not null);

update storage.buckets
set allowed_mime_types = array[
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv', 'text/plain', 'application/xml'
]
where id = 'document-originals';

create function public.imprelio_finish_private_document(org uuid, file_id uuid, document_data jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  saved jsonb;
  document_id uuid;
begin
  saved := public.imprelio_finish_document(org, file_id, document_data);
  if saved is null then return null; end if;
  select r.id into document_id from public.document_registry r
    where r.organization_id = org and r.source = 'intake' and r.source_id = file_id;
  if document_id is null then
    raise exception 'Documento non disponibile nel registro' using errcode = 'P0002';
  end if;
  perform public.imprelio_document_update(org, document_id, '{"search_excluded":true}'::jsonb);
  return saved;
end;
$$;
revoke all on function public.imprelio_finish_private_document(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_finish_private_document(uuid,uuid,jsonb) to authenticated;

create function imprelio_private.revoke_shares_on_document_exclusion()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update imprelio_private.document_shares s set revoked_at = clock_timestamp()
    where s.organization_id = new.organization_id and s.source = new.source
      and s.document_id = new.source_id and s.revoked_at is null;
  return new;
end;
$$;
revoke all on function imprelio_private.revoke_shares_on_document_exclusion()
  from public, anon, authenticated, service_role;
create trigger document_registry_stop_sharing after update of search_excluded on public.document_registry
  for each row when (new.search_excluded and not old.search_excluded and new.source in ('intake','estimate-pdf'))
  execute function imprelio_private.revoke_shares_on_document_exclusion();

create or replace function imprelio_private.can_access_document_original(object_name text, for_upload boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if object_name is null or object_name !~ (
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/' ||
    '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.][a-z]{3,4}$'
  ) then return false; end if;

  return exists (
    select 1 from public.document_imports as file
    where file.organization_id = substr(object_name, 1, 36)::uuid
      and file.id = substr(object_name, 38, 36)::uuid
      and substr(object_name, 74) = imprelio_private.document_file_suffix(file.mime_type)
      and imprelio_private.can_use_accounts(file.organization_id)
      and not imprelio_private.is_trashed(file.organization_id, 'site', file.site_id)
      and not imprelio_private.is_trashed(file.organization_id, 'document_import', file.id)
      and case when for_upload then file.uploaded_at is null and file.created_by = auth.uid()
        else file.uploaded_at is not null or file.created_by = auth.uid() end
  );
end;
$$;

-- Existing public shares deliver watermarked PDF/image pages only.
create or replace function imprelio_private.share_document_metadata(org uuid, file_source text, file_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select case file_source
    when 'intake' then (
      select jsonb_build_object('file_name', file.file_name, 'mime_type', file.mime_type, 'size_bytes', file.size_bytes)
      from public.document_imports as file
      where file.organization_id = org and file.id = file_id and file.uploaded_at is not null
        and file.mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
        and not exists (
          select from public.document_registry r where r.organization_id = org and r.source = 'intake'
            and r.source_id = file.id and r.search_excluded
        )
        and not exists (
          select from imprelio_private.trashed_records t where t.organization_id = org
            and ((t.entity = 'document_import' and t.id = file.id) or (t.entity = 'site' and t.id = file.site_id))
        )
    )
    when 'estimate-pdf' then (
      select jsonb_build_object('file_name', file.file_name, 'mime_type', 'application/pdf', 'size_bytes', file.size_bytes)
      from public.estimate_pdf_files as file
      where file.organization_id = org and file.id = file_id and file.uploaded_at is not null
        and not exists (
          select from public.document_registry r where r.organization_id = org and r.source = 'estimate-pdf'
            and r.source_id = file.id and r.search_excluded
        )
        and not exists (
          select from imprelio_private.trashed_records t where t.organization_id = org
            and ((t.entity = 'estimate_pdf' and t.id = file.id) or (t.entity = 'site' and t.id = file.site_id))
        )
    )
  end;
$$;
$imprelio_m202611180090$;
  end if;

  if partenza < '202611180091' then
    raise notice 'Applico %', '202611180091_ripristino_indice_documenti.sql';
    execute $imprelio_m202611180091$
-- Restore only additive data for live sources already present in the same company.
-- Source records, original binaries, fingerprints and running jobs remain authoritative.
create function public.imprelio_restore_document_backup(org uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  dataset text := payload->>'dataset';
  apply_restore boolean := payload->>'operation' = 'restore';
  entry jsonb;
  doc public.document_registry%rowtype;
  origin_id uuid;
  page integer;
  relation_type text;
  relation_id uuid;
  relation_key text;
  planned_links jsonb := '{}';
  document_plan jsonb;
  fingerprint_matches boolean;
  has_additions boolean;
  backup_tags text[];
  backup_extracted jsonb;
  ready integer := 0;
  duplicates integer := 0;
  blocked integer := 0;
begin
  if not imprelio_private.has_access(org, true) then
    raise exception 'Il ripristino è riservato agli amministratori' using errcode = '42501';
  end if;
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 2500000
    or (payload->>'source_org')::uuid is distinct from org
    or coalesce(payload->>'type','') <> 'documents'
    or coalesce(payload->>'operation','') not in ('preview','restore')
    or coalesce(dataset,'') not in ('document_registry','document_content','document_links')
    or jsonb_typeof(payload->'rows') is distinct from 'array' or jsonb_array_length(payload->'rows') > 100 then
    raise exception 'Dati documentali del backup non validi' using errcode = '22023';
  end if;
  if apply_restore then perform imprelio_private.lock_live_records(org); end if;

  for entry in select value from jsonb_array_elements(payload->'rows') loop
    origin_id := (entry->>'source_id')::uuid;
    if jsonb_typeof(entry) is distinct from 'object' or origin_id is null
      or coalesce(entry->>'source','') not in ('intake','estimate-pdf','estimate-quote','operation') then
      raise exception 'Riferimento documentale non valido' using errcode = '22023';
    end if;
    if apply_restore then
      select r.* into doc from public.document_registry r
      where r.organization_id = org and r.source = entry->>'source' and r.source_id = origin_id
      for update;
    else
      select r.* into doc from public.document_registry r
      where r.organization_id = org and r.source = entry->>'source' and r.source_id = origin_id;
    end if;
    if doc.id is null or not imprelio_private.can_read_document_source(org, doc.source, doc.source_id) then
      blocked := blocked + 1;
      continue;
    end if;
    fingerprint_matches := not doc.search_excluded and doc.status in ('ready','review','error')
      and doc.processing_error is distinct from 'original_missing'
      and doc.checksum is not null and doc.checksum is not distinct from entry->>'checksum'
      and doc.extractor_version is not null and doc.extractor_version is not distinct from entry->>'extractor_version'
      and doc.source in ('intake','estimate-pdf')
      and exists (select from storage.objects s
        where s.bucket_id = case doc.source when 'intake' then 'document-originals' else 'estimate-source-pdfs' end
          and s.name = org::text || '/' || doc.source_id::text
            || case doc.source when 'intake' then imprelio_private.document_file_suffix(doc.mime_type) else '.pdf' end
          and s.metadata->>'size' = doc.size_bytes::text and lower(s.metadata->>'mimetype') = doc.mime_type);

    if dataset = 'document_registry' then
      if exists (select from jsonb_each(entry) as v where
          (v.key in ('title','description','author','notes') and jsonb_typeof(v.value) not in ('string','null'))
          or (v.key in ('search_excluded','archived') and jsonb_typeof(v.value) <> 'boolean'))
        or length(entry->>'title') > 250 or length(entry->>'description') > 2000
        or length(entry->>'author') > 160 or length(entry->>'notes') > 2000
        or jsonb_typeof(entry->'tags') is distinct from 'array' or jsonb_array_length(entry->'tags') > 20
        or exists (select from jsonb_array_elements(entry->'tags') tag
          where jsonb_typeof(tag) <> 'string' or length(btrim(tag #>> '{}')) not between 1 and 60)
        or coalesce(jsonb_typeof(entry->'extracted'),'null') not in ('object','null')
        or octet_length((entry->'extracted')::text) > 262144 then
        raise exception 'Metadati documentali non validi' using errcode = '22023';
      end if;
      backup_tags := array(select distinct btrim(value) from jsonb_array_elements_text(entry->'tags') order by 1);
      backup_extracted := coalesce(nullif(entry->'extracted','null'::jsonb),'{}'::jsonb);
      has_additions := (doc.title is null and coalesce(btrim(entry->>'title'),'') <> '')
        or (doc.description = '' and coalesce(btrim(entry->>'description'),'') <> '')
        or (doc.author = '' and coalesce(btrim(entry->>'author'),'') <> '')
        or (doc.notes = '' and coalesce(btrim(entry->>'notes'),'') <> '')
        or (cardinality(doc.tags) = 0 and cardinality(backup_tags) > 0)
        or (fingerprint_matches and doc.extracted = '{}'::jsonb and backup_extracted <> '{}'::jsonb
          and not coalesce((entry->>'search_excluded')::boolean,false))
        or (not doc.search_excluded and coalesce((entry->>'search_excluded')::boolean,false))
        or (doc.source <> 'operation' and not doc.archived and coalesce((entry->>'archived')::boolean,false));
      if not has_additions then
        duplicates := duplicates + 1;
        continue;
      end if;
      if apply_restore then
        update public.document_registry r set
          title = coalesce(r.title, nullif(btrim(entry->>'title'),'')),
          description = coalesce(nullif(r.description,''), btrim(entry->>'description'),''),
          author = coalesce(nullif(r.author,''), btrim(entry->>'author'),''),
          notes = coalesce(nullif(r.notes,''), btrim(entry->>'notes'),''),
          tags = case when cardinality(r.tags) = 0 then backup_tags else r.tags end,
          extracted = case when fingerprint_matches and r.extracted = '{}'::jsonb
            and not coalesce((entry->>'search_excluded')::boolean,false) then backup_extracted else r.extracted end,
          search_excluded = r.search_excluded or coalesce((entry->>'search_excluded')::boolean,false),
          archived = r.archived or (r.source <> 'operation' and coalesce((entry->>'archived')::boolean,false)),
          updated_at = clock_timestamp()
        where r.organization_id = org and r.id = doc.id;
      end if;
    elsif dataset = 'document_content' then
      page := (entry->>'page_number')::integer;
      if page is null or page not between 1 and 1000 or exists (
        select from jsonb_each(entry) as v
        where (v.key in ('native_text','ocr_text') and jsonb_typeof(v.value) not in ('string','null'))
          or (v.key = 'truncated' and jsonb_typeof(v.value) <> 'boolean')
      ) or length(entry->>'native_text') > 24000 or length(entry->>'ocr_text') > 24000 then
        raise exception 'Pagina non valida nel backup' using errcode = '22023';
      end if;
      if not fingerprint_matches or page > coalesce(doc.page_count, 0) then
        blocked := blocked + 1;
        continue;
      end if;
      if exists (select from public.document_content c
        where c.organization_id = org and c.document_id = doc.id and c.page_number = page) then
        duplicates := duplicates + 1;
        continue;
      end if;
      if apply_restore then
        insert into public.document_content (organization_id, document_id, page_number, native_text, ocr_text, truncated)
        values (org, doc.id, page, coalesce(entry->>'native_text',''), coalesce(entry->>'ocr_text',''),
          coalesce((entry->>'truncated')::boolean,false))
        on conflict do nothing;
        if not found then duplicates := duplicates + 1; continue; end if;
      end if;
    else
      relation_type := entry->>'target_type';
      relation_id := (entry->>'target_id')::uuid;
      if relation_id is null or coalesce(relation_type,'') not in ('site','client','intervention','operation') then
        raise exception 'Collegamento non valido nel backup' using errcode = '22023';
      end if;
      if not imprelio_private.can_read_document_link(org, relation_type, relation_id)
        or (relation_type = 'intervention' and imprelio_private.is_trashed(org, 'intervention', relation_id)) then
        blocked := blocked + 1;
        continue;
      end if;
      relation_key := relation_type || ':' || relation_id::text;
      document_plan := coalesce(planned_links->(doc.id::text),'[]'::jsonb);
      if document_plan ? relation_key or exists (select from public.document_links l
        where l.organization_id = org and l.document_id = doc.id and l.target_type = relation_type and l.target_id = relation_id) then
        duplicates := duplicates + 1;
        continue;
      end if;
      if 100 <= jsonb_array_length(document_plan) + (select count(*) from public.document_links l
        where l.organization_id = org and l.document_id = doc.id) then
        blocked := blocked + 1;
        continue;
      end if;
      if apply_restore then
        insert into public.document_links (organization_id, document_id, target_type, target_id)
        values (org, doc.id, relation_type, relation_id)
        on conflict do nothing;
        if not found then duplicates := duplicates + 1; continue; end if;
      else
        planned_links := jsonb_set(planned_links, array[doc.id::text], document_plan || to_jsonb(relation_key));
      end if;
    end if;
    ready := ready + 1;
  end loop;
  return jsonb_build_object(dataset, jsonb_build_object('ready',ready,'duplicates',duplicates,'blocked',blocked));
exception when invalid_text_representation or numeric_value_out_of_range or check_violation or not_null_violation then
  raise exception 'Controlla i dati documentali del backup' using errcode = '22023';
end;
$$;

revoke all on function public.imprelio_restore_document_backup(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.imprelio_restore_document_backup(uuid,jsonb) to authenticated;
$imprelio_m202611180091$;
  end if;

  execute rileva into arrivo, controlli;
  if arrivo is distinct from '202611180091' then
    raise exception 'La verifica finale non corrisponde allo schema 202611180091. Aggiornamento annullato.';
  end if;
  perform pg_catalog.set_config('search_path', percorso, true);
  raise notice 'Schema Imprelio aggiornato da % a % (% controlli).', partenza, arrivo, controlli;
end;
$imprelio_aggiornamento$;

with
riferimento(tipo, oggetto, firma) as (values
-- INIZIO FIRME GENERATE
  ('tabella', 'imprelio_private.agenda_push_service', ''),
  ('tabella', 'imprelio_private.attendance_changes', ''),
  ('tabella', 'imprelio_private.attendance_reviews', ''),
  ('tabella', 'imprelio_private.document_index_settings', ''),
  ('tabella', 'imprelio_private.document_share_codes', ''),
  ('tabella', 'imprelio_private.document_shares', ''),
  ('tabella', 'imprelio_private.feedback_reports', ''),
  ('tabella', 'imprelio_private.person_hourly_costs', ''),
  ('tabella', 'imprelio_private.platform_admins', ''),
  ('tabella', 'imprelio_private.regional_catalog_entries', ''),
  ('tabella', 'imprelio_private.regional_catalog_sources', ''),
  ('tabella', 'imprelio_private.regional_catalogs', ''),
  ('tabella', 'imprelio_private.regional_pricing_beta', ''),
  ('tabella', 'imprelio_private.schedule_absence_exclusions', ''),
  ('tabella', 'imprelio_private.site_cost_changes', ''),
  ('tabella', 'imprelio_private.site_period_budgets', ''),
  ('tabella', 'imprelio_private.trashed_records', ''),
  ('tabella', 'public.attendance_entries', ''),
  ('tabella', 'public.backup_jobs', ''),
  ('tabella', 'public.clients', ''),
  ('tabella', 'public.company_settings', ''),
  ('tabella', 'public.crew_memberships', ''),
  ('tabella', 'public.document_content', ''),
  ('tabella', 'public.document_imports', ''),
  ('tabella', 'public.document_links', ''),
  ('tabella', 'public.document_processing_queue', ''),
  ('tabella', 'public.document_registry', ''),
  ('tabella', 'public.estimate_pdf_files', ''),
  ('tabella', 'public.estimate_quotes', ''),
  ('tabella', 'public.estimate_rates', ''),
  ('tabella', 'public.financial_accounts', ''),
  ('tabella', 'public.financial_entries', ''),
  ('tabella', 'public.interventions', ''),
  ('tabella', 'public.invitations', ''),
  ('tabella', 'public.notification_history', ''),
  ('tabella', 'public.operation_records', ''),
  ('tabella', 'public.organization_branding', ''),
  ('tabella', 'public.organization_members', ''),
  ('tabella', 'public.organizations', ''),
  ('tabella', 'public.programme_equipment_assignments', ''),
  ('tabella', 'public.pwa_offline_devices', ''),
  ('tabella', 'public.pwa_offline_policies', ''),
  ('tabella', 'public.pwa_push_deliveries', ''),
  ('tabella', 'public.pwa_push_settings', ''),
  ('tabella', 'public.pwa_push_subscriptions', ''),
  ('tabella', 'public.site_scaffold_records', ''),
  ('tabella', 'public.site_staff_assignments', ''),
  ('tabella', 'public.sites', ''),
  ('tabella', 'public.vehicle_assignments', ''),
  ('tabella', 'public.vehicle_log_entries', ''),
  ('tabella', 'public.worker_deadlines', ''),
  ('tabella', 'public.workspace_change_events', '')
-- FINE FIRME GENERATE
),
contesto as materialized (select pg_catalog.set_config('search_path', 'pg_catalog', true)),
ruoli as (
  select r.oid, r.rolname, r.rolsuper, r.rolbypassrls, r.rolreplication
  from pg_catalog.pg_roles r where r.rolname in ('anon', 'authenticated')
),
tabelle as materialized (
  select c.oid, n.nspname || '.' || c.relname as nome, c.relkind, c.relrowsecurity, c.relforcerowsecurity
  from contesto, pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p') and (
    n.nspname = 'imprelio_private' or n.nspname = 'public' and exists (
      select 1 from riferimento r where r.tipo = 'tabella' and r.oggetto = n.nspname || '.' || c.relname
    )
  )
),
funzioni as (
  select p.*, l.lanname, n.nspname || '.' || p.proname || '(' || pg_catalog.oidvectortypes(p.proargtypes) || ')' as nome
  from contesto, pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace join pg_catalog.pg_language l on l.oid = p.prolang
  where n.nspname = 'imprelio_private'
    or n.nspname = 'public' and (left(p.proname, 9) = 'imprelio_' or p.proname = 'claim_imprelio_invitations')
),
policy_targets as (
  select oid, nome, false as storage from tabelle
  union all
  select pg_catalog.to_regclass('storage.objects'), 'storage.objects', true
),
lettura(tipo, oggetto, attributi) as (
  select 'ruolo', rolname::text, jsonb_build_array(rolsuper, rolbypassrls, rolreplication) from ruoli
  union all
  select 'schema', n.nspname::text, (
    select jsonb_agg(jsonb_build_array(r.rolname, pg_catalog.has_schema_privilege(r.oid, n.oid, 'USAGE'),
      pg_catalog.has_schema_privilege(r.oid, n.oid, 'CREATE')) order by r.rolname)
    from ruoli r
  ) from pg_catalog.pg_namespace n where n.nspname = 'imprelio_private'
  union all
  select 'tabella', t.nome, jsonb_build_array(t.relkind, t.relrowsecurity, t.relforcerowsecurity, (
    select jsonb_agg(jsonb_build_array(r.rolname, (
      select jsonb_agg(pg_catalog.has_table_privilege(r.oid, t.oid, op) order by op)
      from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) op
    )) order by r.rolname) from ruoli r
  )) from tabelle t
  union all
  select 'colonna', t.nome || '.' || a.attname, jsonb_build_array(
    pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity, a.attgenerated,
    pg_catalog.pg_get_expr(d.adbin, d.adrelid), (
      select jsonb_agg(jsonb_build_array(r.rolname, (
        select jsonb_agg(pg_catalog.has_column_privilege(r.oid, t.oid, a.attnum, op) order by op)
        from unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) op
      )) order by r.rolname) from ruoli r
    ))
  from tabelle t join pg_catalog.pg_attribute a on a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
  left join pg_catalog.pg_attrdef d on (d.adrelid, d.adnum) = (t.oid, a.attnum)
  union all
  select 'vincolo', t.nome || '.' || c.conname,
    -- pg_dump can flatten nested boolean groups when a CHECK is recreated.
    jsonb_build_array(c.contype, c.convalidated, c.condeferrable, c.condeferred,
      pg_catalog.pg_get_constraintdef(c.oid, c.contype = 'c'))
  from tabelle t join pg_catalog.pg_constraint c on c.conrelid = t.oid and c.contype <> 'n'
  union all
  select 'indice', t.nome || '.' || c.relname,
    jsonb_build_array(i.indisvalid, i.indisready,
      case when t.nome = 'public.interventions' and c.relname = 'interventions_push_reminder_at'
        -- Alcune versioni PostgreSQL stampano una coppia di parentesi in più per AT TIME ZONE.
        then replace(d.definizione,
          '((((due_date + "time") AT TIME ZONE ''Europe/Rome''::text)))',
          '(((due_date + "time") AT TIME ZONE ''Europe/Rome''::text))')
        else d.definizione end)
  from tabelle t join pg_catalog.pg_index i on i.indrelid = t.oid join pg_catalog.pg_class c on c.oid = i.indexrelid
  cross join lateral (select pg_catalog.pg_get_indexdef(i.indexrelid) as definizione) d
  union all
  select 'trigger', t.nome || '.' || g.tgname,
    jsonb_build_array(g.tgenabled, pg_catalog.pg_get_triggerdef(g.oid, false))
  from tabelle t join pg_catalog.pg_trigger g on g.tgrelid = t.oid and not g.tgisinternal
  union all
  select 'funzione', f.nome, jsonb_build_array(
    f.lanname, f.prosecdef, f.proleakproof, f.proisstrict, f.provolatile, f.proparallel, f.proretset,
    pg_catalog.format_type(f.prorettype, null), f.proargnames, f.proargmodes,
    array(select pg_catalog.format_type(a, null) from unnest(f.proallargtypes) a),
    pg_catalog.pg_get_expr(f.proargdefaults, 0), f.proconfig,
    replace(btrim(f.prosrc, chr(10) || chr(13) || chr(9) || ' '), chr(13) || chr(10), chr(10)),
    (
      select jsonb_agg(jsonb_build_array(r.rolname, pg_catalog.has_function_privilege(r.oid, f.oid, 'EXECUTE')) order by r.rolname)
      from ruoli r
    ),
    f.proowner in (select oid from ruoli)
  ) from funzioni f
  union all
  select 'policy', t.nome || '.' || p.polname, jsonb_build_array(
    p.polcmd, p.polpermissive, array(
      select case when id = 0 then 'public' else r.rolname::text end
      from unnest(p.polroles) id left join pg_catalog.pg_roles r on r.oid = id
      order by 1
    ), pg_catalog.pg_get_expr(p.polqual, p.polrelid), pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid))
  from policy_targets t join pg_catalog.pg_policy p on p.polrelid = t.oid
  -- Le policy restrittive dei bucket Imprelio restano efficaci con le policy altrui.
  where not t.storage or left(p.polname, 13) = 'estimate_pdf_' or left(p.polname, 18) = 'document_original_' or p.polname = 'backup_chunks_private'
  union all
  select 'protezione', 'storage.objects', jsonb_build_array(c.relkind, c.relrowsecurity)
  from pg_catalog.pg_class c where c.oid = pg_catalog.to_regclass('storage.objects')
  union all
  select 'bucket', b.id, jsonb_build_array(b.name, b.public, b.file_size_limit,
    array(select mime from unnest(b.allowed_mime_types) mime order by mime))
  from storage.buckets b where b.id in ('estimate-source-pdfs', 'document-originals', 'temporary-backups')
),
attuale as (
  select tipo, oggetto, md5(attributi::text) as firma from lettura
)
,
versioni(migrazione, file_sql, controlli, firma) as (values
  ('202611180011', '202611180011_scadenze_operai.sql', 334, 'c23710a27a4f2cb046fde60cd0288175'),
  ('202611180012', '202611180012_notifiche.sql', 336, '99ff6f0d303a386f1f7a5b9bcba60b5b'),
  ('202611180013', '202611180013_cestino_schede.sql', 341, '5b5860682fb90e59515bedbbfe96fae4'),
  ('202611180014', '202611180014_cestino_controlli.sql', 356, 'e1328bfa9890b0f22e6376245512ad05'),
  ('202611180015', '202611180015_cronologia_notifiche.sql', 371, 'e798e13d4c334089843bb1ac5aada95d'),
  ('202611180016', '202611180016_registro_veicoli.sql', 405, 'ec69e8374be29bb7e89a57abcc5dc13b'),
  ('202611180017', '202611180017_archivio_documenti.sql', 444, 'ff3059e1c82873c7d9a0bc4eec8e43d5'),
  ('202611180018', '202611180018_cestino_rls.sql', 444, '7fbe876ef1e40ece3774e37146872904'),
  ('202611180019', '202611180019_cestino_documenti.sql', 446, 'a22e9449f63a992930b5aa26a3c821ef'),
  ('202611180020', '202611180020_veicoli_senza_giacenza.sql', 449, '5ea6104662a3c3247985b890cea13c42'),
  ('202611180021', '202611180021_assegnazioni_personale.sql', 468, '39c536a7aca0942791c0547ff5bc56bd'),
  ('202611180022', '202611180022_presenze_multiple.sql', 469, '03af6dd1be031b793a681ca4465184d9'),
  ('202611180023', '202611180023_supervisione_aziende.sql', 482, '2ddd6215c593119664c9400423b0e266'),
  ('202611180024', '202611180024_fasce_orarie_veicoli.sql', 485, '01ecb6799e9bcce8e236f4e113e4eb25'),
  ('202611180025', '202611180025_condivisioni_documenti.sql', 510, '7de14a2780f74a03fd87a0840f4421c7'),
  ('202611180026', '202611180026_prezzario_regionale.sql', 582, 'c43354389f10874643e69463fb519cef'),
  ('202611180027', '202611180027_company_settings.sql', 606, '5202ecfe7c29f294b4781fa5e76a0350'),
  ('202611180028', '202611180028_regional_catalog_settings.sql', 626, '9c3fa1684ba4f293759fbf34576a92cf'),
  ('202611180029', '202611180029_condivisioni_documenti_avanzate.sql', 654, 'bab18e1592098df3dbb111c6c13be707'),
  ('202611180030', '202611180030_condivisione_documento_semplice.sql', 656, '8051905ef3fe943bce6b2aae2b33cd3c'),
  ('202611180031', '202611180031_organization_branding.sql', 669, '0eb49094f09adc701dd71cb3dcffe729'),
  ('202611180032', '202611180032_profili_membri.sql', 674, 'de360a6475bd84bfd55a89c09cc46d42'),
  ('202611180033', '202611180033_dispositivi_offline.sql', 700, '60888a460ead62c9dc0ce14fa244fcfb'),
  ('202611180034', '202611180034_pwa_push.sql', 752, 'b344466afc4cae656a7320d0794af884'),
  ('202611180035', '202611180035_prezzari_offline.sql', 755, '991c3987ede2661889e7da69a399fdd7'),
  ('202611180036', '202611180036_archivio_paginato.sql', 757, '890fdea44bbdce66f1ffb455d2f56514'),
  ('202611180037', '202611180037_clienti_paginati.sql', 758, 'c38d6fc09b9a81255a1cf13c72aa6b5c'),
  ('202611180038', '202611180038_magazzino_paginato.sql', 760, '745d39ed1def3df33808201ed5aff6de'),
  ('202611180039', '202611180039_dashboard_calendario.sql', 762, 'b0877659595fd9b9cb9c31d98578caea'),
  ('202611180040', '202611180040_riepilogo_presenze.sql', 763, '1aae4a0209eba97d4a266185d6129413'),
  ('202611180041', '202611180041_report_fatture.sql', 770, '07d36774866878ac4d24af67db0b4b74'),
  ('202611180042', '202611180042_prezzari_offline_incrementali.sql', 773, '969e4bf078987c1f0b696fc6a09539ba'),
  ('202611180043', '202611180043_backup_temporanei.sql', 800, 'e12473fd8e3f82fd2b2c1669ac6f85ee'),
  ('202611180044', '202611180044_branding_summary.sql', 801, 'e250e1341bb11159ce2aef19964d590d'),
  ('202611180045', '202611180045_versione_schede_operative.sql', 804, '2dd6e9f9a000d3b43882d65429c2dc7d'),
  ('202611180046', '202611180046_revisione_resoconto_fatture.sql', 813, '4fc8ca3556153a28e3cab2d508dcedf5'),
  ('202611180047', '202611180047_promemoria_agenda_push.sql', 816, 'dd72b6efd97d89e0100122d9490fe3b0'),
  ('202611180048', '202611180048_programma_settimanale.sql', 844, '3626eabb2ad9b99c4e32f2e960200326'),
  ('202611180049', '202611180049_veicoli_cantiere_utilizzatore.sql', 846, 'b613c3c367f775ceecc5b0f8ea68daf1'),
  ('202611180050', '202611180050_orari_personale_programma.sql', 853, 'c87f21d791c50fc53a983581bf591649'),
  ('202611180051', '202611180051_orari_attrezzature_veicoli.sql', 866, 'e20bd7f16e4ae83cad1434f65aa7c665'),
  ('202611180052', '202611180052_registro_ponteggi.sql', 896, '2ad2392b95420b1701c3feeb9628c0d7'),
  ('202611180053', '202611180053_fasce_multiple_programma.sql', 910, '3049821b875fd83b52a95d3df4bde459'),
  ('202611180054', '202611180054_risorse_con_personale_programma.sql', 911, 'e66eececd869b850332d897ffc624d3e'),
  ('202611180055', '202611180055_supervisione_account_demo.sql', 913, '04d431318c00b619c19e2b8790c3ce81'),
  ('202611180056', '202611180056_interventi_presenze.sql', 921, '3603b0be41974cf458c8d920d5afb642'),
  ('202611180057', '202611180057_componenti_squadre.sql', 944, '8feae7149cc4f9b6ec0cca2d5c3921d9'),
  ('202611180058', '202611180058_permessi_operativi.sql', 976, '059c3fcbc861db98154ad5ddf538abe2'),
  ('202611180059', '202611180059_disponibilita_personale.sql', 979, '7e3fe6302b15de7be89bf063e5423cc4'),
  ('202611180060', '202611180060_proposte_presenze.sql', 1016, '2eb0520d1b4b89e652d06abcb4141cdb'),
  ('202611180061', '202611180061_consuntivo_cantieri.sql', 1057, '2851769c6179bbfaf46ebee684fa937a'),
  ('202611180062', '202611180062_backup_ripristino.sql', 1058, '56e60988f8018400476f3d868b73889a'),
  ('202611180063', '202611180063_cronologia_modifiche.sql', 1095, '16fa9a309789fab4f481e5b366c07e0a'),
  ('202611180064', '202611180064_attrezzature_multiple_programma.sql', 1096, 'ebdf06912dfabf286b4b289bd1493378'),
  ('202611180065', '202611180065_sovrapposizioni_calendario_programma.sql', 1106, 'ab0296e8ba539c99bf1edad4618a886e'),
  ('202611180066', '202611180066_priorita_interventi_presenze.sql', 1106, '12fb5e434c0b07a3d4a058811e537486'),
  ('202611180067', '202611180067_ripristino_risorse_interventi.sql', 1106, '67ed79d9d23de678832db667e6931d28'),
  ('202611180068', '202611180068_blocchi_disponibilita_operativa.sql', 1110, 'e522119400987d050539632b64bb6219'),
  ('202611180069', '202611180069_occupazioni_e_assenze_parziali.sql', 1133, 'ed1cc4d235e1726c86cd21f0dc705798'),
  ('202611180070', '202611180070_presenze_fasce_effettive.sql', 1133, '4a4e05b973447dbe65f342c46c518c41'),
  ('202611180071', '202611180071_dettaglio_fasce_presenze.sql', 1134, '51b593540a23c670e50688677b23928f'),
  ('202611180072', '202611180072_recapiti_azienda.sql', 1145, '98a1ac2a10220aa7d8f58afd9422e195'),
  ('202611180073', '202611180073_segnalazioni.sql', 1168, '9f90cc772a6344e91a5df1233e8ba8a2'),
  ('202611180074', '202611180074_email_segnalazioni.sql', 1176, 'ccb364bfa49403b67505d80dc3428333'),
  ('202611180075', '202611180075_contabilita_archivio_backup.sql', 1177, '820a92b7da6daf56d20b4ee72e411398'),
  ('202611180076', '202611180076_disponibilita_scorte_e_veicoli.sql', 1185, '2ed52bf95d37c07dccb91b9d799b9e4c'),
  ('202611180077', '202611180077_rettifica_presenze_storiche.sql', 1190, '68ad6bea08e0680299924346a9f784d1'),
  ('202611180078', '202611180078_accessi_documenti_prezzari.sql', 1198, 'f2d9301585972543df7b2c99fe642d43'),
  ('202611180079', '202611180079_privacy_segnalazioni.sql', 1203, 'c9f656fc39a9399e577834526e331a79'),
  ('202611180080', '202611180080_ripristino_disponibilita_interventi.sql', 1203, '43c3a9eb20fb36df8e8276a292334bf0'),
  ('202611180081', '202611180081_stato_promemoria_agenda.sql', 1212, '723fdec24f8ae24f132b1f0e0f30630f'),
  ('202611180082', '202611180082_paginazione_verifica_presenze.sql', 1213, '39031c8a373835c8e7a8139f7e22b656'),
  ('202611180083', '202611180083_notifiche_noleggi_ponteggi.sql', 1214, '0a0c0439a5217ea70e0f491cd9dedb09'),
  ('202611180084', '202611180084_offline_ruoli_operativi.sql', 1214, '996f63dc19e5d7848b890cf32e31fdd8'),
  ('202611180085', '202611180085_password_profili_demo.sql', 1217, 'b9b4e9efb879c63b90b13ed7ac917aed'),
  ('202611180086', '202611180086_recupero_password_membri.sql', 1218, 'd381b54079c93e5baf1e834a24f8c0b5'),
  ('202611180087', '202611180087_registro_documenti.sql', 1316, '200b94e3ad81d7f1287a2cbb0a337259'),
  ('202611180088', '202611180088_ricerca_documenti.sql', 1327, '4da56096d476538ee71a7c3fb6be6606'),
  ('202611180089', '202611180089_indicizzazione_documenti.sql', 1373, '1c990d9c011e243f932d58ab9bd81bc5'),
  ('202611180090', '202611180090_formati_originali_documentali.sql', 1376, '03001885c1d59bd9e1d0554e38b232e5'),
  ('202611180091', '202611180091_ripristino_indice_documenti.sql', 1377, '2496e290fbb01abb0f5ce014b2992a1f')
),
impronta as (select count(*)::integer as controlli,
  md5(string_agg(tipo || chr(31) || oggetto || chr(31) || firma, chr(30)
    order by tipo collate "C", oggetto collate "C")) as firma from attuale),
rilevata as (
  select v.migrazione from versioni v join impronta i using (controlli, firma)
)
select case when v.migrazione = '202611180091' then 'OK' else 'SCHEMA_DA_VERIFICARE' end as esito,
  v.migrazione as migrazione_rilevata, '202611180091' as migrazione_attesa, i.controlli as controlli
from impronta i left join rilevata v on true;
