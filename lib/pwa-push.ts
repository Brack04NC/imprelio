import { z } from 'zod';
import { notificationOccurrenceKey, type NotificationItem } from './notifications.ts';

export const pwaPushDeviceCookie = 'imprelio_push_device';
export const pwaPushCategories = ['agenda', 'workers', 'vehicles', 'deadlines'] as const;
export const pwaPushCategoryLabels: Record<PwaPushCategory, string> = {
  agenda: 'Interventi e agenda',
  workers: 'Scadenze del personale',
  vehicles: 'Scadenze dei veicoli',
  deadlines: 'Scadenze amministrative',
};
export type PwaPushCategory = typeof pwaPushCategories[number];
const pushCategory = z.enum(pwaPushCategories);
const categories = z.array(pushCategory).min(1).max(pwaPushCategories.length)
  .refine(items => new Set(items).size === items.length);

export function isSupportedPushEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    if (url.href !== endpoint || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return false;
    const host = url.hostname;
    if (host === 'fcm.googleapis.com') return url.pathname.startsWith('/fcm/send/');
    if (host === 'updates.push.services.mozilla.com' || host === 'push.services.mozilla.com') return url.pathname.startsWith('/wpush/');
    if (host === 'web.push.apple.com') return url.pathname.length > 1;
    return /^[a-z0-9-]+\.notify\.windows\.com$/.test(host) && url.pathname.startsWith('/w/');
  } catch {
    return false;
  }
}

const subscription = z.object({
  endpoint: z.string().max(2048).refine(isSupportedPushEndpoint),
  keys: z.object({
    p256dh: z.string().regex(/^B[A-Za-z0-9_-]{86}$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  }),
});

export const pwaPushAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('configure'), enabled: z.boolean() }),
  z.object({ action: z.literal('subscribe'), subscription, categories }),
  z.object({ action: z.literal('unsubscribe') }),
]);
export const pwaPushPreferences = z.object({ enabled: z.boolean(), subscribed: z.boolean(), categories });
export type PwaPushPreferences = z.infer<typeof pwaPushPreferences>;
export const agendaReminderHealth = z.object({
  state: z.enum(['waiting', 'working', 'delayed', 'failed']),
  lastSuccessAt: z.iso.datetime({ offset: true }).nullable(),
});
export const pwaPushStatus = pwaPushPreferences.extend({
  publicKey: z.string().nullable(),
  agendaReminders: agendaReminderHealth.optional(),
});
export type PwaPushStatus = z.infer<typeof pwaPushStatus>;

const deliveryPaths = /^\/(agenda|notifiche|gestione\/(amministrazione|magazzino|operai\/[0-9a-f-]{36}\/scadenze))$/;

export function pwaPushDestination(href: string, org: string) {
  const base = new URL('https://imprelio.invalid');
  let url: URL;
  try { url = new URL(href, base); }
  catch { url = new URL('/notifiche', base); }
  if (!href.startsWith('/') || url.origin !== base.origin || !deliveryPaths.test(url.pathname)) url = new URL('/notifiche', base);
  url.searchParams.set('azienda', org);
  return url.pathname + url.search;
}

function agendaReminderPath(date: string, org: string, intervention?: string) {
  const query = new URLSearchParams({ periodo: 'data', data: date });
  if (intervention) query.set('intervento', intervention);
  return pwaPushDestination('/agenda?' + query, org);
}

export function agendaReminderDestination(date: string, occurrence: string, org: string) {
  const id = /^agenda-reminder:([^|]+)\|/.exec(occurrence)?.[1];
  return agendaReminderPath(date, org, z.uuid().safeParse(id).data);
}

export function agendaReminderReturnPath(value: unknown) {
  if (typeof value !== 'string' || value.length > 200 || !value.startsWith('/agenda?')) return null;
  const query = new URLSearchParams(value.slice('/agenda?'.length));
  const parsed = z.object({ data: z.iso.date(), intervento: z.uuid(), azienda: z.uuid() }).safeParse({
    data: query.get('data'), intervento: query.get('intervento'), azienda: query.get('azienda'),
  });
  if (query.get('periodo') !== 'data' || !parsed.success) return null;
  return agendaReminderPath(parsed.data.data, parsed.data.azienda, parsed.data.intervento);
}

export function urgentPushCandidates(items: NotificationItem[], categories: readonly PwaPushCategory[]) {
  return new Map(items.filter(item => item.priority === 'urgent' && categories.some(category => category === item.category))
    .map(item => [notificationOccurrenceKey(item), item]));
}
