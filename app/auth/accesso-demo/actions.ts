'use server';

import { savePasswordFromRecovery } from '@/lib/password-reset-backend';

export async function saveDemoPassword(form: FormData) {
  return savePasswordFromRecovery(form, 'demo');
}
