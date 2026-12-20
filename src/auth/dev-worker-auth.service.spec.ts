import {
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DevWorkerAuthMiddleware } from './dev-worker-auth.middleware.js';
import {
  DevWorkerAuthService,
  type AuthenticatedUser,
} from './dev-worker-auth.service.js';

describe('DevWorkerAuthService', () => {
  let service: DevWorkerAuthService;
  let envValues: Record<string, string | undefined>;

  beforeEach(() => {
    envValues = {
      NODE_ENV: 'development',
      ENABLE_WORKER_DEV_AUTH: 'true',
      DEV_ORGANIZATION_ID: 'local-demo-org',
      DEV_WORKER_ID: 'worker-demo-kavindu',
      DEV_WORKER_NAME: 'Kavindu Perera',
      DEV_WORKER_EMAIL: 'kavindu@sitetrace.demo',
      DEV_WORKER_PASSWORD: 'DemoWorker123!',
    };

    const configMock = {
      get: vi.fn((key: string) => envValues[key]),
    } as unknown as ConfigService;

    service = new DevWorkerAuthService(configMock);
  });

  it('issues a verifiable Bearer token for valid dev worker credentials', () => {
    const result = service.login('KAVINDU@sitetrace.demo', 'DemoWorker123!');

    expect(result.tokenType).toBe('Bearer');
    expect(result.user).toEqual({
      id: 'worker-demo-kavindu',
      name: 'Kavindu Perera',
      email: 'kavindu@sitetrace.demo',
      role: 'WORKER',
      organizationId: 'local-demo-org',
    });

    const verified = service.verifyAccessToken(result.accessToken);
    expect(verified).toEqual({
      userId: 'worker-demo-kavindu',
      organizationId: 'local-demo-org',
      role: 'WORKER',
    });
  });

  it('throws UnauthorizedException for wrong password or email', () => {
    expect(() =>
      service.login('kavindu@sitetrace.demo', 'WrongPassword'),
    ).toThrow(UnauthorizedException);
    expect(() =>
      service.login('other@sitetrace.demo', 'DemoWorker123!'),
    ).toThrow(UnauthorizedException);
  });

  it('throws NotFoundException and rejects tokens when ENABLE_WORKER_DEV_AUTH is disabled', () => {
    const { accessToken } = service.login(
      'kavindu@sitetrace.demo',
      'DemoWorker123!',
    );

    envValues.ENABLE_WORKER_DEV_AUTH = 'false';

    expect(() =>
      service.login('kavindu@sitetrace.demo', 'DemoWorker123!'),
    ).toThrow(NotFoundException);
    expect(service.verifyAccessToken(accessToken)).toBeNull();
  });

  it('throws ServiceUnavailableException when required dev worker env vars are missing', () => {
    envValues.DEV_WORKER_PASSWORD = '';
    expect(() =>
      service.login('kavindu@sitetrace.demo', 'DemoWorker123!'),
    ).toThrow(ServiceUnavailableException);
  });

  it('returns null for tampered or malformed tokens', () => {
    const { accessToken } = service.login(
      'kavindu@sitetrace.demo',
      'DemoWorker123!',
    );

    expect(service.verifyAccessToken(`${accessToken}tampered`)).toBeNull();
    expect(service.verifyAccessToken('not-a-valid-token')).toBeNull();
  });

  it('rejects expired or invalid Bearer tokens in middleware with 401', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-11T00:00:00.000Z'));
      const { accessToken } = service.login(
        'kavindu@sitetrace.demo',
        'DemoWorker123!',
      );

      // Advance past the 24h token TTL
      vi.advanceTimersByTime(25 * 60 * 60 * 1000);
      expect(service.verifyAccessToken(accessToken)).toBeNull();

      const middleware = new DevWorkerAuthMiddleware(service);
      const next = vi.fn();
      const expiredReq = {
        headers: { authorization: `Bearer ${accessToken}` },
      } as unknown as Request;

      expect(() =>
        middleware.use(expiredReq, {} as Response, next),
      ).toThrow(UnauthorizedException);
      expect(next).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('pairs the default hardcoded stationed phone pin HX79KR case-insensitively and verifies its token', () => {
    const result = service.pairStationed(' hx79kr ');

    expect(result.tokenType).toBe('Bearer');
    expect(result.user).toEqual({
      id: 'receiving-01',
      name: 'Receiving 01',
      role: 'STATIONED_PHONE',
      organizationId: 'local-demo-org',
    });

    expect(service.verifyAccessToken(result.accessToken)).toEqual({
      userId: 'receiving-01',
      organizationId: 'local-demo-org',
      role: 'STATIONED_PHONE',
    });
  });

  it('rejects wrong pairing PIN and supports custom stationed env overrides', () => {
    expect(() => service.pairStationed('WRONG1')).toThrow(UnauthorizedException);

    envValues.DEV_STATIONED_ID = 'station-dock-2';
    envValues.DEV_STATIONED_NAME = 'Dock 2';
    envValues.DEV_STATIONED_PIN = 'AB12CD';

    const paired = service.pairStationed('ab12cd');
    expect(paired.user.id).toBe('station-dock-2');
    expect(paired.user.name).toBe('Dock 2');
    expect(service.verifyAccessToken(paired.accessToken)).toEqual({
      userId: 'station-dock-2',
      organizationId: 'local-demo-org',
      role: 'STATIONED_PHONE',
    });

    envValues.ENABLE_WORKER_DEV_AUTH = 'false';
    expect(() => service.pairStationed('AB12CD')).toThrow(NotFoundException);
    expect(service.verifyAccessToken(paired.accessToken)).toBeNull();
  });

  it('enrolls a station via 12-hex code and authenticates X-Station-Key middleware', () => {
    const { key } = service.enrollStation('112233445566');
    expect(() => service.enrollStation('FFFFFFFFFFFF')).toThrow(
      UnauthorizedException,
    );

    const middleware = new DevWorkerAuthMiddleware(service);
    const next = vi.fn();
    const req = {
      headers: { 'x-station-key': key },
    } as unknown as Request & { user?: AuthenticatedUser };

    middleware.use(req, {} as Response, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toEqual({
      userId: 'receiving-01',
      organizationId: 'local-demo-org',
      role: 'STATIONED_PHONE',
    });

    const { accessToken: workerToken } = service.login(
      'kavindu@sitetrace.demo',
      'DemoWorker123!',
    );
    const spoofedReq = {
      headers: { 'x-station-key': workerToken },
    } as unknown as Request;
    expect(() => middleware.use(spoofedReq, {} as Response, vi.fn())).toThrow(
      UnauthorizedException,
    );
  });
});
