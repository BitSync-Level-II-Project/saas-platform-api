import type { UserRole } from '../generated/prisma/enums.js';

export const ADMIN_MODULE_KEYS = [
  'overview',
  'managers',
  'organization',
  'alerts',
] as const;

export const OPERATIONS_MODULE_KEYS = [
  'overview',
  'supervisors',
  'sites',
  'warehouses',
  'templates',
  'tasks',
  'collected',
  'alerts',
  'audit',
] as const;

export type AdminModuleKey = (typeof ADMIN_MODULE_KEYS)[number];
export type OperationsModuleKey = (typeof OPERATIONS_MODULE_KEYS)[number];
export type ViewDensity = 'comfortable' | 'compact';

export interface UserViewConfig {
  allowedModules: string[];
  defaultLanding: string;
  density: ViewDensity;
  showKpiCards: boolean;
  showAlertBanner: boolean;
  warehouseAccess: string[];
  customWelcomeNote?: string;
  ownerManagerId?: string;
}

export function getDefaultViewConfig(role: UserRole): UserViewConfig {
  switch (role) {
    case 'COMPANY_ADMIN':
      return {
        allowedModules: [...ADMIN_MODULE_KEYS],
        defaultLanding: 'overview',
        density: 'comfortable',
        showKpiCards: true,
        showAlertBanner: true,
        warehouseAccess: ['ALL'],
        customWelcomeNote: '',
      };
    case 'MANAGER':
      return {
        allowedModules: [...OPERATIONS_MODULE_KEYS],
        defaultLanding: 'overview',
        density: 'comfortable',
        showKpiCards: true,
        showAlertBanner: true,
        warehouseAccess: ['ALL'],
        customWelcomeNote: '',
      };
    case 'SUPERVISOR':
      return {
        allowedModules: ['overview', 'warehouses', 'tasks', 'collected', 'alerts'],
        defaultLanding: 'tasks',
        density: 'comfortable',
        showKpiCards: true,
        showAlertBanner: true,
        warehouseAccess: ['ALL'],
        customWelcomeNote: '',
      };
    case 'WORKER':
    default:
      return {
        allowedModules: ['overview', 'tasks'],
        defaultLanding: 'tasks',
        density: 'compact',
        showKpiCards: false,
        showAlertBanner: true,
        warehouseAccess: ['ALL'],
        customWelcomeNote: '',
      };
  }
}

export function normalizeViewConfig(
  role: UserRole,
  raw: unknown,
): UserViewConfig {
  const defaults = getDefaultViewConfig(role);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaults;
  }

  const record = raw as Record<string, unknown>;
  const validSet = new Set<string>(
    role === 'COMPANY_ADMIN' ? ADMIN_MODULE_KEYS : OPERATIONS_MODULE_KEYS,
  );

  let allowedModules = defaults.allowedModules;
  if (Array.isArray(record.allowedModules)) {
    const filtered = record.allowedModules
      .filter((item): item is string => typeof item === 'string' && validSet.has(item));
    if (filtered.length > 0) {
      allowedModules = [...new Set(filtered)];
    }
  }

  const rawLanding = typeof record.defaultLanding === 'string' ? record.defaultLanding : defaults.defaultLanding;
  const defaultLanding = allowedModules.includes(rawLanding)
    ? rawLanding
    : allowedModules[0];

  const density: ViewDensity =
    record.density === 'compact' || record.density === 'comfortable'
      ? record.density
      : defaults.density;

  const showKpiCards =
    typeof record.showKpiCards === 'boolean' ? record.showKpiCards : defaults.showKpiCards;

  const showAlertBanner =
    typeof record.showAlertBanner === 'boolean' ? record.showAlertBanner : defaults.showAlertBanner;

  const warehouseAccess = Array.isArray(record.warehouseAccess)
    ? record.warehouseAccess.filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
    : defaults.warehouseAccess;

  const customWelcomeNote =
    typeof record.customWelcomeNote === 'string'
      ? record.customWelcomeNote.trim().slice(0, 200)
      : defaults.customWelcomeNote;

  const ownerManagerId =
    typeof record.ownerManagerId === 'string' && record.ownerManagerId.trim().length > 0
      ? record.ownerManagerId.trim()
      : undefined;

  return {
    allowedModules,
    defaultLanding,
    density,
    showKpiCards,
    showAlertBanner,
    warehouseAccess: warehouseAccess.length > 0 ? warehouseAccess : ['ALL'],
    customWelcomeNote,
    ...(ownerManagerId ? { ownerManagerId } : {}),
  };
}
