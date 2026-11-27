import type { Identity } from './domain';
import { canVisitSection, dockSections, type WorkspaceSection } from './workspace-navigation.ts';

export const workspaceThemes = {
  imprelio: { label: 'Imprelio', accent: '#2447af', background: '#f3f5f9', surface: '#ffffff', sidebar: '#101e32' },
  sand: { label: 'Sabbia', accent: '#8b4314', background: '#f6f0e7', surface: '#fffdf8', sidebar: '#30251d' },
  slate: { label: 'Ardesia', accent: '#286356', background: '#eaf3f0', surface: '#f9fdfc', sidebar: '#182e2b' },
  contrast: { label: 'Alto contrasto', accent: '#18345c', background: '#eef1f5', surface: '#ffffff', sidebar: '#0b1728' },
} as const;

export const workspaceFonts = {
  inter: { label: 'Inter', stack: '"Inter Variable", Inter, system-ui, sans-serif' },
  system: { label: 'Sistema', stack: 'system-ui, sans-serif' },
  arial: { label: 'Arial', stack: 'Arial, "Liberation Sans", sans-serif' },
  georgia: { label: 'Georgia', stack: 'Georgia, "Liberation Serif", serif' },
} as const;

export const workspaceSizes = {
  standard: { label: 'Standard (100%)', scale: 1 },
  large: { label: 'Grande (112,5%)', scale: 1.125 },
  extra: { label: 'Molto grande (125%)', scale: 1.25 },
} as const;

export type AppearancePreferences = {
  theme: keyof typeof workspaceThemes;
  font: keyof typeof workspaceFonts;
  size: keyof typeof workspaceSizes;
  accent: string;
  background: string | null;
  bold: boolean;
};

export type DockPreferences = { enabled: boolean; sections: WorkspaceSection[] };
export type WorkspacePreferences = { appearance: AppearancePreferences; dock: DockPreferences };

export const defaultAppearance: AppearancePreferences = { theme: 'imprelio', font: 'inter', size: 'standard', accent: '#2447af', background: null, bold: false };
export const sidebarPreferenceKey = 'imprelio:sidebar-collapsed';

export function defaultWorkspacePreferences(identity: Identity): WorkspacePreferences {
  return { appearance: { ...defaultAppearance }, dock: { enabled: true, sections: dockSections.filter(section => canVisitSection(section, identity)) } };
}

export function workspacePreferencesKey(identity: Identity) {
  return `imprelio:preferenze:v1:${identity.org.id}:${encodeURIComponent(identity.email.trim().toLowerCase())}`;
}

function isKey<T extends string>(record: Record<T, unknown>, key: unknown): key is T {
  return typeof key === 'string' && Object.hasOwn(record, key);
}

export function isAccent(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

export function cleanWorkspacePreferences(value: unknown, identity: Identity): WorkspacePreferences {
  const defaults = defaultWorkspacePreferences(identity);
  if (typeof value !== 'object' || value === null) return defaults;
  const { appearance, dock } = value as { appearance?: Partial<AppearancePreferences>; dock?: Partial<DockPreferences> };
  const theme = isKey(workspaceThemes, appearance?.theme) ? appearance.theme : defaultAppearance.theme;
  const sections = Array.isArray(dock?.sections)
    ? [...new Set(dock.sections.filter(section => defaults.dock.sections.includes(section)))]
    : defaults.dock.sections;
  return {
    appearance: {
      theme,
      font: isKey(workspaceFonts, appearance?.font) ? appearance.font : defaultAppearance.font,
      size: isKey(workspaceSizes, appearance?.size) ? appearance.size : defaultAppearance.size,
      accent: isAccent(appearance?.accent) ? appearance.accent.toLowerCase() : workspaceThemes[theme].accent,
      background: isAccent(appearance?.background) ? appearance.background.toLowerCase() : null,
      bold: appearance?.bold === true,
    },
    dock: { enabled: dock?.enabled !== false, sections: sections.length || dock?.enabled === false ? sections : defaults.dock.sections },
  };
}

function luminance(rgb: number[]) {
  const channels = rgb.map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
}

export function readableAccent(accent: string) {
  let rgb = [1, 3, 5].map(offset => Number.parseInt(accent.slice(offset, offset + 2), 16));
  // Keep white button labels and accent links legible on all provided light themes.
  while (luminance(rgb) > .13) rgb = rgb.map(channel => Math.floor(channel * .9));
  return '#' + rgb.map(channel => channel.toString(16).padStart(2, '0')).join('');
}
