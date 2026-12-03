import { z } from 'zod';

const path = '/gestione/presenze';
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const uuid = z.uuid().toLowerCase();
export const attendanceReviewStates = ['all', 'pending', 'issues', 'planned'] as const;
const reviewState = z.enum(attendanceReviewStates);
export type AttendanceReviewState = z.infer<typeof reviewState>;

export function parseAttendanceReview(overview: unknown, site: unknown, state: unknown) {
  return overview === 'mese' ? {
    site: uuid.safeParse(site).data ?? '',
    state: reviewState.safeParse(state).data ?? 'all',
  } : undefined;
}

export function attendanceReturnDay(month: string, value: unknown) {
  const day = z.iso.date().safeParse(value).data;
  return day?.startsWith(month) ? day : undefined;
}

export function attendanceReturnPath(value: unknown) {
  if (typeof value !== 'string' || value.length > 512 || !value.startsWith(path + '?')) return undefined;
  const search = new URLSearchParams(value.slice(path.length + 1));
  const month = search.get('mese');
  if (!month || month.startsWith('0000-') || !monthPattern.test(month)) return undefined;
  const day = attendanceReturnDay(month, search.get('giorno'));
  if (!day) return undefined;

  const result = new URLSearchParams({ mese: month, giorno: day });
  const person = uuid.safeParse(search.get('persona')).data;
  if (person) result.set('persona', person);
  const review = parseAttendanceReview(search.get('vista'), search.get('cantiere'), search.get('stato'));
  if (review) {
    result.set('vista', 'mese');
    if (review.site) result.set('cantiere', review.site);
    if (review.state !== 'all') result.set('stato', review.state);
  }
  return `${path}?${result}`;
}
