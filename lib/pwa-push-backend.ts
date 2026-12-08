import 'server-only';

import { createECDH, createHash, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import webPush from 'web-push';
import { z } from 'zod';
import { romeDate } from './domain';
import { romeTime } from './vehicle-periods';
import { readUrgentNotificationItems } from './notifications-backend';
import { agendaReminderDestination, isSupportedPushEndpoint, pwaPushCategories, pwaPushDestination, urgentPushCandidates } from './pwa-push';

export function pwaPushCredentials() {
  const publicKey = process.env.IMPRELIO_VAPID_PUBLIC_KEY;
  const privateKey = process.env.IMPRELIO_VAPID_PRIVATE_KEY;
  const subject = process.env.IMPRELIO_VAPID_SUBJECT;
  const secret = process.env.CRON_SECRET;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SECRET_KEY;
  if (!secret || secret.length < 32 || !url || !serviceKey
    || !publicKey || !/^B[A-Za-z0-9_-]{86}$/.test(publicKey)
    || !privateKey || !/^[A-Za-z0-9_-]{43}$/.test(privateKey)
    || !subject || !/^(mailto:[^@\s]+@[^@\s]+|https:\/\/[^\s]+)$/.test(subject)) return null;
  try {
    const keyPair = createECDH('prime256v1');
    keyPair.setPrivateKey(Buffer.from(privateKey, 'base64url'));
    if (keyPair.getPublicKey().toString('base64url') !== publicKey) return null;
  } catch { return null; }
  return { url, serviceKey, vapidDetails: { publicKey, privateKey, subject } };
}

export { isAuthorizedCron as isAuthorizedPwaDispatch } from './cron-auth';

const subscriptionsSchema = z.array(z.object({
  id: z.uuid(),
  organization_id: z.uuid(),
  endpoint: z.string(),
  p256dh: z.string(),
  auth_secret: z.string(),
  categories: z.array(z.enum(pwaPushCategories)),
  revision: z.uuid(),
}));
type Subscription = z.infer<typeof subscriptionsSchema>[number];

type PushCredentials = NonNullable<ReturnType<typeof pwaPushCredentials>>;

function pushDatabase(credentials: PushCredentials) {
  return createClient(credentials.url, credentials.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const timeout = AbortSignal.timeout(8_000);
        return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
      },
    },
  });
}

export async function dispatchPwaPush(credentials: PushCredentials) {
  const until = Date.now() + 45_000;
  const db = pushDatabase(credentials);
  const now = new Date();
  const today = romeDate(now);
  const perOrganization = new Map<string, ReturnType<typeof readUrgentNotificationItems>>();
  const batchSize = 8;
  const maxBatches = 15;
  const totals = { checked: 0, sent: 0, expired: 0, failed: 0 };

  async function handle(subscription: Subscription) {
    const { id, organization_id: org, revision, endpoint, p256dh, auth_secret, categories } = subscription;
    const lease = randomUUID();
    async function finish(outcome: 'sent' | 'retry' | 'permanent' | 'expired') {
      const { error } = await db.rpc('imprelio_finish_pwa_push', {
        subscription: id, expected_revision: revision, dispatch_lease: lease, outcome,
      });
      if (error) throw error;
    }

    if (!isSupportedPushEndpoint(endpoint)) {
      await finish('expired');
      totals.expired++;
      return;
    }
    let items = perOrganization.get(org);
    if (!items) {
      // Today both application roles have the same read access to these sources.
      items = readUrgentNotificationItems(db, org, today, romeTime(now));
      perOrganization.set(org, items);
    }
    const candidates = urgentPushCandidates(await items, categories);
    if (Date.now() >= until) return;
    const claimed: string[] = [];
    const occurrences = [...candidates.keys()];
    // Skip past previously delivered occurrences without crowding new ones out.
    for (let first = 0; first < occurrences.length && Date.now() < until; first += 200) {
      const { data, error } = await db.rpc('imprelio_claim_pwa_push', {
        subscription: id, expected_revision: revision, dispatch_lease: lease, occurrences: occurrences.slice(first, first + 200),
      });
      if (error) throw error;
      const batch = z.array(z.object({ occurrence: z.string() })).parse(data);
      claimed.push(...batch.map(row => row.occurrence));
      if (claimed.length) break;
    }
    if (claimed.length > 0) {
      const item = claimed.length === 1 ? candidates.get(claimed[0]) : undefined;
      const url = pwaPushDestination(item?.href ?? '/notifiche', org);
      const topic = createHash('sha256').update(id + JSON.stringify(claimed.sort())).digest('base64url').slice(0, 32);
      try {
        await webPush.sendNotification({ endpoint, keys: { p256dh, auth: auth_secret } }, JSON.stringify({ url }), {
          vapidDetails: credentials.vapidDetails, TTL: 86_400, urgency: 'high', timeout: 5_000, topic,
        });
      } catch (error) {
        const status = (error as { statusCode?: number } | null)?.statusCode;
        if (status === 404 || status === 410) {
          await finish('expired');
          totals.expired++;
          return;
        }
        await finish(status === 400 || status === 413 ? 'permanent' : 'retry');
        totals.failed++;
        return;
      }
      totals.sent++;
    }
    await finish('sent');
  }

  for (let batch = 0; batch < maxBatches && Date.now() < until; batch++) {
    const { data, error } = await db.rpc('imprelio_scan_pwa_push', { maximum: batchSize });
    if (error) throw error;
    const subscriptions = subscriptionsSchema.parse(data);
    if (!subscriptions.length) break;
    totals.checked += subscriptions.length;
    const results = await Promise.allSettled(subscriptions.map(handle));
    totals.failed += results.filter(result => result.status === 'rejected').length;
    if (subscriptions.length < batchSize) break;
  }
  return totals;
}

const reminderSchema = z.array(subscriptionsSchema.element.omit({ id: true, categories: true }).extend({
  subscription_id: z.uuid(),
  occurrence: z.string(),
  due_date: z.iso.date(),
  starts_at: z.iso.datetime({ offset: true }),
}));

export async function recordAgendaReminderCheck(credentials: PushCredentials, succeeded: boolean) {
  try {
    const { error } = await pushDatabase(credentials).rpc('imprelio_record_agenda_push_check', { succeeded });
    if (error && !['PGRST202', '42883'].includes(error.code)) throw error;
  } catch {
    console.warn('Promemoria agenda: esito del servizio non registrato.');
  }
}

export async function dispatchAgendaReminders(credentials: PushCredentials) {
  const db = pushDatabase(credentials);
  const until = Date.now() + 43_000;
  const totals = { checked: 0, sent: 0, expired: 0, failed: 0 };

  for (let batch = 0; batch < 15 && Date.now() < until; batch++) {
    const lease = randomUUID();
    const batchSize = 16;
    const { data, error } = await db.rpc('imprelio_claim_agenda_push_reminders', {
      dispatch_lease: lease, maximum: batchSize,
    });
    if (error) throw error;
    const reminders = reminderSchema.parse(data);
    totals.checked += reminders.length;
    const deliveries = await Promise.allSettled(reminders.map(async reminder => {
      const { subscription_id, organization_id, endpoint, p256dh, auth_secret, revision, occurrence, due_date, starts_at } = reminder;
      const starts = new Date(starts_at);
      const ttl = Math.floor((starts.getTime() - Date.now()) / 1000);
      let outcome: 'sent' | 'expired' | 'permanent' | 'retry' = 'permanent';

      if (!isSupportedPushEndpoint(endpoint)) {
        outcome = 'expired';
      } else if (ttl > 0) {
        const url = agendaReminderDestination(due_date, occurrence, organization_id);
        const topic = createHash('sha256').update(subscription_id + occurrence).digest('base64url').slice(0, 32);
        try {
          await webPush.sendNotification({ endpoint, keys: { p256dh, auth: auth_secret } },
            JSON.stringify({ url, reminderTime: romeTime(starts), reminderTag: topic }), {
              vapidDetails: credentials.vapidDetails, TTL: ttl, urgency: 'high', timeout: 5_000, topic,
            });
          outcome = 'sent';
          totals.sent++;
        } catch (pushError) {
          const status = (pushError as { statusCode?: number } | null)?.statusCode;
          outcome = status === 404 || status === 410 ? 'expired' : status === 400 || status === 413 ? 'permanent' : 'retry';
          if (outcome !== 'expired') totals.failed++;
        }
      }

      const { error: finishError } = await db.rpc('imprelio_finish_agenda_push_reminder', {
        subscription: subscription_id, expected_revision: revision, dispatch_lease: lease, notice: occurrence, outcome,
      });
      if (finishError) throw finishError;
      if (outcome === 'expired') totals.expired++;
    }));
    totals.failed += deliveries.filter(result => result.status === 'rejected').length;
    if (reminders.length < batchSize) break;
  }
  return totals;
}
