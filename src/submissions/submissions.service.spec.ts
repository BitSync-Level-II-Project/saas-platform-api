import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../prisma/prisma.service.js';
import type { TasksService } from '../tasks/tasks.service.js';
import type { TemplatesService } from '../templates/templates.service.js';
import { StationSessionController } from './station-session.controller.js';
import { SubmissionsController } from './submissions.controller.js';
import { SubmissionsService } from './submissions.service.js';

const SUB_ID = '11111111-1111-4111-8111-111111111111';
const TASK_ID = '22222222-2222-4222-8222-222222222222';
const VER_ID = '33333333-3333-4333-8333-333333333333';
const ATTEMPT_ID = '44444444-4444-4444-8444-444444444444';

describe('SubmissionsService collected-data read endpoints', () => {
  let service: SubmissionsService;
  let envValues: Record<string, string | undefined>;
  let prismaMock: {
    submission: {
      findMany: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
    };
    task: {
      findMany: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
    };
  };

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
    };

    service = new SubmissionsService(
      prismaMock as unknown as PrismaService,
      {} as TasksService,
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

    it('maps live submissions with task metadata, field labels, and formatted answers', async () => {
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
              submittedById: 'demo-worker-kavindu',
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
        submittedBy: 'demo-worker-kavindu',
        source: 'worker',
        reviewStatus: 'pending',
        answers: [
          { fieldId: 'f-temp', label: 'Temperature (°C)', value: '82' },
          { fieldId: 'f-clear', label: 'Area clear?', value: 'Yes' },
        ],
        evidence: [],
      });
    });

    it('maps stored photo object keys into signed evidence URLs', async () => {
      const submittedAt = new Date('2026-12-10T08:00:00.000Z');
      const photoKey = `orgs/local-demo-org/tasks/${TASK_ID}/${ATTEMPT_ID}.jpg`;
      const mediaMock = {
        getReadUrl: vi.fn().mockResolvedValue('https://s3.example/signed.jpg'),
      };
      const serviceWithMedia = new SubmissionsService(
        prismaMock as unknown as PrismaService,
        {} as TasksService,
        {} as TemplatesService,
        { get: vi.fn((key: string) => envValues[key]) } as unknown as ConfigService,
        mediaMock as never,
      );

      prismaMock.submission.findMany.mockResolvedValue([
        {
          id: SUB_ID,
          taskId: TASK_ID,
          templateVersionId: VER_ID,
          createdAt: submittedAt,
          templateVersion: {
            id: VER_ID,
            templateId: 'tpl-1',
            version: 1,
            name: 'Photo check',
            fields: [
              { id: 'f-note', label: 'Note', type: 'short-text' },
              { id: 'f-photo', label: 'Site photo', type: 'photo' },
            ],
          },
          attempts: [
            {
              id: ATTEMPT_ID,
              attemptNumber: 1,
              submittedById: 'demo-worker-kavindu',
              answers: [
                { fieldId: 'f-note', value: 'All good' },
                { fieldId: 'f-photo', value: photoKey },
              ],
              submittedAt,
              review: null,
            },
          ],
        },
      ]);
      prismaMock.task.findMany.mockResolvedValue([]);

      const result = await serviceWithMedia.findAll(context);

      expect(mediaMock.getReadUrl).toHaveBeenCalledWith(photoKey);
      expect(result.items[0].answers).toEqual([
        { fieldId: 'f-note', label: 'Note', value: 'All good' },
      ]);
      expect(result.items[0].evidence).toEqual([
        {
          id: 'f-photo',
          label: 'Site photo',
          url: 'https://s3.example/signed.jpg',
        },
      ]);
    });
  });

  describe('findOne', () => {
    it('throws NotFoundException for non-UUID IDs', async () => {
      await expect(service.findOne(context, 'not-a-uuid')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('SubmissionsController access control', () => {
    it('rejects a signed-in worker with 403 on manager reads', () => {
      const controller = new SubmissionsController(service);
      const workerReq = {
        user: {
          userId: 'demo-worker-kavindu',
          organizationId: 'local-demo-org',
          role: 'WORKER',
        },
      } as unknown as Request;

      expect(() => controller.findAll(workerReq)).toThrow(ForbiddenException);
    });

    it('allows an authorized manager to read collected records', async () => {
      prismaMock.submission.findMany.mockResolvedValue([]);
      const controller = new SubmissionsController(service);
      const managerReq = {
        user: {
          userId: 'mgr-1',
          organizationId: 'org-1',
          role: 'MANAGER',
        },
      } as unknown as Request;

      const result = await controller.findAll(managerReq);

      expect(result).toEqual({ items: [], total: 0 });
      expect(prismaMock.submission.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { organizationId: 'org-1' } }),
      );
    });

    it('rejects a paired stationed phone on manager reads and forwards STATIONED_PHONE context on submit', async () => {
      const submitMock = vi.fn().mockResolvedValue({
        created: true,
        receipt: {
          submissionId: SUB_ID,
          attemptId: ATTEMPT_ID,
          clientAttemptId: ATTEMPT_ID,
          taskId: TASK_ID,
          templateVersionId: VER_ID,
          taskStatus: 'IN_REVIEW',
        },
      });
      const controller = new SubmissionsController({
        ...service,
        submit: submitMock,
      } as unknown as SubmissionsService);

      const stationedReq = {
        user: {
          userId: 'receiving-01',
          organizationId: 'local-demo-org',
          role: 'STATIONED_PHONE',
        },
      } as unknown as Request;

      expect(() => controller.findAll(stationedReq)).toThrow(ForbiddenException);

      const jsonMock = vi.fn();
      const statusMock = vi.fn().mockReturnValue({ json: jsonMock });
      const res = { status: statusMock } as unknown as Response;
      const dto = {
        taskId: TASK_ID,
        templateVersionId: VER_ID,
        clientAttemptId: ATTEMPT_ID,
        answers: [],
      };

      await controller.submit(stationedReq, dto, res);

      expect(submitMock).toHaveBeenCalledWith(
        {
          organizationId: 'local-demo-org',
          userId: 'receiving-01',
          assigneeType: 'STATIONED_PHONE',
        },
        dto,
      );
      expect(statusMock).toHaveBeenCalledWith(201);
    });
  });

  describe('StationSessionController and fallback photo evidence mapping', () => {
    it('enforces STATIONED_PHONE role and non-empty photo on station captures', async () => {
      const recordMock = vi.fn().mockResolvedValue({
        created: true,
        receipt: {
          captureId: ATTEMPT_ID,
          receivedAt: '2026-12-20T12:00:00.000Z',
        },
      });
      const findSessionMock = vi.fn().mockResolvedValue({
        station: 'Receiving 01',
        task: null,
      });
      const controller = new StationSessionController(
        { findStationSessionState: findSessionMock } as unknown as TasksService,
        { recordStationCapture: recordMock } as unknown as SubmissionsService,
        { get: vi.fn((k: string) => envValues[k]) } as unknown as ConfigService,
      );

      const workerReq = {
        user: {
          userId: 'demo-worker-kavindu',
          organizationId: 'local-demo-org',
          role: 'WORKER',
        },
      } as unknown as Request;
      expect(() => controller.me(workerReq)).toThrow(ForbiddenException);

      const stationedReq = {
        user: {
          userId: 'receiving-01',
          organizationId: 'local-demo-org',
          role: 'STATIONED_PHONE',
        },
      } as unknown as Request;
      await controller.me(stationedReq);
      expect(findSessionMock).toHaveBeenCalledWith(
        { organizationId: 'local-demo-org', assigneeId: 'receiving-01' },
        'Receiving 01',
      );

      const dto = {
        captureId: ATTEMPT_ID,
        taskId: TASK_ID,
        versionId: VER_ID,
        label: 'SHP-1842',
        capturedAt: '1797872000000',
      };
      const res = {
        status: vi.fn().mockReturnValue({ json: vi.fn() }),
      } as unknown as Response;

      await expect(
        controller.uploadCapture(stationedReq, dto, undefined, res),
      ).rejects.toThrow(BadRequestException);

      await controller.uploadCapture(
        stationedReq,
        dto,
        { buffer: Buffer.from([1, 2, 3]), mimetype: 'image/jpeg' },
        res,
      );
      expect(recordMock).toHaveBeenCalledWith(
        { organizationId: 'local-demo-org', userId: 'receiving-01' },
        dto,
        { buffer: Buffer.from([1, 2, 3]), mimetype: 'image/jpeg' },
      );
    });

    it('resolves station_photo S3 evidence when template has no dedicated photo field', async () => {
      const mediaMock = {
        getReadUrl: vi.fn().mockResolvedValue('https://s3.example/station.jpg'),
      };
      const serviceWithMedia = new SubmissionsService(
        prismaMock as unknown as PrismaService,
        {} as TasksService,
        {} as TemplatesService,
        { get: vi.fn((k: string) => envValues[k]) } as unknown as ConfigService,
        mediaMock as never,
      );
      prismaMock.submission.findMany.mockResolvedValue([
        {
          id: SUB_ID,
          taskId: TASK_ID,
          templateVersionId: VER_ID,
          createdAt: new Date('2026-12-20T10:00:00.000Z'),
          templateVersion: {
            templateId: 'tpl-1',
            version: 1,
            name: 'Receiving scan',
            fields: [],
          },
          attempts: [
            {
              id: ATTEMPT_ID,
              attemptNumber: 1,
              submittedById: 'receiving-01',
              answers: [
                { fieldId: 'station_label', value: 'SHP-1842' },
                { fieldId: 'station_photo', value: 'orgs/local-demo-org/tasks/t/p.jpg' },
              ],
              submittedAt: new Date('2026-12-20T10:01:00.000Z'),
              review: null,
            },
          ],
        },
      ]);
      prismaMock.task.findMany.mockResolvedValue([]);

      const result = await serviceWithMedia.findAll(context);
      expect(result.items[0].answers).toEqual([
        { fieldId: 'station_label', label: 'Scanned label', value: 'SHP-1842' },
      ]);
      expect(result.items[0].evidence).toEqual([
        {
          id: 'station_photo',
          label: 'Captured photo',
          url: 'https://s3.example/station.jpg',
        },
      ]);
    });
  });
});
