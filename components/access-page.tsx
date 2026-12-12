'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { StatusToast } from './feedback-toast';
import { ArrowUpRight, Building2, Mail, Plus, Users } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { sendMemberPasswordRecovery } from '@/app/accessi/password-actions';
import { requestWorkspace } from '@/lib/client-api';
import { demoKey, getDemo, getDemoBacking, updateDemo } from '@/lib/demo';
import { actionSchema, invitationValidityMs, type Access, type Action, type Identity, type Invitation, type Member } from '@/lib/domain';
import { managedRoles, organizationRoleLabels, type ManagedRole } from '@/lib/organization-roles';
import type { SiteOption } from '@/lib/operation-types';
import { demoMemberProfileChange, memberProfileAliasMaxLength, memberProfileIconLabels, memberProfileIcons, type MemberProfileIcon } from '@/lib/member-profile';
import { Drawer, focusOnDialogOpen } from './editor';
import { Shell } from './shell';
import { UserAvatar } from './user-avatar';
import styles from './access-page.module.css';

const invitationDate = new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Rome' });

function expiryTime(entry: Invitation, demo: boolean) {
  const timestamp = entry.expires_at ? Date.parse(entry.expires_at)
    : demo ? Date.parse(entry.created_at) + invitationValidityMs : NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
}

function memberStatus(person: Member) {
  return organizationRoleLabels[person.role] + ' · ' + (person.active ? 'Attivo' : 'Disattivato');
}

function memberDefaultName(person: Member, identity: Identity) {
  return person.email === identity.email ? identity.name : person.email.split('@')[0];
}

function canOfferPasswordRecovery(person: Member, identity: Identity) {
  const email = person.email.trim().toLowerCase();
  return !identity.demo && person.active && person.role !== 'admin' && person.user_id !== identity.accountId
    && !email.endsWith('.local') && email !== 'admin@imprelio.it';
}

function MemberProfileEditor({ person, defaultName, busy, error, onClose, onSave }: {
  person: Member; defaultName: string; busy: boolean; error: string; onClose: () => void;
  onSave: (alias: string | null, icon: MemberProfileIcon) => void;
}) {
  const [alias, setAlias] = useState(person.profile_alias ?? '');
  const [icon, setIcon] = useState<MemberProfileIcon>(person.profile_icon ?? 'initials');
  const name = alias.trim() || defaultName;
  const dirty = alias.trim() !== (person.profile_alias ?? '') || icon !== (person.profile_icon ?? 'initials');
  return <Drawer title="Modifica profilo" busy={busy} onClose={onClose}>
    <form className="editor-form" onSubmit={event => { event.preventDefault(); if (dirty && !busy) onSave(alias.trim() || null, icon); }}>
      <fieldset className="form-grid drawer-fields" disabled={busy}>
        <div className={styles.preview}>
          <UserAvatar name={name} icon={icon} className={styles.previewAvatar}/>
          <div><strong>{name}</strong><small>{person.email}</small><small>{memberStatus(person)}</small></div>
        </div>
        <div className={styles.alias}>
          <label>Alias <input name="profile_alias" autoComplete="off" value={alias} maxLength={memberProfileAliasMaxLength}
            aria-describedby="profile-alias-help" onChange={event => setAlias(event.target.value)}/></label>
          <p id="profile-alias-help">Facoltativo. Se lo lasci vuoto, il profilo mostra «{defaultName}».</p>
        </div>
        <fieldset className={styles.iconField}><legend>Icona del profilo</legend>
          <div className={styles.options}>{memberProfileIcons.map(option =>
            <label key={option} className={styles.option}>
              <input type="radio" name="profile_icon" value={option} checked={option === icon} onChange={() => setIcon(option)}/>
              <UserAvatar name={name} icon={option}/><span>{memberProfileIconLabels[option]}</span>
            </label>
          )}</div>
        </fieldset>
        <button className={`button text-button ${styles.reset}`} type="button" disabled={!alias && icon === 'initials'}
          onClick={() => { setAlias(''); setIcon('initials'); }}>Ripristina iniziali e nome predefinito</button>
        {error && <p className="form-error" role="alert">{error}</p>}
      </fieldset>
      <footer className="drawer-footer"><button type="button" className="button secondary" disabled={busy} onClick={onClose}>Annulla</button>
        <button className="button primary" type="submit" disabled={busy || !dirty}>{busy ? 'Salvataggio…' : 'Salva profilo'}</button></footer>
    </form>
  </Drawer>;
}

function MemberScopeEditor({ person, sites, rolesAvailable, busy, error, onClose, onSave }: {
  person?: Member; sites: SiteOption[]; rolesAvailable: boolean; busy: boolean; error: string;
  onClose: () => void; onSave: (action: Action) => void;
}) {
  const [role, setRole] = useState<ManagedRole>(person?.role && person.role !== 'admin' ? person.role : 'coordinator');
  const [all, setAll] = useState(person?.all_sites ?? false);
  const [selected, setSelected] = useState(person?.site_ids ?? []);
  const availableSites = new Set(sites.map(site => site.id));
  const siteIds = selected.filter(id => availableSites.has(id));
  const needsSites = role === 'foreman' && !all && !siteIds.length;
  const [validation, setValidation] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (needsSites) {
      setValidation('Seleziona almeno un cantiere o scegli tutti i cantieri.');
      return;
    }
    const scope = rolesAvailable ? { role, all_sites: role === 'foreman' && all, site_ids: role === 'foreman' && !all ? siteIds : [] } : {};
    const parsed = actionSchema.safeParse(person ? { action: 'memberRole', id: person.user_id, ...scope } :
      { action: 'invite', email: new FormData(event.currentTarget).get('email'), ...scope });
    if (parsed.success) { setValidation(''); onSave(parsed.data); }
    else setValidation('Controlla indirizzo email, ruolo e cantieri selezionati.');
  }
  return <Drawer title={person ? 'Modifica ruolo' : 'Invita utente'} busy={busy} onClose={onClose}>
    <form onSubmit={submit} className="editor-form">
      <fieldset className="form-grid drawer-fields" disabled={busy}>
        {person ? <p>{person.email}</p> : <label>Indirizzo email <input autoFocus required name="email" type="email" maxLength={254} placeholder="nome@azienda.it"/></label>}
        {rolesAvailable ? <label>Ruolo
          <select value={role} onChange={event => { setRole(event.target.value as ManagedRole); setValidation(''); }}>
            {managedRoles.map(option => <option value={option} key={option}>{organizationRoleLabels[option]}</option>)}
          </select>
        </label> : <p>Aggiorna il database alla migrazione 058 per assegnare i ruoli operativi.</p>}
        {role === 'foreman' && <fieldset className={styles.scope}>
          <legend>Cantieri assegnati</legend>
          <label><input type="checkbox" checked={all} onChange={event => setAll(event.target.checked)}/> Tutti i cantieri</label>
          {!all && (sites.length ? <div className={styles.siteList}>{sites.map(site => <label key={site.id}>
            <input type="checkbox" checked={selected.includes(site.id)} onChange={event =>
              setSelected(current => event.target.checked ? [...current, site.id] : current.filter(id => id !== site.id))}/>
            <span>{site.name}{site.city ? ' · ' + site.city : ''}</span>
          </label>)}</div> : <p>Nessun cantiere disponibile.</p>)}
        </fieldset>}
        {(validation || error) && <p className="form-error" role="alert">{validation || error}</p>}
      </fieldset>
      <footer className="drawer-footer"><button type="button" className="button secondary" disabled={busy} onClick={onClose}>Annulla</button>
        <button className="button primary" disabled={busy}>{person ? 'Salva ruolo' : 'Invia invito'}</button>
      </footer>
    </form>
  </Drawer>;
}

export function AccessPage({ identity, initial, sites, today, platformAccess }: {
  identity: Identity; initial: Access; sites: SiteOption[]; today: string; platformAccess: boolean;
}) {
  const router = useRouter();
  const [access, setAccess] = useState(initial);
  const [invite, setInvite] = useState(false);
  const [profile, setProfile] = useState<Member | null>(null);
  const [memberScope, setMemberScope] = useState<Member | null>(null);
  const [invitationToCancel, setInvitationToCancel] = useState<Invitation | null>(null);
  const [recoveryTarget, setRecoveryTarget] = useState<Member | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const inFlight = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const inviteButton = useRef<HTMLButtonElement>(null);

  useEffect(() => { if (identity.demo) setAccess(getDemo(today).access); }, [identity.demo, today]);
  function close() {
    setInvite(false); setProfile(null); setMemberScope(null); setInvitationToCancel(null); setRecoveryTarget(null); setError('');
    requestAnimationFrame(() => (trigger.current?.isConnected ? trigger.current : inviteButton.current)?.focus());
  }
  async function sendRecovery() {
    if (!recoveryTarget || inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await sendMemberPasswordRecovery(identity.org.id, recoveryTarget.user_id);
      if (result.status === 'error') setError(result.message);
      else {
        close();
        setNotice('Richiesta di recupero accettata. Il link verrà inviato all’utente.');
      }
    } catch {
      setError('Impossibile inviare il recupero password. Riprova tra poco.');
    } finally { setBusy(false); inFlight.current = false; }
  }
  async function run(action: Action) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError(''); setNotice('');
    const query = new URLSearchParams({ azienda: identity.org.id, vista: 'accessi' });
    try {
      if (identity.demo) {
        const next = updateDemo(getDemoBacking(today), action);
        localStorage.setItem(demoKey, JSON.stringify(next));
        setAccess(next.access);
        if (action.action === 'memberProfile') window.dispatchEvent(new Event(demoMemberProfileChange));
      } else {
        await requestWorkspace(query, undefined, action);
        if (action.action === 'memberProfile') {
          setAccess(current => ({ ...current, members: current.members.map(member => member.user_id === action.id
            ? { ...member, profile_alias: action.profile_alias, profile_icon: action.profile_icon } : member) }));
          router.refresh();
        } else {
          setAccess(await requestWorkspace<Access>(query));
        }
      }
      if (action.action === 'memberProfile') setNotice('Profilo aggiornato.');
      else if (action.action === 'cancelInvitation') setNotice('Invito annullato.');
      else setNotice(action.action === 'invite' ? (identity.demo ? 'Invito aggiunto nella demo.' : 'Email di invito inviata.') : 'Accesso aggiornato.');
      if (invite || profile || memberScope || invitationToCancel) close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Operazione non riuscita.');
      if (action.action === 'invite' && !identity.demo) {
        try { setAccess(await requestWorkspace<Access>(query)); } catch { /* Keep the last retrieved list. */ }
      }
    } finally { setBusy(false); inFlight.current = false; }
  }

  const rolesAvailable = identity.demo || access.rolesAvailable === true;
  const canCancelInvitation = identity.demo || access.invitationExpiryAvailable === true;
  const now = Date.now();
  const activeInvites = access.invitations.filter(entry => (expiryTime(entry, identity.demo) ?? Infinity) > now).length;

  return <Shell identity={identity} section="accessi">
    <section className="page-header"><div><h1>Gestione accessi</h1><p>Invita utenti e assegna ruoli e cantieri.</p></div><button ref={inviteButton} className="button primary" aria-haspopup="dialog" onClick={event => { trigger.current = event.currentTarget; setError(''); setInvite(true); }}><Plus size={19}/> Invita utente</button></section>
    {!identity.demo && <p className="back-link"><Link className="button text-button" href={`/accessi/cronologia?azienda=${identity.org.id}`} prefetch={false}>Cronologia delle modifiche <ArrowUpRight size={16} aria-hidden="true"/></Link></p>}
    {platformAccess && <section className="panel access-panel" aria-labelledby="platform-access-title">
      <header className="panel-header">
        <div><h2 id="platform-access-title">Aziende e utenti</h2><p>Consulta gli account e i riepiloghi delle aziende, incluse le demo.</p></div>
        <span className="agenda-heading-icon"><Building2 size={20} aria-hidden="true"/></span>
      </header>
      <div className={styles.platformLinks}>
        <Link className="button text-button" href={`/accessi/aziende?azienda=${identity.org.id}`} prefetch={false}>
          Apri panoramica <ArrowUpRight size={16} aria-hidden="true"/>
        </Link>
        <Link className="button text-button" href={`/accessi/aziende?azienda=${identity.org.id}&vista=demo`} prefetch={false}>
          Account demo <ArrowUpRight size={16} aria-hidden="true"/>
        </Link>
      </div>
    </section>}
    <StatusToast text={notice} onClose={() => setNotice('')}/>
    {error && !invite && !profile && !memberScope && !invitationToCancel && !recoveryTarget && <p role="alert" className="form-error">{error}</p>}
    <section className="panel access-panel">
      <header className="panel-header"><div><h2>Utenti</h2><p>{access.members.length} profili</p></div><span className="agenda-heading-icon"><Users size={20}/></span></header>
      <ul className={`access-list ${styles.members}`}>{access.members.map(person => <li key={person.user_id}>
        <UserAvatar name={person.profile_alias || memberDefaultName(person, identity)} icon={person.profile_icon}/>
        <div><strong>{person.profile_alias || person.email}</strong>{person.profile_alias && <small>{person.email}</small>}<small>{memberStatus(person)}</small>
          {person.role === 'foreman' && <small>{person.all_sites ? 'Tutti i cantieri' : `${person.site_ids?.length ?? 0} cantieri assegnati`}</small>}
        </div>
        <span className={styles.actions}>
          <button className="button secondary" disabled={busy} aria-haspopup="dialog" aria-label={`Modifica profilo di ${person.email}`}
            onClick={event => { trigger.current = event.currentTarget; setError(''); setProfile(person); }}>Modifica profilo</button>
          {rolesAvailable && person.role !== 'admin' && <button className="button secondary" disabled={busy} aria-haspopup="dialog"
            onClick={event => { trigger.current = event.currentTarget; setError(''); setMemberScope(person); }}>Modifica ruolo</button>}
          {canOfferPasswordRecovery(person, identity)
            && <button type="button" className="button secondary" disabled={busy} aria-haspopup="dialog"
              onClick={event => { trigger.current = event.currentTarget; setError(''); setRecoveryTarget(person); }}>
              Invia recupero password<span className="sr-only"> a {person.email}</span>
            </button>}
          {person.role !== 'admin' && <button className="button secondary" disabled={busy} onClick={() => run({ action: 'member', id: person.user_id, active: !person.active })}>{person.active ? 'Disattiva' : 'Riattiva'}</button>}
        </span>
      </li>)}</ul>
    </section>
    <section className="panel access-panel">
      <header className="panel-header"><div><h2>Inviti</h2><p>{activeInvites} in attesa</p></div><span className="agenda-heading-icon"><Mail size={20}/></span></header>
      {access.invitations.length ? <ul className={`access-list ${styles.invitations}`}>{access.invitations.map(entry => {
        const expiry = expiryTime(entry, identity.demo);
        const expired = expiry !== null && expiry <= now;
        return <li key={entry.email}>
          <div><strong>{entry.email}</strong><small>{organizationRoleLabels[entry.role ?? 'coordinator']}</small>
            {expiry !== null && <small>{expired ? 'Scaduto il ' : 'Scade il '}<time dateTime={new Date(expiry).toISOString()}>{invitationDate.format(expiry)}</time></small>}
          </div>
          <span className={styles.actions}>
            <button type="button" className="button secondary" disabled={busy}
              onClick={() => run({ action: 'invite', email: entry.email, role: entry.role, all_sites: entry.all_sites, site_ids: entry.site_ids })}>
              {expired ? 'Rinnova e invia' : 'Reinvia'}
            </button>
            {canCancelInvitation && <button type="button" className="button secondary" disabled={busy} aria-haspopup="dialog"
              onClick={event => { trigger.current = event.currentTarget; setError(''); setInvitationToCancel(entry); }}>
              Annulla invito<span className="sr-only"> a {entry.email}</span>
            </button>}
          </span>
        </li>;
      })}</ul> : <div className="empty">Nessun invito in attesa.</div>}
    </section>
    {recoveryTarget && <Drawer title="Invia recupero password" busy={busy} onClose={close} presentation="popup">
      <form className="editor-form" action={sendRecovery} aria-busy={busy}>
        <div className={`form-grid drawer-fields ${styles.recoveryDetails}`}>
          <p>Imprelio invierà all’utente un’email con il link per scegliere una nuova password.</p>
          <dl>
            <div><dt>Azienda</dt><dd>{identity.org.name}</dd></div>
            <div><dt>Utente</dt><dd>{recoveryTarget.profile_alias && <strong>{recoveryTarget.profile_alias} · </strong>}{recoveryTarget.email}</dd></div>
          </dl>
          {error && <p role="alert" className="form-error">{error}</p>}
        </div>
        <footer className={`drawer-footer ${styles.confirmationActions}`}>
          <button ref={focusOnDialogOpen} type="button" className="button secondary" disabled={busy} onClick={close}>Annulla</button>
          <button type="submit" className="button primary" disabled={busy}>{busy ? 'Invio in corso…' : 'Invia email'}</button>
        </footer>
      </form>
    </Drawer>}
    {invitationToCancel && <Drawer title="Annulla invito" busy={busy} onClose={close} presentation="popup">
      <form className="editor-form" onSubmit={event => {
        event.preventDefault();
        void run({ action: 'cancelInvitation', email: invitationToCancel.email });
      }}>
        <div className="form-grid drawer-fields">
          <p>Dopo l’annullamento, <strong>{invitationToCancel.email}</strong> non potrà usare questo invito per entrare nell’azienda.</p>
          {error && <p role="alert" className="form-error">{error}</p>}
        </div>
        <footer className={`drawer-footer ${styles.confirmationActions}`}>
          <button ref={focusOnDialogOpen} type="button" className="button secondary" disabled={busy} onClick={close}>Mantieni invito</button>
          <button type="submit" className="button primary" disabled={busy}>Conferma annullamento</button>
        </footer>
      </form>
    </Drawer>}
    {(invite || memberScope) && <MemberScopeEditor key={memberScope?.user_id ?? 'invite'} person={memberScope ?? undefined}
      sites={sites} rolesAvailable={rolesAvailable} busy={busy} error={error} onClose={close} onSave={run}/>}
    {profile && <MemberProfileEditor key={profile.user_id} person={profile} defaultName={memberDefaultName(profile, identity)}
      busy={busy} error={error} onClose={close} onSave={(alias, icon) => {
        const result = actionSchema.safeParse({ action: 'memberProfile', id: profile.user_id, profile_alias: alias, profile_icon: icon });
        if (result.success) void run(result.data);
        else setError('Controlla l’alias inserito e riprova.');
      }}/>}
  </Shell>;
}
