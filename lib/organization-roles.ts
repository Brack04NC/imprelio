export const managedRoles = ['coordinator', 'personnel', 'site_manager', 'accounting', 'warehouse', 'foreman'] as const;
export type ManagedRole = typeof managedRoles[number];
export type OrganizationRole = 'admin' | ManagedRole;

export const organizationRoleLabels: Record<OrganizationRole, string> = {
  admin: 'Amministratore',
  coordinator: 'Coordinatore',
  personnel: 'Gestore del personale',
  site_manager: 'Gestore dei cantieri',
  accounting: 'Contabilità',
  warehouse: 'Capo magazziniere',
  foreman: 'Capocantiere',
};

const allowedSections = {
  personnel: ['personale', 'presenze'],
  site_manager: ['cantieri', 'agenda', 'programma'],
  accounting: ['clienti', 'amministrazione', 'archivio-documenti', 'computi-metrici', 'preventivi-computo', 'bilanci'],
  warehouse: ['magazzino'],
  foreman: ['cantieri', 'agenda', 'programma'],
} as const;

export function hasLegacyWorkspaceAccess(role: OrganizationRole) {
  return role === 'admin' || role === 'coordinator';
}

export function canAccessSection(role: OrganizationRole, section: string) {
  if (section === 'accessi') return role === 'admin';
  if (hasLegacyWorkspaceAccess(role) || section === 'notifiche' || section === 'impostazioni' || section === 'cestino') return true;
  const sections: readonly string[] | undefined = allowedSections[role as keyof typeof allowedSections];
  return sections?.includes(section) ?? false;
}

export function canManageSites(role: OrganizationRole) {
  return hasLegacyWorkspaceAccess(role) || role === 'site_manager';
}

export function canManageAttendance(role: OrganizationRole) {
  return role === 'admin' || role === 'personnel';
}

export const canManageRoster = canManageAttendance;

export function firstRolePage(role: OrganizationRole) {
  switch (role) {
    case 'personnel': return '/gestione/presenze';
    case 'site_manager':
    case 'foreman': return '/programma';
    case 'accounting': return '/gestione/amministrazione';
    case 'warehouse': return '/gestione/magazzino';
    default: return '/';
  }
}

export function canViewRoster(role: OrganizationRole) {
  return canManageRoster(role) || role === 'coordinator';
}
