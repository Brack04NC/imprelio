'use client';

import { StatusToast } from './feedback-toast';
import Link from 'next/link';
import { canManageSites } from '@/lib/organization-roles';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, ArrowUpRight, Building2, ChevronLeft, ChevronRight, HardHat, Pencil, Plus, Search, Trash2, Users } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { clientSchema, clientSearchKey, demoClientDirectory, paginateClients, type ClientEntry, type ClientPage } from '@/lib/client-directory';
import { demoKey, getDemo, getDemoBacking } from '@/lib/demo';
import { z } from 'zod';
import { siteLabels, type Identity } from '@/lib/domain';
import { demoTrashKey, isDemoTombstoned } from '@/lib/trash-storage';
import { Drawer, focusOnDialogOpen } from './editor';
import { orgLink, Shell } from './shell';
import { useTrashRemoval } from './trash-removal';
import styles from './clients-page.module.css';

const fields = [
  { key: 'name', label: 'Nome o ragione sociale', type: 'text', maxLength: 140 },
  { key: 'contact_name', label: 'Referente', type: 'text', maxLength: 140 },
  { key: 'email', label: 'Email', type: 'email', maxLength: 254 },
  { key: 'phone', label: 'Telefono', type: 'tel', maxLength: 50 },
  { key: 'address', label: 'Indirizzo', type: 'text', maxLength: 200 },
] as const;

function siteCount(count: number) {
  return count === 1 ? '1 cantiere' : `${count} cantieri`;
}

export function ClientDirectory({ identity, initial, initialTarget, today }: {
  identity: Identity; initial: ClientPage; initialTarget: string | null; today: string;
}) {
  const params = useSearchParams();
  const [result, setResult] = useState(initial);
  const [ready, setReady] = useState(!identity.demo);
  const [listError, setListError] = useState('');
  const [query, setQuery] = useState('');
  const [requestedPage, setRequestedPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [edit, setEdit] = useState<ClientEntry | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const editId = useRef('');
  const editTrigger = useRef<HTMLElement | null>(null);
  const pending = useRef(false);
  const focusDetail = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const selectedParam = params.get('cliente');
  const target = selectedParam ? z.uuid().safeParse(selectedParam).data ?? '00000000-0000-0000-0000-000000000000' : null;
  const search = clientSearchKey(query);
  const selected = !listError && (!target || search || result.selected?.id === target) ? result.selected : null;
  const pageCount = Math.max(1, Math.ceil(result.total / 12));
  const trash = useTrashRemoval(identity, {
    kind: 'client',
    onChange(action, id) {
      setNotice('');
      if (action === 'delete' && selectedParam === id) {
        const url = new URL(window.location.href);
        url.searchParams.delete('cliente');
        window.history.replaceState(null, '', url.pathname + url.search);
      }
      setRevision(value => value + 1);
    },
  });

  useEffect(() => {
    if (!identity.demo && !revision && !search && !requestedPage && target === initialTarget) {
      setResult(initial);
      setReady(true);
      setListError('');
      return;
    }
    const controller = new AbortController();
    setListError('');
    setReady(false);
    async function load() {
      try {
        let next: ClientPage;
        if (identity.demo) {
          next = paginateClients(demoClientDirectory(getDemo(today)), search, requestedPage, target);
        } else {
          const queryParams = new URLSearchParams({ azienda: identity.org.id, q: query.trim(), page: String(requestedPage) });
          if (target) queryParams.set('cliente', target);
          const response = await fetch('/api/clienti?' + queryParams, { signal: controller.signal, cache: 'no-store' });
          if (!response.ok) throw new Error('Impossibile caricare i clienti.');
          next = await response.json() as ClientPage;
        }
        if (!controller.signal.aborted) { setResult(next); setReady(true); }
      } catch {
        if (!controller.signal.aborted) { setListError('Impossibile caricare i clienti.'); setReady(true); }
      }
    }
    const timer = window.setTimeout(() => void load(), search && !identity.demo ? 150 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [identity.demo, identity.org.id, initial, initialTarget, query, requestedPage, revision, search, target, today]);

  useEffect(() => {
    if (!identity.demo) return;
    const refresh = () => setRevision(value => value + 1);
    function storage(event: StorageEvent) { if (event.key === demoKey || event.key === demoTrashKey || event.key === null) refresh(); }
    window.addEventListener('storage', storage);
    window.addEventListener('pageshow', refresh);
    return () => { window.removeEventListener('storage', storage); window.removeEventListener('pageshow', refresh); };
  }, [identity.demo]);

  useEffect(() => {
    if (focusDetail.current && selected?.id === selectedParam) {
      focusDetail.current = false;
      title.current?.focus();
    }
  }, [selected?.id, selectedParam]);

  function changePage(page: number) {
    const url = new URL(window.location.href);
    url.searchParams.delete('cliente');
    window.history.replaceState(null, '', url.pathname + url.search);
    setRequestedPage(page);
  }

  function selectClient(id: string, focus = false) {
    setRequestedPage(0);
    const href = orgLink(`/clienti?cliente=${encodeURIComponent(id)}`, identity);
    if (selectedParam !== id) {
      focusDetail.current = focus;
      window.history.pushState(null, '', href);
    } else if (focus) title.current?.focus();
  }

  function openEditor(client: ClientEntry | 'new', trigger: HTMLElement) {
    editId.current = client === 'new' ? crypto.randomUUID() : client.id;
    editTrigger.current = trigger;
    setError('');
    setEdit(client);
  }

  function closeEditor() {
    setEdit(null);
    requestAnimationFrame(() => editTrigger.current?.focus());
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const raw = Object.fromEntries(new FormData(event.currentTarget));
    const result = clientSchema.safeParse({ ...raw, id: editId.current });
    if (!result.success) {
      setError('Controlla il nome e i recapiti inseriti.');
      return;
    }
    const profile = result.data;
    pending.current = true;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      if (identity.demo) {
        if (isDemoTombstoned('client', profile.id)) throw new Error('Ripristina il cliente dal Cestino prima di modificarlo.');
        const store = getDemoBacking(today);
        if (store.clients.some(client => client.id !== profile.id && client.name.toLowerCase() === profile.name.toLowerCase())) {
          throw new Error('Esiste già un cliente con questo nome.');
        }
        store.clients = [...store.clients.filter(client => client.id !== profile.id), profile];
        localStorage.setItem(demoKey, JSON.stringify(store));
      } else {
        const response = await fetch(`/api/clienti?azienda=${encodeURIComponent(identity.org.id)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(profile),
        });
        if (!response.ok) {
          const failure = await response.json().catch(() => null) as { error?: string } | null;
          throw new Error(failure?.error ?? 'Salvataggio non riuscito. Riprova.');
        }
      }
      setRevision(value => value + 1);
      setQuery('');
      selectClient(profile.id);
      setNotice(edit === 'new' ? 'Cliente creato.' : 'Cliente aggiornato.');
      closeEditor();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Salvataggio non riuscito. Riprova.');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return <Shell identity={identity} section="clienti">
    <header className="page-header">
      <div><h1>Clienti</h1><p>Gestisci le anagrafiche e consulta i cantieri assegnati a ogni cliente.</p></div>
      <button className="button primary" onClick={event => openEditor('new', event.currentTarget)}><Plus size={19}/> Nuovo cliente</button>
    </header>
    <StatusToast text={notice} onClose={() => setNotice('')}/>
    <div className={styles.grid}>
      <section className={`panel ${styles.directory}`} aria-label="Elenco clienti" data-performance-ready={ready && !listError ? 'clienti' : undefined} aria-busy={!ready}>
        <header className="panel-header">
          <div><h2>Anagrafiche</h2><p role="status">{result.total} {result.total === 1 ? 'cliente' : 'clienti'}</p></div>
          <span className="agenda-heading-icon"><Users size={20}/></span>
        </header>
        <div className={styles.search}>
          <label className="search-field"><Search size={18}/><input ref={searchInput} type="search" aria-label="Cerca clienti" placeholder="Cerca clienti" maxLength={140} value={query} onChange={event => { setQuery(event.currentTarget.value); setRequestedPage(0); }}/></label>
        </div>
        {listError ? <div className="empty"><p role="alert">{listError}</p><button type="button" className="button secondary" onClick={() => setRevision(value => value + 1)}>Riprova</button></div>
          : result.entries.length ? <ul className={styles.clientList}>
          {result.entries.map(client => <li key={client.id}>
            <button type="button" ref={client.id === selected?.id ? selectedButton : undefined} className={styles.client}
              aria-pressed={client.id === selected?.id} onClick={() => selectClient(client.id, true)}>
              <span className={styles.clientIcon}><Building2 size={19}/></span>
              <span className={styles.clientCaption}><strong>{client.name}</strong><small>{siteCount(client.site_count)}</small></span>
              <ChevronRight size={16} className={styles.arrow}/>
            </button>
          </li>)}
        </ul> : <div className="empty">{query.trim() ? 'Nessun cliente corrisponde alla ricerca.' : 'Aggiungi il primo cliente per collegargli i cantieri.'}</div>}
        {!listError && pageCount > 1 && <nav className={`pagination ${styles.pagination}`} aria-label="Paginazione clienti">
          <button type="button" className="icon-button" aria-label="Pagina precedente" disabled={result.page <= 1}
            onClick={() => changePage(result.page - 1)}><ChevronLeft size={17}/></button>
          <span aria-live="polite">Pagina {result.page} di {pageCount}</span>
          <button type="button" className="icon-button" aria-label="Pagina successiva" disabled={result.page >= pageCount}
            onClick={() => changePage(result.page + 1)}><ChevronRight size={17}/></button>
        </nav>}
      </section>

      {!listError && !selected && selectedParam && !search && <div className="empty panel" role="status">
        {ready ? 'Cliente non disponibile. Seleziona un cliente dall’elenco.' : 'Caricamento del cliente…'}
      </div>}
      {selected && <section className={`panel ${styles.detail}`} aria-labelledby="client-detail-title">
        <div className={styles.detailHeader}>
          <span className={styles.clientIcon}><Building2 size={23}/></span>
          <div>
            <h2 id="client-detail-title" ref={title} tabIndex={-1}>{selected.name}</h2>
            {selected.contact_name && <p>{selected.contact_name}</p>}
          </div>
          <div className={styles.detailActions}>
            <button type="button" className="button secondary" onClick={event => openEditor(selected, event.currentTarget)}><Pencil size={16} aria-hidden="true"/> Modifica</button>
            <button type="button" className={`button secondary ${styles.deleteButton}`} onClick={event => trash.request(selected.id,
              selected.name, event.currentTarget, selected.sites.length
                ? 'Per eliminare questo cliente, sposta i cantieri collegati su un’altra anagrafica o eliminali.'
                : undefined)}><Trash2 size={16} aria-hidden="true"/> Elimina cliente</button>
          </div>
        </div>
        <button type="button" className={`button text-button ${styles.backToDirectory}`}
          onClick={() => (selectedButton.current ?? searchInput.current)?.focus()}><ArrowLeft size={16}/> Torna all’elenco clienti</button>
        {(selected.email || selected.phone || selected.address || selected.notes) && <dl className={styles.contacts}>
          {selected.email && <div><dt>Email</dt><dd><a href={`mailto:${encodeURIComponent(selected.email)}`}>{selected.email}</a></dd></div>}
          {selected.phone && <div><dt>Telefono</dt><dd>{selected.phone}</dd></div>}
          {selected.address && <div><dt>Indirizzo</dt><dd>{selected.address}</dd></div>}
          {selected.notes && <div className={styles.notes}><dt>Note</dt><dd>{selected.notes}</dd></div>}
        </dl>}
        <div className={styles.sitesHeader}>
          <div><h3>Cantieri collegati</h3><p>{siteCount(selected.sites.length)}</p></div>
          {canManageSites(identity.org.role) && <Link className="button secondary" href={orgLink(`/cantieri?nuovo=1&cliente=${encodeURIComponent(selected.id)}`, identity)}><Plus size={16}/> Nuovo cantiere</Link>}
        </div>
        {selected.sites.length ? <ul className={styles.siteList}>
          {selected.sites.map(site => <li key={site.id}>
            <Link className={styles.site} href={orgLink(`/cantieri/${site.id}`, identity)}>
              <span className={styles.siteIcon}><HardHat size={18}/></span>
              <span className={styles.clientCaption}><strong>{site.name}</strong><small>{[site.code, site.address, site.city].filter(Boolean).join(' · ')}</small></span>
              <span className={`badge badge-${site.status}`}><i/>{siteLabels[site.status]}</span>
              <ArrowUpRight size={16} className={styles.arrow}/>
            </Link>
          </li>)}
        </ul> : <div className="empty">Nessun cantiere collegato.</div>}
      </section>}
    </div>

    {edit && <Drawer title={edit === 'new' ? 'Nuovo cliente' : 'Modifica cliente'} busy={saving} onClose={closeEditor}>
      <form onSubmit={save} className="editor-form">
        <fieldset className="form-grid drawer-fields" disabled={saving}>
          {fields.map(({ key, label, type, maxLength }) => <label key={key}>{label}<input name={key} type={type} ref={key === 'name' ? focusOnDialogOpen : undefined} required={key === 'name'} maxLength={maxLength} defaultValue={edit === 'new' ? '' : edit[key]}/></label>)}
          <label>Note<textarea name="notes" rows={4} maxLength={2000} defaultValue={edit === 'new' ? '' : edit.notes}/></label>
          {error && <p className="form-error" role="alert">{error}</p>}
        </fieldset>
        <footer className="drawer-footer">
          <button type="button" className="button secondary" disabled={saving} onClick={closeEditor}>Annulla</button>
          <button type="submit" className="button primary" disabled={saving}>{saving ? 'Salvataggio…' : 'Salva cliente'}</button>
        </footer>
      </form>
    </Drawer>}
    {trash.feedback}
  </Shell>;
}
