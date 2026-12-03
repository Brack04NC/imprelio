'use client';

import { useEffect, useRef, useState } from 'react';
import { attendanceKindLabels } from '@/lib/attendance';
import { formatDate } from '@/lib/domain';
import type { StaffAvailabilityConflict } from '@/lib/staff-availability';
import styles from './staff-availability-notice.module.css';

export function StaffAvailabilityNotice({ conflict, orgId }: { conflict: StaffAvailabilityConflict; orgId: string }) {
  const heading = useRef<HTMLParagraphElement>(null);
  useEffect(() => { heading.current?.focus(); }, [conflict]);

  const day = formatDate(conflict.work_date, { day: 'numeric', month: 'long', year: 'numeric' });
  const times = conflict.start_time && conflict.end_time ? `${conflict.start_time}–${conflict.end_time}` : 'giornata intera';
  const absence = conflict.absence;

  return <section className={styles.notice}>
    <p ref={heading} tabIndex={-1} className="form-error" role="alert">
      <strong>{conflict.person_name} non è disponibile.</strong> {day} · {times}{absence && ` · ${attendanceKindLabels[absence.kind]}`}
    </p>
    <p>Scegli un orario libero o un’altra persona. Dopo una rettifica puoi riprovare con questa bozza.</p>
    <StaffAvailabilityActions conflict={conflict} orgId={orgId}/>
  </section>;
}

export function StaffAvailabilityActions({ conflict, orgId }: { conflict: StaffAvailabilityConflict; orgId: string }) {
  const request = useRef<HTMLTextAreaElement>(null);
  const [requestText, setRequestText] = useState('');
  useEffect(() => { setRequestText(''); }, [conflict]);
  useEffect(() => { if (requestText) request.current?.focus(); }, [requestText]);

  const day = formatDate(conflict.work_date, { day: 'numeric', month: 'long', year: 'numeric' });
  const times = conflict.start_time && conflict.end_time ? `${conflict.start_time}–${conflict.end_time}` : 'giornata intera';
  const absence = conflict.absence;
  const absenceUrl = absence && '/gestione/presenze?' + new URLSearchParams({
    azienda: orgId, mese: conflict.work_date.slice(0, 7), giorno: conflict.work_date,
    persona: absence.person_id, assenza: absence.entry_id,
  });
  return <div className={styles.notice}>
    {absenceUrl ? <a href={absenceUrl} target="_blank" rel="noopener" className="button secondary">Apri assenza in una nuova scheda</a>
      : <><button type="button" className="button secondary" onClick={() => setRequestText(
        `Chiedo una verifica della disponibilità di ${conflict.person_name} per il ${day}, ${times}, per completare un’assegnazione.`
      )}>Prepara richiesta di rettifica</button>
        {requestText && <label>Copia il testo e invialo all’ufficio personale
          <textarea ref={request} readOnly rows={3} value={requestText} onFocus={event => event.currentTarget.select()}/>
        </label>}
      </>}
  </div>;
}
