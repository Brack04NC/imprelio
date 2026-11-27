'use client';

import { createContext, useContext, useLayoutEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { Identity } from '@/lib/domain';
import { cleanWorkspacePreferences, defaultAppearance, defaultWorkspacePreferences, readableAccent, workspaceFonts, workspacePreferencesKey,
  workspaceSizes, workspaceThemes, type AppearancePreferences, type WorkspacePreferences } from '@/lib/workspace-preferences';

type PreferenceStore = { preferences: WorkspacePreferences; save: (update: Partial<WorkspacePreferences>) => boolean };
const PreferenceContext = createContext<PreferenceStore | null>(null);

function readStoredPreferences(key: string, identity: Identity) {
  try { return cleanWorkspacePreferences(JSON.parse(window.localStorage.getItem(key) ?? 'null'), identity); }
  catch { return defaultWorkspacePreferences(identity); }
}

export function useWorkspacePreferences() {
  const store = useContext(PreferenceContext);
  if (!store) throw new Error('Preferenze dello spazio di lavoro non disponibili.');
  return store;
}

export function workspaceAppearanceStyle(appearance: AppearancePreferences) {
  const theme = workspaceThemes[appearance.theme];
  const brand = readableAccent(appearance.accent);
  return {
    '--workspace-font': workspaceFonts[appearance.font].stack,
    '--workspace-size': `${workspaceSizes[appearance.size].scale * 100}%`,
    '--workspace-scale': String(workspaceSizes[appearance.size].scale),
    '--workspace-bold': appearance.bold ? '145' : '0',
    '--workspace-background': appearance.background ? `color-mix(in srgb, ${appearance.background} 15%, white)` : theme.background,
    '--workspace-surface': theme.surface,
    '--workspace-sidebar': theme.sidebar,
    '--workspace-accent': appearance.accent,
    '--workspace-brand': brand,
  };
}

export function usePreferenceStore(identity: Identity): PreferenceStore {
  const key = workspacePreferencesKey(identity);
  const [stored, setStored] = useState(() => ({ key, preferences: defaultWorkspacePreferences(identity) }));
  const preferences = stored.key === key ? stored.preferences : defaultWorkspacePreferences(identity);

  useLayoutEffect(() => {
    function load() {
      setStored({ key, preferences: readStoredPreferences(key, identity) });
    }
    function onStorage(event: StorageEvent) {
      if (event.key === null || event.key === key) load();
    }
    load();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [identity, key]);

  function save(update: Partial<WorkspacePreferences>) {
    const next = cleanWorkspacePreferences({ ...readStoredPreferences(key, identity), ...update }, identity);
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch { return false; }
    setStored({ key, preferences: next });
    return true;
  }

  return { preferences, save };
}

export function WorkspacePreferencesProvider({ store, children }: { store: PreferenceStore; children: ReactNode }) {
  const { appearance } = store.preferences;
  useLayoutEffect(() => {
    const root = document.documentElement;
    const style = workspaceAppearanceStyle(appearance);
    for (const [property, value] of Object.entries(style)) root.style.setProperty(property, value);
    if (appearance.theme !== defaultAppearance.theme || appearance.accent !== defaultAppearance.accent || appearance.background) {
      root.dataset.workspaceTheme = appearance.theme;
    }
    return () => {
      for (const property of Object.keys(style)) root.style.removeProperty(property);
      delete root.dataset.workspaceTheme;
    };
  }, [appearance]);

  return <PreferenceContext.Provider value={store}>{children}</PreferenceContext.Provider>;
}

export function appearancePreviewStyle(appearance: AppearancePreferences): CSSProperties {
  return { ...workspaceAppearanceStyle(appearance), '--preview-size': `${14 * workspaceSizes[appearance.size].scale}px` } as CSSProperties;
}
