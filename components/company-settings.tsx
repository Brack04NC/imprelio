'use client';

import { useEffect, useRef, useState, type FormEvent, type HTMLInputTypeAttribute } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import type { Identity } from '@/lib/domain';
import {
  companySettingsConflictMessage, companySettingsDemoKey, companySettingsRecordSchema,
  companySettingsSchema, maxAdditionalCompanyPhones, readDemoCompanySettings, saveDemoCompanySettings,
  type CompanySettingsInput, type CompanySettingsRecord,
} from '@/lib/company-settings';
import { StatusToast } from './feedback-toast';
import styles from './company-settings.module.css';

type PhoneRow = { key: number; value: string };
type CompanySettingsDraft = Omit<CompanySettingsInput, 'additional_phones'> & { additional_phones: PhoneRow[] };
type Field = Exclude<keyof CompanySettingsInput, 'additional_phones'>;
type FieldSpec = { name: Field; label: string; error: string; max: number; type?: HTMLInputTypeAttribute; complete?: string };
const phoneError = 'Controlla il numero di telefono e il prefisso.';
const fieldGroups: { name: string; fields: FieldSpec[]; showAdditionalPhones?: boolean }[] = [
  { name: 'Anagrafica fiscale', fields: [
    { name: 'legal_name', label: 'Ragione sociale', error: 'Inserisci la ragione sociale, fino a 140 caratteri.', max: 140, complete: 'organization' },
    { name: 'legal_representative', label: 'Rappresentante legale', error: 'Inserisci un nome di massimo 140 caratteri.', max: 140 },
    { name: 'vat_number', label: 'Partita IVA', error: 'Inserisci le 11 cifre della partita IVA italiana.', max: 13 },
    { name: 'tax_code', label: 'Codice fiscale', error: 'Inserisci 11 cifre oppure 16 caratteri alfanumerici.', max: 16 },
    { name: 'rea_number', label: 'Numero REA', error: 'Controlla il numero REA. Puoi usare al massimo 40 caratteri.', max: 40 },
    { name: 'sdi_code', label: 'Codice destinatario SdI', error: 'Inserisci un codice alfanumerico di 6 o 7 caratteri.', max: 7 },
  ] },
  { name: 'Sedi', fields: [
    { name: 'address', label: 'Sede legale', error: 'Inserisci un indirizzo di massimo 250 caratteri.', max: 250, complete: 'section-legal street-address' },
    { name: 'operational_address', label: 'Sede operativa', error: 'Inserisci un indirizzo di massimo 250 caratteri.', max: 250, complete: 'section-operational street-address' },
  ] },
  { name: 'Recapiti', showAdditionalPhones: true, fields: [
    { name: 'email', label: 'Email', error: 'Inserisci un indirizzo email valido.', max: 254, type: 'email', complete: 'email' },
    { name: 'pec', label: 'PEC', error: 'Inserisci un indirizzo PEC valido.', max: 254, type: 'email' },
    { name: 'website', label: 'Sito web', error: 'Inserisci un indirizzo web valido, ad esempio www.azienda.it.', max: 500, type: 'url', complete: 'url' },
    { name: 'phone', label: 'Telefono principale', error: phoneError, max: 50, type: 'tel', complete: 'tel' },
  ] },
];
const fields = fieldGroups.flatMap(group => group.fields);
const phoneInputId = (key: number) => `company-additional-phone-${key}`;
const addPhoneId = 'company-add-phone';

function editable({ updated_at: _revision, additional_phones, ...data }: CompanySettingsRecord): CompanySettingsDraft {
  return { ...data, additional_phones: additional_phones.map((value, key) => ({ key, value })) };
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
  const [draft, setDraft] = useState<CompanySettingsDraft | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const nextPhoneKey = useRef(maxAdditionalCompanyPhones);
  const nextFocus = useRef<string | null>(null);
  const enteredPhones = draft?.additional_phones.filter(row => row.value.trim()) ?? [];
  const dirty = draft && saved && (fields.some(field => draft[field.name] !== saved[field.name])
    || enteredPhones.length !== saved.additional_phones.length
    || enteredPhones.some((row, index) => row.value.trim() !== saved.additional_phones[index]));

  useEffect(() => {
    if (!nextFocus.current) return;
    form.current?.querySelector<HTMLElement>('#' + nextFocus.current)?.focus();
    nextFocus.current = null;
  }, [draft, errors]);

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

  function clearError(id: string) {
    if (!errors[id]) return;
    setErrors(current => {
      const { [id]: _removed, ...others } = current;
      return others;
    });
  }

  function addPhone() {
    if (!draft || draft.additional_phones.length >= maxAdditionalCompanyPhones) return;
    const key = nextPhoneKey.current++;
    nextFocus.current = phoneInputId(key);
    setDraft({ ...draft, additional_phones: [...draft.additional_phones, { key, value: '' }] });
  }

  function removePhone(index: number) {
    if (!draft) return;
    const rows = draft.additional_phones;
    const adjacent = rows[index + 1] ?? rows[index - 1];
    nextFocus.current = adjacent ? phoneInputId(adjacent.key) : addPhoneId;
    setDraft({ ...draft, additional_phones: rows.filter((_, position) => position !== index) });
    clearError(phoneInputId(rows[index].key));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !saved || saving.current) return;
    setError('');
    setSuccess('');
    const parsed = companySettingsSchema.safeParse({ ...draft, additional_phones: enteredPhones.map(row => row.value) });
    if (!parsed.success) {
      const invalid: Record<string, string> = {};
      for (const field of fields) {
        if (parsed.error.issues.some(issue => issue.path[0] === field.name)) invalid['company-' + field.name] = field.error;
      }
      enteredPhones.forEach(({ key }, index) => {
        if (parsed.error.issues.some(issue => issue.path[0] === 'additional_phones' && issue.path[1] === index)) {
          invalid[phoneInputId(key)] = phoneError;
        }
      });
      nextFocus.current = Object.keys(invalid)[0] ?? null;
      setErrors(invalid);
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
      {error && <div className={`load-error ${styles.loadError}`}><span role="alert">{error}</span>
        {(!draft || error === companySettingsConflictMessage) && <button type="button" className="button secondary"
          onClick={() => setRevision(value => value + 1)}>{draft ? 'Scarta le modifiche e ricarica' : 'Riprova'}</button>}</div>}
      {draft && saved ? <form ref={form} onSubmit={submit} noValidate>
        <fieldset disabled={busy} className={styles.fields}>
          <legend className="sr-only">Dati aziendali</legend>
          {fieldGroups.map(group => <fieldset key={group.name} className={styles.group}>
            <legend>{group.name}</legend>
            <div className={`form-grid ${styles.grid}`}>
              {group.fields.map(({ name: key, label, max, type, complete }) => {
                const inputId = 'company-' + key;
                const fieldError = errors[inputId];
                return <div key={key} className={styles.formField}>
                  <label htmlFor={inputId}>{label}{key === 'legal_name' && ' (obbligatoria)'}</label>
                  <input id={inputId} name={key} required={key === 'legal_name'} type={type ?? 'text'}
                    maxLength={max} autoComplete={complete ?? 'off'} value={draft[key]} aria-invalid={!!fieldError}
                    spellCheck={type === 'email' || type === 'url' || key === 'tax_code' || key === 'rea_number' || key === 'sdi_code' ? false : undefined}
                    aria-describedby={fieldError ? inputId + '-error' : undefined}
                    onChange={event => {
                      setDraft({ ...draft, [key]: event.target.value });
                      clearError(inputId);
                    }}/>
                  {fieldError && <span id={inputId + '-error'} className={styles.fieldError}>{fieldError}</span>}
                </div>;
              })}
            </div>
            {group.showAdditionalPhones && <div className={styles.additionalPhones}>
              {draft.additional_phones.length > 0 && <div className={`form-grid ${styles.grid}`}>
                {draft.additional_phones.map((row, index) => {
                  const inputId = phoneInputId(row.key);
                  const fieldError = errors[inputId];
                  return <div key={row.key} className={styles.phoneRow}>
                    <label htmlFor={inputId}>Telefono aggiuntivo {index + 1}</label>
                    <input id={inputId} name="additional_phones" type="tel" maxLength={50}
                      autoComplete={`section-phone-${row.key} tel`} value={row.value} aria-invalid={!!fieldError}
                      aria-describedby={fieldError ? inputId + '-error' : undefined}
                      onChange={event => {
                        setDraft({ ...draft, additional_phones: draft.additional_phones.map(item =>
                          item.key === row.key ? { ...item, value: event.target.value } : item) });
                        clearError(inputId);
                      }}/>
                    <button type="button" className="icon-button" aria-label={`Rimuovi numero ${index + 1}`}
                      onClick={() => removePhone(index)}><Trash2 size={17} aria-hidden="true"/></button>
                    {fieldError && <span id={inputId + '-error'} className={styles.fieldError}>{fieldError}</span>}
                  </div>;
                })}
              </div>}
              <div className={styles.phoneActions}>
                <button id={addPhoneId} type="button" className="button secondary" onClick={addPhone}
                  disabled={draft.additional_phones.length >= maxAdditionalCompanyPhones}>
                  <Plus size={16} aria-hidden="true"/>Aggiungi numero
                </button>
                {draft.additional_phones.length >= maxAdditionalCompanyPhones &&
                  <span role="status">Massimo {maxAdditionalCompanyPhones} numeri aggiuntivi.</span>}
              </div>
            </div>}
          </fieldset>)}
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
