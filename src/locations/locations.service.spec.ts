import {
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LocationsService } from './locations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

describe('LocationsService', () => {
  let service: LocationsService;
  let configService: Partial<ConfigService>;
  let prismaService: any;

  const mockSiteId = 'a123b456-c789-4012-d345-e67890abcdef';
  const mockLocationId = 'b234c567-d890-4123-e456-f78901bcdefa';

  beforeEach(() => {
    configService = {
      get: vi.fn((key: string) => {
        switch (key) {
          case 'NODE_ENV':
            return 'development';
          case 'ENABLE_SITE_DEV_API':
            return 'true';
          case 'DEV_ORGANIZATION_ID':
            return 'local-demo-org';
          case 'DEV_USER_ID':
            return 'local-demo-manager';
          default:
            return undefined;
        }
      }) as any,
    };

    prismaService = {
      site: {
        findUnique: vi.fn(),
      },
      location: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
    };

    service = new LocationsService(
      prismaService as PrismaService,
      configService as ConfigService,
    );
  });

  describe('Development context restrictions', () => {
    it('should throw NotFoundException if NODE_ENV is not development', async () => {
      vi.spyOn(configService, 'get').mockImplementation((key: string) => {
        if (key === 'NODE_ENV') return 'production';
        if (key === 'ENABLE_SITE_DEV_API') return 'true';
        return 'test';
      });

      await expect(service.findAll(mockSiteId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw NotFoundException if ENABLE_SITE_DEV_API is not true', async () => {
      vi.spyOn(configService, 'get').mockImplementation((key: string) => {
        if (key === 'NODE_ENV') return 'development';
        if (key === 'ENABLE_SITE_DEV_API') return 'false';
        return 'test';
      });

      await expect(service.findAll(mockSiteId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ServiceUnavailableException if DEV_ORGANIZATION_ID is missing', async () => {
      vi.spyOn(configService, 'get').mockImplementation((key: string) => {
        if (key === 'NODE_ENV') return 'development';
        if (key === 'ENABLE_SITE_DEV_API') return 'true';
        if (key === 'DEV_USER_ID') return 'user-1';
        return '';
      });

      await expect(service.findAll(mockSiteId)).rejects.toThrow(
        ServiceUnavailableException,
      );
    });
  });

  describe('Parent site verification (assertSiteExists)', () => {
    it('should throw NotFoundException when target site does not exist', async () => {
      prismaService.site.findUnique.mockResolvedValue(null);

      await expect(service.findAll(mockSiteId)).rejects.toThrow(
        NotFoundException,
      );
      expect(prismaService.site.findUnique).toHaveBeenCalledWith({
        where: {
          id_organizationId: {
            id: mockSiteId,
            organizationId: 'local-demo-org',
          },
        },
      });
    });
  });

  describe('CRUD Operations', () => {
    beforeEach(() => {
      // Default: site exists
      prismaService.site.findUnique.mockResolvedValue({
        id: mockSiteId,
        organizationId: 'local-demo-org',
        name: 'Colombo Main Site',
      });
    });

    it('findAll: should return mapped locations for valid site', async () => {
      const now = new Date();
      prismaService.location.findMany.mockResolvedValue([
        {
          id: mockLocationId,
          siteId: mockSiteId,
          organizationId: 'local-demo-org',
          name: 'Dock 1',
          description: 'Loading bay dock',
          assignedWork: '2 tasks',
          status: 'ACTIVE',
          createdAt: now,
          updatedAt: now,
        },
      ]);

      const result = await service.findAll(mockSiteId);

      expect(result).toHaveLength(1);
      expect(result[0]).toEqual({
        id: mockLocationId,
        siteId: mockSiteId,
        name: 'Dock 1',
        description: 'Loading bay dock',
        assignedWork: '2 tasks',
        status: 'Active',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
      expect(prismaService.location.findMany).toHaveBeenCalledWith({
        where: {
          siteId: mockSiteId,
          organizationId: 'local-demo-org',
        },
        orderBy: { createdAt: 'desc' },
      });
    });

    it('findOne: should return mapped location when found', async () => {
      const now = new Date();
      prismaService.location.findFirst.mockResolvedValue({
        id: mockLocationId,
        siteId: mockSiteId,
        organizationId: 'local-demo-org',
        name: 'Dock 1',
        description: 'Loading bay dock',
        assignedWork: '0 tasks',
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now,
      });

      const result = await service.findOne(mockSiteId, mockLocationId);

      expect(result.id).toBe(mockLocationId);
      expect(result.name).toBe('Dock 1');
      expect(result.status).toBe('Active');
    });

    it('findOne: should throw NotFoundException when location not found in site', async () => {
      prismaService.location.findFirst.mockResolvedValue(null);

      await expect(
        service.findOne(mockSiteId, mockLocationId),
      ).rejects.toThrow(NotFoundException);
    });

    it('create: should trim strings and persist new location with defaults', async () => {
      const now = new Date();
      prismaService.location.create.mockResolvedValue({
        id: mockLocationId,
        siteId: mockSiteId,
        organizationId: 'local-demo-org',
        name: 'Aisle 3',
        description: 'Dry goods storage',
        assignedWork: '0 tasks',
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now,
      });

      const result = await service.create(mockSiteId, {
        name: '   Aisle 3   ',
        description: '   Dry goods storage   ',
      });

      expect(prismaService.location.create).toHaveBeenCalledWith({
        data: {
          siteId: mockSiteId,
          organizationId: 'local-demo-org',
          name: 'Aisle 3',
          description: 'Dry goods storage',
          assignedWork: '0 tasks',
          status: 'ACTIVE',
        },
      });
      expect(result.name).toBe('Aisle 3');
      expect(result.status).toBe('Active');
    });

    it('update: should apply partial updates with trimmed values', async () => {
      const now = new Date();
      prismaService.location.findFirst.mockResolvedValue({
        id: mockLocationId,
        siteId: mockSiteId,
        organizationId: 'local-demo-org',
        name: 'Old Name',
      });

      prismaService.location.update.mockResolvedValue({
        id: mockLocationId,
        siteId: mockSiteId,
        organizationId: 'local-demo-org',
        name: 'New Name',
        description: '',
        assignedWork: '0 tasks',
        status: 'INACTIVE',
        createdAt: now,
        updatedAt: now,
      });

      const result = await service.update(mockSiteId, mockLocationId, {
        name: '  New Name  ',
        status: 'INACTIVE' as any,
      });

      expect(prismaService.location.update).toHaveBeenCalledWith({
        where: {
          id_organizationId: {
            id: mockLocationId,
            organizationId: 'local-demo-org',
          },
        },
        data: {
          name: 'New Name',
          status: 'INACTIVE',
        },
      });
      expect(result.name).toBe('New Name');
      expect(result.status).toBe('Inactive');
    });

    it('remove: should delete location when it exists', async () => {
      prismaService.location.findFirst.mockResolvedValue({
        id: mockLocationId,
        siteId: mockSiteId,
        organizationId: 'local-demo-org',
      });
      prismaService.location.delete.mockResolvedValue({});

      const result = await service.remove(mockSiteId, mockLocationId);

      expect(prismaService.location.delete).toHaveBeenCalledWith({
        where: {
          id_organizationId: {
            id: mockLocationId,
            organizationId: 'local-demo-org',
          },
        },
      });
      expect(result).toEqual({ success: true });
    });
  });
});
