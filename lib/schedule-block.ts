import { z } from 'zod';
import type { StaffAvailabilityConflict } from './staff-availability.ts';

const hour = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const endHour = z.union([hour, z.literal('24:00')]);
const blockSchema = z.object({
  resource_name: z.string().trim().min(1),
  resource_kind: z.enum(['person', 'equipment', 'vehicle']),
  reason: z.enum(['absence', 'maintenance', 'unavailable', 'insufficient_stock', 'occupied']),
  work_date: z.iso.date(),
  site_title: z.string().trim().min(1).nullish(),
  start_time: hour.nullish(),
  end_time: endHour.nullish(),
  absence_kind: z.enum(['vacation', 'leave', 'sick', 'rest', 'other']).nullish(),
  maintenance_from: z.iso.date().nullish(),
  maintenance_to: z.iso.date().nullish(),
});

export type ScheduleBlock = z.infer<typeof blockSchema>;
export const scheduleBlockMessage = 'La risorsa non può essere assegnata nella fascia scelta.';

export class ScheduleBlockError extends Error {
  readonly block: ScheduleBlock;

  constructor(block: ScheduleBlock) {
    super(scheduleBlockMessage);
    this.block = block;
    this.name = 'ScheduleBlockError';
  }
}

export function parseScheduleBlock(value: unknown): ScheduleBlock | null {
  const result = blockSchema.safeParse(value);
  return result.success ? result.data : null;
}

export function scheduleBlockFromStaffAvailability(conflict: StaffAvailabilityConflict): ScheduleBlock {
  return {
    resource_name: conflict.person_name,
    resource_kind: 'person',
    reason: 'absence',
    work_date: conflict.work_date,
    start_time: conflict.start_time,
    end_time: conflict.end_time,
    absence_kind: conflict.absence?.kind,
  };
}

export function scheduleBlockFailure(error: unknown): ScheduleBlock | null {
  const problem = error as { code?: string; details?: string } | null;
  if (problem?.code !== 'PZ068') return null;
  try {
    return parseScheduleBlock(JSON.parse(problem.details ?? 'null'));
  } catch {
    return null;
  }
}
