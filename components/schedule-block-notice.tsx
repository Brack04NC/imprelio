'use client';

import { TriangleAlert } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { attendanceKindLabels } from '@/lib/attendance';
import { formatDate } from '@/lib/domain';
import type { ScheduleBlock } from '@/lib/schedule-block';
import styles from './schedule-conflict-notice.module.css';

const dateOptions = { day: 'numeric', month: 'long', year: 'numeric' } as const;
const resourceLabels = { person: 'Persona', equipment: 'Attrezzatura', vehicle: 'Veicolo' };
const recovery = {
  absence: 'Scegli un’altra persona o una fascia libera.',
  maintenance: 'Scegli un altro veicolo o una data fuori dal periodo di manutenzione.',
  insufficient_stock: 'Riduci la quantità, scegli un’altra attrezzatura o modifica la fascia.',
  unavailable: 'Scegli un’altra risorsa o modifica la data e gli orari.',
  occupied: 'Scegli un altro orario o una risorsa libera.',
};

function blockReason(block: ScheduleBlock) {
  switch (block.reason) {
    case 'absence': return block.absence_kind ? `Assenza registrata · ${attendanceKindLabels[block.absence_kind]}` : 'Assenza registrata';
    case 'maintenance': return 'In manutenzione';
    case 'insufficient_stock': return 'Quantità disponibile insufficiente';
    case 'unavailable': return 'Non disponibile';
    case 'occupied': return 'Già assegnato';
  }
}

export function ScheduleBlockNotice({ block, reason, children }: { block: ScheduleBlock; reason?: string; children?: ReactNode }) {
  const heading = useRef<HTMLParagraphElement>(null);
  useEffect(() => { heading.current?.focus(); }, [block]);
  const date = formatDate(block.work_date, dateOptions);
  const times = block.start_time && block.end_time ? ` · ${block.start_time}–${block.end_time}` : '';
  const maintenance = block.maintenance_from && block.maintenance_to
    ? `${formatDate(block.maintenance_from, dateOptions)} – ${formatDate(block.maintenance_to, dateOptions)}` : '';
  return <section className={`${styles.notice} ${styles.blocked}`}>
    <p ref={heading} tabIndex={-1} className={styles.title}>
      <TriangleAlert size={20} aria-hidden="true"/>
      <strong>Assegnazione bloccata</strong>
    </p>
    <p>{resourceLabels[block.resource_kind]} <strong>{block.resource_name}</strong></p>
    <p><strong>{reason ?? blockReason(block)}</strong> · {date}{times}</p>
    {block.site_title && <p>Cantiere {block.site_title}</p>}
    {maintenance && <p>Periodo di manutenzione {maintenance}</p>}
    {children}
    <p>{recovery[block.reason]}</p>
  </section>;
}

export function ScheduleBlockButtons({ onEdit, onCancel }: { onEdit: () => void; onCancel: () => void }) {
  return <>
    <button className="button primary" type="button" onClick={onEdit}>Vai alla modifica</button>
    <button className="button secondary" type="button" onClick={onCancel}>Annulla inserimento</button>
  </>;
}
