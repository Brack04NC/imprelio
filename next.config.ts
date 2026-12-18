import type { NextConfig } from 'next';

const config: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/:path*', headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'" },
      ] },
      { source: '/condivisi/:path*', headers: [
        { key: 'Referrer-Policy', value: 'no-referrer' },
      ] },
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
  serverExternalPackages: ['@napi-rs/canvas', 'tesseract.js'],
  outputFileTracingIncludes: {
    '/condivisi/*/anteprima/*': [
      './node_modules/@napi-rs/canvas-*/*.node',
      './node_modules/pdfjs-dist/package.json',
      './node_modules/pdfjs-dist/legacy/build/pdf.mjs',
      './node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
      './node_modules/pdfjs-dist/{cmaps,iccs,standard_fonts,wasm}/**/*',
    ],
    '/api/document-index-cron': [
      './node_modules/@napi-rs/canvas-*/*.node',
      './node_modules/pdfjs-dist/package.json',
      './node_modules/pdfjs-dist/legacy/build/pdf.mjs',
      './node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
      './node_modules/pdfjs-dist/{cmaps,iccs,standard_fonts,wasm}/**/*',
      './node_modules/tesseract.js/src/**/*.js',
      './node_modules/tesseract.js-core/tesseract-core*-lstm.{js,wasm}',
      './public/document-ocr/v1/*.traineddata.gz',
    ],
  },
};
export default config;
