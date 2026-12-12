import type { Metadata } from 'next';
import Image from 'next/image';
import { DemoPasswordForm } from './password-form';

export const metadata: Metadata = { title: 'Scegli la password demo', referrer: 'no-referrer' };

export default function AccessoDemo() {
  return <main className="login-screen">
    <section className="login-panel">
      <Image src="/brand/imprelio-simbolo-originale.png" alt="" width={64} height={64} className="login-logo" unoptimized/>
      <h1>Scegli la password demo</h1>
      <p>La userai con l’email del tuo profilo demo per accedere a Imprelio.</p>
      <DemoPasswordForm/>
      <noscript>Attiva JavaScript e riapri il link ricevuto dall’amministratore.</noscript>
    </section>
  </main>;
}
