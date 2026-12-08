import { deleteVault, listVaults, openVault } from './pwa-vault.js';

const sections = {
  dashboard: 'Dashboard', cantieri: 'Cantieri', programma: 'Programma', agenda: 'Agenda', notifiche: 'Notifiche', accessi: 'Gestione accessi',
  clienti: 'Clienti', magazzino: 'Magazzino', personale: 'Personale e squadre', presenze: 'Presenze',
  amministrazione: 'Documenti', 'archivio-documenti': 'Archivio documenti', 'computi-metrici': 'Computi metrici',
  'preventivi-computo': 'Preventivi da PDF', statistiche: 'Statistiche', bilanci: 'Bilanci e conti', cestino: 'Cestino',
  impostazioni: 'Impostazioni',
};
const workspacePages = {
  dashboard: '/', cantieri: '/cantieri', programma: '/programma', agenda: '/agenda', notifiche: '/notifiche', accessi: '/accessi',
  clienti: '/clienti', impostazioni: '/impostazioni',
};
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const validId = new RegExp(`^${uuid}$`, 'i');
const crewDetail = new RegExp(`^/gestione/squadre/${uuid}/componenti$`, 'i');
const workspaceDetail = new RegExp(`^/(?:accessi/aziende|cantieri/${uuid}|gestione/(?:veicoli/${uuid}|operai/${uuid}/scadenze|presenze/resoconto|assegnazioni-veicoli))$`, 'i');
const onlineOnlyPages = {
  '/gestione/consuntivo-cantieri': 'il Consuntivo cantieri',
  '/accessi/cronologia': 'la Cronologia modifiche',
};

const fieldLabels = {
  site_id: 'Cantiere', client_id: 'Cliente', person_id: 'Persona', worker_id: 'Operaio', operator_id: 'Operatore',
  assignee_id: 'Assegnatario', vehicle_id: 'Veicolo', account_id: 'Conto', quote_id: 'Preventivo', article_id: 'Articolo',
  status: 'Stato', state: 'Stato', kind: 'Tipo', category: 'Categoria', priority: 'Priorità', created_at: 'Creazione',
  updated_at: 'Ultimo aggiornamento', uploaded_at: 'Caricamento', due_date: 'Scadenza', date: 'Data', due_on: 'Scadenza',
  completed_on: 'Data di completamento', record_date: 'Data', record_type: 'Tipo di scheda', work_date: 'Giorno',
  start_date: 'Dal', end_date: 'Al', start: 'Inizio', end: 'Fine', start_time: 'Ora inizio', end_time: 'Ora fine',
  time: 'Orario', workplace: 'Luogo di lavoro', city: 'Comune', address: 'Indirizzo', number: 'Numero', region_code: 'Regione',
  name: 'Nome', legal_name: 'Ragione sociale', description: 'Descrizione', contact_name: 'Referente', email: 'Email',
  field: 'Campo', fields: 'Dati della scheda', lines: 'Righe', periods: 'Periodi', notes: 'Note', detail: 'Dettagli',
  website: 'Sito web', additional_phones: 'Altri numeri di telefono', operational_address: 'Sede operativa',
  legal_representative: 'Legale rappresentante', rea_number: 'Numero REA',
  phone: 'Telefono', manager: 'Responsabile', zone: 'Zona', location: 'Posizione', code: 'Codice',
  title: 'Titolo', source_name: 'Nome di origine', file_name: 'Nome del file', size_bytes: 'Dimensione originale',
  plate: 'Targa', serial_number: 'Matricola', qualification: 'Qualifica', direction: 'Direzione',
  amount_cents: 'Importo', opening_cents: 'Saldo iniziale', opening_date: 'Data di apertura', voided: 'Annullato',
  archived: 'Archiviato', active: 'Attivo', role: 'Ruolo', reference: 'Riferimento', line_number: 'Riga',
  extraction: 'Dati estratti', document_extraction: 'Dati estratti', document_number: 'Numero documento',
  quantity: 'Quantità', unit: 'Unità di misura', price: 'Prezzo', unit_price: 'Prezzo unitario', total: 'Totale',
  vat_number: 'Partita IVA', tax_code: 'Codice fiscale', insurance_due_on: 'Scadenza assicurazione',
  road_tax_due_on: 'Scadenza bollo', revision_due_on: 'Scadenza revisione', service_due_on: 'Scadenza tagliando',
  maintenance_start: 'Inizio manutenzione', maintenance_end: 'Fine manutenzione', monthly: 'Andamento mensile',
  revenue: 'Ricavi', cost: 'Costi', balance: 'Saldo', duration_minutes: 'Durata in minuti',
  net: 'Imponibile', gross: 'Totale lordo', vat: 'IVA', company: 'Azienda', profile_alias: 'Alias',
  jobs: 'Interventi in agenda', sites: 'Cantieri', clients: 'Clienti', employees: 'Dipendenti', crews: 'Squadre',
  estimates: 'Computi', activeSites: 'Cantieri attivi', lowStock: 'Articoli sotto scorta', activityTrend: 'Andamento delle attività',
  revenue_cents: 'Ricavi', cost_cents: 'Costi', balance_cents: 'Saldo', collected_cents: 'Incassi', paid_cents: 'Pagamenti',
  price_cents: 'Prezzo unitario', from: 'Dal', to: 'Al', stock_available: 'Disponibilità', stock_min: 'Scorta minima',
  stock_below_min: 'Sotto scorta', sidebar_name: 'Nome del menu laterale', absences: 'Assenze',
  programme_staff: 'Persone e squadre', programme_equipment: 'Attrezzature', programme_vehicles: 'Veicoli',
};

const enumLabels = {
  admin: 'Amministratore', coordinator: 'Coordinatore', work: 'Presenza', vacation: 'Ferie', leave: 'Permesso',
  sick: 'Malattia', rest: 'Riposo', other: 'Altro', site: 'Cantiere', warehouse: 'Magazzino', office: 'Ufficio',
  article: 'Articolo', movement: 'Movimento', vehicles: 'Veicoli', equipment: 'Attrezzature', materials: 'Materiali',
  employee: 'Dipendente', worker: 'Operaio', crew: 'Squadra', invoice: 'Fattura', order: 'Ordine', ddt: 'DDT', estimate: 'Computo',
  installation: 'Montaggio', dismantling: 'Smontaggio', inspection: 'Sopralluogo', modification: 'Modifica',
  mounting: 'Montaggio', dismantle: 'Smontaggio', maintenance: 'Manutenzione', urgent: 'Urgente', soon: 'In scadenza',
  info: 'Informativa', agenda: 'Agenda', deadlines: 'Scadenze', estimates: 'Computi e preventivi', workers: 'Operai', scaffolds: 'Noleggi ponteggi',
  draft: 'Bozza', planned: 'Pianificato', pending: 'In attesa', active: 'Attivo', inactive: 'Fuori uso',
  done: 'Completato', cancelled: 'Annullato', paused: 'Sospeso', closed: 'Chiuso', open: 'Aperto', paid: 'Saldato',
  review: 'Da verificare', approved: 'Approvato', sent: 'Inviato', confirmed: 'Confermato',
  incoming: 'In entrata', outgoing: 'In uscita', income: 'Entrata', expense: 'Uscita',
  internal: 'Interna', external: 'Esterna', available: 'Disponibile', assigned: 'Assegnato', out_of_service: 'Fuori uso',
};

const relations = {
  site_id: ['sites'], client_id: ['clients'], person_id: ['people'], worker_id: ['people'], operator_id: ['people'],
  assignee_id: ['people'], vehicle_id: ['articles'], article_id: ['articles'], account_id: ['financial_accounts'],
  quote_id: ['estimate_quotes'], catalog_id: ['regional_catalogs'],
};
const relatedViews = {
  sites: [
    ['interventions', 'site_id', 'Interventi del cantiere'], ['site_staff_assignments', 'site_id', 'Personale assegnato'],
    ['vehicle_assignments', 'site_id', 'Veicoli assegnati'], ['attendance_entries', 'site_id', 'Presenze del cantiere'],
    ['business_documents', 'site_id', 'Documenti del cantiere'], ['estimates', 'site_id', 'Computi del cantiere'],
  ],
  clients: [['sites', 'client_id', 'Cantieri del cliente']],
  people: [
    ['attendance_entries', 'person_id', 'Presenze della persona'], ['worker_deadlines', 'worker_id', 'Scadenze della persona'],
    ['site_staff_assignments', 'assignee_id', 'Assegnazioni ai cantieri'], ['vehicle_assignments', 'assignee_id', 'Veicoli assegnati'],
  ],
  articles: [['vehicle_assignments', 'vehicle_id', 'Assegnazioni del veicolo'], ['vehicle_log_entries', 'vehicle_id', 'Storico del veicolo']],
  financial_accounts: [['financial_entries', 'account_id', 'Movimenti del conto']],
  regional_catalogs: [['regional_catalog_entries', 'catalog_id', 'Voci del prezzario']],
};
const reservedFields = new Set(['id', 'organization_id', 'file', 'title', 'href', 'actionLabel']);
const dateKey = /(?:^date$|_date$|_on$|^start$|^end$|^from$|^to$)/;
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const monthOnly = /^\d{4}-(0[1-9]|1[0-2])$/;
const enumFields = new Set(['kind', 'status', 'state', 'category', 'priority', 'workplace', 'role', 'direction', 'team_type']);
const dateFormat = new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeZone: 'Europe/Rome' });
const dateTime = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });
const dateFull = new Intl.DateTimeFormat('it-IT', { dateStyle: 'full', timeZone: 'Europe/Rome' });
const numberFormat = new Intl.NumberFormat('it-IT');
const money = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
const weekdays = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
const pageSize = 30;
const byId = id => document.getElementById(id);
const entryLocation = new URL(location.href);
const embedded = window.parent !== window && new URLSearchParams(location.hash.slice(1)).get('incorporato') === '1';
const requestedOrg = entryLocation.searchParams.get('azienda')?.toLowerCase();
const dateNow = () => new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Rome' }).format(new Date());
const today = dateNow();
const onlineNotice = 'Offline · sola consultazione';

let available = [];
let unlocked = null;
let descriptors = [];
let rows = [];
let group = new Map();
const data = new Map();
let selected = null;
let viewSequence = 0;
let lockSequence = 0;
let page = 0;
let month = today.slice(0, 7);
let day = '';
let checkPromise;
let checkIdentity;
let verifyTimer;
let expiryTimer;
let onlineTarget = null;
let readyFiles = new Set();
let context = null;
let blocked = false;

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined && content !== null) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function prettify(key) {
  if (Object.hasOwn(fieldLabels, key)) return fieldLabels[key];
  const label = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function formatted(key, value) {
  if (typeof value === 'boolean') return value ? 'Sì' : 'No';
  if (typeof value === 'number') return key.endsWith('_cents') ? money.format(value / 100) :
    key === 'size_bytes' ? `${numberFormat.format(Math.ceil(value / 1024))} kB` : numberFormat.format(value);
  if (typeof value !== 'string') return '—';
  if (key.endsWith('_cents') && /^-?\d+$/.test(value)) {
    const cents = BigInt(value);
    const amount = cents < 0n ? -cents : cents;
    const whole = cents < 0n && amount < 100n ? -0 : cents / 100n;
    const fraction = (amount % 100n).toString().padStart(2, '0');
    return money.formatToParts(whole).map(part => part.type === 'fraction' ? fraction : part.value).join('');
  }
  const date = dateOnly.test(value) && dateKey.test(key) ? new Date(value + 'T12:00:00Z') :
    key.endsWith('_at') && /^\d{4}-\d{2}-\d{2}T/.test(value) ? new Date(value) : null;
  if (date && Number.isFinite(date.getTime())) return (key.endsWith('_at') ? dateTime : dateFormat).format(date);
  if (['time', 'start_time', 'end_time'].includes(key) && /^\d{2}:\d{2}/.test(value)) return value.slice(0, 5);
  return enumFields.has(key) && Object.hasOwn(enumLabels, value) ? enumLabels[value] : value;
}

function routeHash(section, dataset, record, relation) {
  const params = new URLSearchParams({ area: section });
  if (dataset) params.set('vista', dataset);
  if (record) params.set('scheda', record);
  if (relation) { params.set('campo', relation[0]); params.set('collegato', relation[1]); }
  return '#' + params;
}

function viewerSelection() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const section = hash.get('area');
  if (!Object.hasOwn(sections, section)) return null;
  const field = hash.get('campo');
  const relatedId = hash.get('collegato');
  const relation = field && Object.hasOwn(relations, field) && relatedId ? [field, relatedId] : null;
  return { section, key: hash.get('vista'), record: hash.get('scheda'), relation };
}

function routeSelection() {
  const selection = viewerSelection();
  if (selection) return selection;
  const original = originalLocation();
  const path = original.pathname.split('/').filter(Boolean);
  if (path[0] === 'cantieri') return { section: 'cantieri', key: 'sites', record: path[1] };
  if (path[0] === 'clienti') return { section: 'clienti', key: 'clients', record: original.searchParams.get('cliente') };
  if (path[0] === 'agenda') return { section: 'agenda', key: 'interventions', record: original.searchParams.get('intervento') };
  if (path[0] === 'accessi' && path[1] === 'aziende') return { section: 'accessi', key: 'platform_companies' };
  if (path[0] === 'gestione' && path[1] === 'veicoli') return { section: 'magazzino', key: 'articles', record: path[2] };
  if (path[0] === 'gestione' && path[1] === 'squadre') return { section: 'personale', key: 'people', record: path[2] };
  if (path[0] === 'gestione' && path[1] === 'assegnazioni-veicoli') return { section: 'magazzino', key: 'vehicle_assignments' };
  if (path[0] === 'gestione' && path[1] === 'operai') return { section: 'personale', key: 'worker_deadlines', relation: ['worker_id', path[2]] };
  if (path[0] === 'gestione' && path[1] === 'presenze' && path[2] === 'resoconto') return { section: 'statistiche', key: 'attendance_statistics' };
  if (path[0] === 'gestione') return { section: path[1] };
  return { section: path[0] || 'dashboard' };
}

function originalLocation() {
  return embedded && context?.path ? new URL(context.path, location.origin) : entryLocation;
}

function sectionPath(section) {
  return Object.hasOwn(workspacePages, section) ? workspacePages[section] : `/gestione/${section}`;
}

function onlineOnlyLabel(path) {
  return crewDetail.test(path) ? 'i Componenti della squadra' :
    Object.hasOwn(onlineOnlyPages, path) ? onlineOnlyPages[path] : null;
}

function updateOnlineNotice() {
  const path = originalLocation().pathname;
  const manualSelection = viewerSelection();
  const missingProgramme = !manualSelection && path === '/programma' && unlocked && !group.has('programma');
  const label = manualSelection ? null : onlineOnlyLabel(path);
  const notice = byId('requires-online');
  notice.hidden = !label && !missingProgramme;
  notice.textContent = missingProgramme ? 'Il Programma non è disponibile in questa copia. Riconnettiti per aggiornarla.'
    : label ? `Per aprire ${label}, riconnettiti a Imprelio.` : '';
}

function connection(text) {
  if (byId('connection').textContent !== text) byId('connection').textContent = text;
}

function notifyParent(type, fields = {}) {
  if (embedded) window.parent.postMessage({ type, ...fields }, location.origin);
}

function vaultChoice() {
  return available.find(item => item.id === byId('vault').value) || available[0];
}

function permittedVault(metadata) {
  return !metadata.blocked && (!requestedOrg || metadata.orgId === requestedOrg) && (!context?.orgId || metadata.orgId === context.orgId) &&
    (!context?.accountId || metadata.accountId === context.accountId);
}

async function readChoices() {
  const before = byId('vault').value;
  const listing = await listVaults();
  available = listing.filter(permittedVault).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  byId('vault').replaceChildren(...available.map(item => {
    const suffix = item.accountLabel ? ` · ${item.accountLabel}` : '';
    const option = element('option', item.orgName + suffix);
    option.value = item.id;
    return option;
  }));
  if (available.some(item => item.id === before)) byId('vault').value = before;
  byId('unlock').hidden = !available.length || blocked;
  if (!blocked) describeChoice();
}

function describeChoice() {
  const choice = vaultChoice();
  clearError();
  if (!choice || blocked) {
    if (!blocked) byId('lock-help').textContent = 'Per consultare i dati offline, collega il dispositivo e prepara la copia in Impostazioni.';
    return;
  }
  const expired = Date.parse(choice.expiresAt) <= Date.now();
  byId('unlock').hidden = expired;
  byId('lock-help').textContent = expired
    ? 'La copia offline è scaduta. Ricollega il dispositivo e verifica l’accesso per aggiornarla.'
    : 'Inserisci la passphrase scelta su questo dispositivo per consultare la copia aziendale.';
  // Keep the company selector available when another prepared copy can be opened.
  if (expired && available.length > 1) byId('unlock').hidden = false;
  byId('secret').disabled = expired;
  byId('unlock').querySelector('button').disabled = expired;
}

function clearError() {
  byId('lock-error').hidden = true;
  byId('secret').removeAttribute('aria-invalid');
}

function showUnlockError(text) {
  const message = byId('lock-error');
  message.hidden = false;
  message.textContent = text;
  byId('secret').setAttribute('aria-invalid', 'true');
  byId('secret').focus();
}

function lock({ focus = false, notice = '', prohibit = false } = {}) {
  lockSequence++;
  viewSequence++;
  clearTimeout(expiryTimer);
  unlocked?.close();
  unlocked = null;
  selected = null;
  rows = [];
  descriptors = [];
  readyFiles.clear();
  data.clear();
  group.clear();
  for (const id of ['sections', 'datasets', 'records', 'calendar', 'kind']) byId(id).replaceChildren();
  for (const id of ['company', 'section-title', 'results', 'snapshot']) byId(id).textContent = '';
  for (const id of ['search', 'secret', 'day', 'month']) byId(id).value = '';
  for (const id of ['sections', 'workspace', 'snapshot', 'lock']) byId(id).hidden = true;
  byId('locked').hidden = false;
  blocked = prohibit;
  describeChoice();
  byId('unlock').hidden = prohibit || !available.length || (available.length === 1 && byId('secret').disabled);
  if (notice) byId('lock-help').textContent = notice;
  if (focus) (byId('unlock').hidden || byId('secret').disabled ? byId('contenuto') : byId('secret')).focus();
}

function validateExpiry() {
  if (!unlocked) return;
  clearTimeout(expiryTimer);
  const remaining = Date.parse(unlocked.metadata.expiresAt) - Date.now();
  if (!(remaining > 0)) {
    lock({ focus: true, notice: 'La copia offline è scaduta. Ricollega il dispositivo per verificare i permessi.' });
    return;
  }
  expiryTimer = setTimeout(validateExpiry, Math.min(remaining + 25, 2 ** 31 - 1));
}

async function unlock(event) {
  event.preventDefault();
  if (blocked) return;
  const metadata = vaultChoice();
  const secretField = byId('secret');
  let secret = secretField.value;
  secretField.value = '';
  if (!metadata || !secret || !(Date.parse(metadata.expiresAt) > Date.now())) return;
  const sequence = ++lockSequence;
  const submit = byId('unlock').querySelector('button');
  submit.disabled = true;
  submit.textContent = 'Sblocco…';
  clearError();
  try {
    // Probe first so a reachable server can enforce a revocation before a copy is opened.
    await verifyConnection();
    if (sequence !== lockSequence || blocked || vaultChoice()?.id !== metadata.id) return;
    const vault = await openVault(metadata.id, secret);
    secret = '';
    if (sequence !== lockSequence || blocked || !permittedVault(vault.metadata)) { vault.close(); return; }
    unlocked = vault;
    validateExpiry();
    if (!unlocked) return;
    descriptors = vault.metadata.datasets.filter(item => Object.hasOwn(sections, item.section));
    group = new Map(Object.keys(sections).map(section => [section, descriptors.filter(item => item.section === section)]).filter(([, entries]) => entries.length));
    byId('locked').hidden = true;
    for (const id of ['workspace', 'snapshot', 'lock']) byId(id).hidden = false;
    byId('company').textContent = vault.metadata.orgName;
    byId('snapshot').textContent = `Copia del ${dateTime.format(new Date(vault.metadata.updatedAt))} · disponibile fino al ${dateTime.format(new Date(vault.metadata.expiresAt))}`;
    renderSections();
    notifyParent('imprelio-offline-files');
    await renderSelection(true);
  } catch {
    if (sequence !== lockSequence) return;
    if (unlocked) lock();
    showUnlockError('Impossibile aprire la copia. Controlla la passphrase o aggiorna la copia quando torni online.');
  } finally {
    submit.disabled = byId('secret').disabled;
    submit.textContent = 'Sblocca consultazione';
  }
}

function renderSections() {
  const list = element('div', null, 'section-list');
  const label = element('label', 'Funzione');
  label.htmlFor = 'section-choice';
  const select = element('select');
  select.id = 'section-choice';
  for (const key of group.keys()) {
    const link = element('a', sections[key]);
    link.href = routeHash(key);
    link.dataset.section = key;
    list.append(link);
    const option = element('option', sections[key]);
    option.value = key;
    select.append(option);
  }
  select.addEventListener('change', () => { location.hash = routeHash(select.value); });
  byId('sections').replaceChildren(list, label, select);
  byId('sections').hidden = !group.size;
}

function datasetData(key) {
  const vault = unlocked;
  if (!vault || !descriptors.some(item => item.key === key)) return Promise.resolve([]);
  let pending = data.get(key);
  if (pending) data.delete(key);
  else {
    pending = vault.readAll(key).catch(error => {
      if (data.get(key) === pending) data.delete(key);
      throw error;
    });
  }
  data.set(key, pending);
  if (data.size > 8) data.delete(data.keys().next().value);
  return pending;
}

async function renderSelection(focus = false) {
  validateExpiry();
  if (!unlocked) return;
  updateOnlineNotice();
  const destination = routeSelection();
  const section = group.has(destination.section) ? destination.section : group.keys().next().value;
  byId('section-title').textContent = section === 'programma' ? 'Programma di oggi e domani' : sections[section] || 'Consultazione offline';
  if (focus) byId('section-title').focus({ preventScroll: true });
  if (!section) { byId('results').textContent = 'Nessuna scheda disponibile in questa copia.'; return; }
  const tabs = group.get(section);
  const dataset = tabs.find(({ key }) => key === destination.key) || tabs[0];
  byId('section-choice').value = section;
  for (const link of byId('sections').querySelectorAll('a')) {
    if (link.dataset.section === section) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  byId('datasets').replaceChildren(...(tabs.length > 1 ? tabs.map(item => {
    const link = element('a', item.label, 'button secondary');
    link.href = routeHash(section, item.key);
    if (item.key === dataset.key) link.setAttribute('aria-current', 'true');
    return link;
  }) : []));
  const changed = selected?.key !== dataset.key || selected.relation?.join() !== destination.relation?.join();
  const sequence = ++viewSequence;
  selected = { ...dataset, relation: destination.relation };
  rows = [];
  page = 0;
  if (changed || destination.record) {
    byId('search').value = '';
    byId('kind').value = '';
    const originalQuery = new URLSearchParams(originalLocation().search);
    const requestedDay = originalQuery.get('data') || originalQuery.get('giorno');
    const requestedMonth = originalQuery.get('mese') || requestedDay?.slice(0, 7);
    month = monthOnly.test(requestedMonth || '') ? requestedMonth : today.slice(0, 7);
    day = dateOnly.test(requestedDay || '') ? requestedDay : '';
  }
  byId('records').replaceChildren();
  for (const id of ['calendar', 'filters', 'pagination']) byId(id).hidden = true;
  byId('results').textContent = 'Apertura delle schede…';
  try {
    const records = await datasetData(dataset.key);
    if (sequence !== viewSequence) return;
    validateExpiry();
    if (!unlocked) return;
    rows = records;
    const filter = byId('kind');
    const kinds = new Set(records.map(classifier).filter(Boolean));
    const options = [...kinds].sort((a, b) => a.localeCompare(b, 'it')).map(value => {
      const option = element('option', value);
      option.value = value;
      return option;
    });
    filter.replaceChildren(element('option', 'Tutti'), ...options);
    filter.firstChild.value = '';
    byId('type-filter').hidden = kinds.size < 2;
    byId('filters').hidden = !records.length;
    const isCalendar = usesCalendar();
    byId('month-filter').hidden = byId('day-filter').hidden = !isCalendar;
    byId('month').value = month;
    byId('day').value = day;
    await renderRecords(destination.record);
  } catch {
    if (sequence === viewSequence) byId('results').textContent = 'Queste schede sono indisponibili. Aggiorna la copia quando torni online.';
  }
}

function usesCalendar() {
  return selected?.key === 'interventions' || selected?.key === 'attendance_entries';
}

function classifier(row) {
  if (row.archived) return 'Archiviato';
  const kind = row.fields?.category || row.priority || row.kind || row.status || row.category;
  return typeof kind === 'string' ? formatted('kind', kind) : '';
}

function textForSearch(object, indexes) {
  return Object.entries(object).flatMap(([key, value]) => {
    if (key === 'file' || key === 'href' || key === 'id' || value === null || value === undefined) return [];
    if (key.endsWith('_id')) {
      return (relations[key] || []).map(dataset => indexes?.get(dataset)?.get(value)).filter(Boolean);
    }
    if (typeof value === 'object') return textForSearch(value, indexes);
    return formatted(key, value);
  }).join(' ');
}

function normalizeSearch(value) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('it');
}

function recordDate(row) {
  return row.work_date || row.due_date || row.due_on || row.record_date || row.date || row.start_date || row.created_at?.slice(0, 10) || '';
}

async function relatedIndexes(entries) {
  const needed = Object.keys(relations).filter(key => entries.some(row => row[key] || row.fields?.[key])).flatMap(key => relations[key]);
  return new Map(await Promise.all([...new Set(needed)].map(async key => {
    let index = new Map();
    try { index = new Map((await datasetData(key)).map(row => [row.id, row.title])); } catch { /* keep view available */ }
    return [key, index];
  })));
}

function relatedValue(key, value, indexes) {
  for (const dataset of relations[key] || []) {
    const item = descriptors.find(entry => entry.key === dataset);
    const label = indexes.get(dataset)?.get(value);
    if (!item || !label) continue;
    const link = element('a', label);
    link.href = routeHash(item.section, item.key, value);
    return link;
  }
  return null;
}

function appendFields(container, entries, indexes, depth = 0) {
  const fields = element('dl', null, 'fields');
  const nested = [];
  for (const [key, value] of entries) {
    if (value === null || value === undefined || value === '' || (reservedFields.has(key) && (key !== 'title' || depth === 0))) continue;
    if (typeof value === 'object') {
      if (!Object.keys(value).length || depth > 5) continue;
      const details = element('details', null, 'nested');
      details.append(element('summary', `${prettify(key)}${Array.isArray(value) ? ` · ${numberFormat.format(value.length)}` : ''}`));
      if (Array.isArray(value)) {
        const list = element('ul', null, 'nested-list');
        for (const item of value) {
          if (item === null) continue;
          const li = element('li');
          if (typeof item === 'object') appendFields(li, Object.entries(item), indexes, depth + 1);
          else li.textContent = formatted(key, item);
          if (li.childNodes.length) list.append(li);
        }
        details.append(list);
      } else appendFields(details, Object.entries(value), indexes, depth + 1);
      nested.push(details);
      continue;
    }
    const relation = Object.hasOwn(relations, key) ? relatedValue(key, value, indexes) : null;
    if (!relation && key.endsWith('_id')) continue;
    const field = element('div', null, 'field');
    const dd = element('dd');
    if (relation) dd.append(relation);
    else dd.textContent = formatted(key, value);
    field.append(element('dt', prettify(key)), dd);
    fields.append(field);
  }
  if (fields.childNodes.length) container.append(fields);
  container.append(...nested);
}

function fileKey(file) {
  return file && ['intake', 'estimate-pdf'].includes(file.source) && typeof file.id === 'string' ? `${file.source}:${file.id}` : '';
}

function fileAction(file, id) {
  const content = element('div', null, 'file-action');
  const button = element('button', null, 'button secondary');
  button.type = 'button';
  button.dataset.fileKey = fileKey(file);
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('width', '16'); icon.setAttribute('height', '16'); icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true'); icon.setAttribute('class', 'file-icon');
  const path = document.createElementNS(icon.namespaceURI, 'path');
  path.setAttribute('d', 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8m-6-6 6 6m-6-6v6h6M8 13h8m-8 4h8');
  path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '2');
  icon.append(path);
  button.append(icon, document.createTextNode('Apri file'));
  button.setAttribute('aria-describedby', id);
  const hint = element('span', 'File disponibile con connessione');
  hint.id = id;
  button.disabled = !readyFiles.has(button.dataset.fileKey);
  hint.hidden = !button.disabled;
  button.addEventListener('click', () => {
    validateExpiry();
    if (unlocked && readyFiles.has(button.dataset.fileKey)) notifyParent('imprelio-open-offline-file', { source: file.source, id: file.id });
  });
  content.append(button, hint);
  return content;
}

function appendRelatedViews(body, row) {
  const links = [];
  for (const [key, field, label] of relatedViews[selected.key] || []) {
    const target = descriptors.find(item => item.key === key);
    if (!target) continue;
    if (selected.key === 'articles' && row.fields?.category !== 'vehicles') continue;
    const link = element('a', label, 'button secondary');
    link.href = routeHash(target.section, target.key, null, [field, row.id]);
    links.push(link);
  }
  if (!links.length) return;
  const group = element('div', null, 'related-views');
  group.append(...links);
  body.append(group);
}

function recordCard(row, indexes, index, open = false) {
  const details = element('details', null, 'record');
  const summary = element('summary');
  summary.append(element('strong', row.title || 'Scheda'));
  const meta = element('span', null, 'summary-meta');
  const kind = classifier(row);
  if (kind) meta.append(element('span', kind, `tag${row.priority === 'urgent' ? ' urgent' : row.priority === 'soon' ? ' soon' : ''}`));
  const attachment = fileKey(row.file);
  if (attachment) {
    const present = readyFiles.has(attachment);
    const availability = element('span', present ? 'File in memoria' : 'File online', 'tag');
    availability.dataset.fileStatus = attachment;
    availability.dataset.unavailable = String(!present);
    meta.append(availability);
  }
  const date = recordDate(row);
  if (date) meta.append(element('span', formatted('date', date)));
  summary.append(meta);
  details.append(summary);
  const body = element('div', null, 'record-body');
  function expand() {
    if (body.childNodes.length) return;
    validateExpiry();
    if (!unlocked) return;
    if (row.detail) body.append(element('p', row.detail));
    appendFields(body, Object.entries(row).filter(([key]) => key !== 'detail' && !key.startsWith('programme_')), indexes);
    for (const key of ['programme_staff', 'programme_equipment', 'programme_vehicles']) {
      if (!row[key]?.length) continue;
      const list = element('ul', null, 'nested-list');
      list.append(...row[key].map(item => element('li', item)));
      body.append(element('h3', fieldLabels[key]), list);
    }
    appendRelatedViews(body, row);
    if (fileKey(row.file)) body.append(fileAction(row.file, `file-help-${index}`));
    if (selected.key === 'estimate_quotes' && descriptors.some(entry => entry.key === 'estimate_quote_lines')) {
      const lines = element('details', null, 'nested');
      const list = element('div');
      lines.append(element('summary', 'Voci del preventivo'), list);
      lines.addEventListener('toggle', async () => {
        if (!lines.open || list.childNodes.length || !unlocked) return;
        const vault = unlocked;
        list.textContent = 'Caricamento delle voci…';
        try {
          const items = (await datasetData('estimate_quote_lines')).filter(item => item.quote_id === row.id);
          if (unlocked !== vault) return;
          list.replaceChildren();
          if (!items.length) list.textContent = 'Nessuna voce disponibile.';
          for (const item of items) appendFields(list, Object.entries(item).filter(([key]) => key !== 'quote_id'), indexes);
        } catch { list.textContent = 'Voci indisponibili in questa copia.'; }
      });
      body.append(lines);
    }
    if (!body.childNodes.length) body.textContent = 'Nessun altro dettaglio disponibile.';
  }
  details.append(body);
  details.addEventListener('toggle', () => { if (details.open) expand(); });
  if (open) { details.open = true; expand(); }
  return details;
}

function renderCalendar(records) {
  const node = byId('calendar');
  node.replaceChildren();
  node.hidden = false;
  const start = new Date(month + '-01T12:00:00Z');
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const counts = new Map();
  for (const row of records) {
    const date = recordDate(row);
    counts.set(date, (counts.get(date) || 0) + 1);
  }
  weekdays.forEach(name => node.append(element('span', name, 'calendar-heading')));
  for (let cell = 0; cell < (start.getUTCDay() + 6) % 7; cell++) node.append(element('span'));
  for (let n = 1; n <= end.getUTCDate(); n++) {
    const iso = month + '-' + String(n).padStart(2, '0');
    const count = counts.get(iso) || 0;
    const button = element('button', n, 'button secondary' + (iso === dateNow() ? ' today' : ''));
    button.type = 'button';
    button.setAttribute('aria-label', `${dateFull.format(new Date(iso + 'T12:00:00Z'))}, ${count} ${count === 1 ? 'registrazione' : 'registrazioni'}`);
    button.setAttribute('aria-pressed', String(day === iso));
    button.dataset.day = iso;
    if (count) button.append(element('span', count, 'tag'));
    button.addEventListener('click', () => {
      day = day === iso ? '' : iso;
      byId('day').value = day;
      page = 0;
      void renderRecords();
      node.querySelector(`[data-day="${iso}"]`)?.focus({ preventScroll: true });
    });
    node.append(button);
  }
}

function groupAttendance(matches) {
  const people = new Map();
  for (const row of matches) {
    const key = [recordDate(row), row.person_id || row.title].join(':');
    const entries = people.get(key) || [];
    entries.push(row);
    people.set(key, entries);
  }
  return [...people.values()];
}

async function renderRecords(record = null) {
  validateExpiry();
  if (!unlocked || !selected) return;
  const sequence = ++viewSequence;
  const query = normalizeSearch(byId('search').value.trim());
  const filter = byId('kind').value;
  const relation = selected.relation;
  const matches = rows.filter(row => (!relation || row[relation[0]] === relation[1]) && (!filter || filter === classifier(row)));
  const searchIndexes = query ? await relatedIndexes(matches) : null;
  if (sequence !== viewSequence || !unlocked) return;
  let filtered = query ? matches.filter(row => normalizeSearch(textForSearch(row, searchIndexes)).includes(query)) : matches;
  if (usesCalendar()) {
    // Direct links can point to a day outside the period currently being shown.
    const recordDay = recordDate(filtered.find(row => row.id === record) || {});
    if (dateOnly.test(recordDay)) {
      month = recordDay.slice(0, 7);
      day = recordDay;
      byId('month').value = month;
      byId('day').value = day;
    }
    renderCalendar(filtered);
    filtered = filtered.filter(row => day ? recordDate(row) === day : recordDate(row).startsWith(month));
    filtered.sort((a, b) => recordDate(a).localeCompare(recordDate(b)) || (a.start_time || a.time || '').localeCompare(b.start_time || b.time || '') || a.title.localeCompare(b.title, 'it'));
  }
  const isAttendance = selected.key === 'attendance_entries';
  const isProgramme = selected.key === 'programme_turns';
  const items = isAttendance ? groupAttendance(filtered) : filtered.map(row => [row]);
  const index = record ? items.findIndex(entries => entries.some(row => row.id === record)) : -1;
  if (index !== -1) page = Math.floor(index / pageSize);
  const last = Math.max(0, Math.ceil(items.length / pageSize) - 1);
  page = Math.min(page, last);
  byId('pagination').hidden = !last;
  byId('previous').disabled = page === 0;
  byId('next').disabled = page === last;
  byId('page').textContent = `Pagina ${page + 1} di ${last + 1}`;
  const count = filtered.length;
  byId('results').textContent = !count
    ? (isProgramme && !rows.length ? 'Nessuna assegnazione nei due giorni salvati nella copia.' : 'Nessuna scheda corrispondente.')
    : `${numberFormat.format(count)} ${count === 1 ? 'risultato' : 'risultati'}`;
  if (relation) {
    const reset = element('a', 'Mostra tutte le schede', 'reset-relation');
    reset.href = routeHash(selected.section, selected.key);
    byId('results').append(reset);
  }
  const visible = items.slice(page * pageSize, (page + 1) * pageSize);
  const indexes = await relatedIndexes(visible.flat());
  if (sequence !== viewSequence || !unlocked) return;
  const cards = document.createDocumentFragment();
  let ordinal = 0;
  let prevDay = '';
  for (const entries of visible) {
    const first = entries[0];
    const date = recordDate(first);
    if ((usesCalendar() || isProgramme) && date && date !== prevDay && dateOnly.test(date)) {
      cards.append(element('h2', dateFull.format(new Date(date + 'T12:00:00Z'))));
      prevDay = date;
    }
    if (!isAttendance) {
      const summary = isProgramme || ['dashboard', 'statistics', 'attendance-summary', 'balance'].includes(first.id);
      cards.append(recordCard(first, indexes, ++ordinal, first.id === record || summary));
      continue;
    }
    const detail = element('details', null, 'record');
    detail.open = true;
    const person = relatedValue('person_id', first.person_id, indexes);
    detail.append(element('summary', person?.textContent || first.title));
    const body = element('div', null, 'record-body records');
    if (person) { const link = element('p'); link.append(person); body.append(link); }
    for (const row of entries) {
      const time = row.start_time && row.end_time ? `${formatted('start_time', row.start_time)}–${formatted('end_time', row.end_time)}` : 'Giornata intera';
      const place = relatedValue('site_id', row.site_id, indexes)?.textContent || formatted('workplace', row.workplace).replace('—', '');
      const title = [time, place].filter(Boolean).join(' · ');
      body.append(recordCard({ ...row, title }, indexes, ++ordinal, row.id === record));
    }
    detail.append(body);
    cards.append(detail);
  }
  byId('records').replaceChildren(cards);
}

function backToApp(metadata, signIn = false) {
  if (signIn) return '/login';
  const original = originalLocation();
  const where = viewerSelection();
  const organization = metadata?.orgId || context?.orgId || requestedOrg;
  const supported = original.origin === location.origin && (onlineOnlyLabel(original.pathname) ||
    workspaceDetail.test(original.pathname) || Object.keys(sections).some(section => sectionPath(section) === original.pathname));
  const url = new URL(where ? sectionPath(where.section) : supported ? original.pathname + original.search + original.hash : '/', location.origin);
  if (where && validId.test(where.record || '')) {
    const record = where.record.toLowerCase();
    switch (where.key) {
      case 'sites': if (where.section === 'cantieri') url.pathname += `/${record}`; break;
      case 'clients': if (where.section === 'clienti') url.searchParams.set('cliente', record); break;
      case 'interventions': if (where.section === 'agenda') url.searchParams.set('intervento', record); break;
      case 'articles': if (where.section === 'magazzino') url.searchParams.set('articolo', record); break;
      case 'people': if (where.section === 'personale') url.searchParams.set('scheda', record); break;
    }
  }
  const requested = url.searchParams.getAll('azienda');
  if (organization && validId.test(organization) && (requested.length !== 1 || requested[0] !== organization)) {
    url.searchParams.set('azienda', organization);
  }
  return url.pathname + url.search + url.hash;
}

function offerOnline(metadata, signIn = false) {
  onlineTarget = backToApp(metadata, signIn);
  byId('reconnect').textContent = signIn ? 'Accedi online' : 'Torna a Imprelio';
  if (!signIn) notifyParent('imprelio-verified-online');
}

function verifyConnection(manual = false) {
  if (embedded && !context) return Promise.resolve();
  if (embedded && context.sharedHealth) {
    if (navigator.onLine) notifyParent('imprelio-request-health');
    return Promise.resolve();
  }
  const metadata = unlocked?.metadata || vaultChoice();
  const orgId = metadata?.orgId || context?.orgId || requestedOrg;
  const identity = metadata?.id || orgId || '';
  if (checkPromise) return checkIdentity === identity ? checkPromise : checkPromise.then(() => verifyConnection(manual));
  checkIdentity = identity;
  const button = byId('reconnect');
  if (manual) {
    button.disabled = true;
    button.textContent = 'Verifica…';
  }
  const params = new URLSearchParams({ mode: metadata ? 'status' : 'health' });
  if (orgId && validId.test(orgId)) params.set('azienda', orgId);
  if (metadata) {
    params.set('vault', metadata.id);
    if (metadata.schema === 2) params.set('format', '2');
  }
  checkPromise = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6500);
    try {
      const response = await fetch('/api/pwa/offline?' + params, {
        credentials: 'same-origin', cache: 'no-store', signal: controller.signal, redirect: 'error',
      });
      if (metadata && (unlocked?.metadata || vaultChoice())?.id !== metadata.id) return;
      const status = await response.json();
      if (response.status === 401 || (status.ok === false && status.reason === 'account')) {
        lock({ notice: 'Verifica di nuovo la tua identità per accedere ai dati aziendali.', prohibit: true });
        if (metadata) await deleteVault(metadata.id).catch(() => {});
        connection('Connessione ripristinata · accesso richiesto');
        offerOnline(metadata, true);
      } else if ([403, 404, 410].includes(response.status)) {
        lock({ notice: 'Il dispositivo o l’accesso a questa azienda non è più autorizzato.', prohibit: true });
        if (metadata) await deleteVault(metadata.id).catch(() => {});
        offerOnline(null, true);
        connection('Connessione ripristinata · autorizzazione revocata');
      } else if (response.ok && status.ok === true) {
        if (metadata && (status.accountId !== metadata.accountId || status.role !== metadata.role || status.scopeRevision !== metadata.scopeRevision)) {
          lock({ notice: 'I permessi sono cambiati. Prepara una nuova copia dalle impostazioni dopo l’accesso online.', prohibit: true });
          await deleteVault(metadata.id).catch(() => {});
        }
        if (metadata?.schema === 2 && metadata.catalogScopes?.some(scope => !status.catalogScopes?.includes(scope))) {
          lock({ notice: 'Il catalogo disponibile è cambiato. Aggiorna la copia dalle impostazioni.', prohibit: true });
          const vault = await import('/pwa-vault.js');
          if (vault.blockVault) await vault.blockVault(metadata.id, metadata.updatedAt);
          else await deleteVault(metadata.id);
        }
        connection('Connessione ripristinata · verifica completata');
        offerOnline(metadata);
      } else throw new Error('Servizio indisponibile');
    } catch {
      onlineTarget = null;
      connection(manual ? 'Connessione al servizio indisponibile · sola consultazione' : onlineNotice);
    } finally {
      clearTimeout(timeout);
      button.disabled = false;
      if (!onlineTarget) button.textContent = 'Verifica connessione';
      checkPromise = undefined;
    }
  })();
  return checkPromise;
}

function updateFiles(files) {
  readyFiles = new Set(files.map(fileKey).filter(Boolean));
  for (const tag of document.querySelectorAll('[data-file-status]')) {
    const present = readyFiles.has(tag.dataset.fileStatus);
    tag.textContent = present ? 'File in memoria' : 'File online';
    tag.dataset.unavailable = String(!present);
  }
  for (const button of document.querySelectorAll('[data-file-key]')) {
    button.disabled = !readyFiles.has(button.dataset.fileKey);
    const hint = byId(button.getAttribute('aria-describedby'));
    if (hint) hint.hidden = !button.disabled;
  }
}

window.addEventListener('message', event => {
  if (!embedded || event.source !== window.parent || event.origin !== location.origin) return;
  if (event.data?.type === 'imprelio-offline-context') {
    const path = typeof event.data.path === 'string' && /^\/(?![\\/])/.test(event.data.path) ? event.data.path : undefined;
    context = { orgId: event.data.orgId, accountId: event.data.accountId, sharedHealth: event.data.sharedHealth === true, path };
    updateOnlineNotice();
    if (unlocked && !permittedVault(unlocked.metadata)) lock();
    void readChoices().then(refreshWhenVisible).catch(showUnavailable);
  }
  if (event.data?.type === 'imprelio-offline-files' && unlocked && Array.isArray(event.data.files)) updateFiles(event.data.files);
});

function showUnavailable() {
  if (unlocked) lock({ prohibit: true });
  byId('unlock').hidden = true;
  byId('lock-help').textContent = 'Impossibile leggere la copia offline su questo dispositivo. Ricollegati per aprire Imprelio.';
}

function refreshWhenVisible() {
  if (document.visibilityState === 'visible') {
    validateExpiry();
    void verifyConnection();
  }
}

byId('unlock').addEventListener('submit', unlock);
byId('vault').addEventListener('change', () => { ++lockSequence; onlineTarget = null; describeChoice(); void verifyConnection(); });
byId('lock').addEventListener('click', () => lock({ focus: true }));
byId('reconnect').addEventListener('click', async () => {
  await verifyConnection(true);
  if (onlineTarget) {
    if (!embedded) location.replace(onlineTarget);
    else if (byId('reconnect').textContent === 'Accedi online') notifyParent('imprelio-offline-signin');
  }
});
document.querySelector('.skip')?.addEventListener('click', event => {
  event.preventDefault();
  byId('contenuto').focus();
});
for (const id of ['search', 'kind']) byId(id).addEventListener(id === 'search' ? 'input' : 'change', () => {
  page = 0;
  void renderRecords();
});
byId('month').addEventListener('change', event => {
  if (!monthOnly.test(event.target.value)) return;
  month = event.target.value;
  day = '';
  byId('day').value = '';
  page = 0;
  void renderRecords();
});
byId('day').addEventListener('change', event => {
  day = dateOnly.test(event.target.value) ? event.target.value : '';
  if (day) { month = day.slice(0, 7); byId('month').value = month; }
  page = 0;
  void renderRecords();
});
for (const [id, offset] of [['previous', -1], ['next', 1]]) byId(id).addEventListener('click', () => {
  page += offset;
  void renderRecords();
});
window.addEventListener('hashchange', () => {
  updateOnlineNotice();
  if (location.hash !== '#contenuto') void renderSelection(true);
});
window.addEventListener('online', () => { void verifyConnection(); });
window.addEventListener('offline', () => {
  onlineTarget = null;
  byId('reconnect').textContent = 'Verifica connessione';
  connection(onlineNotice);
});
window.addEventListener('pagehide', () => { clearInterval(verifyTimer); lock(); });
window.addEventListener('pageshow', event => {
  if (event.persisted) { startChecks(); refreshWhenVisible(); }
});
document.addEventListener('visibilitychange', refreshWhenVisible);

if (typeof BroadcastChannel !== 'undefined') {
  const vaultChanges = new BroadcastChannel('imprelio-offline-vault');
  vaultChanges.addEventListener('message', event => {
    const changed = event.data?.id;
    const current = unlocked?.metadata.id || vaultChoice()?.id;
    if (!changed || changed === current) {
      if (unlocked) lock({ notice: 'La copia offline è cambiata. Sblocca la copia disponibile per continuare.' });
      else ++lockSequence;
    }
    void readChoices().catch(showUnavailable);
  });
}

function startChecks() {
  clearInterval(verifyTimer);
  verifyTimer = setInterval(refreshWhenVisible, 15000);
}

startChecks();
updateOnlineNotice();
if (embedded) notifyParent('imprelio-offline-ready');
else void readChoices().then(refreshWhenVisible).catch(showUnavailable);
