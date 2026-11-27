import { readFile, writeFile } from 'node:fs/promises';
import { openReferenceSchema, referenceMigrations } from './schema-di-riferimento.mjs';

const file = new URL('../supabase/verifica-schema.sql', import.meta.url);
const upgradeFile = new URL('../supabase/aggiorna-schema.sql', import.meta.url);
const migrations = new URL('../supabase/migrations/', import.meta.url);
const oldest = '202611180011';
const region = /(-- INIZIO FIRME GENERATE\n)[\s\S]*?(\n-- FINE FIRME GENERATE)/;
const report = '-- INIZIO RAPPORTO';
const template = await readFile(file, 'utf8');
const sqlLiteral = value => "'" + value.replaceAll("'", "''") + "'";
const signatures = rows => rows.map(row => '  (' + [row.tipo, row.oggetto, row.firma].map(sqlLiteral).join(', ') + ')').join(',\n');
const catalogQuery = rows => {
  const input = template.replace(region, (_, start, end) => start + signatures(rows) + end);
  return input.slice(input.indexOf('\nwith\n') + 1, input.indexOf(report));
};
const migrationId = name => name.split('_', 1)[0];
const supported = (await referenceMigrations()).filter(name => migrationId(name) >= oldest);
const target = migrationId(supported.at(-1));
const fingerprint = `select count(*)::integer as controlli,
  md5(string_agg(tipo || chr(31) || oggetto || chr(31) || firma, chr(30)
    order by tipo collate "C", oggetto collate "C")) as firma from attuale`;

function classify(catalog, stages, marker = '') {
  return `${catalog}${marker},
versioni(migrazione, file_sql, controlli, firma) as (values
${stages.map(({ name, controlli, firma }) => `  (${sqlLiteral(migrationId(name))}, ${sqlLiteral(name)}, ${controlli}, ${sqlLiteral(firma)})`).join(',\n')}
),
impronta as (${fingerprint}),
rilevata as (
  select v.migrazione from versioni v join impronta i using (controlli, firma)
)
`;
}

function verification(catalog, stages) {
  const header = template.slice(0, template.indexOf('\nwith\n') + 1);
  return `${header}${classify(catalog, stages, report + '\n')},
differenze as (
  select coalesce(r.tipo, a.tipo) as tipo, coalesce(r.oggetto, a.oggetto) as oggetto,
    case when a.oggetto is null then 'mancante'
      when r.oggetto is null then 'non previsto'
      else 'differente' end as stato
  from riferimento r full join attuale a using (tipo, oggetto)
  where r.firma is distinct from a.firma
)
select
  case when v.migrazione = '${target}' then 'OK'
    when v.migrazione is not null then 'AGGIORNAMENTO_DISPONIBILE'
    else 'SCHEMA_DA_VERIFICARE' end as esito,
  v.migrazione as migrazione_rilevata,
  '${target}' as migrazione_attesa,
  (select count(*) from riferimento) as controlli,
  i.controlli as controlli_rilevati,
  case when v.migrazione is not null then coalesce((select jsonb_agg(file_sql order by migrazione)
    from versioni where migrazione > v.migrazione), '[]'::jsonb) end as migrazioni_da_applicare,
  case when v.migrazione is not null then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(d) order by d.tipo, d.oggetto)
    from differenze d), '[]'::jsonb) end as differenze
from impronta i left join rilevata v on true;
`;
}

async function upgrade(catalog, stages) {
  const sql = `${classify(catalog, stages)}select v.migrazione, i.controlli from impronta i left join rilevata v on true`;
  const steps = [];
  for (const { name } of stages.slice(1)) {
    const version = migrationId(name);
    const body = await readFile(new URL(name, migrations), 'utf8');
    const quote = `$imprelio_m${version}$`;
    if (body.includes(quote) || body.includes('$imprelio_aggiornamento$')
      || /^\s*(?:commit\b|rollback\b|start\s+transaction\b|begin(?:\s*;|\s+(?:transaction|work)\b))/im.test(body)) {
      throw new Error(`La migrazione ${name} va integrata manualmente nel pacchetto atomico.`);
    }
    steps.push(`  if partenza < '${version}' then
    raise notice 'Applico %', ${sqlLiteral(name)};
    execute ${quote}
${body.trimEnd()}
${quote};
  end if;`);
  }
  return `-- Imprelio · Aggiornamento unico fino alla migrazione ${target}.
-- File generato da scripts/rigenera-verifica-schema.mjs. Esegui tutto nel SQL Editor di Supabase.
-- Riconosce gli schemi da ${oldest} a ${target}. Verifica lo stato prima delle modifiche.
-- Applica solo le migrazioni successive in una sola transazione. Un errore annulla l’intero blocco.
-- Contiene le sole migrazioni dello schema. Bootstrap e dati iniziali si gestiscono a parte.

do $imprelio_aggiornamento$
declare
  partenza text;
  arrivo text;
  controlli integer;
  percorso text := current_setting('search_path');
  rileva constant text := $imprelio_firme$
${sql}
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
  if partenza = '${target}' then
    raise notice 'Schema Imprelio già aggiornato a %.', partenza;
    perform pg_catalog.set_config('search_path', percorso, true);
    return;
  end if;

  perform pg_catalog.set_config('search_path', 'public, extensions', true);
${steps.join('\n\n')}

  execute rileva into arrivo, controlli;
  if arrivo is distinct from '${target}' then
    raise exception 'La verifica finale non corrisponde allo schema ${target}. Aggiornamento annullato.';
  end if;
  perform pg_catalog.set_config('search_path', percorso, true);
  raise notice 'Schema Imprelio aggiornato da % a % (% controlli).', partenza, arrivo, controlli;
end;
$imprelio_aggiornamento$;

${sql.replace('select v.migrazione, i.controlli from impronta i left join rilevata v on true',
  `select case when v.migrazione = '${target}' then 'OK' else 'SCHEMA_DA_VERIFICARE' end as esito,
  v.migrazione as migrazione_rilevata, '${target}' as migrazione_attesa, i.controlli as controlli
from impronta i left join rilevata v on true;`)}
`;
}

const db = await openReferenceSchema();
try {
  const { rows: tables } = await db.query(`
    select 'tabella' as tipo, n.nspname || '.' || c.relname as oggetto, '' as firma
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p') and n.nspname in ('public', 'imprelio_private')
    order by 2
  `);
  const tableCatalog = catalogQuery(tables);
  const { rows } = await db.query(tableCatalog + 'select * from attuale order by tipo, oggetto;');
  const stages = [];
  const reference = await openReferenceSchema(oldest);
  try {
    for (const [index, name] of supported.entries()) {
      if (index) await reference.exec(await readFile(new URL(name, migrations), 'utf8'));
      const { rows: [identity] } = await reference.query(tableCatalog + fingerprint);
      stages.push({ name, ...identity });
    }
  } finally { await reference.close(); }

  if (new Set(stages.map(stage => stage.firma)).size !== stages.length) throw new Error('Alcune migrazioni hanno la stessa firma. Verifica il rilevamento.');
  const output = verification(catalogQuery(rows), stages);
  const { rows: [validation] } = await db.query(output);
  if (validation.esito !== 'OK' || validation.migrazione_rilevata !== target || validation.differenze.length) {
    throw new Error('Firma di riferimento non verificabile. ' + JSON.stringify(validation.differenze));
  }
  const bundle = await upgrade(tableCatalog, stages);
  if (output !== template) await writeFile(file, output);
  await writeFile(upgradeFile, bundle);
  console.log(`Firme verificate: ${rows.length}. Versioni riconoscibili: ${stages.length}.`);
} finally { await db.close(); }
