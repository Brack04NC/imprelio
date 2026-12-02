import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { Shell } from '@/components/shell';
import { pageSession } from '@/lib/backend';
import styles from './page.module.css';

export const metadata: Metadata = { title: 'Cronologia delle modifiche' };

const categories = { assignments: 'Assegnazioni', pricing: 'Listino prezzi', documents: 'Documenti', directory: 'Anagrafiche' } as const;
const actions = { insert: 'Creato', update: 'Modificato', delete: 'Rimosso', trash: 'Spostato nel cestino', restore: 'Ripristinato' } as const;
const entities: Record<string, string> = {
  site_staff_assignments: 'Assegnazione personale', crew_memberships: 'Composizione squadra', programme_equipment_assignments: 'Attrezzatura in programma',
  vehicle_assignments: 'Assegnazione veicolo', interventions: 'Intervento', estimate_rates: 'Prezzo di listino', estimate_quotes: 'Preventivo',
  estimate_pdf_files: 'PDF del computo', estimate_pdf: 'PDF del computo', document_imports: 'Documento importato', document_import: 'Documento importato',
  clients: 'Cliente', client: 'Cliente', sites: 'Cantiere', site: 'Cantiere', operation: 'Scheda', worker: 'Operaio', employee: 'Dipendente',
  crew: 'Squadra', article: 'Articolo', invoice: 'Fattura', order: 'Ordine', ddt: 'DDT', estimate: 'Computo',
};
const fields: Record<string, string> = {
  site_id: 'Cantiere', assignee_id: 'Assegnatario', person_id: 'Persona', crew_id: 'Squadra', article_id: 'Articolo', vehicle_id: 'Veicolo',
  periods: 'Periodi', work_date: 'Giorno', start_date: 'Data di inizio', end_date: 'Data di fine', start_time: 'Ora di inizio',
  end_time: 'Ora di fine', time_slots: 'Fasce orarie', quantity: 'Quantità', kind: 'Tipo', zone: 'Zona', due_date: 'Scadenza',
  time: 'Ora di inizio', status: 'Stato', assignee_ids: 'Persone e squadre', label: 'Nome', code: 'Codice', phrase: 'Descrizione di ricerca',
  unit: 'Unità', months: 'Mesi', price: 'Prezzo', title: 'Titolo', source_name: 'File di origine', file_name: 'Nome file', size_bytes: 'Byte',
  mime_type: 'Tipo di file', uploaded_at: 'Caricato il', name: 'Nome', contact_name: 'Referente', email: 'Email', phone: 'Telefono',
  address: 'Indirizzo', city: 'Comune', manager: 'Responsabile', client_id: 'Cliente', region_code: 'Regione', role: 'Mansione',
  qualification: 'Qualifica', team_type: 'Tipo di squadra', company: 'Azienda', specialty: 'Specialità', contact: 'Referente',
  headcount: 'Operatori', category: 'Categoria', stock_min: 'Scorta minima', party: 'Controparte', location: 'Posizione', plate: 'Targa',
  serial_number: 'Matricola', vehicle_category: 'Categoria veicolo', supplier: 'Fornitore', expected_date: 'Consegna prevista',
  recipient: 'Destinatario', direction: 'Direzione', paid_date: 'Data pagamento', vat: 'IVA', destination: 'Luogo di consegna',
  sender: 'Mittente', carrier: 'Trasportatore', packages: 'Numero colli', revision: 'Revisione', amounts: 'Quantità e prezzi delle righe',
  record_date: 'Data', archived: 'Archiviato', trashed: 'Nel cestino',
};
const dateTime = new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Rome' });
const pageSize = 25;

type Event = {
  id: string; occurred_at: string; actor_label: string | null; actor_id: string | null;
  category: keyof typeof categories; entity: string; record_id: string; record_label: string; action: keyof typeof actions;
};

function display(value: unknown) {
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Sì' : 'No';
  if (typeof value === 'object') return JSON.stringify(value, (key, entry) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return entry;
    return Object.fromEntries(Object.entries(entry).map(([field, storedValue]) => [fields[field] ?? field, storedValue]));
  }, 2);
  return String(value);
}

export default async function ChangeHistory({ searchParams }: {
  searchParams: Promise<{ azienda?: string | string[]; categoria?: string; pagina?: string; evento?: string }>;
}) {
  const query = await searchParams;
  const { identity, db, signedIn } = await pageSession(query.azienda);
  if (!identity) redirect(signedIn ? '/login?errore=accesso' : '/login');
  if (identity.org.role !== 'admin' || !db) notFound();
  const org = identity.org.id;
  const category = query.categoria && Object.hasOwn(categories, query.categoria) ? query.categoria as keyof typeof categories : '';
  const page = query.pagina && /^\d{1,6}$/.test(query.pagina) ? Math.max(1, Number(query.pagina)) : 1;
  const event = z.uuid().safeParse(query.evento);
  const offset = (page - 1) * pageSize;
  function href(nextPage: number, eventId = '', section = category) {
    const params = new URLSearchParams({ azienda: org });
    if (section) params.set('categoria', section);
    if (nextPage > 1) params.set('pagina', String(nextPage));
    if (eventId) params.set('evento', eventId);
    return '/accessi/cronologia?' + params + (eventId ? '#dettaglio' : '');
  }

  const list = db.from('workspace_change_events').select('id,occurred_at,actor_id,actor_label,category,entity,record_id,record_label,action')
    .eq('organization_id', org).order('occurred_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + pageSize);
  if (category) list.eq('category', category);
  const [results, detail] = await Promise.all([list, event.success
    ? db.from('workspace_change_events').select('id,record_label,record_id,entity,before_values,after_values')
      .eq('organization_id', org).eq('id', event.data).maybeSingle()
    : Promise.resolve({ data: null, error: null })]);
  const unavailable = [results.error?.code, detail.error?.code].some(code => code === '42P01' || code === 'PGRST205');
  const rows = (results.data ?? []).slice(0, pageSize) as Event[];
  const delta = detail.data;
  const changed = delta ? [...new Set([...Object.keys(delta.before_values), ...Object.keys(delta.after_values)])] : [];

  return <Shell identity={identity} section="accessi">
    <Link href={`/accessi?azienda=${org}`} className="button text-button back-link">Torna a Gestione accessi</Link>
    <header className="page-header"><div><h1>Cronologia delle modifiche</h1><p>Consulta chi ha modificato una scheda e confronta i valori registrati.</p></div></header>
    <nav className={styles.filters} aria-label="Filtra per categoria">
      {(['', ...Object.keys(categories)] as (keyof typeof categories | '')[]).map(section =>
        <Link key={section} className={`button ${category === section ? 'primary' : 'secondary'}`} aria-current={category === section ? 'page' : undefined}
          href={href(1, '', section)} prefetch={false}>{section ? categories[section] : 'Tutte'}</Link>)}
    </nav>
    {unavailable ? <p className="panel empty">Attiva la cronologia con la migrazione Supabase 063.</p>
      : results.error || detail.error ? <p className="panel empty" role="alert">La cronologia è temporaneamente indisponibile.</p>
      : <section className="panel" aria-label="Modifiche registrate">
        {rows.length ? <ul className={styles.events}>{rows.map(row => <li key={row.id}>
          <div className={styles.record}><strong>{row.record_label || entities[row.entity] || 'Scheda'} · {actions[row.action]}</strong>
            <small>{row.record_label ? `${entities[row.entity] ?? categories[row.category]} · ` : ''}
              {row.actor_label || (row.actor_id ? 'Utente' : 'Sistema')} · <time dateTime={row.occurred_at}>{dateTime.format(new Date(row.occurred_at))}</time></small></div>
          <Link className="button secondary" href={href(page, row.id)} prefetch={false} aria-current={row.id === delta?.id ? 'true' : undefined}>Dettagli</Link>
        </li>)}</ul> : <p className="empty">Nessuna modifica in questa pagina.</p>}
        {(page > 1 || (results.data?.length ?? 0) > pageSize) && <nav className={styles.pages} aria-label="Pagine della cronologia">
          {page > 1 && <Link href={href(page - 1)} className="button secondary" prefetch={false}>Pagina precedente</Link>}
          {(results.data?.length ?? 0) > pageSize && <Link href={href(page + 1)} className="button secondary" prefetch={false}>Pagina successiva</Link>}
        </nav>}
      </section>}
    {delta && <section id="dettaglio" className={`panel ${styles.detail}`} aria-labelledby="change-detail">
      <header className="panel-header"><div><h2 id="change-detail">{delta.record_label || entities[delta.entity] || 'Dettagli modifica'}</h2><p>{delta.record_id}</p></div>
        <Link href={href(page)} className="button secondary" prefetch={false}>Chiudi dettagli</Link></header>
      <dl className={styles.changes}>{changed.map(key => <div key={key}>
        <dt>{fields[key] ?? key}</dt><dd><span>Prima</span><code>{display(delta.before_values[key])}</code></dd>
        <dd><span>Dopo</span><code>{display(delta.after_values[key])}</code></dd>
      </div>)}</dl>
    </section>}
  </Shell>;
}
