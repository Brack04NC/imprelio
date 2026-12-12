import type { Metadata } from 'next';
import { PasswordResetForm } from '@/components/password-reset-form';
import { saveRecoveredPassword } from './actions';

export const metadata: Metadata = { title: 'Reimposta password', referrer: 'no-referrer' };

export default function ReimpostaPassword() {
  return <PasswordResetForm kind="email" saveAction={saveRecoveredPassword}/>;
}
