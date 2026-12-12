import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { PasswordRequestForm } from './request-form';

export const metadata: Metadata = { title: 'Recupera password', referrer: 'no-referrer' };

export default function PasswordDimenticata() {
  return <main className="login-screen">
    <section className="login-panel">
      <Image src="/brand/imprelio-simbolo-originale.png" alt="" width={64} height={64} className="login-logo" unoptimized/>
      <h1>Recupera password</h1>
      <PasswordRequestForm/>
      <p>Se il tuo account non ha una casella email, contatta l’amministratore di Imprelio.</p>
      <Link className="button secondary" href="/login">Torna al login</Link>
    </section>
  </main>;
}
