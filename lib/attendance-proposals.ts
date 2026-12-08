import { z } from 'zod';
import { maxAttendanceBatchEntries } from './attendance.ts';

export const attendanceProposalReasons = {
  missing_person: 'Indica chi ha svolto l’intervento.',
  missing_roster: 'Aggiungi i componenti della squadra per questa data.',
  unavailable_person: 'Il profilo della persona non è disponibile.',
  missing_hours: 'Completa gli orari di inizio e fine.',
  confirmed_elsewhere: 'In questa fascia è già registrato del lavoro in un altro luogo.',
  registered_absence: 'L’orario si sovrappone a un’assenza registrata.',
  multiple_sites: 'Nella stessa fascia sono previsti più cantieri.',
  source_changed: 'Il Programma o l’intervento è cambiato dopo la conferma.',
} as const;

export type AttendanceProposalPeriod = { start_time: string; end_time: string };

export type AttendanceProposal = {
  id: string;
  person_id: string;
  work_date: string;
  site_id: string | null;
  start_time: string | null;
  end_time: string | null;
  status: 'planned' | 'pending' | 'incomplete' | 'conflict';
  periods?: AttendanceProposalPeriod[];
  sources: { kind: 'programme' | 'intervention'; id: string; site_id: string }[];
  reason: keyof typeof attendanceProposalReasons | null;
};

export type AttendanceProposalPage = {
  proposals: AttendanceProposal[];
  counts: Record<string, { planned: number; pending: number; issue: number }>;
  confirmedMinutes: number | null;
  next: string | null;
  monthReview?: {
    page: number;
    total: number;
    pendingMinutes: number;
    plannedMinutes: number;
    hasTodayPlans: boolean;
  };
};

const date = z.iso.date().refine(value => !value.startsWith('0000-'));
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const attendanceProposalId = z.string().regex(/^[0-9a-f]{32}$/);
export const attendanceReview = z.strictObject({
  action: z.enum(['confirm', 'dismiss']),
  items: z.array(z.strictObject({
    id: attendanceProposalId,
    work_date: date,
    person_id: z.uuid().toLowerCase(),
    replacement: z.strictObject({
      start_time: time,
      end_time: time,
      site_id: z.uuid().toLowerCase(),
    }).refine(item => item.start_time < item.end_time).optional(),
  })).min(1).max(maxAttendanceBatchEntries),
}).refine(review => new Set(review.items.map(item => item.id)).size === review.items.length
  && (review.action === 'confirm' || review.items.every(item => !item.replacement)));
