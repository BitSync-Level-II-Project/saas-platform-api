import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditLogsService } from './audit-logs.service.js';
import { notifyOf } from './engine/rule-evaluator.js';
import type { Page, TenantContext } from './types.js';
import type {
  CreateRuleDto,
  ListRulesDto,
  UpdateRuleDto,
} from './dto/rule.dto.js';
import type { Prisma } from '../generated/prisma/client.js';

@Injectable()
export class AutomationRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  private async validate(
    organizationId: string,
    rule: {
      name: string;
      fieldKey: string;
      operator: string;
      thresholdValue?: number | null;
      thresholdMax?: number | null;
      siteId?: string | null;
      locationId?: string | null;
      templateId?: string | null;
    },
  ) {
    if (
      !rule.name?.trim() ||
      !rule.fieldKey?.trim() ||
      !Number.isFinite(rule.thresholdValue)
    )
      throw new BadRequestException(
        'Name, field and finite threshold required',
      );
    if (
      rule.operator === 'BETWEEN' &&
      (!Number.isFinite(rule.thresholdMax) ||
        rule.thresholdMax! <= rule.thresholdValue!)
    )
      throw new BadRequestException('Maximum must exceed minimum');
    if (
      rule.siteId &&
      !(await this.prisma.site.count({
        where: { organizationId, id: rule.siteId },
      }))
    )
      throw new BadRequestException('Invalid site');
    if (
      rule.locationId &&
      (!rule.siteId ||
        !(await this.prisma.location.count({
          where: { organizationId, id: rule.locationId, siteId: rule.siteId },
        })))
    )
      throw new BadRequestException('Location must belong to selected site');
    if (
      rule.templateId &&
      !(await this.prisma.template.count({
        where: { organizationId, id: rule.templateId },
      }))
    )
      throw new BadRequestException('Invalid template');
  }

  async create(context: TenantContext, dto: CreateRuleDto) {
    await this.validate(context.organizationId, dto);
    return this.prisma.$transaction(async (tx) => {
      const rule = await tx.automationRule.create({
        data: {
          organizationId: context.organizationId,
          createdById: context.userId,
          name: dto.name,
          description: dto.description ?? '',
          siteId: dto.siteId,
          locationId: dto.locationId,
          templateId: dto.templateId,
          fieldKey: dto.fieldKey,
          operator: dto.operator,
          thresholdValue: dto.thresholdValue,
          thresholdMax: dto.operator === 'BETWEEN' ? dto.thresholdMax : null,
          severity: dto.severity,
          notify: notifyOf(dto),
          enabled: dto.enabled ?? true,
          cooldownMinutes: dto.cooldownMinutes ?? 15,
        },
      });

      await this.auditLogsService.log(
        {
          organizationId: context.organizationId,
          actorId: context.userId,
          actorName: context.userName,
          actorRole: context.userRole,
          action: 'RULE_CREATED',
          resourceType: 'AutomationRule',
          resourceId: rule.id,
          after: rule,
        },
        tx,
      );

      return rule;
    });
  }

  async findAll(
    context: TenantContext,
    query: ListRulesDto,
  ): Promise<Page<any>> {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.max(1, query.pageSize ?? query.limit ?? 20);
    const skip = (page - 1) * pageSize;

    const where: Prisma.AutomationRuleWhereInput = {
      organizationId: context.organizationId,
      deletedAt: null,
      ...(query.severity ? { severity: query.severity } : {}),
      ...(query.siteId ? { siteId: query.siteId } : {}),
      ...(query.templateId ? { templateId: query.templateId } : {}),
      ...(query.enabled !== undefined ? { enabled: query.enabled } : {}),
      ...(query.search
        ? {
            OR: [
              {
                name: { contains: query.search, mode: 'insensitive' as const },
              },
              {
                description: {
                  contains: query.search,
                  mode: 'insensitive' as const,
                },
              },
              {
                fieldKey: {
                  contains: query.search,
                  mode: 'insensitive' as const,
                },
              },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.automationRule.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip,
        take: pageSize,
      }),
      this.prisma.automationRule.count({ where }),
    ]);

    return {
      items,
      total,
      page,
      pageSize,
    };
  }

  async findOne(context: TenantContext, id: string) {
    const rule = await this.prisma.automationRule.findFirst({
      where: {
        id,
        organizationId: context.organizationId,
        deletedAt: null,
      },
    });

    if (!rule) {
      throw new NotFoundException('Automation rule not found.');
    }

    return rule;
  }

  async update(context: TenantContext, id: string, dto: UpdateRuleDto) {
    const existing = await this.findOne(context, id);

    const next = {
      ...existing,
      ...Object.fromEntries(
        Object.entries(dto).filter(([, v]) => v !== undefined),
      ),
    };
    await this.validate(context.organizationId, next);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.automationRule.update({
        where: {
          id: existing.id,
          organizationId: context.organizationId,
          deletedAt: null,
        },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description }
            : {}),
          ...(dto.siteId !== undefined ? { siteId: dto.siteId } : {}),
          ...(dto.locationId !== undefined
            ? { locationId: dto.locationId }
            : {}),
          ...(dto.templateId !== undefined
            ? { templateId: dto.templateId }
            : {}),
          ...(dto.fieldKey !== undefined ? { fieldKey: dto.fieldKey } : {}),
          ...(dto.operator !== undefined ? { operator: dto.operator } : {}),
          ...(dto.thresholdValue !== undefined
            ? { thresholdValue: dto.thresholdValue }
            : {}),
          thresholdMax: next.operator === 'BETWEEN' ? next.thresholdMax : null,
          ...(dto.severity !== undefined ? { severity: dto.severity } : {}),
          ...(dto.notify !== undefined ? { notify: dto.notify } : {}),
          ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
          ...(dto.cooldownMinutes !== undefined
            ? { cooldownMinutes: dto.cooldownMinutes }
            : {}),
        },
      });

      await this.auditLogsService.log(
        {
          organizationId: context.organizationId,
          actorId: context.userId,
          actorName: context.userName,
          actorRole: context.userRole,
          action: 'RULE_UPDATED',
          resourceType: 'AutomationRule',
          resourceId: updated.id,
          before: existing,
          after: updated,
        },
        tx,
      );

      return updated;
    });
  }

  async setEnabled(context: TenantContext, id: string, enabled: boolean) {
    const existing = await this.findOne(context, id);

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.automationRule.update({
        where: {
          id: existing.id,
          organizationId: context.organizationId,
          deletedAt: null,
        },
        data: { enabled },
      });

      await this.auditLogsService.log(
        {
          organizationId: context.organizationId,
          actorId: context.userId,
          actorName: context.userName,
          actorRole: context.userRole,
          action: enabled ? 'RULE_ENABLED' : 'RULE_DISABLED',
          resourceType: 'AutomationRule',
          resourceId: updated.id,
          before: existing,
          after: updated,
        },
        tx,
      );

      return updated;
    });
  }

  async remove(context: TenantContext, id: string, reason?: string) {
    const existing = await this.findOne(context, id);

    return this.prisma.$transaction(async (tx) => {
      await tx.automationRule.update({
        where: {
          id: existing.id,
          organizationId: context.organizationId,
          deletedAt: null,
        },
        data: { deletedAt: new Date() },
      });

      await this.auditLogsService.log(
        {
          organizationId: context.organizationId,
          actorId: context.userId,
          actorName: context.userName,
          actorRole: context.userRole,
          action: 'RULE_DELETED',
          resourceType: 'AutomationRule',
          resourceId: existing.id,
          before: existing,
          after: { reason },
        },
        tx,
      );

      return { ok: true as const };
    });
  }
}
