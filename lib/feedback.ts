import { z } from 'zod';

export const feedbackKinds = ['bug', 'suggestion'] as const;
export const feedbackKindLabels = { bug: 'Bug', suggestion: 'Suggerimento o nuova funzionalità' } as const;
export const feedbackSupportEmail = 'supporto@doublen.it';
export const feedbackMinTitleLength = 4;
export const feedbackMaxTitleLength = 100;
export const feedbackMinDescriptionLength = 10;
export const feedbackMaxDescriptionLength = 3000;
export const feedbackMaxPage = 5000;

const kind = z.enum(feedbackKinds);
export const feedbackInputSchema = z.strictObject({
  requestId: z.uuid(),
  kind,
  title: z.string().trim().max(feedbackMaxTitleLength)
    .refine(text => [...text].length >= feedbackMinTitleLength && !text.includes('\0')),
  description: z.string().trim().max(feedbackMaxDescriptionLength)
    .refine(text => [...text].length >= feedbackMinDescriptionLength && !text.includes('\0')),
});

export const feedbackInboxSchema = z.object({
  items: z.array(z.object({
    id: z.uuid(),
    kind,
    title: z.string(),
    description: z.string(),
    created_at: z.iso.datetime({ offset: true }),
    organization_name: z.string().nullable(),
    reporter_email: z.string().nullable(),
  })).max(20),
  has_more: z.boolean(),
});
