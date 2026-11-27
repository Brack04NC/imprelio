import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Imprelio',
    short_name: 'Imprelio',
    description: 'Gestionale per cantieri, squadre e azienda.',
    lang: 'it',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f3f5f9',
    theme_color: '#101e32',
    icons: [
      { src: '/brand/imprelio-pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/brand/imprelio-pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/brand/imprelio-pwa-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
