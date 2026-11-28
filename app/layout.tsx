import type { Metadata, Viewport } from 'next';
import { PerformanceVitals } from '@/components/performance-vitals';
import { PwaRegister } from '@/components/pwa-install';
import { PwaSessionLifecycle } from '@/components/pwa-session-lifecycle';
import '@fontsource-variable/inter';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Imprelio', template: '%s · Imprelio' },
  description: 'Organizza i cantieri e pianifica gli interventi di ponteggio.',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'Imprelio' },
  icons: {
    icon: [
      { url: '/brand/imprelio-favicon.ico', type: 'image/x-icon' },
      { url: '/brand/imprelio-favicon-16.png', type: 'image/png', sizes: '16x16' },
      { url: '/brand/imprelio-favicon-32.png', type: 'image/png', sizes: '32x32' },
    ],
    apple: { url: '/brand/imprelio-apple-touch-icon.png', type: 'image/png', sizes: '180x180' },
  },
};

export const viewport: Viewport = { themeColor: '#101e32' };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="it"><body><PwaRegister/><PwaSessionLifecycle/>{process.env.IMPRELIO_PERFORMANCE_ROLLOUT?.includes('misure@') && <PerformanceVitals/>}{children}</body></html>;
}
