'use client';

import { ChevronDown, CircleCheck, Send } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import type { Identity } from '@/lib/domain';
import {
  feedbackInboxSchema, feedbackInputSchema, feedbackKindLabels, feedbackKinds,
  feedbackMaxDescriptionLength, feedbackMaxTitleLength, feedbackMinDescriptionLength, feedbackMinTitleLength, feedbackSupportEmail,
} from '@/lib/feedback';
import styles from './feedback-settings.module.css';
import tones from './notice-tones.module.css';

type FeedbackKind = (typeof feedbackKinds)[number];
type FeedbackDraft = { kind: FeedbackKind | ''; title: string; description: string };
type FeedbackField = keyof FeedbackDraft;
type InboxItem = ReturnType<typeof feedbackInboxSchema.parse>['items'][number];
type FeedbackSettingsProps = { identity: Identity | null; canReadInbox: boolean };

const emptyDraft: FeedbackDraft = { kind: '', title: '', description: '' };
const feedbackDraftSchema = feedbackInputSchema.omit({ requestId: true });
const fieldErrors: Record<FeedbackField, string> = {
  kind: 'Scegli il tipo di segnalazione.',
  title: `Scrivi un titolo da ${feedbackMinTitleLength} a ${feedbackMaxTitleLength} caratteri.`,
  description: `Scrivi una descrizione da ${feedbackMinDescriptionLength} a ${feedbackMaxDescriptionLength} caratteri.`,
};
const descriptionGuide = {
  '': 'Indica la sezione dell’app a cui si riferisce la segnalazione.',
  bug: 'Indica la sezione dell’app, i passaggi per riprodurre il problema e cosa ti aspettavi.',
  suggestion: 'Descrivi la funzionalità che vorresti aggiungere o migliorare e come ti aiuterebbe nel lavoro.',
};
const submitError = 'Impossibile confermare l’invio. Riprova.';
const inboxError = 'Impossibile caricare le segnalazioni ricevute.';
const dateTime = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });
const subscribeToHydration = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

export function FeedbackSettings(props: FeedbackSettingsProps) {
  const { identity } = props;
  return <OrganizationFeedback key={identity ? `${identity.email}:${identity.org.id}` : 'platform'} {...props}/>;
}

function OrganizationFeedback({ identity, canReadInbox }: FeedbackSettingsProps) {
  const url = identity ? `/api/feedback?azienda=${encodeURIComponent(identity.org.id)}` : '/api/feedback';
  const [refresh, setRefresh] = useState(0);
  return <>
    {identity && <FeedbackForm url={url} demo={identity.demo} onSent={() => setRefresh(value => value + 1)}/>}
    {canReadInbox && !identity?.demo && <FeedbackInbox key={refresh} url={url}/>}
  </>;
}

function FeedbackForm({ url, demo, onSent }: { url: string; demo: boolean; onSent: () => void }) {
  const ready = useSyncExternalStore(subscribeToHydration, clientSnapshot, serverSnapshot);
  const [draft, setDraft] = useState(emptyDraft);
  const [errors, setErrors] = useState<Partial<Record<FeedbackField, string>>>({});
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const requestId = useRef<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const invalidField = useRef<FeedbackField | undefined>(undefined);

  useEffect(() => {
    if (!invalidField.current) return;
    form.current?.querySelector<HTMLElement>('#feedback-' + invalidField.current)?.focus();
    invalidField.current = undefined;
  }, [errors]);

  function change<Field extends FeedbackField>(field: Field, value: FeedbackDraft[Field]) {
    if (draft[field] === value) return;
    requestId.current = null;
    setDraft({ ...draft, [field]: value });
    if (errors[field]) setErrors(current => ({ ...current, [field]: undefined }));
    setError('');
    setStatus('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    setError('');
    setStatus('');
    const parsed = feedbackDraftSchema.safeParse(draft);
    if (!parsed.success) {
      const fields = (Object.keys(fieldErrors) as FeedbackField[])
        .filter(field => parsed.error.issues.some(failure => failure.path[0] === field));
      invalidField.current = fields[0];
      setErrors(Object.fromEntries(fields.map(field => [field, fieldErrors[field]])));
      return;
    }
    setErrors({});
    if (demo) {
      setDraft(emptyDraft);
      setStatus('Prova completata. Nessun messaggio è stato inviato.');
      return;
    }

    sending.current = true;
    setBusy(true);
    try {
      const id = requestId.current ?? crypto.randomUUID();
      requestId.current = id;
      const response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...parsed.data, requestId: id }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : submitError);
      if (typeof body?.id !== 'string' || !body.id) throw new Error(submitError);
      requestId.current = null;
      setDraft(emptyDraft);
      setStatus('Segnalazione registrata.');
      onSent();
    } catch (failure) {
      setError(failure instanceof TypeError || !(failure instanceof Error) ? submitError : failure.message);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <section className="panel" aria-labelledby="feedback-form-heading">
    <header className="panel-header"><div><h2 id="feedback-form-heading">Invia una segnalazione</h2>
      <p>{demo ? 'Il modulo simula l’invio. Per assistenza scrivi a ' : 'Imprelio registra la segnalazione e invia un avviso a '}
        <a className={styles.supportLink} href={`mailto:${feedbackSupportEmail}`}>{feedbackSupportEmail}</a>.
      </p>
    </div></header>
    <div className={styles.body}>
      <noscript><p className={styles.hint}>Abilita JavaScript per usare il modulo oppure scrivi all’indirizzo indicato.</p></noscript>
      <form ref={form} method="post" onSubmit={submit} noValidate aria-busy={busy}>
        <fieldset className={`form-grid ${styles.fields}`} disabled={!ready || busy}>
          <legend className="sr-only">Dettagli della segnalazione</legend>
          <div className={styles.firstFields}>
            <div className={styles.field}>
              <label htmlFor="feedback-kind">Tipo di segnalazione</label>
              <select id="feedback-kind" required value={draft.kind} aria-invalid={Boolean(errors.kind)}
                aria-describedby={errors.kind ? 'feedback-kind-error' : undefined}
                onChange={event => change('kind', event.target.value as FeedbackDraft['kind'])}>
                <option value="">Seleziona il tipo</option>
                {feedbackKinds.map(kind => <option value={kind} key={kind}>{feedbackKindLabels[kind]}</option>)}
              </select>
              {errors.kind && <p id="feedback-kind-error" className={styles.fieldError}>{errors.kind}</p>}
            </div>
            <div className={styles.field}>
              <label htmlFor="feedback-title">Titolo</label>
              <input id="feedback-title" required minLength={feedbackMinTitleLength} maxLength={feedbackMaxTitleLength}
                value={draft.title} aria-invalid={Boolean(errors.title)} aria-describedby={errors.title ? 'feedback-title-error' : undefined}
                onChange={event => change('title', event.target.value)}/>
              {errors.title && <p id="feedback-title-error" className={styles.fieldError}>{errors.title}</p>}
            </div>
          </div>
          <div className={styles.field}>
            <label htmlFor="feedback-description">Descrizione</label>
            <p id="feedback-guide" className={styles.hint}>{descriptionGuide[draft.kind]}</p>
            <textarea id="feedback-description" required rows={6}
              minLength={feedbackMinDescriptionLength} maxLength={feedbackMaxDescriptionLength} value={draft.description}
              aria-invalid={Boolean(errors.description)}
              aria-describedby={`${errors.description ? 'feedback-description-error ' : ''}feedback-guide feedback-sensitive-data`}
              onChange={event => change('description', event.target.value)}/>
            {errors.description && <p id="feedback-description-error" className={styles.fieldError}>{errors.description}</p>}
            <p id="feedback-sensitive-data" className={styles.hint}>Evita password, dati personali e informazioni riservate.</p>
          </div>
        </fieldset>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div role="status" aria-atomic="true">{status && <p className={`${styles.success} ${tones.success}`}>
          <CircleCheck size={18} aria-hidden="true"/>{status}
        </p>}</div>
        <div className={styles.actions}>
          <button type="submit" className="button primary" disabled={!ready || busy}>
            <Send size={16} aria-hidden="true"/>{busy ? 'Invio in corso…' : demo ? 'Prova invio' : 'Invia segnalazione'}
          </button>
        </div>
      </form>
    </div>
  </section>;
}

function FeedbackInbox({ url }: { url: string }) {
  const [items, setItems] = useState<InboxItem[]>([]);
  const [reference, setReference] = useState('');
  const [navigation, setNavigation] = useState({ page: 1, attempt: 0, reference: '' });
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ pagina: String(navigation.page) });
    if (navigation.reference) params.set('riferimento', navigation.reference);
    const requestUrl = url + (url.includes('?') ? '&' : '?') + params;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const response = await fetch(requestUrl, { cache: 'no-store', signal: controller.signal });
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : inboxError);
        const page = feedbackInboxSchema.safeParse(body);
        if (!page.success) throw new Error(inboxError);
        if (controller.signal.aborted) return;
        setHasMore(page.data.has_more);
        setItems(previous => {
          if (navigation.page === 1) return page.data.items;
          const known = new Set(previous.map(item => item.id));
          return [...previous, ...page.data.items.filter(item => !known.has(item.id))];
        });
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof TypeError || !(failure instanceof Error) ? inboxError : failure.message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [url, navigation]);

  return <section className="panel" aria-labelledby="feedback-inbox-heading">
    <header className="panel-header"><div><h2 id="feedback-inbox-heading">Segnalazioni ricevute</h2></div></header>
    <div className={styles.body}>
      <form className={styles.referenceSearch} onSubmit={event => {
        event.preventDefault();
        const nextReference = reference.trim();
        if (nextReference !== navigation.reference) setItems([]);
        setHasMore(false);
        setNavigation(current => ({ page: 1, attempt: current.attempt + 1, reference: nextReference }));
      }}>
        <label className={styles.field} htmlFor="feedback-reference">Cerca per riferimento
          <input id="feedback-reference" value={reference} onChange={event => setReference(event.target.value)} maxLength={36}/>
        </label>
        <button type="submit" className="button secondary">Cerca</button>
        {navigation.reference && <button type="button" className="button secondary" onClick={() => {
          setReference('');
          setItems([]);
          setNavigation({ page: 1, attempt: 0, reference: '' });
        }}>Mostra tutte</button>}
      </form>
      {error && <div className={`load-error ${styles.inboxError}`}>
        <span role="alert">{error}</span>
        <button type="button" className="button secondary" onClick={() => setNavigation(current => ({ ...current, attempt: current.attempt + 1 }))}>
          Riprova
        </button>
      </div>}
      {items.length > 0 && <ul className={styles.list} aria-busy={loading}>
        {items.map(item => <li key={item.id}>
          <details className={styles.item} open={navigation.reference ? true : undefined}>
            <summary>
              <span className={styles.itemSummary}>
                <strong>{item.title}</strong>
                <span className={styles.itemMeta}>
                  <span className={`${styles.kind} ${item.kind === 'bug' ? tones.danger : tones.info}`}>{feedbackKindLabels[item.kind]}</span>
                  <time dateTime={item.created_at}>{dateTime.format(new Date(item.created_at))}</time>
                </span>
              </span>
              <ChevronDown size={18} aria-hidden="true"/>
            </summary>
            <div className={styles.itemContent}>
              <p className={styles.hint}>{item.organization_name ?? 'Azienda non disponibile'} · {item.reporter_email ?? 'Utente non disponibile'}</p>
              <p className={styles.itemDescription}>{item.description}</p>
              <p className={styles.hint}>Riferimento {item.id}</p>
            </div>
          </details>
        </li>)}
      </ul>}
      <div className={styles.hint} role="status">
        {loading ? 'Caricamento segnalazioni…' : !error && !items.length
          ? navigation.reference ? 'Nessuna segnalazione per questo riferimento.' : 'Nessuna segnalazione ricevuta.' : ''}
      </div>
      {(hasMore || navigation.page > 1) && <div className={styles.actions}>
        <button type="button" className="button secondary" aria-disabled={loading || Boolean(error) || !hasMore}
          onClick={() => {
            if (loading || error || !hasMore) return;
            setLoading(true);
            setNavigation(current => ({ ...current, page: current.page + 1, attempt: 0 }));
          }}>{hasMore ? 'Carica altre segnalazioni' : 'Tutte le segnalazioni caricate'}</button>
      </div>}
    </div>
  </section>;
}
