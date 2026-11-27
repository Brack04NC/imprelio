import type { NextConfig } from 'next';

const config: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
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
