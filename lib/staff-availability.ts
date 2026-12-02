import { z } from 'zod';

const minute = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable();
const staffAvailabilitySchema = z.object({
  person_name: z.string().min(1),
  work_date: z.iso.date(),
  start_time: minute,
  end_time: minute,
  absence: z.object({
    entry_id: z.uuid(),
    person_id: z.uuid(),
    kind: z.enum(['vacation', 'leave', 'sick', 'rest', 'other']),
  }).optional(),
});

export type StaffAvailabilityConflict = z.infer<typeof staffAvailabilitySchema>;
export const staffAvailabilityMessage = 'La persona non è disponibile nelle ore selezionate.';

export class StaffAvailabilityError extends Error {
  readonly conflict: StaffAvailabilityConflict;

  constructor(conflict: StaffAvailabilityConflict) {
    super(staffAvailabilityMessage);
    this.conflict = conflict;
  }
}

export function parseStaffAvailabilityConflict(value: unknown) {
  const parsed = staffAvailabilitySchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function staffAvailabilityFailure(error: unknown) {
  const problem = error as { code?: string; details?: string } | null;
  if (problem?.code !== 'PZ059') return null;
  try {
    return { conflict: parseStaffAvailabilityConflict(JSON.parse(problem.details ?? 'null')) };
  } catch {
    return {};
  }
}
