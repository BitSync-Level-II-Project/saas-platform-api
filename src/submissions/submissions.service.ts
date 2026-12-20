import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { isUUID, validateSync } from 'class-validator';

import { MediaService } from '../media/media.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  resolveStationExpectedLabel,
  TasksService,
} from '../tasks/tasks.service.js';
import {
  TemplateFieldDto,
  TemplateFieldType,
} from '../templates/dto/template-field.dto.js';
import { TemplatesService } from '../templates/templates.service.js';
import type { CreateSubmissionDto } from './dto/create-submission.dto.js';
import { isMatchingAttemptRetry } from './is-matching-attempt-retry.js';
import { validateSubmissionAnswers } from './validate-submission-answers.js';

import type { FieldAssigneeRole } from '../auth/field-assignee.js';

export type WorkerContext = {
  organizationId: string;
  userId: string;
  assigneeType?: FieldAssigneeRole;
};

export type ManagerReadContext = {
  organizationId: string;
  userId: string;
};

export type CollectedAnswerDto = {
  fieldId: string;
  label: string;
  value: string;
};

export type CollectedEvidenceDto = {
  id: string;
  label: string;
  url: string;
};

export type CollectedSubmissionDto = {
  id: string;
  taskId: string;
  taskUuid: string;
  templateId: string;
  templateVersionId: string;
  templateVersion: number;
  templateName: string;
  site: string;
  location: string;
  submittedBy: string;
  source: 'worker' | 'stationed';
  submittedAt: string;
  receivedAt: string;
  reviewStatus: 'pending' | 'approved' | 'rejected';
  reviewNote?: string;
  reviewedAt?: string;
  attemptId: string | null;
  attemptNumber: number;
  answers: CollectedAnswerDto[];
  evidence: CollectedEvidenceDto[];
};

function taskUnavailable() {
  return new NotFoundException({
    code: 'TASK_NOT_FOUND',
    message: 'Task unavailable.',
  });
}

function versionMismatch() {
  return new ConflictException({
    code: 'TEMPLATE_VERSION_MISMATCH',
    message: 'Refresh the task before submitting.',
  });
}

function readPublishedFields(raw: unknown): TemplateFieldDto[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new InternalServerErrorException('Invalid published form.');
  }

  return raw.map((item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new InternalServerErrorException('Invalid published field.');
    }

    const field = plainToInstance(TemplateFieldDto, item);
    if (validateSync(field).length > 0) {
      throw new InternalServerErrorException('Invalid published field.');
    }
    return field;
  });
}

function answersForStorage(dto: CreateSubmissionDto) {
  return dto.answers.map(({ fieldId, value }) => {
    if (
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))
    ) {
      return { fieldId, value };
    }
    throw new BadRequestException({
      code: 'INVALID_ANSWERS',
      message: 'Unsupported answer value.',
    });
  });
}

function readFieldMeta(rawFields: unknown) {
  const labels = new Map<string, string>();
  const photoFieldIds = new Set<string>();
  if (!Array.isArray(rawFields)) return { labels, photoFieldIds };

  for (const item of rawFields) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const record = item as Record<string, unknown>;
      if (typeof record.id === 'string' && typeof record.label === 'string') {
        labels.set(record.id, record.label);
        if (record.type === TemplateFieldType.Photo) {
          photoFieldIds.add(record.id);
        }
      }
    }
  }
  return { labels, photoFieldIds };
}

function formatAnswerValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value;
  return '';
}

function mapStoredAnswers(
  rawAnswers: unknown,
  fieldLabels: Map<string, string>,
  photoFieldIds: Set<string>,
): { answers: CollectedAnswerDto[]; photoEntries: Array<{ id: string; label: string; key: string }> } {
  if (!Array.isArray(rawAnswers)) return { answers: [], photoEntries: [] };
  const answers: CollectedAnswerDto[] = [];
  const photoEntries: Array<{ id: string; label: string; key: string }> = [];

  for (const item of rawAnswers) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const record = item as Record<string, unknown>;
      if (typeof record.fieldId === 'string') {
        const isFallbackPhoto =
          record.fieldId === 'station_photo' &&
          typeof record.value === 'string' &&
          record.value.trim().startsWith('orgs/');
        const label =
          fieldLabels.get(record.fieldId) ??
          (isFallbackPhoto
            ? 'Captured photo'
            : record.fieldId === 'station_label'
              ? 'Scanned label'
              : record.fieldId);
        if (photoFieldIds.has(record.fieldId) || isFallbackPhoto) {
          if (typeof record.value === 'string' && record.value.trim()) {
            photoEntries.push({
              id: record.fieldId,
              label,
              key: record.value.trim(),
            });
          }
          continue;
        }
        answers.push({
          fieldId: record.fieldId,
          label,
          value: formatAnswerValue(record.value),
        });
      }
    }
  }
  return { answers, photoEntries };
}

@Injectable()
export class SubmissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly templates: TemplatesService,
    private readonly config: ConfigService,
    @Optional() private readonly media?: MediaService,
  ) {}

  resolveReadContext(
    authenticatedUser?: { userId: string; organizationId: string },
  ): ManagerReadContext {
    if (authenticatedUser?.organizationId && authenticatedUser?.userId) {
      return {
        organizationId: authenticatedUser.organizationId,
        userId: authenticatedUser.userId,
      };
    }

    const enabled =
      this.config.get<string>('NODE_ENV') === 'development' &&
      this.config.get<string>('ENABLE_SUBMISSION_DEV_API') === 'true';

    if (!enabled) {
      throw new NotFoundException();
    }

    const organizationId = this.config
      .get<string>('DEV_ORGANIZATION_ID')
      ?.trim();
    const userId = this.config.get<string>('DEV_USER_ID')?.trim();

    if (!organizationId || !userId) {
      throw new ServiceUnavailableException(
        'Submission development context is not configured.',
      );
    }

    return { organizationId, userId };
  }

  async findAll(
    context: ManagerReadContext,
  ): Promise<{ items: CollectedSubmissionDto[]; total: number }> {
    const submissions = await this.prisma.submission.findMany({
      where: { organizationId: context.organizationId },
      include: {
        templateVersion: {
          select: {
            id: true,
            templateId: true,
            version: true,
            name: true,
            fields: true,
          },
        },
        attempts: {
          orderBy: { attemptNumber: 'desc' },
          take: 1,
          include: { review: true },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const validTaskUuids = submissions
      .map((s) => s.taskId)
      .filter((taskId) => isUUID(taskId));

    const tasks =
      validTaskUuids.length > 0
        ? await this.prisma.task.findMany({
            where: {
              organizationId: context.organizationId,
              id: { in: validTaskUuids },
            },
            select: {
              id: true,
              number: true,
              site: true,
              location: true,
              assigneeType: true,
            },
          })
        : [];

    const taskById = new Map(tasks.map((t) => [t.id.toLowerCase(), t]));

    const items = await Promise.all(
      submissions.map((submission) =>
        this.toCollectedDto(
          submission,
          taskById.get(submission.taskId.toLowerCase()),
        ),
      ),
    );

    return { items, total: items.length };
  }

  async findOne(
    context: ManagerReadContext,
    id: string,
  ): Promise<CollectedSubmissionDto> {
    if (!isUUID(id)) {
      throw new NotFoundException(`Submission "${id}" was not found.`);
    }

    const submission = await this.prisma.submission.findFirst({
      where: { id, organizationId: context.organizationId },
      include: {
        templateVersion: {
          select: {
            id: true,
            templateId: true,
            version: true,
            name: true,
            fields: true,
          },
        },
        attempts: {
          orderBy: { attemptNumber: 'desc' },
          take: 1,
          include: { review: true },
        },
      },
    });

    if (!submission) {
      throw new NotFoundException(`Submission "${id}" was not found.`);
    }

    const task = isUUID(submission.taskId)
      ? await this.prisma.task.findFirst({
          where: {
            organizationId: context.organizationId,
            id: submission.taskId,
          },
          select: {
            id: true,
            number: true,
            site: true,
            location: true,
            assigneeType: true,
          },
        })
      : null;

    return this.toCollectedDto(submission, task ?? undefined);
  }

  private async toCollectedDto(
    submission: {
      id: string;
      taskId: string;
      templateVersionId: string;
      createdAt: Date;
      templateVersion: {
        id: string;
        templateId: string;
        version: number;
        name: string;
        fields: unknown;
      };
      attempts: Array<{
        id: string;
        attemptNumber: number;
        submittedById: string;
        answers: unknown;
        submittedAt: Date;
        review: {
          decision: 'APPROVED' | 'REJECTED';
          note: string;
          reviewedAt: Date;
        } | null;
      }>;
    },
    task?: {
      id: string;
      number: number;
      site: string;
      location: string;
      assigneeType: 'WORKER' | 'STATIONED_PHONE' | null;
    },
  ): Promise<CollectedSubmissionDto> {
    const latestAttempt = submission.attempts[0];
    const review = latestAttempt?.review ?? null;
    const { labels, photoFieldIds } = readFieldMeta(
      submission.templateVersion.fields,
    );
    const { answers, photoEntries } = mapStoredAnswers(
      latestAttempt?.answers,
      labels,
      photoFieldIds,
    );
    const evidence = (
      await Promise.all(
        photoEntries.map(async (entry) => {
          const url = await this.media?.getReadUrl(entry.key);
          return url ? { id: entry.id, label: entry.label, url } : null;
        }),
      )
    ).filter((item): item is CollectedEvidenceDto => item !== null);
    const timestamp = (
      latestAttempt?.submittedAt ?? submission.createdAt
    ).toISOString();

    return {
      id: submission.id,
      taskId: task ? `TSK-${1000 + task.number}` : submission.taskId,
      taskUuid: submission.taskId,
      templateId: submission.templateVersion.templateId,
      templateVersionId: submission.templateVersionId,
      templateVersion: submission.templateVersion.version,
      templateName: submission.templateVersion.name,
      site: task?.site ?? 'Unknown site',
      location: task?.location ?? 'Unknown location',
      submittedBy: latestAttempt?.submittedById ?? 'Unknown',
      source: task?.assigneeType === 'STATIONED_PHONE' ? 'stationed' : 'worker',
      submittedAt: timestamp,
      receivedAt: timestamp,
      reviewStatus: review
        ? review.decision === 'APPROVED'
          ? 'approved'
          : 'rejected'
        : 'pending',
      reviewNote: review?.note || undefined,
      reviewedAt: review?.reviewedAt.toISOString(),
      attemptId: latestAttempt?.id ?? null,
      attemptNumber: latestAttempt?.attemptNumber ?? 0,
      answers,
      evidence,
    };
  }

  async submit(worker: WorkerContext, dto: CreateSubmissionDto) {
    // CreateSubmissionDto accepts a text task ID. The integrated Task table
    // uses PostgreSQL UUIDs. Check before using the SQL UUID cast.
    if (!isUUID(dto.taskId)) throw taskUnavailable();

    const organizationId = worker.organizationId;
    const assigneeType = worker.assigneeType ?? 'WORKER';
    const taskId = dto.taskId.toLowerCase();
    const templateVersionId = dto.templateVersionId.toLowerCase();
    const clientAttemptId = dto.clientAttemptId.toLowerCase();
    const input = { taskId, templateVersionId, answers: dto.answers };

    return this.prisma.$transaction(
      async (tx) => {
        // All requests handled by this endpoint take locks in the same order.
        // This first lock also covers one UUID reused across two different tasks.
        await tx.$queryRaw`
        SELECT 1 AS locked
        FROM pg_advisory_xact_lock(
          hashtext(${organizationId}), hashtext(${clientAttemptId})
        )
      `;

        // Lock the currently authorized task row until commit or rollback.
        const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM tasks
        WHERE id = ${taskId}::uuid
          AND "organizationId" = ${organizationId}
          AND "assigneeType"::text = ${assigneeType}
          AND "assigneeId" = ${worker.userId}
          AND "archivedAt" IS NULL
        FOR UPDATE
      `;
        if (rows.length === 0) throw taskUnavailable();

        const task = await this.tasks.getSubmissionContext(
          {
            organizationId,
            taskId,
            workerId: worker.userId,
            assigneeType,
          },
          tx,
        );

        const saved = await tx.submissionAttempt.findUnique({
          where: {
            organizationId_clientAttemptId: { organizationId, clientAttemptId },
          },
          include: { submission: true },
        });

        if (saved) {
          if (!isMatchingAttemptRetry(saved, input, worker.userId)) {
            throw new ConflictException({
              code: 'ATTEMPT_PAYLOAD_CONFLICT',
              message:
                'This attempt ID was already used for different content.',
            });
          }
          if (task.templateVersionId !== templateVersionId) {
            throw versionMismatch();
          }
          return {
            created: false,
            receipt: {
              submissionId: saved.submissionId,
              attemptId: saved.id,
              clientAttemptId,
              taskId,
              templateVersionId,
              taskStatus: task.status,
            },
          };
        }

        if (task.templateVersionId !== templateVersionId) {
          throw versionMismatch();
        }
        if (task.status !== 'ASSIGNED' && task.status !== 'IN_PROGRESS') {
          throw new ConflictException({
            code: 'TASK_STATE_CONFLICT',
            message: 'This task cannot accept a new attempt.',
          });
        }

        const form = await this.templates.findPublishedVersionForTask(
          { organizationId, templateVersionId: task.templateVersionId },
          tx,
        );
        const fields = readPublishedFields(form.fields);
        const providedPhotoIds = new Set(
          dto.answers
            .filter((a) => typeof a.value === 'string' && a.value.trim().length > 0)
            .map((a) => a.fieldId),
        );
        if (
          fields.some(
            (field) =>
              field.type === TemplateFieldType.Photo &&
              field.required &&
              !providedPhotoIds.has(field.id),
          )
        ) {
          throw new ConflictException({
            code: 'PHOTO_REQUIRED',
            message: 'This task requires a photo before it can be submitted.',
          });
        }

        try {
          validateSubmissionAnswers(fields, dto.answers, organizationId);
        } catch (error) {
          if (!(error instanceof BadRequestException)) throw error;
          const details = error.getResponse();
          throw new BadRequestException({
            code: 'INVALID_ANSWERS',
            message: 'Check the form answers.',
            details,
          });
        }

        const answers = answersForStorage(dto);
        const submission = await tx.submission.upsert({
          where: { organizationId_taskId: { organizationId, taskId } },
          create: { organizationId, taskId, templateVersionId },
          update: {},
        });
        if (submission.templateVersionId !== templateVersionId) {
          throw versionMismatch();
        }

        const previous = await tx.submissionAttempt.findFirst({
          where: { organizationId, submissionId: submission.id },
          orderBy: { attemptNumber: 'desc' },
          select: { attemptNumber: true },
        });
        const attempt = await tx.submissionAttempt.create({
          data: {
            organizationId,
            submissionId: submission.id,
            submittedById: worker.userId,
            clientAttemptId,
            attemptNumber: (previous?.attemptNumber ?? 0) + 1,
            answers,
          },
        });

        const taskStatus = await this.tasks.applyWorkflowEvent(
          { organizationId, taskId, event: 'SUBMITTED' },
          tx,
        );
        return {
          created: true,
          receipt: {
            submissionId: submission.id,
            attemptId: attempt.id,
            clientAttemptId,
            taskId,
            templateVersionId,
            taskStatus,
          },
        };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  async recordStationCapture(
    station: { organizationId: string; userId: string },
    dto: {
      captureId: string;
      taskId: string;
      versionId: string;
      label: string;
      capturedAt: string;
    },
    file: { buffer: Buffer; mimetype?: string },
  ) {
    if (!isUUID(dto.captureId) || !isUUID(dto.taskId) || !isUUID(dto.versionId)) {
      throw new BadRequestException('Invalid capture identifiers.');
    }

    const organizationId = station.organizationId;
    const captureId = dto.captureId.toLowerCase();
    const taskId = dto.taskId.toLowerCase();
    const versionId = dto.versionId.toLowerCase();
    const scannedLabel = dto.label.trim();

    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT 1 AS locked
          FROM pg_advisory_xact_lock(
            hashtext(${organizationId}), hashtext(${captureId})
          )
        `;

        const existing = await tx.submissionAttempt.findUnique({
          where: {
            organizationId_clientAttemptId: {
              organizationId,
              clientAttemptId: captureId,
            },
          },
          include: { submission: true },
        });

        if (existing) {
          if (
            existing.submittedById !== station.userId ||
            existing.submission.taskId !== taskId ||
            existing.submission.templateVersionId !== versionId
          ) {
            throw new ConflictException(
              'This capture ID was already used for another capture.',
            );
          }
          return {
            created: false,
            receipt: {
              captureId,
              receivedAt: existing.submittedAt.toISOString(),
            },
          };
        }

        const lockedRows = await tx.$queryRaw<
          { number: number; instructions: string }[]
        >`
          SELECT "number", "instructions" FROM tasks
          WHERE id = ${taskId}::uuid
            AND "organizationId" = ${organizationId}
            AND "assigneeType"::text = 'STATIONED_PHONE'
            AND "assigneeId" = ${station.userId}
            AND "archivedAt" IS NULL
          FOR UPDATE
        `;
        if (lockedRows.length === 0) {
          throw new ConflictException('Assigned station task unavailable.');
        }

        const task = await this.tasks.getSubmissionContext(
          {
            organizationId,
            taskId,
            workerId: station.userId,
            assigneeType: 'STATIONED_PHONE',
          },
          tx,
        );

        if (task.templateVersionId !== versionId) {
          throw versionMismatch();
        }
        if (task.status !== 'ASSIGNED' && task.status !== 'IN_PROGRESS') {
          throw new ConflictException('This task already received a capture.');
        }

        const expectedLabel = resolveStationExpectedLabel(lockedRows[0]);
        if (scannedLabel !== expectedLabel) {
          throw new ConflictException(
            'Scanned label does not match the assigned task.',
          );
        }

        if (!this.media) {
          throw new ServiceUnavailableException(
            'AWS S3 media storage is not configured.',
          );
        }

        const { objectKey } = await this.media.uploadBuffer({
          organizationId,
          taskId,
          buffer: file.buffer,
          contentType: file.mimetype || 'image/jpeg',
        });

        const form = await this.templates.findPublishedVersionForTask(
          { organizationId, templateVersionId: task.templateVersionId },
          tx,
        );
        const fields = readPublishedFields(form.fields);

        const answers: Array<{ fieldId: string; value: string }> = [];
        let hasBarcodeField = false;
        let hasPhotoField = false;
        for (const field of fields) {
          if (field.type === TemplateFieldType.Barcode) {
            hasBarcodeField = true;
            answers.push({ fieldId: field.id, value: scannedLabel });
          } else if (field.type === TemplateFieldType.Photo) {
            hasPhotoField = true;
            answers.push({ fieldId: field.id, value: objectKey });
          }
        }
        if (!hasBarcodeField) {
          answers.push({ fieldId: 'station_label', value: scannedLabel });
        }
        if (!hasPhotoField) {
          answers.push({ fieldId: 'station_photo', value: objectKey });
        }

        const submission = await tx.submission.upsert({
          where: { organizationId_taskId: { organizationId, taskId } },
          create: { organizationId, taskId, templateVersionId: versionId },
          update: {},
        });
        if (submission.templateVersionId !== versionId) {
          throw versionMismatch();
        }

        const previous = await tx.submissionAttempt.findFirst({
          where: { organizationId, submissionId: submission.id },
          orderBy: { attemptNumber: 'desc' },
          select: { attemptNumber: true },
        });
        const attempt = await tx.submissionAttempt.create({
          data: {
            organizationId,
            submissionId: submission.id,
            submittedById: station.userId,
            clientAttemptId: captureId,
            attemptNumber: (previous?.attemptNumber ?? 0) + 1,
            answers,
          },
        });

        await this.tasks.applyWorkflowEvent(
          { organizationId, taskId, event: 'SUBMITTED' },
          tx,
        );

        return {
          created: true,
          receipt: {
            captureId,
            receivedAt: attempt.submittedAt.toISOString(),
          },
        };
      },
      { isolationLevel: 'ReadCommitted', timeout: 10000 },
    );
  }
}
