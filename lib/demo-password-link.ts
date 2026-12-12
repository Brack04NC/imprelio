import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { z } from 'zod';

const lifetimeMs = 30 * 60 * 1000;
const context = Buffer.from('imprelio/demo-password-link/v1');
const payload = z.strictObject({
  userId: z.uuid(),
  companyId: z.uuid(),
  email: z.email().max(254),
  hash: z.string().min(1).max(256),
  expiresAt: z.number().int().positive(),
});

function key(secret: string) {
  return Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), context, 32));
}

// Keep the native recovery credential on the server until the recipient submits a password.
export function createDemoPasswordToken(target: Omit<z.infer<typeof payload>, 'expiresAt'>, secret: string, now = Date.now()) {
  if (secret.length < 32) throw new Error('Configurazione del server incompleta.');
  const contents = payload.parse({ ...target, expiresAt: now + lifetimeMs });
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv);
  cipher.setAAD(context);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(contents), 'utf8'), cipher.final()]);
  return 'v1.' + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

export function readDemoPasswordLink(token: string, secret: string, now = Date.now()) {
  if (secret.length < 32 || token.length > 2048 || !/^v1\.[A-Za-z0-9_-]+$/.test(token)) return null;
  const encoded = token.slice(3);
  const bytes = Buffer.from(encoded, 'base64url');
  if (bytes.length <= 28 || bytes.toString('base64url') !== encoded) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(secret), bytes.subarray(0, 12));
    decipher.setAAD(context);
    decipher.setAuthTag(bytes.subarray(12, 28));
    const plaintext = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
    const contents = payload.parse(JSON.parse(plaintext.toString('utf8')));
    return contents.expiresAt > now ? contents : null;
  } catch {
    return null;
  }
}
