import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type AuthenticatedUser = {
  userId: string;
  organizationId: string;
  role: string;
  ownerManagerId?: string;
};

type TokenPayload = {
  userId: string;
  organizationId: string;
  role: 'WORKER';
  name: string;
  exp: number;
};

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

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

    const secret =
      this.config.get<string>('DEV_AUTH_SECRET')?.trim() ||
      createHash('sha256')
        .update(`${organizationId}:${userId}:${password}`, 'utf8')
        .digest('hex');

    return { organizationId, userId, name, email, password, secret };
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

    const payload: TokenPayload = {
      userId: cfg.userId,
      organizationId: cfg.organizationId,
      role: 'WORKER',
      name: cfg.name,
      exp: Date.now() + TOKEN_TTL_MS,
    };

    const accessToken = this.signToken(payload, cfg.secret);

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

  verifyAccessToken(token: string): AuthenticatedUser | null {
    if (!this.isEnabled()) {
      return null;
    }

    let cfg: ReturnType<DevWorkerAuthService['getConfig']>;
    try {
      cfg = this.getConfig();
    } catch {
      return null;
    }

    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, providedSig] = parts;
    if (!encoded || !providedSig) return null;

    const expectedSig = createHmac('sha256', cfg.secret)
      .update(encoded)
      .digest('base64url');

    const a = Buffer.from(providedSig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return null;
    }

    try {
      const parsed = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as Partial<TokenPayload>;

      if (
        typeof parsed.userId !== 'string' ||
        typeof parsed.organizationId !== 'string' ||
        parsed.role !== 'WORKER' ||
        typeof parsed.exp !== 'number' ||
        parsed.exp <= Date.now()
      ) {
        return null;
      }

      return {
        userId: parsed.userId,
        organizationId: parsed.organizationId,
        role: parsed.role,
      };
    } catch {
      return null;
    }
  }
}
