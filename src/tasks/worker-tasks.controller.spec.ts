import {
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../prisma/prisma.service.js';
import { TasksService } from './tasks.service.js';
import { WorkerTasksController } from './worker-tasks.controller.js';

const TASK_UUID = '11111111-1111-4111-8111-111111111111';
const VER_UUID = '22222222-2222-4222-8222-222222222222';

type MockReq = Request & {
  user?: { userId: string; organizationId: string; role: string };
};

describe('WorkerTasksController & TasksService worker reads', () => {
  let controller: WorkerTasksController;
  let prismaMock: {
    task: {
      findMany: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
    };
  };

  beforeEach(() => {
    prismaMock = {
      task: {
        findMany: vi.fn(),
        findFirst: vi.fn(),
      },
    };

    const tasksService = new TasksService(
      prismaMock as unknown as PrismaService,
      { get: vi.fn() } as unknown as ConfigService,
    );

    controller = new WorkerTasksController(tasksService);
  });

  it('throws 401 when request has no authenticated user', () => {
    expect(() => controller.findAll({} as MockReq)).toThrow(
      UnauthorizedException,
    );
  });

  it('throws 403 when authenticated user is not a WORKER', () => {
    const managerReq = {
      user: {
        userId: 'local-demo-manager',
        organizationId: 'local-demo-org',
        role: 'MANAGER',
      },
    } as MockReq;

    expect(() => controller.findAll(managerReq)).toThrow(ForbiddenException);
  });

  it('lists only tasks assigned to the authenticated worker', async () => {
    prismaMock.task.findMany.mockResolvedValue([
      {
        id: TASK_UUID,
        number: 42,
        title: 'Morning check',
        status: 'ASSIGNED',
        site: 'Colombo',
        location: 'Dock A',
        dueDate: new Date('2026-12-15T00:00:00.000Z'),
      },
    ]);

    const workerReq = {
      user: {
        userId: 'worker-demo-kavindu',
        organizationId: 'local-demo-org',
        role: 'WORKER',
      },
    } as MockReq;

    const result = await controller.findAll(workerReq);

    expect(result).toEqual({
      items: [
        {
          id: TASK_UUID,
          code: 'TSK-1042',
          title: 'Morning check',
          status: 'ASSIGNED',
          site: 'Colombo',
          location: 'Dock A',
          dueDate: '2026-12-15',
        },
      ],
    });
  });

  it('returns task detail with pinned published form fields', async () => {
    prismaMock.task.findFirst.mockResolvedValue({
      id: TASK_UUID,
      number: 42,
      title: 'Morning check',
      status: 'ASSIGNED',
      site: 'Colombo',
      location: 'Dock A',
      dueDate: new Date('2026-12-15T00:00:00.000Z'),
      supervisorId: 'local-demo-manager',
      instructions: 'Check temperature',
      templateVersionId: VER_UUID,
      templateVersion: {
        id: VER_UUID,
        version: 1,
        name: 'Daily inspection',
        fields: [
          { id: 'f-1', type: 'number', label: 'Temp', required: true },
        ],
      },
    });

    const workerReq = {
      user: {
        userId: 'worker-demo-kavindu',
        organizationId: 'local-demo-org',
        role: 'WORKER',
      },
    } as MockReq;

    const detail = await controller.findOne(workerReq, TASK_UUID);

    expect(detail).toMatchObject({
      id: TASK_UUID,
      code: 'TSK-1042',
      templateVersionId: VER_UUID,
      evidencePolicy: 'optional',
      form: {
        versionId: VER_UUID,
        version: 1,
        name: 'Daily inspection',
        fields: [{ id: 'f-1', type: 'number', label: 'Temp', required: true }],
      },
    });
  });

  it('throws 404 for non-UUID or unassigned task IDs', async () => {
    const workerReq = {
      user: {
        userId: 'worker-demo-kavindu',
        organizationId: 'local-demo-org',
        role: 'WORKER',
      },
    } as MockReq;

    await expect(controller.findOne(workerReq, 'bad-id')).rejects.toThrow(
      NotFoundException,
    );

    prismaMock.task.findFirst.mockResolvedValue(null);
    await expect(controller.findOne(workerReq, TASK_UUID)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('scopes list and detail queries to STATIONED_PHONE when paired as receiving-01', async () => {
    prismaMock.task.findMany.mockResolvedValue([]);
    prismaMock.task.findFirst.mockResolvedValue({
      id: TASK_UUID,
      number: 77,
      title: 'Receiving dock check',
      status: 'ASSIGNED',
      site: 'Main Depot',
      location: 'Receiving Bay',
      dueDate: new Date('2026-12-20T00:00:00.000Z'),
      supervisorId: 'local-demo-manager',
      instructions: '',
      templateVersionId: VER_UUID,
      templateVersion: {
        id: VER_UUID,
        version: 1,
        name: 'Receiving form',
        fields: [{ id: 'f-photo', type: 'photo', label: 'Parcel', required: true }],
      },
    });

    const stationedReq = {
      user: {
        userId: 'receiving-01',
        organizationId: 'local-demo-org',
        role: 'STATIONED_PHONE',
      },
    } as MockReq;

    await controller.findAll(stationedReq);
    expect(prismaMock.task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'local-demo-org',
          assigneeType: 'STATIONED_PHONE',
          assigneeId: 'receiving-01',
        }),
      }),
    );

    const detail = await controller.findOne(stationedReq, TASK_UUID);
    expect(prismaMock.task.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: TASK_UUID,
          organizationId: 'local-demo-org',
          assigneeType: 'STATIONED_PHONE',
          assigneeId: 'receiving-01',
        }),
      }),
    );
    expect(detail.evidencePolicy).toBe('required');
  });

  it('formats station-session/me payload with custom expected label or task code fallback', async () => {
    const tasksService = new TasksService(
      prismaMock as unknown as PrismaService,
      { get: vi.fn() } as unknown as ConfigService,
    );

    prismaMock.task.findFirst.mockResolvedValueOnce(null);
    expect(
      await tasksService.findStationSessionState(
        { organizationId: 'local-demo-org', assigneeId: 'receiving-01' },
        'Receiving 01',
      ),
    ).toEqual({ station: 'Receiving 01', task: null });

    prismaMock.task.findFirst.mockResolvedValueOnce({
      id: TASK_UUID,
      number: 42,
      title: 'Inbound pallet check',
      instructions: 'SHP-1842',
      site: 'Main Depot',
      location: 'Dock A',
      dueDate: new Date('2030-01-01T00:00:00.000Z'),
      templateVersionId: VER_UUID,
    });

    const active = await tasksService.findStationSessionState(
      { organizationId: 'local-demo-org', assigneeId: 'receiving-01' },
      'Receiving 01',
    );
    expect(active).toMatchObject({
      station: 'Receiving 01',
      task: {
        id: TASK_UUID,
        versionId: VER_UUID,
        title: 'Inbound pallet check',
        expected: 'SHP-1842',
        context: { location: 'Dock A' },
      },
    });
    expect(active.task?.expires).toBeGreaterThan(Date.now());
  });
});
