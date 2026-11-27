import type { NextConfig } from 'next';

const config: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/sw.js', headers: [
        { key: 'Cache-Control', value: 'no-store' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
      ] },
      { source: '/offline.html', headers: [
        { key: 'Cache-Control', value: 'no-cache' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'Content-Security-Policy', value: "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'" },
      ] },
    ];
  },
  serverExternalPackages: ['@napi-rs/canvas'],
  outputFileTracingIncludes: {
    '/condivisi/*/anteprima/*': [
      './node_modules/@napi-rs/canvas-*/*.node',
      './node_modules/pdfjs-dist/package.json',
      './node_modules/pdfjs-dist/legacy/build/pdf.mjs',
      './node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
      './node_modules/pdfjs-dist/{cmaps,iccs,standard_fonts,wasm}/**/*',
    ],
  },
};
export default config;
