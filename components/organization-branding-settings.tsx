'use client';

import { BriefcaseBusiness, Save } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, useTransition, type FormEvent } from 'react';
import type { Identity } from '@/lib/domain';
import {
  organizationBrandingConflictMessage, organizationBrandingDemoChange, organizationBrandingLogoMimeTypes, organizationBrandingNameMaxLength,
  organizationBrandingNameSchema, brandingDisplaySchema, organizationBrandingUploadMaxBytes,
  saveDemoOrganizationBranding, type OrganizationBranding,
} from '@/lib/organization-branding';
import { StatusToast } from './feedback-toast';
import { useOrganizationBranding } from './use-organization-branding';
import styles from './organization-branding-settings.module.css';

type SelectedLogo = { file: File; url: string };
type Draft = { base: OrganizationBranding; name: string; logo: SelectedLogo | null; remove: boolean };

export function OrganizationBrandingSettings({ identity }: { identity: Identity }) {
  if (identity.org.role !== 'admin') return null;
  return <BrandingForm key={identity.org.id} identity={identity}/>;
}

function BrandingForm({ identity }: { identity: Identity }) {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const current = useOrganizationBranding(identity);
  const [confirmation, setConfirmation] = useState<{ previous: string | null; record: OrganizationBranding } | null>(null);
  const saved = confirmation && current.updated_at === confirmation.previous ? confirmation.record : current;
  const [draft, setDraft] = useState<Draft | null>(null);
  const base = draft?.base ?? saved;
  const name = draft?.name ?? saved.sidebar_name ?? '';
  const replacement = draft?.logo;
  const action = replacement ? 'replace' : draft?.remove ? 'remove' : 'keep';
  const dirty = name.trim() !== (base.sidebar_name ?? '') || action !== 'keep';
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState('');
  const [nameError, setNameError] = useState('');
  const [logoError, setLogoError] = useState('');
  const [unreadableLogo, setUnreadableLogo] = useState<string | null>(null);
  const savedLogo = unreadableLogo === base.sidebar_logo ? null : base.sidebar_logo;
  const previewLogo = logoError ? savedLogo : action === 'remove' ? null : replacement?.url ?? savedLogo;
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const saving = useRef(false);
  const ids = useId();
  const stale = conflict || Boolean(dirty && draft?.base.updated_at !== saved.updated_at);
  useEffect(() => () => { if (replacement) URL.revokeObjectURL(replacement.url); }, [replacement]);

  function change(patch: Partial<Omit<Draft, 'base'>>) {
    setDraft(previous => {
      const next = { ...(previous ?? { base: saved, name: saved.sidebar_name ?? '', logo: null, remove: false }), ...patch };
      return next.name === (next.base.sidebar_name ?? '') && !next.logo && !next.remove ? null : next;
    });
    setError('');
    setSuccess('');
  }
  function resetLogo() {
    if (fileInput.current) fileInput.current.value = '';
    setLogoError('');
    change({ logo: null, remove: false });
  }
  function chooseLogo(file?: File) {
    if (!file) return;
    if (!organizationBrandingLogoMimeTypes.some(type => type === file.type) || file.size === 0 || file.size > organizationBrandingUploadMaxBytes) {
      resetLogo();
      setLogoError('Scegli un’immagine PNG, JPEG o WebP valida di massimo 2 MiB.');
      return;
    }
    setLogoError('');
    change({ logo: { file, url: URL.createObjectURL(file) }, remove: false });
  }
  function discard() {
    setDraft(null); setError(''); setSuccess(''); setNameError(''); setLogoError(''); setConflict(false);
    if (fileInput.current) fileInput.current.value = '';
    if (stale) {
      setConfirmation(null);
      if (identity.demo) window.dispatchEvent(new CustomEvent(organizationBrandingDemoChange, { detail: identity.org.id }));
      startTransition(() => router.refresh());
    }
    nameInput.current?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !dirty || saving.current || stale || logoError) return;
    const parsed = organizationBrandingNameSchema.safeParse(name);
    if (!parsed.success) {
      setNameError(`Controlla il nome del menu. Puoi usare fino a ${organizationBrandingNameMaxLength} caratteri.`);
      nameInput.current?.focus();
      return;
    }
    saving.current = true;
    setBusy(true); setError(''); setSuccess('');
    try {
      let record: OrganizationBranding;
      if (identity.demo) {
        record = await saveDemoOrganizationBranding(identity.org.id, { sidebar_name: parsed.data, logo_action: action,
          logo: replacement?.file ?? null, expected_updated_at: base.updated_at });
      } else {
        const form = new FormData();
        form.set('sidebar_name', parsed.data ?? '');
        form.set('logo_action', action);
        form.set('expected_updated_at', base.updated_at ?? '');
        if (replacement) form.set('logo', replacement.file);
        const response = await fetch('/api/organization-branding?' + new URLSearchParams({ azienda: identity.org.id, format: 'summary' }), {
          method: 'POST', body: form, cache: 'no-store',
        });
        if (response.status === 409) throw new Error(organizationBrandingConflictMessage);
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : 'Impossibile salvare il nome e il logo. Riprova.');
        const result = brandingDisplaySchema.safeParse(body?.branding);
        if (!result.success) throw new Error('La risposta di salvataggio è incompleta. Ricarica la pagina prima di riprovare.');
        record = result.data;
      }
      setConfirmation({ previous: current.updated_at, record });
      setDraft(null);
      if (fileInput.current) fileInput.current.value = '';
      setSuccess('Logo e nome del menu salvati.');
      startTransition(() => router.refresh());
    } catch (failure) {
      if (failure instanceof Error && failure.message === organizationBrandingConflictMessage) setConflict(true);
      else setError(failure instanceof Error && !(failure instanceof TypeError) ? failure.message : 'Impossibile salvare le modifiche. Riprova.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return <section className="panel" aria-labelledby={ids + '-heading'}>
    <header className="panel-header"><div><h2 id={ids + '-heading'}>Logo e nome del menu laterale</h2>
      <p>Il nome e il logo compaiono in fondo al menu di tutti gli utenti di {identity.org.name}.</p></div></header>
    <form className={styles.body} onSubmit={submit}>
      <div className={styles.layout}>
        <fieldset className={`form-grid ${styles.fields}`} disabled={busy || refreshing}>
          <legend className="sr-only">Nome e logo del menu</legend>
          <div>
            <label htmlFor={ids + '-name'}>Nome nel menu</label>
            <input ref={nameInput} id={ids + '-name'} name="sidebar_name" type="text" autoComplete="organization"
              value={name} maxLength={organizationBrandingNameMaxLength} placeholder={identity.org.name}
              aria-invalid={Boolean(nameError)} aria-describedby={ids + (nameError ? '-name-error' : '-name-hint')}
              onChange={event => { setNameError(''); change({ name: event.target.value }); }}/>
            <p className={styles.hint} id={ids + '-name-hint'}>Lascia vuoto per usare il nome dell’azienda.</p>
            {nameError && <p className={styles.fieldError} id={ids + '-name-error'} role="alert">{nameError}</p>}
            {name && <button className="button text-button" type="button" onClick={() => {
              change({ name: '' }); setNameError(''); nameInput.current?.focus();
            }}>Usa nome azienda</button>}
          </div>
          <div>
            <label htmlFor={ids + '-file'}>Logo del menu</label>
            <input ref={fileInput} id={ids + '-file'} name="logo" type="file" accept={organizationBrandingLogoMimeTypes.join(',')}
              aria-invalid={Boolean(logoError)} aria-describedby={ids + (logoError ? '-file-error' : '-file-hint')}
              onChange={event => chooseLogo(event.target.files?.[0])}/>
            <p id={ids + '-file-hint'} className={styles.hint}>PNG, JPEG o WebP, massimo 2 MiB.</p>
            {logoError && <p className={styles.fieldError} id={ids + '-file-error'} role="alert">{logoError}</p>}
            {action === 'keep' && !logoError && base.sidebar_logo && <button className="button text-button" type="button"
              onClick={() => { change({ logo: null, remove: true }); fileInput.current?.focus(); }}>Rimuovi logo</button>}
            {action === 'remove' && <p role="status" className={styles.hint}>Il logo verrà rimosso al salvataggio.</p>}
            {(action !== 'keep' || logoError) && <button className="button text-button" type="button" onClick={() => {
              resetLogo(); fileInput.current?.focus();
            }}>Annulla scelta logo</button>}
          </div>
        </fieldset>
        <figure className={styles.preview}><figcaption>Anteprima del menu</figcaption>
          <div className={styles.footer}><div className={`org-icon ${styles.icon}`}>
            {previewLogo ? <img width={36} height={36} alt="" src={previewLogo} onError={() => {
              if (replacement && previewLogo === replacement.url) setLogoError('Impossibile visualizzare questa immagine. Scegli un altro file.');
              else setUnreadableLogo(previewLogo);
            }}/> : <BriefcaseBusiness size={17} aria-hidden="true"/>}
          </div><div><strong>{name.trim() || identity.org.name}</strong>
            <small>{identity.demo ? 'Spazio dimostrativo' : 'Spazio di lavoro'}</small></div></div>
        </figure>
      </div>
      {error && <p role="alert" className="form-error">{error}</p>}
      {stale && <div className={`load-error ${styles.conflict}`}><span role="alert">{organizationBrandingConflictMessage}</span>
        <button className="button secondary" type="button" onClick={discard}>Scarta le modifiche e ricarica</button></div>}
      <div className={styles.actions}>
        {(dirty || logoError) && !stale && <button type="button" className="button secondary" disabled={busy || refreshing} onClick={discard}>Annulla modifiche</button>}
        <button type="submit" className="button primary" disabled={!dirty || Boolean(logoError) || stale || busy || refreshing}>
          <Save size={16} aria-hidden="true"/>{busy ? 'Salvataggio…' : 'Salva logo e nome'}
        </button>
      </div>
    </form>
    <StatusToast text={success} onClose={() => setSuccess('')}/>
  </section>;
}
