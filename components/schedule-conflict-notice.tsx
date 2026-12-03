'use client';

import { useEffect, useRef } from 'react';
import { TriangleAlert } from 'lucide-react';
import { attendanceKindLabels } from '@/lib/attendance';
import { formatDate } from '@/lib/domain';
import type { ScheduleBlock } from '@/lib/schedule-block';
import type { ScheduleConflictPayload } from '@/lib/schedule-conflicts';
import styles from './schedule-conflict-notice.module.css';

const dateOptions = { day: 'numeric', month: 'long', year: 'numeric' } as const;

export const scheduleAbsenceConfirmLabel = 'Continua con disponibilità ridotta';

export function occupiedBookingBlock(conflict: ScheduleConflictPayload): ScheduleBlock | null {
  const booking = conflict.conflicts.find(row => row.source !== 'absence');
  if (!booking) return null;
  return {
    resource_name: booking.resource_title,
    resource_kind: booking.resource_kind === 'crew' ? 'person' : booking.resource_kind,
    reason: 'occupied',
    work_date: booking.date,
    start_time: booking.start_time,
    end_time: booking.end_time,
    site_title: booking.site_title,
  };
}

export function ScheduleConflictNotice({ conflict }: { conflict: ScheduleConflictPayload }) {
  const title = useRef<HTMLParagraphElement>(null);

  useEffect(() => { title.current?.focus(); }, [conflict.token]);

  return <section className={styles.notice}>
    <p ref={title} tabIndex={-1} className={styles.title}>
      <TriangleAlert size={20} aria-hidden="true"/>
      <strong>Disponibilità parziale</strong>
    </p>
    <ul>
      {conflict.conflicts.map((row, index) => {
        const day = formatDate(row.date, dateOptions);
        const intersection = row.start_time && row.end_time ? `${row.start_time}–${row.end_time}` : 'Giornata intera';
        const absence = row.absence_kind ? attendanceKindLabels[row.absence_kind] : 'Assenza registrata';
        const available = row.available_slots?.map(slot => `${slot.start_time}–${slot.end_time}`).join(', ');
        return <li key={`${row.resource_id}:${row.date}:${intersection}:${index}`}>
          <strong>{row.resource_title}</strong>
          <span>{absence} · {day}</span>
          <span>Fascia esclusa {intersection}</span>
          {available && <span>Fasce disponibili {available}</span>}
        </li>;
      })}
    </ul>
    {conflict.total && conflict.total > conflict.conflicts.length
      ? <p>Mostrate {conflict.conflicts.length} di {conflict.total} fasce di assenza.</p> : null}
    <p>Conferma gli orari dell’attività e assegna alle persone indicate solo le fasce libere.</p>
  </section>;
}
