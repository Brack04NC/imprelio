import 'server-only';

import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { feedbackKindLabels, feedbackKinds, feedbackSupportEmail } from './feedback';
import { sendResendEmail } from './resend';

const pendingReports = z.array(z.object({
  id: z.uuid(),
  kind: z.enum(feedbackKinds),
  title: z.string().nullable(),
  description: z.string().nullable(),
  email_content_version: z.union([z.literal(1), z.literal(2)]).default(1),
  created_at: z.iso.datetime({ offset: true }),
  attempt: z.number().int().positive(),
})).max(10);

export async function dispatchFeedbackEmail(reportId: string | null = null) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SECRET_KEY;
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const sender = z.email().max(254).safeParse(process.env.IMPRELIO_FEEDBACK_FROM_EMAIL?.trim()
    || process.env.IMPRELIO_SHARE_FROM_EMAIL?.trim());
  if (!url || !serviceKey || !apiKey || !sender.success) return null;

  const db = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => {
      const timeout = AbortSignal.timeout(4000);
      return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
    } },
  });
  let { data, error } = await db.rpc('imprelio_claim_feedback_email_v2', { report_id: reportId });
  if (error?.code === 'PGRST202' || error?.code === '42883') {
    ({ data, error } = await db.rpc('imprelio_claim_feedback_email', { report_id: reportId }));
  }
  if (error) throw new Error('Coda email delle segnalazioni non disponibile.');
  const reports = pendingReports.parse(data);
  const totals = { sent: 0, failed: 0 };

  const deliver = async (report: (typeof reports)[number]) => {
    const category = feedbackKindLabels[report.kind];
    const legacy = report.email_content_version === 1;
    const subject = legacy ? report.title?.replace(/\s+/gu, ' ') : report.id;
    const reference = `Riferimento ${report.id}\nApri Impostazioni → Segnalazioni in Imprelio per consultare i dettagli.`;
    const delivered = await sendResendEmail(apiKey, {
      from: `Imprelio <${sender.data}>`,
      to: [feedbackSupportEmail],
      subject: `Imprelio · ${category} · ${subject}`,
      text: legacy
        ? `${report.title}\n\n${report.description}\n\nRiferimento ${report.id}\nL’autore e l’azienda sono consultabili in Impostazioni → Segnalazioni.`
        : reference,
    }, { idempotencyKey: `imprelio-feedback/${report.id}/${feedbackSupportEmail}`, timeoutMs: 5000 }).catch(() => false);

    const finish = await db.rpc('imprelio_finish_feedback_email', {
      report_id: report.id, attempt: report.attempt, delivered,
    });
    return delivered && finish.error === null && finish.data === true;
  };

  // Limit provider traffic when recovering queued reports.
  for (let offset = 0; offset < reports.length; offset += 2) {
    if (offset > 0) await delay(1100);
    const sent = await Promise.all(reports.slice(offset, offset + 2).map(report => deliver(report).catch(() => false)));
    for (const success of sent) totals[success ? 'sent' : 'failed']++;
  }
  return totals;
}
