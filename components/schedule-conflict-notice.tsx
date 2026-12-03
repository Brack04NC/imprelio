'use client';

import { useEffect, useRef } from 'react';
import { TriangleAlert } from 'lucide-react';
import { formatDate } from '@/lib/domain';
import type { ScheduleConflictPayload } from '@/lib/schedule-conflicts';
import styles from './schedule-conflict-notice.module.css';

export function ScheduleConflictNotice({ conflict }: { conflict: ScheduleConflictPayload }) {
  const title = useRef<HTMLParagraphElement>(null);

  useEffect(() => { title.current?.focus(); }, [conflict.token]);

  return <section className={styles.notice}>
    <p ref={title} tabIndex={-1} className={styles.title}>
      <TriangleAlert size={20} aria-hidden="true"/>
      <strong>Sovrapposizione di orari</strong>
    </p>
    <ul>
      {conflict.conflicts.map((row, index) => {
        const date = formatDate(row.date, { day: 'numeric', month: 'long', year: 'numeric' });
        const times = row.start_time && row.end_time ? row.start_time + '–' + row.end_time : 'Giornata intera';
        return <li key={JSON.stringify([row.source, row.source_id, row.resource_id, row.site_id, row.date, times, index])}>
          <strong>{row.resource_title}</strong>
          <span>{row.site_title} · {row.source === 'programme' ? 'Programma' : 'Calendario'}</span>
          <span>{date} · {times}</span>
        </li>;
      })}
    </ul>
    {conflict.total && conflict.total > conflict.conflicts.length
      ? <p>Mostrate {conflict.conflicts.length} di {conflict.total} sovrapposizioni.</p> : null}
    <p>Se continui, entrambi gli impegni restano visibili. Nelle proposte di presenza le ore sovrapposte vanno all’intervento del Calendario.</p>
  </section>;
}
