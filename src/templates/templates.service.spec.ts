import {
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { TemplatesService } from './templates.service.js';

describe('TemplatesService.remove()', () => {
  const organizationId = 'local-demo-org';
  const templateId = 'a1b2c3d4-1111-4222-8333-444455556666';

  let service: TemplatesService;
  let txMock: {
    $queryRaw: ReturnType<typeof vi.fn>;
    templateVersion: {
      findMany: ReturnType<typeof vi.fn>;
      deleteMany: ReturnType<typeof vi.fn>;
    };
    task: {
      count: ReturnType<typeof vi.fn>;
    };
    submission: {
      count: ReturnType<typeof vi.fn>;
    };
    template: {
      delete: ReturnType<typeof vi.fn>;
    };
  };

  beforeEach(() => {
    const configService = {
      get: vi.fn((key: string) => {
        switch (key) {
          case 'NODE_ENV':
            return 'development';
          case 'ENABLE_TEMPLATE_DEV_API':
            return 'true';
          case 'DEV_ORGANIZATION_ID':
            return organizationId;
          case 'DEV_USER_ID':
            return 'local-demo-manager';
          default:
            return undefined;
        }
      }),
    } as unknown as ConfigService;

    txMock = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: templateId }]),
      templateVersion: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      task: {
        count: vi.fn().mockResolvedValue(0),
      },
      submission: {
        count: vi.fn().mockResolvedValue(0),
      },
      template: {
        delete: vi.fn().mockResolvedValue({ id: templateId }),
      },
    };

    const prismaService = {
      $transaction: vi.fn((callback: (tx: typeof txMock) => unknown) =>
        callback(txMock),
      ),
    } as unknown as PrismaService;

    service = new TemplatesService(prismaService, configService);
  });

  it('throws NotFoundException when template does not exist', async () => {
    txMock.$queryRaw.mockResolvedValue([]);

    await expect(service.remove(templateId)).rejects.toThrow(NotFoundException);
    expect(txMock.template.delete).not.toHaveBeenCalled();
  });

  it('deletes a draft template that has no published versions', async () => {
    const result = await service.remove(templateId);

    expect(txMock.templateVersion.deleteMany).not.toHaveBeenCalled();
    expect(txMock.template.delete).toHaveBeenCalledWith({
      where: {
        id_organizationId: {
          id: templateId,
          organizationId,
        },
      },
    });
    expect(result).toEqual({
      success: true,
      message: `Template with ID "${templateId}" was deleted successfully.`,
    });
  });

  it('deletes unused published versions before deleting a published template', async () => {
    txMock.templateVersion.findMany.mockResolvedValue([
      { id: 'ver-1' },
      { id: 'ver-2' },
    ]);

    const result = await service.remove(templateId);

    expect(txMock.task.count).toHaveBeenCalledWith({
      where: {
        organizationId,
        templateVersionId: { in: ['ver-1', 'ver-2'] },
      },
    });
    expect(txMock.submission.count).toHaveBeenCalledWith({
      where: {
        organizationId,
        templateVersionId: { in: ['ver-1', 'ver-2'] },
      },
    });
    expect(txMock.templateVersion.deleteMany).toHaveBeenCalledWith({
      where: {
        templateId,
        organizationId,
      },
    });
    expect(txMock.template.delete).toHaveBeenCalledWith({
      where: {
        id_organizationId: {
          id: templateId,
          organizationId,
        },
      },
    });
    expect(result.success).toBe(true);
  });

  it('throws ConflictException when template versions are referenced by tasks', async () => {
    txMock.templateVersion.findMany.mockResolvedValue([{ id: 'ver-1' }]);
    txMock.task.count.mockResolvedValue(2);

    await expect(service.remove(templateId)).rejects.toThrow(ConflictException);
    expect(txMock.templateVersion.deleteMany).not.toHaveBeenCalled();
    expect(txMock.template.delete).not.toHaveBeenCalled();
  });

  it('throws ConflictException when template versions are referenced by submissions', async () => {
    txMock.templateVersion.findMany.mockResolvedValue([{ id: 'ver-1' }]);
    txMock.submission.count.mockResolvedValue(1);

    await expect(service.remove(templateId)).rejects.toThrow(ConflictException);
    expect(txMock.templateVersion.deleteMany).not.toHaveBeenCalled();
    expect(txMock.template.delete).not.toHaveBeenCalled();
  });
});
