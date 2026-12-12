export type PasswordResetKind = 'demo' | 'email';
export type PasswordIssue = { message: string; needsNewLink: boolean };

export function invalidPasswordLink(kind: PasswordResetKind): PasswordIssue {
  const next = kind === 'demo' ? 'Chiedi un nuovo link all’amministratore di Imprelio.' : 'Richiedi una nuova email di recupero.';
  return { message: 'Link scaduto, incompleto o già utilizzato. ' + next, needsNewLink: true };
}

export function passwordIssue(password: unknown, confirmation: unknown): PasswordIssue | null {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return { message: 'Scegli una password da 8 a 128 caratteri.', needsNewLink: false };
  }
  if (password !== confirmation) return { message: 'Le due password devono coincidere.', needsNewLink: false };
  return null;
}
