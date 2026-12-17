import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthenticatedUser } from '../auth/dev-worker-auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateSiteDto } from './dto/create-site.dto.js';
import type { ListSitesDto } from './dto/list-sites.dto.js';
import type { UpdateSiteDto } from './dto/update-site.dto.js';

@Injectable()
export class SitesService {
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

  // 1. Get all sites with search, status filter, and pagination
  async findAll(query: ListSitesDto, authenticatedUser?: AuthenticatedUser) {
    const context = this.resolveContext(authenticatedUser);
    const { page, limit, search, status } = query;

    const where = {
      organizationId: context.organizationId,
      ...(context.scopedToUser
        ? { createdById: { in: context.allowedCreatorIds } }
        : {}),
      ...(status ? { status } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { city: { contains: search, mode: 'insensitive' as const } },
              { supervisor: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.site.count({ where }),
      this.prisma.site.findMany({
        where,
        include: {
          _count: {
            select: { locations: true },
          },
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      items: items.map((s) => ({
        id: s.id,
        name: s.name,
        city: s.city,
        address: s.address ?? '',
        supervisor: s.supervisor,
        status: s.status === 'ACTIVE' ? 'Active' : 'Inactive',
        locations: (s as any)._count?.locations ?? 0,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  // 2. Get a single site by ID (multi-tenant & per-manager safe)
  async findOne(id: string, authenticatedUser?: AuthenticatedUser) {
    const context = this.resolveContext(authenticatedUser);

    const site = await this.prisma.site.findFirst({
      where: {
        id,
        organizationId: context.organizationId,
        ...(context.scopedToUser
          ? { createdById: { in: context.allowedCreatorIds } }
          : {}),
      },
      include: {
        _count: {
          select: { locations: true },
        },
      },
    });

    if (!site) {
      throw new NotFoundException(`Site with ID "${id}" was not found.`);
    }

    return {
      id: site.id,
      name: site.name,
      city: site.city,
      address: site.address ?? '',
      supervisor: site.supervisor,
      status: site.status === 'ACTIVE' ? 'Active' : 'Inactive',
      locations: (site as any)._count?.locations ?? 0,
      createdAt: site.createdAt,
      updatedAt: site.updatedAt,
    };
  }

  // 3. Create a new site
  async create(dto: CreateSiteDto, authenticatedUser?: AuthenticatedUser) {
    const context = this.resolveContext(authenticatedUser);

    const site = await this.prisma.site.create({
      data: {
        organizationId: context.organizationId,
        createdById: context.userId,
        name: dto.name.trim(),
        city: dto.city.trim(),
        address: typeof dto.address === 'string' ? dto.address.trim() : '',
        supervisor:
          typeof dto.supervisor === 'string' && dto.supervisor.trim()
            ? dto.supervisor.trim()
            : 'Unassigned',
        status: 'ACTIVE',
      },
    });

    return {
      id: site.id,
      name: site.name,
      city: site.city,
      address: site.address ?? '',
      supervisor: site.supervisor,
      status: site.status === 'ACTIVE' ? 'Active' : 'Inactive',
      locations: 0,
      createdAt: site.createdAt,
      updatedAt: site.updatedAt,
    };
  }

  // 4. Update an existing site (partial update & status toggle)
  async update(
    id: string,
    dto: UpdateSiteDto,
    authenticatedUser?: AuthenticatedUser,
  ) {
    const context = this.resolveContext(authenticatedUser);

    // Verify ownership/existence first
    await this.findOne(id, authenticatedUser);

    const site = await this.prisma.site.update({
      where: {
        id_organizationId: {
          id,
          organizationId: context.organizationId,
        },
      },
      include: {
        _count: {
          select: { locations: true },
        },
      },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.city !== undefined ? { city: dto.city.trim() } : {}),
        ...(dto.address !== undefined
          ? {
              address:
                typeof dto.address === 'string' ? dto.address.trim() : '',
            }
          : {}),
        ...(dto.supervisor !== undefined
          ? {
              supervisor:
                typeof dto.supervisor === 'string' && dto.supervisor.trim()
                  ? dto.supervisor.trim()
                  : 'Unassigned',
            }
          : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
    });

    return {
      id: site.id,
      name: site.name,
      city: site.city,
      address: site.address ?? '',
      supervisor: site.supervisor,
      status: site.status === 'ACTIVE' ? 'Active' : 'Inactive',
      locations: (site as any)._count?.locations ?? 0,
      createdAt: site.createdAt,
      updatedAt: site.updatedAt,
    };
  }

  // 5. Delete a site
  async remove(id: string, authenticatedUser?: AuthenticatedUser) {
    const context = this.resolveContext(authenticatedUser);

    // Verify ownership/existence first
    await this.findOne(id, authenticatedUser);

    await this.prisma.site.delete({
      where: {
        id_organizationId: {
          id,
          organizationId: context.organizationId,
        },
      },
    });

    return {
      success: true,
      message: `Site with ID "${id}" was deleted successfully.`,
    };
  }
}
