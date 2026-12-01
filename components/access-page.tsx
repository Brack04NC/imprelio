'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { StatusToast } from './feedback-toast';
import { ArrowUpRight, Building2, Mail, Plus, Users } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { requestWorkspace } from '@/lib/client-api';
import { demoKey, getDemo, getDemoBacking, updateDemo } from '@/lib/demo';
import { actionSchema, type Access, type Action, type Identity, type Member } from '@/lib/domain';
import { demoMemberProfileChange, memberProfileAliasMaxLength, memberProfileIconLabels, memberProfileIcons, type MemberProfileIcon } from '@/lib/member-profile';
import { Drawer } from './editor';
import { Shell } from './shell';
import { UserAvatar } from './user-avatar';
import styles from './access-page.module.css';

function memberStatus(person: Member) {
  return (person.role === 'admin' ? 'Amministratore' : 'Coordinatore') + ' · ' + (person.active ? 'Attivo' : 'Disattivato');
}

function memberDefaultName(person: Member, identity: Identity) {
  return person.email === identity.email ? identity.name : person.email.split('@')[0];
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

export function AccessPage({ identity, initial, today, platformAccess }: {
  identity: Identity; initial: Access; today: string; platformAccess: boolean;
}) {
  const router = useRouter();
  const [access, setAccess] = useState(initial);
  const [invite, setInvite] = useState(false);
  const [profile, setProfile] = useState<Member | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const inFlight = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => { if (identity.demo) setAccess(getDemo(today).access); }, [identity.demo, today]);
  function close() { setInvite(false); setProfile(null); setError(''); requestAnimationFrame(() => trigger.current?.focus()); }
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
      else setNotice(action.action === 'invite' ? (identity.demo ? 'Invito aggiunto nella demo.' : 'Email di invito inviata.') : 'Accesso aggiornato.');
      if (invite || profile) close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Operazione non riuscita.');
      if (action.action === 'invite' && !identity.demo) {
        try { setAccess(await requestWorkspace<Access>(query)); } catch { /* Keep the last retrieved list. */ }
      }
    } finally { setBusy(false); inFlight.current = false; }
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = actionSchema.safeParse({ action: 'invite', email: String(new FormData(event.currentTarget).get('email') ?? '').trim() });
    if (result.success) void run(result.data);
    else setError('Inserisci un indirizzo email valido.');
  }

  return <Shell identity={identity} section="accessi">
    <section className="page-header"><div><h1>Gestione accessi</h1><p>Invita i coordinatori e gestisci gli accessi all’azienda.</p></div><button className="button primary" aria-haspopup="dialog" onClick={event => { trigger.current = event.currentTarget; setError(''); setInvite(true); }}><Plus size={19}/> Invita coordinatore</button></section>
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
    {error && !invite && !profile && <p role="alert" className="form-error">{error}</p>}
    <section className="panel access-panel">
      <header className="panel-header"><div><h2>Utenti</h2><p>{access.members.length} profili</p></div><span className="agenda-heading-icon"><Users size={20}/></span></header>
      <ul className={`access-list ${styles.members}`}>{access.members.map(person => <li key={person.user_id}>
        <UserAvatar name={person.profile_alias || memberDefaultName(person, identity)} icon={person.profile_icon}/>
        <div><strong>{person.profile_alias || person.email}</strong>{person.profile_alias && <small>{person.email}</small>}<small>{memberStatus(person)}</small></div>
        <span className={styles.actions}>
          <button className="button secondary" disabled={busy} aria-haspopup="dialog" aria-label={`Modifica profilo di ${person.email}`}
            onClick={event => { trigger.current = event.currentTarget; setError(''); setProfile(person); }}>Modifica profilo</button>
          {person.role === 'coordinator' && <button className="button secondary" disabled={busy} onClick={() => run({ action: 'member', id: person.user_id, active: !person.active })}>{person.active ? 'Disattiva' : 'Riattiva'}</button>}
        </span>
      </li>)}</ul>
    </section>
    <section className="panel access-panel">
      <header className="panel-header"><div><h2>Inviti in attesa</h2><p>{access.invitations.length} {access.invitations.length === 1 ? 'invito' : 'inviti'}</p></div><span className="agenda-heading-icon"><Mail size={20}/></span></header>
      {access.invitations.length ? <ul className="access-list">{access.invitations.map(entry => <li key={entry.email}><div><strong>{entry.email}</strong></div><button className="button secondary" disabled={busy} onClick={() => run({ action: 'invite', email: entry.email })}>Reinvia</button></li>)}</ul> : <div className="empty">Nessun invito in attesa.</div>}
    </section>
    {invite && <Drawer title="Invita coordinatore" busy={busy} onClose={close}>
      <form onSubmit={send} className="editor-form"><fieldset className="form-grid drawer-fields" disabled={busy}>
        <label>Indirizzo email <input autoFocus required name="email" type="email" maxLength={254} placeholder="nome@azienda.it"/></label>
        {error && <p className="form-error" role="alert">{error}</p>}
      </fieldset><footer className="drawer-footer"><button type="button" className="button secondary" disabled={busy} onClick={close}>Annulla</button><button className="button primary" disabled={busy}>{busy ? 'Invio…' : 'Invia invito'}</button></footer></form>
    </Drawer>}
    {profile && <MemberProfileEditor key={profile.user_id} person={profile} defaultName={memberDefaultName(profile, identity)}
      busy={busy} error={error} onClose={close} onSave={(alias, icon) => {
        const result = actionSchema.safeParse({ action: 'memberProfile', id: profile.user_id, profile_alias: alias, profile_icon: icon });
        if (result.success) void run(result.data);
        else setError('Controlla l’alias inserito e riprova.');
      }}/>}
  </Shell>;
}
