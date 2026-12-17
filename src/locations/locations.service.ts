import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthenticatedUser } from '../auth/dev-worker-auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateLocationDto } from './dto/create-location.dto.js';
import type { UpdateLocationDto } from './dto/update-location.dto.js';

@Injectable()
export class LocationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private getDevelopmentContext() {
    const enabled =
      this.config.get<string>('NODE_ENV') === 'development' &&
      this.config.get<string>('ENABLE_SITE_DEV_API') === 'true';

    if (!enabled) {
      throw new NotFoundException();
    }

    const organizationId = this.config
      .get<string>('DEV_ORGANIZATION_ID')
      ?.trim();

    const userId = this.config
      .get<string>('DEV_USER_ID')
      ?.trim();

    if (!organizationId || !userId) {
      throw new ServiceUnavailableException(
        'Site development context is not configured.',
      );
    }

    return { organizationId, userId };
  }

  private resolveContext(authenticatedUser?: AuthenticatedUser) {
    if (authenticatedUser?.organizationId && authenticatedUser?.userId) {
      const allowedCreatorIds = Array.from(
        new Set([
          authenticatedUser.userId,
          ...(authenticatedUser.ownerManagerId ? [authenticatedUser.ownerManagerId] : []),
        ]),
      );
      return {
        organizationId: authenticatedUser.organizationId,
        userId: authenticatedUser.userId,
        scopedToUser: authenticatedUser.role !== 'COMPANY_ADMIN',
        allowedCreatorIds,
      };
    }
    return {
      ...this.getDevelopmentContext(),
      scopedToUser: false,
      allowedCreatorIds: [] as string[],
    };
  }

  private async assertSiteExists(
    siteId: string,
    context: {
      organizationId: string;
      userId: string;
      scopedToUser: boolean;
      allowedCreatorIds: string[];
    },
  ) {
    const site = await this.prisma.site.findUnique({
      where: {
        id_organizationId: {
          id: siteId,
          organizationId: context.organizationId,
        },
      },
    });

    if (
      !site ||
      (context.scopedToUser &&
        (!site.createdById || !context.allowedCreatorIds.includes(site.createdById)))
    ) {
      throw new NotFoundException(
        `Site with ID "${siteId}" not found.`,
      );
    }

    return site;
  }

  // 1. Get all locations for a specific site
  async findAll(siteId: string, authenticatedUser?: AuthenticatedUser) {
    const context = this.resolveContext(authenticatedUser);
    await this.assertSiteExists(siteId, context);

    const locations = await this.prisma.location.findMany({
      where: {
        siteId,
        organizationId: context.organizationId,
      },
      orderBy: { createdAt: 'desc' },
    });

    return locations.map((loc) => ({
      id: loc.id,
      siteId: loc.siteId,
      name: loc.name,
      description: loc.description ?? '',
      assignedWork: loc.assignedWork,
      status: loc.status === 'ACTIVE' ? ('Active' as const) : ('Inactive' as const),
      createdAt: loc.createdAt.toISOString(),
      updatedAt: loc.updatedAt.toISOString(),
    }));
  }

  // 2. Get a single location by ID within a site
  async findOne(siteId: string, id: string, authenticatedUser?: AuthenticatedUser) {
    const context = this.resolveContext(authenticatedUser);
    await this.assertSiteExists(siteId, context);

    const location = await this.prisma.location.findFirst({
      where: {
        id,
        siteId,
        organizationId: context.organizationId,
      },
    });

    if (!location) {
      throw new NotFoundException(
        `Location with ID "${id}" not found in this site.`,
      );
    }

    return {
      id: location.id,
      siteId: location.siteId,
      name: location.name,
      description: location.description ?? '',
      assignedWork: location.assignedWork,
      status:
        location.status === 'ACTIVE' ? ('Active' as const) : ('Inactive' as const),
      createdAt: location.createdAt.toISOString(),
      updatedAt: location.updatedAt.toISOString(),
    };
  }

  // 3. Create a new location under a site
  async create(
    siteId: string,
    dto: CreateLocationDto,
    authenticatedUser?: AuthenticatedUser,
  ) {
    const context = this.resolveContext(authenticatedUser);
    await this.assertSiteExists(siteId, context);

    const location = await this.prisma.location.create({
      data: {
        siteId,
        organizationId: context.organizationId,
        name: dto.name.trim(),
        description:
          typeof dto.description === 'string' ? dto.description.trim() : '',
        assignedWork:
          typeof dto.assignedWork === 'string' && dto.assignedWork.trim()
            ? dto.assignedWork.trim()
            : '0 tasks',
        status: dto.status ?? 'ACTIVE',
      },
    });

    return {
      id: location.id,
      siteId: location.siteId,
      name: location.name,
      description: location.description ?? '',
      assignedWork: location.assignedWork,
      status:
        location.status === 'ACTIVE' ? ('Active' as const) : ('Inactive' as const),
      createdAt: location.createdAt.toISOString(),
      updatedAt: location.updatedAt.toISOString(),
    };
  }

  // 4. Update an existing location
  async update(
    siteId: string,
    id: string,
    dto: UpdateLocationDto,
    authenticatedUser?: AuthenticatedUser,
  ) {
    const context = this.resolveContext(authenticatedUser);
    await this.assertSiteExists(siteId, context);

    const existing = await this.prisma.location.findFirst({
      where: {
        id,
        siteId,
        organizationId: context.organizationId,
      },
    });

    if (!existing) {
      throw new NotFoundException(
        `Location with ID "${id}" not found in this site.`,
      );
    }

    const updated = await this.prisma.location.update({
      where: {
        id_organizationId: {
          id,
          organizationId: context.organizationId,
        },
      },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined
          ? {
              description:
                typeof dto.description === 'string'
                  ? dto.description.trim()
                  : '',
            }
          : {}),
        ...(dto.assignedWork !== undefined
          ? {
              assignedWork:
                typeof dto.assignedWork === 'string' && dto.assignedWork.trim()
                  ? dto.assignedWork.trim()
                  : '0 tasks',
            }
          : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
    });

    return {
      id: updated.id,
      siteId: updated.siteId,
      name: updated.name,
      description: updated.description ?? '',
      assignedWork: updated.assignedWork,
      status:
        updated.status === 'ACTIVE' ? ('Active' as const) : ('Inactive' as const),
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  // 5. Delete a location
  async remove(siteId: string, id: string, authenticatedUser?: AuthenticatedUser) {
    const context = this.resolveContext(authenticatedUser);
    await this.assertSiteExists(siteId, context);

    const existing = await this.prisma.location.findFirst({
      where: {
        id,
        siteId,
        organizationId: context.organizationId,
      },
    });

    if (!existing) {
      throw new NotFoundException(
        `Location with ID "${id}" not found in this site.`,
      );
    }

    await this.prisma.location.delete({
      where: {
        id_organizationId: {
          id,
          organizationId: context.organizationId,
        },
      },
    });

    return { success: true };
  }
}
