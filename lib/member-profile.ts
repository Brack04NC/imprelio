import { z } from 'zod';

export const memberProfileAliasMaxLength = 60;
export const memberProfileIcons = ['initials', 'user', 'hard-hat', 'briefcase', 'building', 'truck', 'clipboard', 'shield'] as const;
export type MemberProfileIcon = typeof memberProfileIcons[number];
export const memberProfileIconLabels: Record<MemberProfileIcon, string> = {
  initials: 'Iniziali',
  user: 'Persona',
  'hard-hat': 'Casco',
  briefcase: 'Valigetta',
  building: 'Edificio',
  truck: 'Camion',
  clipboard: 'Appunti',
  shield: 'Scudo',
};

export const memberProfileSchema = z.object({
  profile_alias: z.string().regex(/^[^\p{Cc}]*$/u).trim().max(memberProfileAliasMaxLength)
    .transform(value => value || null).nullable(),
  profile_icon: z.enum(memberProfileIcons),
});
export type MemberProfile = z.infer<typeof memberProfileSchema>;
export const demoMemberProfileChange = 'imprelio:demo-member-profile-change';
