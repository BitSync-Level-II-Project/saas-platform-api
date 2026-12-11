import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../prisma/prisma.service.js';
import type { TasksService } from '../tasks/tasks.service.js';
import type { TemplatesService } from '../templates/templates.service.js';
import { SubmissionsService } from './submissions.service.js';

const SUB_ID = '11111111-1111-4111-8111-111111111111';
const TASK_ID = '22222222-2222-4222-8222-222222222222';
const VER_ID = '33333333-3333-4333-8333-333333333333';
const ATTEMPT_ID = '44444444-4444-4444-8444-444444444444';

describe('SubmissionsService collected-data read & review', () => {
  let service: SubmissionsService;
  let envValues: Record<string, string | undefined>;
  let prismaMock: {
    submission: { findMany: ReturnType<typeof vi.fn>; findFirst: ReturnType<typeof vi.fn> };
    task: { findMany: ReturnType<typeof vi.fn>; findFirst: ReturnType<typeof vi.fn> };
    submissionReview: { create: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let tasksMock: { applyWorkflowEvent: ReturnType<typeof vi.fn> };

  const context = {
    organizationId: 'local-demo-org',
    userId: 'local-demo-manager',
  };

  beforeEach(() => {
    envValues = {
      NODE_ENV: 'development',
      ENABLE_SUBMISSION_DEV_API: 'true',
      DEV_ORGANIZATION_ID: 'local-demo-org',
      DEV_USER_ID: 'local-demo-manager',
    };

    const configMock = {
      get: vi.fn((key: string) => envValues[key]),
    } as unknown as ConfigService;

    prismaMock = {
      submission: {
        findMany: vi.fn(),
        findFirst: vi.fn(),
      },
      task: {
        findMany: vi.fn(),
        findFirst: vi.fn(),
      },
      submissionReview: {
        create: vi.fn(),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(prismaMock),
      ),
    };

    tasksMock = {
      applyWorkflowEvent: vi.fn().mockResolvedValue('COMPLETE'),
    };

    service = new SubmissionsService(
      prismaMock as unknown as PrismaService,
      tasksMock as unknown as TasksService,
      {} as TemplatesService,
      configMock,
    );
  });

  describe('resolveReadContext', () => {
    it('returns authenticated user context directly when provided', () => {
      expect(
        service.resolveReadContext({
          organizationId: 'org-prod',
          userId: 'mgr-1',
        }),
      ).toEqual({ organizationId: 'org-prod', userId: 'mgr-1' });
    });

    it('falls back to development context when enabled', () => {
      expect(service.resolveReadContext()).toEqual(context);
    });

    it('throws NotFoundException when ENABLE_SUBMISSION_DEV_API is disabled', () => {
      envValues.ENABLE_SUBMISSION_DEV_API = 'false';
      expect(() => service.resolveReadContext()).toThrow(NotFoundException);
    });

    it('throws ServiceUnavailableException when dev org/user IDs are missing', () => {
      envValues.DEV_ORGANIZATION_ID = '';
      expect(() => service.resolveReadContext()).toThrow(
        ServiceUnavailableException,
      );
    });
  });

  describe('findAll', () => {
    it('returns empty list without querying tasks when there are no submissions', async () => {
      prismaMock.submission.findMany.mockResolvedValue([]);

      const result = await service.findAll(context);

      expect(result).toEqual({ items: [], total: 0 });
      expect(prismaMock.task.findMany).not.toHaveBeenCalled();
    });

    it('maps live submissions with task metadata, field labels, formatted answers, and review status', async () => {
      const submittedAt = new Date('2026-12-10T08:00:00.000Z');
      prismaMock.submission.findMany.mockResolvedValue([
        {
          id: SUB_ID,
          taskId: TASK_ID,
          templateVersionId: VER_ID,
          createdAt: submittedAt,
          templateVersion: {
            id: VER_ID,
            templateId: 'tpl-1',
            version: 2,
            name: 'Equipment inspection',
            fields: [
              { id: 'f-temp', label: 'Temperature (°C)', type: 'number' },
              { id: 'f-clear', label: 'Area clear?', type: 'yes-no' },
            ],
          },
          attempts: [
            {
              id: ATTEMPT_ID,
              attemptNumber: 1,
              submittedById: 'worker-demo-kavindu',
              answers: [
                { fieldId: 'f-temp', value: 82 },
                { fieldId: 'f-clear', value: true },
              ],
              submittedAt,
              review: null,
            },
          ],
        },
      ]);

      prismaMock.task.findMany.mockResolvedValue([
        {
          id: TASK_ID,
          number: 42,
          site: 'Colombo',
          location: 'Dock A',
          assigneeType: 'WORKER',
        },
      ]);

      const result = await service.findAll(context);

      expect(result.total).toBe(1);
      expect(result.items[0]).toMatchObject({
        id: SUB_ID,
        taskId: 'TSK-1042',
        taskUuid: TASK_ID,
        templateName: 'Equipment inspection',
        templateVersion: 2,
        site: 'Colombo',
        location: 'Dock A',
        submittedBy: 'worker-demo-kavindu',
        source: 'worker',
        reviewStatus: 'pending',
        answers: [
          { fieldId: 'f-temp', label: 'Temperature (°C)', value: '82' },
          { fieldId: 'f-clear', label: 'Area clear?', value: 'Yes' },
        ],
        evidence: [],
      });
    });
  });

  describe('findOne', () => {
    it('throws NotFoundException for non-UUID IDs', async () => {
      await expect(service.findOne(context, 'not-a-uuid')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('reviewSubmission', () => {
    it('throws BadRequestException when rejecting without a note', async () => {
      await expect(
        service.reviewSubmission(context, SUB_ID, {
          decision: 'REJECTED',
          note: '   ',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws ConflictException when latest attempt was already reviewed', async () => {
      prismaMock.submission.findFirst.mockResolvedValue({
        id: SUB_ID,
        taskId: TASK_ID,
        attempts: [
          {
            id: ATTEMPT_ID,
            attemptNumber: 1,
            review: { decision: 'APPROVED', note: '', reviewedAt: new Date() },
          },
        ],
      });

      await expect(
        service.reviewSubmission(context, SUB_ID, {
          decision: 'APPROVED',
          note: 'Looks good',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('creates review and updates task workflow atomically on approve', async () => {
      const reviewedAt = new Date('2026-12-10T09:00:00.000Z');
      const submittedAt = new Date('2026-12-10T08:00:00.000Z');

      prismaMock.submission.findFirst
        .mockResolvedValueOnce({
          id: SUB_ID,
          taskId: TASK_ID,
          attempts: [{ id: ATTEMPT_ID, attemptNumber: 1, review: null }],
        })
        .mockResolvedValueOnce({
          id: SUB_ID,
          taskId: TASK_ID,
          templateVersionId: VER_ID,
          createdAt: submittedAt,
          templateVersion: {
            id: VER_ID,
            templateId: 'tpl-1',
            version: 1,
            name: 'Safety check',
            fields: [],
          },
          attempts: [
            {
              id: ATTEMPT_ID,
              attemptNumber: 1,
              submittedById: 'worker-demo-kavindu',
              answers: [],
              submittedAt,
              review: {
                decision: 'APPROVED',
                note: 'Verified',
                reviewedAt,
              },
            },
          ],
        });

      prismaMock.task.findFirst.mockResolvedValue({
        id: TASK_ID,
        number: 5,
        site: 'Gampaha',
        location: 'Bay 1',
        assigneeType: 'WORKER',
      });

      const updated = await service.reviewSubmission(context, SUB_ID, {
        decision: 'APPROVED',
        note: 'Verified',
      });

      expect(prismaMock.submissionReview.create).toHaveBeenCalledWith({
        data: {
          organizationId: context.organizationId,
          attemptId: ATTEMPT_ID,
          reviewedById: context.userId,
          decision: 'APPROVED',
          note: 'Verified',
        },
      });
      expect(tasksMock.applyWorkflowEvent).toHaveBeenCalledWith(
        {
          organizationId: context.organizationId,
          taskId: TASK_ID,
          event: 'APPROVED',
        },
        prismaMock,
      );
      expect(updated.reviewStatus).toBe('approved');
      expect(updated.reviewNote).toBe('Verified');
    });
  });
});
