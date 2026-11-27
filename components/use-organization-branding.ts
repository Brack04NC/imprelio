'use client';

import { useLayoutEffect, useState } from 'react';
import type { Identity } from '@/lib/domain';
import { emptyOrganizationBranding, organizationBrandingDemoChange, organizationBrandingDemoKey,
  readDemoOrganizationBranding, type OrganizationBranding } from '@/lib/organization-branding';

export function useOrganizationBranding({ org, demo }: Identity) {
  const [stored, setStored] = useState<{ org: string; branding: OrganizationBranding }>();
  const orgId = org.id;
  useLayoutEffect(() => {
    if (!demo) return;
    const key = organizationBrandingDemoKey(orgId);
    function load() { setStored({ org: orgId, branding: readDemoOrganizationBranding(orgId) }); }
    function onStorage(event: StorageEvent) {
      if (event.key === null || event.key === key) load();
    }
    function onDemoChange(event: Event) {
      if ((event as CustomEvent<string>).detail === orgId) load();
    }
    load();
    window.addEventListener('storage', onStorage);
    window.addEventListener(organizationBrandingDemoChange, onDemoChange);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(organizationBrandingDemoChange, onDemoChange);
    };
  }, [demo, orgId]);
  if (demo && stored?.org === orgId) return stored.branding;
  return org.branding ?? emptyOrganizationBranding;
}
