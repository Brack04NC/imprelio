'use client';

import { Archive, Download, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Identity } from '@/lib/domain';
import { BackupRestore } from './backup-restore';
import styles from './backup-settings.module.css';

export function BackupSettings({ identity, getPreferences }: { identity: Identity; getPreferences?: () => unknown }) {
  const [progress, setProgress] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); active.current = null; }, [identity.org.id]);

  async function download() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setProgress('Preparazione dei dati…');
    setStatus('');
    setError('');
    try {
      const preferences = getPreferences?.();
      const { downloadWorkspaceBackup } = await import('@/lib/backup-client');
      const result = await downloadWorkspaceBackup(identity, preferences, (current, total) => setProgress(`Allegati ${current} di ${total}…`), controller.signal);
      if (controller.signal.aborted) return;
      if (result.missing || result.unavailable) {
        const details = [result.missing && `${result.missing} ${result.missing === 1 ? 'allegato' : 'allegati'}`,
          result.unavailable && `${result.unavailable} ${result.unavailable === 1 ? 'sorgente dati' : 'sorgenti dati'}`].filter(Boolean).join(' e ');
        setStatus(`Download avviato. Il manifesto indica gli elementi mancanti (${details}).`);
      } else setStatus('Download del backup avviato.');
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error && failure.name !== 'ZodError'
        ? failure.message : 'Impossibile preparare il backup. Riprova.');
    } finally {
      if (active.current === controller) {
        active.current = null;
        setProgress('');
      }
    }
  }

  return <section className={`panel ${styles.panel}`} aria-labelledby="settings-backup-title">
    <div className={styles.intro}>
      <span className={styles.icon}><Archive aria-hidden="true" size={19}/></span>
      <div><h2 id="settings-backup-title">Backup dati e impostazioni</h2>
        <p>{identity.demo ? 'Scarica i dati della demo, le preferenze e i documenti salvati in questo browser.'
          : 'Scarica dati aziendali, preferenze di interfaccia e originali archiviati in un file ZIP.'}</p></div>
    </div>
    {identity.org.role === 'admin' ? <>
      <button type="button" className="button secondary" disabled={Boolean(progress)} onClick={() => void download()}>
        {progress ? <LoaderCircle className={styles.spinner} size={17} aria-hidden="true"/> : <Download size={17} aria-hidden="true"/>}
        Scarica backup
      </button>
      {progress && <button type="button" className="button secondary" onClick={() => {
        active.current?.abort();
        setStatus('Backup annullato.');
      }}>Annulla</button>}
      <p className={styles.info}>Il manifesto elenca i dati inclusi. Il backup esclude account, credenziali, link pubblici e contenuti nel cestino.</p>
      <span className={styles.status} role="status" aria-live="polite">{progress || status}</span>
      {error && <p className="form-error" role="alert">{error}</p>}
      <BackupRestore key={identity.org.id} identity={identity}/>
    </> : <p className={styles.info}>L’esportazione è riservata agli amministratori dell’azienda.</p>}
  </section>;
}
