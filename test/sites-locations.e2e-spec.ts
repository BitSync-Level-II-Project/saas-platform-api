import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const siteBase = '/api/v1/sites';
const organizationId = `e2e-site-${randomUUID()}`;
const otherOrganizationId = `e2e-site-other-${randomUUID()}`;

const context = {
  NODE_ENV: 'development',
  ENABLE_SITE_DEV_API: 'true',
  DEV_ORGANIZATION_ID: organizationId,
  DEV_USER_ID: 'e2e-manager',
};

const siteFixture = {
  name: 'QA Regional Distribution Center',
  city: 'Colombo, Sri Lanka',
  address: '100 Port Access Road',
  supervisor: 'Nimal Jayawardena',
};

const locationFixture = {
  name: 'Zone A - Cold Storage',
  description: 'Temperature controlled section (-18C)',
  status: 'Active',
};

describe('Site & Location API E2E (PostgreSQL)', () => {
  let app: INestApplication<Server>;
  let prisma: PrismaService;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ConfigService)
      .useValue(new ConfigService(context))
      .compile();

    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  }, 30000);

  afterAll(async () => {
    try {
      if (prisma) {
        const where = {
          organizationId: { in: [organizationId, otherOrganizationId] },
        };
        await prisma.$transaction([
          prisma.location.deleteMany({ where }),
          prisma.site.deleteMany({ where }),
        ]);
      }
    } finally {
      await app?.close();
    }
  }, 30000);

  const api = () => request(app.getHttpServer());

  describe('Site CRUD operations', () => {
    let createdSiteId: string;

    it('POST /sites creates a new site with locations: 0', async () => {
      const res = await api()
        .post(siteBase)
        .send(siteFixture)
        .expect(201);

      expect(res.body).toMatchObject({
        name: siteFixture.name,
        city: siteFixture.city,
        address: siteFixture.address,
        supervisor: siteFixture.supervisor,
        status: 'Active',
      });
      expect(res.body.id).toBeDefined();
      createdSiteId = res.body.id;
    });

    it('POST /sites rejects blank name or missing fields with 400', async () => {
      await api()
        .post(siteBase)
        .send({
          name: '   ',
          city: 'Colombo',
        })
        .expect(400);

      await api()
        .post(siteBase)
        .send({
          name: 'Valid Name',
          // city is required
        })
        .expect(400);
    });

    it('GET /sites returns list with live aggregated locations count', async () => {
      const res = await api().get(siteBase).expect(200);

      expect(res.body.items).toBeDefined();
      expect(Array.isArray(res.body.items)).toBe(true);

      const found = res.body.items.find(
        (s: { id: string }) => s.id === createdSiteId,
      );
      expect(found).toBeDefined();
      expect(found.locations).toBe(0);
    });

    it('GET /sites/:id returns single site with locations count', async () => {
      const res = await api()
        .get(`${siteBase}/${createdSiteId}`)
        .expect(200);

      expect(res.body.id).toBe(createdSiteId);
      expect(res.body.name).toBe(siteFixture.name);
      expect(res.body.locations).toBe(0);
    });

    it('GET /sites/:id validates UUID and returns 400 for malformed IDs', async () => {
      await api().get(`${siteBase}/not-a-valid-uuid`).expect(400);
    });

    it('GET /sites/:id returns 404 for non-existent UUID', async () => {
      await api().get(`${siteBase}/${randomUUID()}`).expect(404);
    });

    it('PATCH /sites/:id updates site fields', async () => {
      const updatedData = {
        name: 'QA Regional Distribution Hub (Updated)',
        supervisor: 'Sunil Weerasinghe',
      };

      const res = await api()
        .patch(`${siteBase}/${createdSiteId}`)
        .send(updatedData)
        .expect(200);

      expect(res.body.name).toBe(updatedData.name);
      expect(res.body.supervisor).toBe(updatedData.supervisor);
    });
  });

  describe('Location Sub-Resource CRUD & Live Count Aggregation', () => {
    let parentSiteId: string;
    let createdLocationId: string;

    beforeAll(async () => {
      const res = await api()
        .post(siteBase)
        .send({
          name: 'Location Testing Site',
          city: 'Gampaha',
          supervisor: 'Kamal Silva',
        })
        .expect(201);
      parentSiteId = res.body.id;
    });

    it('POST /sites/:siteId/locations creates a new location', async () => {
      const res = await api()
        .post(`${siteBase}/${parentSiteId}/locations`)
        .send(locationFixture)
        .expect(201);

      expect(res.body).toMatchObject({
        name: locationFixture.name,
        description: locationFixture.description,
        status: locationFixture.status,
        siteId: parentSiteId,
      });
      expect(res.body.id).toBeDefined();
      createdLocationId = res.body.id;
    });

    it('POST /sites/:siteId/locations rejects blank name with 400', async () => {
      await api()
        .post(`${siteBase}/${parentSiteId}/locations`)
        .send({
          name: '   ',
          description: 'Empty name test',
        })
        .expect(400);
    });

    it('POST /sites/:siteId/locations returns 404 for non-existent parent site', async () => {
      await api()
        .post(`${siteBase}/${randomUUID()}/locations`)
        .send(locationFixture)
        .expect(404);
    });

    it('GET /sites now reflects locations: 1 dynamically from DB', async () => {
      const res = await api().get(siteBase).expect(200);

      const site = res.body.items.find(
        (s: { id: string }) => s.id === parentSiteId,
      );
      expect(site).toBeDefined();
      expect(site.locations).toBe(1);
    });

    it('GET /sites/:siteId/locations returns array containing the location', async () => {
      const res = await api()
        .get(`${siteBase}/${parentSiteId}/locations`)
        .expect(200);

      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThanOrEqual(1);

      const found = res.body.find(
        (l: { id: string }) => l.id === createdLocationId,
      );
      expect(found).toBeDefined();
      expect(found.name).toBe(locationFixture.name);
    });

    it('GET /sites/:siteId/locations/:id returns specific location details', async () => {
      const res = await api()
        .get(`${siteBase}/${parentSiteId}/locations/${createdLocationId}`)
        .expect(200);

      expect(res.body.id).toBe(createdLocationId);
      expect(res.body.name).toBe(locationFixture.name);
    });

    it('PATCH /sites/:siteId/locations/:id updates location', async () => {
      const res = await api()
        .patch(
          `${siteBase}/${parentSiteId}/locations/${createdLocationId}`,
        )
        .send({
          name: 'Zone A - Cold Storage (Renamed)',
          status: 'Inactive',
        })
        .expect(200);

      expect(res.body.name).toBe('Zone A - Cold Storage (Renamed)');
      expect(res.body.status).toBe('Inactive');
    });

    it('DELETE /sites/:siteId/locations/:id deletes location and decrements count', async () => {
      await api()
        .delete(
          `${siteBase}/${parentSiteId}/locations/${createdLocationId}`,
        )
        .expect(200);

      // Verify location is no longer retrieved
      await api()
        .get(
          `${siteBase}/${parentSiteId}/locations/${createdLocationId}`,
        )
        .expect(404);

      // Verify parent site locations count dropped back to 0
      const siteRes = await api()
        .get(`${siteBase}/${parentSiteId}`)
        .expect(200);
      expect(siteRes.body.locations).toBe(0);
    });
  });

  describe('Database Cascade Deletion', () => {
    it('deleting parent site cascades and deletes all child locations', async () => {
      // 1. Create site
      const siteRes = await api()
        .post(siteBase)
        .send({
          name: 'Cascade Test Site',
          city: 'Kandy',
          supervisor: 'Anura Bandara',
        })
        .expect(201);
      const siteId = siteRes.body.id;

      // 2. Create 2 locations under it
      const loc1Res = await api()
        .post(`${siteBase}/${siteId}/locations`)
        .send({ name: 'Bay 1' })
        .expect(201);
      const loc2Res = await api()
        .post(`${siteBase}/${siteId}/locations`)
        .send({ name: 'Bay 2' })
        .expect(201);

      // 3. Delete parent site
      await api().delete(`${siteBase}/${siteId}`).expect(200);

      // 4. Verify directly in database that child locations no longer exist
      const remainingLocations = await prisma.location.findMany({
        where: {
          id: { in: [loc1Res.body.id, loc2Res.body.id] },
        },
      });
      expect(remainingLocations).toHaveLength(0);
    });
  });

  describe('Multi-Tenant Data Isolation', () => {
    it('does not allow another tenant to read or delete site', async () => {
      // Create site in another organization directly in DB
      const otherTenantSite = await prisma.site.create({
        data: {
          name: 'Other Tenant Site',
          city: 'Galle',
          organizationId: otherOrganizationId,
        },
      });

      // Attempting to read it through the current tenant's API should return 404
      await api().get(`${siteBase}/${otherTenantSite.id}`).expect(404);

      // Attempting to delete it through current tenant's API should return 404
      await api()
        .delete(`${siteBase}/${otherTenantSite.id}`)
        .expect(404);
    });

    it('rejects a location linked to a site from another organization at the database level', async () => {
      // Create a site belonging to the primary test organization
      const site = await prisma.site.create({
        data: {
          name: 'Primary Org Site',
          city: 'Colombo',
          organizationId,
        },
      });

      // Attempting to directly insert a location with a mismatched organizationId
      // must be rejected by the composite foreign key constraint in PostgreSQL
      await expect(
        prisma.location.create({
          data: {
            name: 'Mismatched Org Location',
            siteId: site.id,
            organizationId: otherOrganizationId,
          },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
    });
  });
});
