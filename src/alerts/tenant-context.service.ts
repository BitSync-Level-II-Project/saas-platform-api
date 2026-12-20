import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../auth/dev-worker-auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContext } from './types.js';

@Injectable()
export class TenantContextService {
  constructor(private readonly prisma: PrismaService) {}

  async getContext(
    req: Request & { user?: AuthenticatedUser },
    managerOnly = false,
  ): Promise<TenantContext> {
    const actor = req.user;
    if (!actor) throw new UnauthorizedException();
    if (!['MANAGER', 'COMPANY_ADMIN', 'SUPERVISOR'].includes(actor.role))
      throw new ForbiddenException();
    const user = await this.prisma.user.findFirst({
      where: {
        id: actor.userId,
        organizationId: actor.organizationId,
        status: 'ACTIVE',
      },
      select: { id: true, name: true, organizationId: true, role: true },
    });
    if (
      !user ||
      user.role !== actor.role ||
      (managerOnly && user.role === 'SUPERVISOR')
    ) {
      throw new ForbiddenException();
    }
    return {
      userId: user.id,
      userName: user.name,
      organizationId: user.organizationId,
      userRole: user.role === 'COMPANY_ADMIN' ? 'ADMIN' : user.role,
    };
  }
}
