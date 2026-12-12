'use server';

import { savePasswordFromRecovery } from '@/lib/password-reset-backend';

export async function saveRecoveredPassword(form: FormData) {
  return savePasswordFromRecovery(form, 'email');
}
