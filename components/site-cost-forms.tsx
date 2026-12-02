'use client';

import { useActionState, useState } from 'react';
import { saveSiteCost, type SiteCostFormState } from '@/app/gestione/consuntivo-cantieri/actions';
import { formatDate } from '@/lib/domain';
import { centsToEuroInput } from '@/lib/finance';
import { formatEuro } from '@/lib/operation-documents';
import type { SiteCostReport } from '@/lib/site-costs';
import styles from './site-cost.module.css';

function Feedback({ state }: { state: SiteCostFormState }) {
  return state.error ? <p role="alert" className="form-error">{state.error}</p>
    : state.notice ? <p role="status">{state.notice}</p> : null;
}

export function SiteBudgetForm({ org, site, from, to, budget }: {
  org: string; site: string; from: string; to: string; budget: SiteCostReport['budget'];
}) {
  const [state, submit, pending] = useActionState(saveSiteCost.bind(null, org), {});
  const [revenue, setRevenue] = useState(budget ? centsToEuroInput(budget.revenue_cents) : '');
  const [cost, setCost] = useState(budget ? centsToEuroInput(budget.cost_cents) : '');
  return <form className={styles.form} action={submit}>
    <input type="hidden" name="action" value="budget"/>
    <input type="hidden" name="site_id" value={site}/>
    <input type="hidden" name="date_from" value={from}/>
    <input type="hidden" name="date_to" value={to}/>
    <label>Ricavi previsti (€)<input name="revenue_cents" inputMode="decimal" required
      value={revenue} onChange={event => setRevenue(event.target.value)}/></label>
    <label>Costi previsti (€)<input name="cost_cents" inputMode="decimal" required
      value={cost} onChange={event => setCost(event.target.value)}/></label>
    <button className="button primary" disabled={pending}>{pending ? 'Salvataggio…' : 'Salva budget'}</button>
    <Feedback state={state}/>
  </form>;
}

export function SiteHourlyCostForm({ org, start, person }: {
  org: string; start: string; person: SiteCostReport['people'][number];
}) {
  const [state, submit, pending] = useActionState(saveSiteCost.bind(null, org), {});
  const [from, setFrom] = useState(start);
  const [cost, setCost] = useState('');
  return <details>
    <summary className={styles.summary}>Tariffe di {person.name}</summary>
    {person.rates.length > 0 && <ul className={styles.rates}>
      {person.rates.map(rate => <li key={rate.effective_from}>
        <span>Dal {formatDate(rate.effective_from, { dateStyle: 'short' })} · {formatEuro(BigInt(rate.hourly_cents))}/h</span>
        <form action={submit} onSubmit={event => {
          if (!window.confirm('Eliminare questa tariffa? Il consuntivo sarà ricalcolato con la tariffa precedente, se presente.')) event.preventDefault();
        }}>
          <input type="hidden" name="action" value="remove_rate"/>
          <input type="hidden" name="person_id" value={person.person_id}/>
          <input type="hidden" name="effective_from" value={rate.effective_from}/>
          <button className="button secondary" disabled={pending} aria-label={'Elimina tariffa dal ' + formatDate(rate.effective_from, { dateStyle: 'short' })}>Elimina</button>
        </form>
      </li>)}
    </ul>}
    <form className={styles.form} action={submit}>
      <input type="hidden" name="action" value="rate"/>
      <input type="hidden" name="person_id" value={person.person_id}/>
      <label>Valida dal<input type="date" name="effective_from" value={from} onChange={event => setFrom(event.target.value)} required/></label>
      <label>Costo orario (€)<input name="hourly_cents" inputMode="decimal" value={cost} onChange={event => setCost(event.target.value)} required/></label>
      <button className="button primary" disabled={pending}>{pending ? 'Salvataggio…' : 'Salva tariffa'}</button>
    </form>
    <p>Inserisci la stessa data per correggere una tariffa esistente.</p>
    <Feedback state={state}/>
  </details>;
}
