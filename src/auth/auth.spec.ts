import { describe, expect, it } from 'vitest';
import { hashPassword, signSessionToken, verifyPassword, verifySessionToken } from './auth.crypto.js';
import { getDefaultViewConfig, normalizeViewConfig } from './view-config.js';

describe('M1 Auth crypto & per-user view config', () => {
  it('hashes and verifies passwords with unique salts', () => {
    const h1 = hashPassword('SuperSecret#123');
    const h2 = hashPassword('SuperSecret#123');

    expect(h1).not.toBe(h2);
    expect(verifyPassword('SuperSecret#123', h1)).toBe(true);
    expect(verifyPassword('WrongPassword', h1)).toBe(false);
  });

  it('signs and verifies session tokens and rejects tampered or expired tokens', () => {
    const token = signSessionToken({
      sub: 'user-1',
      orgId: 'org-1',
      role: 'MANAGER',
    });

    const verified = verifySessionToken(token);
    expect(verified).not.toBeNull();
    expect(verified?.sub).toBe('user-1');
    expect(verified?.orgId).toBe('org-1');
    expect(verified?.role).toBe('MANAGER');

    const tampered = `${token.slice(0, -2)}xx`;
    expect(verifySessionToken(tampered)).toBeNull();

    const expired = signSessionToken(
      { sub: 'user-1', orgId: 'org-1', role: 'MANAGER' },
      -10,
    );
    expect(verifySessionToken(expired)).toBeNull();
  });

  it('normalizes per-user viewConfig and enforces valid allowedModules and defaultLanding', () => {
    const defaults = getDefaultViewConfig('SUPERVISOR');
    expect(defaults.allowedModules).toContain('tasks');
    expect(defaults.defaultLanding).toBe('tasks');

    const custom = normalizeViewConfig('MANAGER', {
      allowedModules: ['warehouses', 'tasks', 'invalid_module'],
      defaultLanding: 'alerts', // not in allowedModules -> falls back to first allowed
      density: 'compact',
      showKpiCards: false,
      showAlertBanner: false,
      warehouseAccess: ['Gampaha'],
      customWelcomeNote: 'Focus on Gampaha inventory',
    });

    expect(custom.allowedModules).toEqual(['warehouses', 'tasks']);
    expect(custom.defaultLanding).toBe('warehouses');
    expect(custom.density).toBe('compact');
    expect(custom.showKpiCards).toBe(false);
    expect(custom.showAlertBanner).toBe(false);
    expect(custom.warehouseAccess).toEqual(['Gampaha']);
    expect(custom.customWelcomeNote).toBe('Focus on Gampaha inventory');
  });
});
