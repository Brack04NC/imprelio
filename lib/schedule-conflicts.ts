import { z } from 'zod';

const startTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable();
const endTime = z.string().regex(/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/).nullable();
export const scheduleConflictToken = z.string().regex(/^[0-9a-f]{32}$/);
const conflictSchema = z.object({
  source: z.enum(['programme', 'intervention', 'absence']),
  source_id: z.uuid().nullable(),
  resource_kind: z.enum(['person', 'crew', 'equipment', 'vehicle']),
  resource_id: z.uuid(),
  resource_title: z.string().min(1),
  site_id: z.uuid().nullable(),
  site_title: z.string().min(1),
  date: z.iso.date(),
  start_time: startTime,
  end_time: endTime,
  absence_kind: z.enum(['vacation', 'leave', 'sick', 'rest', 'other']).nullish(),
  available_slots: z.array(z.object({ start_time: startTime.unwrap(), end_time: endTime.unwrap() })).optional(),
});
const payloadSchema = z.object({
  token: scheduleConflictToken,
  conflicts: conflictSchema.array().min(1).max(100),
  total: z.number().int().min(1).optional(),
});

export type ScheduleConflict = z.infer<typeof conflictSchema>;
export type ScheduleConflictPayload = z.infer<typeof payloadSchema>;
export const scheduleConflictMessage = 'Una o più persone sono assenti per parte della fascia scelta.';

export class ScheduleConflictError extends Error {
  readonly conflict: ScheduleConflictPayload;

  constructor(conflict: ScheduleConflictPayload) {
    super(scheduleConflictMessage);
    this.name = 'ScheduleConflictError';
    this.conflict = conflict;
  }
}

export function parseScheduleConflict(value: unknown): ScheduleConflictPayload | null {
  const parsed = payloadSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function scheduleConflictFailure(error: unknown): ScheduleConflictPayload | null {
  const problem = error as { code?: string; details?: string } | null;
  if (problem?.code !== 'P0420') return null;
  try {
    return parseScheduleConflict(JSON.parse(problem.details ?? 'null'));
  } catch {
    return null;
  }
}
