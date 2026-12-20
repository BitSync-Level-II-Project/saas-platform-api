import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContext } from './types.js';

@Injectable()
export class ReferenceService {
  constructor(private readonly prisma: PrismaService) {}

  async getReference(context: TenantContext) {
    const where = { organizationId: context.organizationId };
    const [sites, locations, templates, tenant] = await Promise.all([
      this.prisma.site.findMany({
        where,
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      }),
      this.prisma.location.findMany({
        where,
        orderBy: { name: 'asc' },
        select: { id: true, name: true, siteId: true },
      }),
      this.prisma.template.findMany({
        where,
        orderBy: { name: 'asc' },
        select: { id: true, name: true, fields: true },
      }),
      this.prisma.organization.findUniqueOrThrow({
        where: { id: context.organizationId },
        select: { id: true, name: true },
      }),
    ]);
    const formattedTemplates = templates.map((t) => ({
      id: t.id,
      name: t.name,
      fields: Array.isArray(t.fields)
        ? t.fields.flatMap((field) => {
            if (!field || typeof field !== 'object' || Array.isArray(field))
              return [];
            const key = field.key ?? field.id;
            if (typeof key !== 'string') return [];
            return [
              {
                key,
                label: typeof field.label === 'string' ? field.label : key,
                ...(typeof field.unit === 'string' ? { unit: field.unit } : {}),
              },
            ];
          })
        : [],
    }));
    return {
      tenant,
      sites,
      locations,
      devices: [],
      templates: formattedTemplates,
    };
  }
}
