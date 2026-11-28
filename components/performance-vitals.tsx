'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';

const Vitals = dynamic(() => import('./workspace-performance').then(module => module.PilotVitals), { ssr: false });

// The root layout survives soft navigation. Register the Web Vitals observers once per document.
export function PerformanceVitals() {
  const [started, setStarted] = useState(false);
  useEffect(() => {
    const begin = () => setStarted(true);
    if (document.documentElement.hasAttribute('data-imprelio-pilot')) begin();
    window.addEventListener('imprelio:performance-pilot', begin, { once: true });
    return () => window.removeEventListener('imprelio:performance-pilot', begin);
  }, []);
  return started ? <Vitals/> : null;
}
