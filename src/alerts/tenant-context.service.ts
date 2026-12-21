import {
  Injectable,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../auth/dev-worker-auth.service.js';
import type { TenantContext } from './types.js';

@Injectable()
export class TenantContextService {
  constructor(private readonly config: ConfigService) {}

  getContext(
    req: Request & { user?: AuthenticatedUser },
    managerOnly = false,
  ): TenantContext {
    const actor = req.user;
    if (
      actor &&
      !['MANAGER', 'SUPERVISOR', 'COMPANY_ADMIN'].includes(actor.role)
    )
      throw new ForbiddenException();
    if (
      this.config.get('NODE_ENV') !== 'development' ||
      this.config.get('ENABLE_ALERTS_DEV_API') !== 'true'
    )
      throw new NotFoundException('The development alerts API is disabled.');
    // Foundation provides worker tokens only. Use server configuration for
    // local manager testing and never trust identity headers from a client.
    const organizationId =
      actor?.organizationId ??
      this.config.get<string>('DEV_ORGANIZATION_ID')?.trim();
    const userId =
      actor?.userId ?? this.config.get<string>('DEV_USER_ID')?.trim();
    const role =
      actor?.role ?? this.config.get<string>('DEV_USER_ROLE') ?? 'MANAGER';
    if (!userId || !organizationId)
      throw new ServiceUnavailableException('Missing local alerts identity');
    const userRole = role === 'COMPANY_ADMIN' ? 'ADMIN' : role;
    if (
      userRole !== 'ADMIN' &&
      userRole !== 'MANAGER' &&
      (managerOnly || userRole !== 'SUPERVISOR')
    )
      throw new ForbiddenException();
    return {
      organizationId,
      userId,
      userRole,
      userName:
        actor?.userId ?? this.config.get<string>('DEV_USER_NAME') ?? userId,
    };
  }
}
