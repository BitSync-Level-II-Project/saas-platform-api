import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { FieldAssigneeRole } from './field-assignee.js';

export type AuthenticatedUser = {
  userId: string;
  organizationId: string;
  role: string;
};

type TokenPayload = {
  userId: string;
  organizationId: string;
  role: FieldAssigneeRole;
  name: string;
  exp: number;
};

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const STATION_KEY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_STATIONED_ID = 'receiving-01';
const DEFAULT_STATIONED_NAME = 'Receiving 01';
const DEFAULT_STATIONED_PIN = 'HX79KR';
const DEFAULT_STATION_ENROLLMENT_CODE = '112233445566';

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

@Injectable()
export class DevWorkerAuthService {
  constructor(private readonly config: ConfigService) {}

  private isEnabled(): boolean {
    return (
      this.config.get<string>('NODE_ENV') === 'development' &&
      this.config.get<string>('ENABLE_WORKER_DEV_AUTH') === 'true'
    );
  }

  private resolveSecret(fallbackSeed: string): string {
    return (
      this.config.get<string>('DEV_AUTH_SECRET')?.trim() ||
      createHash('sha256').update(fallbackSeed, 'utf8').digest('hex')
    );
  }

  private getConfig() {
    const organizationId = this.config.get<string>('DEV_ORGANIZATION_ID')?.trim();
    const userId = this.config.get<string>('DEV_WORKER_ID')?.trim();
    const name =
      this.config.get<string>('DEV_WORKER_NAME')?.trim() || 'Kavindu Perera';
    const email = this.config
      .get<string>('DEV_WORKER_EMAIL')
      ?.trim()
      .toLowerCase();
    const password = this.config.get<string>('DEV_WORKER_PASSWORD');

    if (!organizationId || !userId || !email || !password) {
      throw new ServiceUnavailableException(
        'Worker development auth is not configured.',
      );
    }

    const secret = this.resolveSecret(`${organizationId}:${userId}:${password}`);

    return { organizationId, userId, name, email, password, secret };
  }

  private getStationedConfig() {
    const organizationId = this.config.get<string>('DEV_ORGANIZATION_ID')?.trim();
    if (!organizationId) {
      throw new ServiceUnavailableException(
        'Stationed phone development auth is not configured.',
      );
    }

    const userId =
      this.config.get<string>('DEV_STATIONED_ID')?.trim() ||
      DEFAULT_STATIONED_ID;
    const name =
      this.config.get<string>('DEV_STATIONED_NAME')?.trim() ||
      DEFAULT_STATIONED_NAME;
    const pin = (
      this.config.get<string>('DEV_STATIONED_PIN')?.trim() ||
      DEFAULT_STATIONED_PIN
    ).toUpperCase();
    const enrollmentCode = (
      this.config.get<string>('DEV_STATION_ENROLLMENT_CODE')?.trim() ||
      DEFAULT_STATION_ENROLLMENT_CODE
    ).toUpperCase();
    const secret = this.resolveSecret(`${organizationId}:${userId}:${pin}`);

    return { organizationId, userId, name, pin, enrollmentCode, secret };
  }

  private signToken(payload: TokenPayload, secret: string): string {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
      'base64url',
    );
    const sig = createHmac('sha256', secret)
      .update(encoded)
      .digest('base64url');
    return `${encoded}.${sig}`;
  }

  private issueAccessToken(params: {
    userId: string;
    organizationId: string;
    role: FieldAssigneeRole;
    name: string;
    secret: string;
    ttlMs?: number;
  }): string {
    return this.signToken(
      {
        userId: params.userId,
        organizationId: params.organizationId,
        role: params.role,
        name: params.name,
        exp: Date.now() + (params.ttlMs ?? TOKEN_TTL_MS),
      },
      params.secret,
    );
  }

  login(email: string, password: string) {
    if (!this.isEnabled()) {
      throw new NotFoundException();
    }

    const cfg = this.getConfig();
    const emailMatches = email.trim().toLowerCase() === cfg.email;
    const passwordMatches = timingSafeEqual(
      sha256(password),
      sha256(cfg.password),
    );

    if (!emailMatches || !passwordMatches) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    const accessToken = this.issueAccessToken({
      userId: cfg.userId,
      organizationId: cfg.organizationId,
      role: 'WORKER',
      name: cfg.name,
      secret: cfg.secret,
    });

    return {
      accessToken,
      tokenType: 'Bearer' as const,
      user: {
        id: cfg.userId,
        name: cfg.name,
        email: cfg.email,
        role: 'WORKER' as const,
        organizationId: cfg.organizationId,
      },
    };
  }

  pairStationed(pin: string) {
    if (!this.isEnabled()) {
      throw new NotFoundException();
    }

    const cfg = this.getStationedConfig();
    const normalizedPin = pin.trim().toUpperCase();
    const pinMatches = timingSafeEqual(sha256(normalizedPin), sha256(cfg.pin));

    if (!pinMatches) {
      throw new UnauthorizedException({
        code: 'INVALID_PIN',
        message: 'Invalid pairing code.',
      });
    }

    const accessToken = this.issueAccessToken({
      userId: cfg.userId,
      organizationId: cfg.organizationId,
      role: 'STATIONED_PHONE',
      name: cfg.name,
      secret: cfg.secret,
    });

    return {
      accessToken,
      tokenType: 'Bearer' as const,
      user: {
        id: cfg.userId,
        name: cfg.name,
        role: 'STATIONED_PHONE' as const,
        organizationId: cfg.organizationId,
      },
    };
  }

  enrollStation(code: string) {
    if (!this.isEnabled()) {
      throw new NotFoundException();
    }

    const cfg = this.getStationedConfig();
    const normalizedCode = code.trim().toUpperCase();
    const codeMatches = timingSafeEqual(
      sha256(normalizedCode),
      sha256(cfg.enrollmentCode),
    );

    if (!codeMatches) {
      throw new UnauthorizedException({
        code: 'INVALID_ENROLLMENT_CODE',
        message: 'Invalid or expired enrollment code.',
      });
    }

    const key = this.issueAccessToken({
      userId: cfg.userId,
      organizationId: cfg.organizationId,
      role: 'STATIONED_PHONE',
      name: cfg.name,
      secret: cfg.secret,
      ttlMs: STATION_KEY_TTL_MS,
    });

    return { key };
  }

  verifyAccessToken(token: string): AuthenticatedUser | null {
    if (!this.isEnabled()) {
      return null;
    }

    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, providedSig] = parts;
    if (!encoded || !providedSig) return null;

    let parsed: Partial<TokenPayload>;
    try {
      parsed = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as Partial<TokenPayload>;
    } catch {
      return null;
    }

    if (
      typeof parsed.userId !== 'string' ||
      typeof parsed.organizationId !== 'string' ||
      (parsed.role !== 'WORKER' && parsed.role !== 'STATIONED_PHONE') ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }

    let secret: string;
    try {
      secret =
        parsed.role === 'STATIONED_PHONE'
          ? this.getStationedConfig().secret
          : this.getConfig().secret;
    } catch {
      return null;
    }

    const expectedSig = createHmac('sha256', secret)
      .update(encoded)
      .digest('base64url');

    const a = Buffer.from(providedSig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return null;
    }

    return {
      userId: parsed.userId,
      organizationId: parsed.organizationId,
      role: parsed.role,
    };
  }
}
