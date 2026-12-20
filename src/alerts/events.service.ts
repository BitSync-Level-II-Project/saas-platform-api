import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditLogsService } from './audit-logs.service.js';
import { NotificationsService } from './notifications.service.js';
import { alertMessage, evaluate, getByPath } from './engine/rule-evaluator.js';
import type { TenantContext } from './types.js';
import type { IngestEventDto, IngestResultDto } from './dto/event.dto.js';
import type { Prisma } from '../generated/prisma/client.js';

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogsService: AuditLogsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async ingest(
    context: TenantContext,
    dto: IngestEventDto,
  ): Promise<IngestResultDto> {
    const key = {
      organizationId: context.organizationId,
      clientEventId: dto.clientEventId,
    };
    // Persist once even if multiple callers submit the same event.
    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();

    await this.prisma.operationalEvent.createMany({
      skipDuplicates: true,
      data: {
        organizationId: context.organizationId,
        clientEventId: dto.clientEventId,
        sourceType: dto.sourceType,
        deviceId: dto.deviceId,
        userId: context.userId,
        siteId: dto.siteId,
        locationId: dto.locationId,
        templateId: dto.templateId,
        payload: dto.payload as Prisma.InputJsonValue,
        status: 'RECEIVED',
        occurredAt,
      },
    });

    const event = await this.prisma.operationalEvent.findUniqueOrThrow({
      where: { organizationId_clientEventId: key },
    });
    // A retry always processes the original persisted reading, never a changed payload.
    const reading = event;
    const alertsCreated: string[] = [];
    try {
      return await this.prisma.$transaction(async (tx) => {
        // This update locks the row until all effects commit. Concurrent deliveries
        // recheck the predicate after waiting, so only one can process the event.
        const claim = await tx.operationalEvent.updateMany({
          where: { id: event.id, status: { in: ['RECEIVED', 'FAILED'] } },
          data: { status: 'RECEIVED', error: null },
        });
        if (!claim.count)
          return { id: event.id, duplicate: true, alertsCreated: [] };
        await this.auditLogsService.log(
          {
            organizationId: context.organizationId,
            actorId: context.userId,
            actorName: context.userName,
            actorRole: context.userRole,
            action: 'EVENT_RECEIVED',
            resourceType: 'OperationalEvent',
            resourceId: event.id,
          },
          tx,
        );
        const activeRules = await tx.automationRule.findMany({
          where: {
            organizationId: context.organizationId,
            enabled: true,
            deletedAt: null,
            ...(reading.siteId
              ? { OR: [{ siteId: null }, { siteId: reading.siteId }] }
              : { siteId: null }),
          },
        });

        for (const rule of activeRules) {
          // Location filter check
          if (rule.locationId && rule.locationId !== reading.locationId)
            continue;
          // Template filter check
          if (rule.templateId && rule.templateId !== reading.templateId)
            continue;

          const rawVal = getByPath(reading.payload, rule.fieldKey);
          if (
            typeof rawVal !== 'number' &&
            (typeof rawVal !== 'string' || !rawVal.trim())
          )
            continue;

          const val = Number(rawVal);
          if (!Number.isFinite(val)) continue;

          const matches = evaluate(
            {
              operator: rule.operator,
              thresholdValue: rule.thresholdValue,
              thresholdMax: rule.thresholdMax,
            },
            val,
          );

          if (!matches) continue;

          if (
            await tx.alert.findFirst({
              where: { ruleId: rule.id, eventId: event.id },
            })
          )
            continue;
          // Cooldown check
          if (rule.cooldownMinutes > 0) {
            const cooldownSince = new Date(
              Date.now() - rule.cooldownMinutes * 60 * 1000,
            );

            const existingAlert = await tx.alert.findFirst({
              where: {
                organizationId: context.organizationId,
                ruleId: rule.id,
                deviceId: reading.deviceId ?? undefined,
                locationId: reading.locationId ?? undefined,
                status: { not: 'RESOLVED' },
                createdAt: { gte: cooldownSince },
              },
            });

            if (existingAlert) {
              continue; // Suppress alert because cooldown window is active
            }
          }

          // Trigger Alert
          const title = rule.name;
          const message = alertMessage(
            {
              operator: rule.operator,
              thresholdValue: rule.thresholdValue,
              thresholdMax: rule.thresholdMax,
              fieldKey: rule.fieldKey,
            },
            val,
          );

          const alert = await tx.alert.create({
            data: {
              organizationId: context.organizationId,
              title,
              message,
              severity: rule.severity,
              status: 'NEW',
              ruleId: rule.id,
              eventId: event.id,
              siteId: reading.siteId,
              locationId: reading.locationId,
              deviceId: reading.deviceId,
              escalationLevel: 0,
            },
          });

          await tx.alertAction.create({
            data: {
              organizationId: context.organizationId,
              alertId: alert.id,
              action: 'CREATED',
              actorName: 'System',
              actorRole: 'SYSTEM',
            },
          });

          await this.auditLogsService.log(
            {
              organizationId: context.organizationId,
              action: 'ALERT_CREATED',
              resourceType: 'Alert',
              resourceId: alert.id,
              after: alert,
            },
            tx,
          );

          // Dispatch notifications
          const targets = await this.notificationsService.recipients(
            context.organizationId,
            rule.notify === 'SUPERVISOR_MANAGER'
              ? ['SUPERVISOR', 'MANAGER']
              : ['SUPERVISOR'],
            tx,
          );
          for (const recipientId of targets) {
            await this.notificationsService.notify(
              {
                organizationId: context.organizationId,
                recipientId,
                type: 'ALERT_CREATED',
                title: alert.title,
                body: alert.message,
                severity: alert.severity,
                alertId: alert.id,
              },
              tx,
            );
          }

          alertsCreated.push(alert.id);
        }

        // Mark event as PROCESSED
        await tx.operationalEvent.update({
          where: { id: event.id },
          data: { status: 'PROCESSED' },
        });

        await this.auditLogsService.log(
          {
            organizationId: context.organizationId,
            action: 'EVENT_PROCESSED',
            resourceType: 'OperationalEvent',
            resourceId: event.id,
          },
          tx,
        );

        return {
          id: event.id,
          duplicate: false,
          alertsCreated,
        };
      });
    } catch (err) {
      this.logger.error(`Failed to process event ${event.id}: ${String(err)}`);

      await this.prisma.operationalEvent.updateMany({
        where: { id: event.id, status: { not: 'PROCESSED' } },
        data: { status: 'FAILED', error: String(err) },
      });

      await this.auditLogsService.log({
        organizationId: context.organizationId,
        action: 'EVENT_FAILED',
        resourceType: 'OperationalEvent',
        resourceId: event.id,
        outcome: 'FAILURE',
      });

      return {
        id: event.id,
        duplicate: false,
        alertsCreated: [],
        failed: true,
      };
    }
  }
}
