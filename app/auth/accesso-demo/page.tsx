import type { Metadata } from 'next';
import { PasswordResetForm } from '@/components/password-reset-form';
import { saveDemoPassword } from './actions';

export const metadata: Metadata = { title: 'Scegli la password demo', referrer: 'no-referrer' };

export default function AccessoDemo() {
  return <PasswordResetForm kind="demo" saveAction={saveDemoPassword}/>;
}
