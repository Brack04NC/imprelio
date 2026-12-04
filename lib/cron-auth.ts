import 'server-only';

import { timingSafeEqual } from 'node:crypto';

export function isAuthorizedCron(authorization: string | null) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32 || !authorization) return false;
  const supplied = Buffer.from(authorization);
  const expected = Buffer.from('Bearer ' + secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
