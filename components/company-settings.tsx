'use client';

import { useEffect, useRef, useState, type FormEvent, type HTMLInputTypeAttribute } from 'react';
import { Save } from 'lucide-react';
import type { Identity } from '@/lib/domain';
import {
  companySettingsConflictMessage, companySettingsDemoKey, companySettingsRecordSchema,
  companySettingsSchema, readDemoCompanySettings, saveDemoCompanySettings,
  type CompanySettingsInput, type CompanySettingsRecord,
} from '@/lib/company-settings';
import { StatusToast } from './feedback-toast';
import styles from './company-settings.module.css';

type Field = keyof CompanySettingsInput;
type FieldSpec = { name: Field; label: string; error: string; max: number; type?: HTMLInputTypeAttribute; complete?: string };
const fields: FieldSpec[] = [
  { name: 'legal_name', label: 'Ragione sociale', error: 'Inserisci la ragione sociale, fino a 140 caratteri.', max: 140, complete: 'organization' },
  { name: 'address', label: 'Sede legale', error: 'Inserisci un indirizzo di massimo 250 caratteri.', max: 250, complete: 'street-address' },
  { name: 'vat_number', label: 'Partita IVA', error: 'Inserisci le 11 cifre della partita IVA italiana.', max: 13 },
  { name: 'tax_code', label: 'Codice fiscale', error: 'Inserisci 11 cifre oppure 16 caratteri alfanumerici.', max: 16 },
  { name: 'sdi_code', label: 'Codice destinatario SdI', error: 'Inserisci un codice alfanumerico di 6 o 7 caratteri.', max: 7 },
  { name: 'email', label: 'Email', error: 'Inserisci un indirizzo email valido.', max: 254, type: 'email', complete: 'email' },
  { name: 'pec', label: 'PEC', error: 'Inserisci un indirizzo PEC valido.', max: 254, type: 'email' },
  { name: 'phone', label: 'Telefono', error: 'Controlla il numero di telefono e il prefisso.', max: 50, type: 'tel', complete: 'tel' },
];

function editable({ updated_at: _revision, ...data }: CompanySettingsRecord) {
  return data;
}

async function profileFrom(response: Response) {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Impossibile accedere ai dati aziendali.');
  const record = companySettingsRecordSchema.safeParse(body.profile);
  if (!record.success) throw new Error('I dati aziendali ricevuti non sono leggibili.');
  return record.data;
}

export function CompanySettings({ identity }: { identity: Identity }) {
  if (identity.org.role !== 'admin') return null;
  return <AdminCompanySettings key={identity.org.id} identity={identity}/>;
}

function AdminCompanySettings({ identity }: { identity: Identity }) {
  const { id, name } = identity.org;
  const demo = identity.demo;
  const url = '/api/company-settings?azienda=' + encodeURIComponent(id);
  const [revision, setRevision] = useState(0);
  const [saved, setSaved] = useState<CompanySettingsRecord | null>(null);
  const [draft, setDraft] = useState<CompanySettingsInput | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const dirty = draft && saved && fields.some(field => draft[field.name] !== saved[field.name]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setError('');
      setSaved(null);
      setDraft(null);
      setErrors({});
      try {
        const profile = demo ? readDemoCompanySettings({ id, name })
          : await profileFrom(await fetch(url, { cache: 'no-store', signal: controller.signal }));
        if (!controller.signal.aborted) {
          setSaved(profile);
          setDraft(editable(profile));
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Impossibile caricare i dati aziendali.');
      }
    }
    void load();
    return () => controller.abort();
  }, [url, demo, id, name, revision]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !saved || saving.current) return;
    setError('');
    setSuccess('');
    const parsed = companySettingsSchema.safeParse(draft);
    if (!parsed.success) {
      const invalid = fields.filter(field => parsed.error.issues.some(issue => issue.path[0] === field.name));
      setErrors(Object.fromEntries(invalid.map(field => [field.name, field.error])));
      if (invalid[0]) form.current?.querySelector<HTMLInputElement>('[name="' + invalid[0].name + '"]')?.focus();
      return;
    }
    setErrors({});
    saving.current = true;
    setBusy(true);
    try {
      let result: CompanySettingsRecord;
      if (demo) {
        const write = () => saveDemoCompanySettings({ id, name }, parsed.data, saved.updated_at);
        result = navigator.locks ? await navigator.locks.request(companySettingsDemoKey(id), write) : write();
      } else {
        result = await profileFrom(await fetch(url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ profile: parsed.data, expected_updated_at: saved.updated_at }),
        }));
      }
      setSaved(result);
      setDraft(editable(result));
      setSuccess('Dati aziendali salvati.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Salvataggio non riuscito. Riprova.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return <section className="panel" aria-labelledby="company-settings-heading">
    <header className="panel-header"><div><h2 id="company-settings-heading">Dati aziendali</h2>
      <p>Anagrafica fiscale e recapiti di {name}.</p></div></header>
    <div className={styles.body}>
      {error && <div className="load-error"><span role="alert">{error}</span>
        {(!draft || error === companySettingsConflictMessage) && <button type="button" className="button secondary"
          onClick={() => setRevision(value => value + 1)}>{draft ? 'Scarta le modifiche e ricarica' : 'Riprova'}</button>}</div>}
      {draft && saved ? <form ref={form} onSubmit={submit} noValidate>
        <fieldset disabled={busy} className={`form-grid ${styles.fields}`}>
          <legend className="sr-only">Anagrafica e recapiti</legend>
          {fields.map(({ name: key, label, error: _message, max, type, complete }) => <label key={key} htmlFor={'company-' + key}>
            <span>{label}{key === 'legal_name' && ' (obbligatoria)'}</span>
            <input id={'company-' + key} name={key} required={key === 'legal_name'} type={type ?? 'text'}
              maxLength={max} autoComplete={complete ?? 'off'} value={draft[key]} aria-invalid={!!errors[key]}
              aria-describedby={errors[key] ? 'company-error-' + key : undefined}
              onChange={event => {
                setDraft({ ...draft, [key]: event.target.value });
                if (errors[key]) setErrors(current => ({ ...current, [key]: undefined }));
              }}/>
            {errors[key] && <span id={'company-error-' + key} className={styles.fieldError}>{errors[key]}</span>}
          </label>)}
        </fieldset>
        <div className={styles.actions}>
          {dirty && <button type="button" className="button secondary" disabled={busy}
            onClick={() => { setDraft(editable(saved)); setErrors({}); }}>Annulla modifiche</button>}
          <button type="submit" className="button primary" disabled={!dirty || busy || error === companySettingsConflictMessage}>
            <Save size={16} aria-hidden="true"/>{busy ? 'Salvataggio…' : 'Salva dati aziendali'}
          </button>
        </div>
      </form> : !error && <p role="status">Caricamento dati aziendali…</p>}
    </div>
    <StatusToast text={success} onClose={() => setSuccess('')}/>
  </section>;
}
