'use client';

import { useEffect } from 'react';
import { useReportWebVitals } from 'next/web-vitals';
import type { Identity } from '@/lib/domain';
import { measuredRoute, type MeasuredRoute, type Sample } from '@/lib/performance-metrics';

type Navigation = { scope: string; route: MeasuredRoute; started: number; source: Sample['source']; title?: boolean; ready?: boolean };
let navigation: Navigation | undefined;
let batch: Sample[] = [];
let batchOrg: string | undefined;
let flushTimer: number | undefined;
let currentScope: string | undefined;
let initialDocument: { scope: string; route?: MeasuredRoute } | undefined;

function flush() {
  clearTimeout(flushTimer);
  flushTimer = undefined;
  if (!batchOrg || !batch.length) return;
  const body = new Blob([JSON.stringify({ org: batchOrg, samples: batch.splice(0) })], { type: 'application/json' });
  if (!navigator.sendBeacon?.('/api/prestazioni', body)) {
    void fetch('/api/prestazioni', { method: 'POST', body, keepalive: true }).catch(() => {});
  }
}
function record(org: string, route: MeasuredRoute, source: Sample['source'], name: Sample['name'], value: number) {
  if (!Number.isFinite(value) || value < 0) return;
  if (batchOrg !== org || batch.length >= 24) flush();
  batchOrg = org;
  batch.push({ name, route, value: Number(value.toFixed(3)), source,
    device: matchMedia('(max-width: 768px)').matches ? 'mobile' : 'desktop',
    display: matchMedia('(display-mode: standalone)').matches ? 'pwa' : 'browser' });
  flushTimer ??= window.setTimeout(flush, 12_000);
}

function reportVital(metric: Parameters<Parameters<typeof useReportWebVitals>[0]>[0]) {
  if (metric.name !== 'LCP' && metric.name !== 'INP' && metric.name !== 'CLS') return;
  // Hard-navigation vitals belong to the document that registered them, including INP reported at pagehide.
  if (!currentScope || currentScope !== initialDocument?.scope || !batchOrg) return;
  const route = metric.navigationType === 'soft-navigation' && metric.navigationURL
    ? measuredRoute(new URL(metric.navigationURL, location.origin).pathname) : initialDocument.route;
  if (route) record(batchOrg, route, navigation?.route === route ? navigation.source : 'direct', metric.name, metric.value);
}
export function PilotVitals() {
  useReportWebVitals(reportVital);
  return null;
}
export default function WorkspacePerformance({ identity, section }: { identity: Identity; section: MeasuredRoute }) {
  const org = identity.org.id;
  const scope = [org, identity.accountId || identity.email, identity.org.role].join('/');
  useEffect(() => {
    if (batchOrg !== org) flush();
    batchOrg = org;
    currentScope = scope;
    document.documentElement.setAttribute('data-imprelio-pilot', '');
    window.dispatchEvent(new Event('imprelio:performance-pilot'));
    const hard = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const firstLoad = !initialDocument && hard && measuredRoute(new URL(hard.name).pathname) === section;
    initialDocument ??= { scope, route: firstLoad ? section : undefined };
    let frame = 0;
    let observer: MutationObserver | undefined;
    if (firstLoad && !navigation) navigation = { scope, route: section, source: 'direct', started: 0 };
    const tracking = navigation?.scope === scope && navigation.route === section ? navigation : undefined;
    function measure() {
      if (!tracking || frame || navigation !== tracking || document.hidden) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (navigation !== tracking || measuredRoute(location.pathname) !== section) return;
        const main = document.getElementById('contenuto');
        if (!tracking.title && main?.querySelector('h1')) {
          record(org, section, tracking.source, 'titleMs', performance.now() - tracking.started);
          tracking.title = true;
        }
        if (!tracking.ready && main?.querySelector('[data-performance-ready="' + section + '"]')) {
          record(org, section, tracking.source, 'readyMs', performance.now() - tracking.started);
          const requests = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter(entry =>
            entry.startTime >= tracking.started && new URL(entry.name).searchParams.has('_rsc'));
          record(org, section, tracking.source, 'rscRequests', requests.length);
          record(org, section, tracking.source, 'rscBytes', requests.reduce((sum, entry) => sum + entry.encodedBodySize, 0));
          tracking.ready = true;
          observer?.disconnect();
        }
      });
    }
    function begin(event: MouseEvent) {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!anchor || (!anchor.closest('.nav-main') && !anchor.closest('[data-function-dock]'))) return;
      const destination = new URL(anchor.href);
      const route = measuredRoute(destination.pathname);
      if (destination.origin !== location.origin || !route || route === section) return;
      navigation = { scope, route, source: anchor.closest('[data-function-dock]') ? 'dock' : 'sidebar', started: performance.now() };
    }
    function back() {
      const route = measuredRoute(location.pathname);
      if (route) navigation = { scope, route, source: 'history', started: performance.now() };
    }
    function visibility() { if (document.hidden) flush(); else measure(); }
    const main = document.getElementById('contenuto');
    if (main && tracking && !tracking.ready) {
      observer = new MutationObserver(measure);
      observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-performance-ready'] });
    }
    const timer = window.setTimeout(() => observer?.disconnect(), 30_000);
    measure();
    document.addEventListener('click', begin, true);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', flush);
    window.addEventListener('popstate', back);
    return () => {
      currentScope = undefined;
      document.documentElement.removeAttribute('data-imprelio-pilot');
      observer?.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      document.removeEventListener('click', begin, true);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('popstate', back);
    };
  }, [org, scope, section]);
  return null;
}
