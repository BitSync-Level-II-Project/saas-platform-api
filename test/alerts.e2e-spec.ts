import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { signSessionToken } from '../src/auth/auth.crypto.js';
import { NotificationsService } from '../src/alerts/notifications.service.js';
import { vi } from 'vitest';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('Local alerts API (PostgreSQL)', () => {
  const organizationId = randomUUID();
  const managerId = randomUUID();
  const token = () =>
    'Bearer ' +
    signSessionToken({
      sub: managerId,
      orgId: organizationId,
      role: 'MANAGER',
    });
  const headers = () => ({ Authorization: token() });
  const rules = '/api/v1/automation-rules';
  const events = '/api/v1/events';
  const sample = {
    name: 'Review',
    fieldKey: 'temperature',
    operator: 'GT',
    thresholdValue: 80,
    severity: 'HIGH',
    cooldownMinutes: 0,
  };
  let app: INestApplication<Server>;
  let prisma: PrismaService;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.organization.create({
      data: {
        id: organizationId,
        workspaceCode: organizationId,
        name: 'Review',
        contactEmail: 'example@example.test',
        users: {
          create: {
            id: managerId,
            name: 'Manager',
            email: managerId + '@example.test',
            passwordHash: 'unused',
            role: 'MANAGER',
            status: 'ACTIVE',
          },
        },
      },
    });
  }, 30000);

  afterAll(async () => {
    try {
      if (prisma) {
        const where = { organizationId };
        await prisma.$transaction([
          prisma.appNotification.deleteMany({ where }),
          prisma.alert.deleteMany({ where }),
          prisma.operationalEvent.deleteMany({ where }),
          prisma.automationRule.deleteMany({ where }),
          prisma.auditLog.deleteMany({ where }),
          prisma.location.deleteMany({ where }),
          prisma.site.deleteMany({ where }),
          prisma.user.deleteMany({ where }),
          prisma.organization.deleteMany({ where: { id: organizationId } }),
        ]);
      }
    } finally {
      await app?.close();
    }
  }, 30000);

  it('returns saved locations for the authenticated organization', async () => {
    const api = request(app.getHttpServer());
    const site = await prisma.site.create({
      data: { organizationId, name: 'Review site', city: 'Colombo' },
    });
    const location = await prisma.location.create({
      data: { organizationId, siteId: site.id, name: 'Bay' },
    });
    const ref = await api.get('/api/v1/reference').set(headers()).expect(200);
    expect(ref.body.locations).toEqual([
      { id: location.id, siteId: site.id, name: 'Bay' },
    ]);
  });

  it('enforces role and tenant scope across the complete rule lifecycle', async () => {
    const api = request(app.getHttpServer());
    await api.get(rules).expect(401);
    const worker = signSessionToken({
      sub: randomUUID(),
      orgId: organizationId,
      role: 'WORKER',
    });
    await api
      .get(rules)
      .set('Authorization', 'Bearer ' + worker)
      .expect(403);
    await api
      .get(rules + '/invalid')
      .set(headers())
      .expect(400);
    await api
      .post(rules)
      .set(headers())
      .send({ ...sample, thresholdValue: undefined })
      .expect(400);
    await api
      .post(rules)
      .set(headers())
      .send({ ...sample, operator: 'BETWEEN', thresholdMax: 80 })
      .expect(400);
    const { body: rule } = await api
      .post(rules)
      .set(headers())
      .send({
        ...sample,
        operator: 'BETWEEN',
        thresholdValue: 0,
        thresholdMax: 20,
      })
      .expect(201);
    const path = rules + '/' + rule.id;
    const otherOrgId = randomUUID();
    const foreign = await prisma.automationRule.create({
      data: {
        organizationId: otherOrgId,
        createdById: randomUUID(),
        name: 'Private',
        fieldKey: 'heat',
        thresholdValue: 1,
        operator: 'GT',
      },
    });
    try {
      const url = rules + '/' + foreign.id;
      await api.get(url).set(headers()).expect(404);
      await api
        .patch(url)
        .set(headers())
        .send({ name: 'Wrong tenant' })
        .expect(404);
      await api.delete(url).set(headers()).expect(404);
    } finally {
      await prisma.automationRule.delete({ where: { id: foreign.id } });
    }
    await api.patch(path).set(headers()).send({ operator: null }).expect(400);
    await api.get(path).set(headers()).expect(200);
    const list = await api
      .get(rules + '?search=Review&severity=HIGH')
      .set(headers())
      .expect(200);
    expect(list.body.items.map((r: { id: string }) => r.id)).toContain(rule.id);
    await api
      .patch(path)
      .set(headers())
      .send({ thresholdValue: 21 })
      .expect(400);
    await api
      .patch(path)
      .set(headers())
      .send({ thresholdValue: 10 })
      .expect(200);
    expect((await api.get(path).set(headers()).expect(200)).body).toMatchObject(
      { thresholdValue: 10, thresholdMax: 20 },
    );
    await api
      .patch(path + '/enabled')
      .set(headers())
      .send({ enabled: false })
      .expect(200);
    await api
      .delete(path)
      .set(headers())
      .send({ reason: 'test' })
      .expect(200, { ok: true });
    await api.get(path).set(headers()).expect(404);
    await api.patch(path).set(headers()).send({ name: 'Reopen' }).expect(404);
    expect(
      (
        await prisma.automationRule.findUniqueOrThrow({
          where: { id: rule.id },
        })
      ).deletedAt,
    ).toBeTruthy();
    const logs = await api
      .get('/api/v1/audit-logs?resourceId=' + rule.id)
      .set(headers())
      .expect(200);
    expect(logs.body.total).toBe(4);
  });

  it('deduplicates a threshold breach, notifies the manager, and audits each transition', async () => {
    const api = request(app.getHttpServer());
    await api
      .post('/api/v1/automation-rules')
      .set(headers())
      .send({
        name: 'Maximum temperature',
        fieldKey: 'temperature',
        operator: 'GT',
        thresholdValue: 80,
        severity: 'HIGH',
      })
      .expect(201);

    const reading = {
      clientEventId: 'temperature-85',
      sourceType: 'STATIONED_TELEMETRY',
      payload: { temperature: 85 },
    };
    const first = await api
      .post('/api/v1/events')
      .set(headers())
      .send(reading)
      .expect(201);
    expect(first.body.alertsCreated).toHaveLength(1);
    const duplicate = await api
      .post('/api/v1/events')
      .set(headers())
      .send(reading)
      .expect(201);
    expect(duplicate.body).toMatchObject({
      duplicate: true,
      alertsCreated: [],
    });

    await api
      .get('/api/v1/notifications/unread-count')
      .set(headers())
      .expect(200, { count: 1 });
    const inbox = await api
      .get('/api/v1/notifications')
      .set(headers())
      .expect(200);
    await api
      .patch('/api/v1/notifications/' + inbox.body[0].id + '/read')
      .set(headers())
      .expect(200);
    await api
      .get('/api/v1/notifications/unread-count')
      .set(headers())
      .expect(200, { count: 0 });
    const [alertId] = first.body.alertsCreated;
    for (const action of ['acknowledge', 'escalate', 'resolve']) {
      await api
        .post(`/api/v1/alerts/${alertId}/${action}`)
        .set(headers())
        .send({ note: 'Checked locally' })
        .expect(201);
    }
    const audit = await api
      .get('/api/v1/audit-logs?resourceType=Alert')
      .set(headers())
      .expect(200);
    expect(audit.body.items).toEqual(
      expect.arrayContaining(
        ['ALERT_ACKNOWLEDGED', 'ALERT_ESCALATED', 'ALERT_RESOLVED'].map(
          (action) => expect.objectContaining({ action, resourceId: alertId }),
        ),
      ),
    );
  }, 30000);

  it('rolls back partial effects and serializes concurrent retries', async () => {
    const api = request(app.getHttpServer());
    const rule = await api
      .post(rules)
      .set(headers())
      .send({ ...sample, fieldKey: 'humidity' })
      .expect(201);
    const payload = { clientEventId: randomUUID(), payload: { humidity: 90 } };
    const send = () =>
      api.post(events).set(headers()).send(payload).expect(201);
    const spy = vi
      .spyOn(app.get(NotificationsService), 'notify')
      .mockRejectedValueOnce(new Error('Injected failure'));
    const result = await send();
    spy.mockRestore();
    expect(result.body.failed).toBe(true);
    const where = { organizationId, ruleId: rule.body.id };
    expect(await prisma.alert.count({ where })).toBe(0);
    const responses = await Promise.all([send(), send()]);
    expect(responses.filter((r) => r.body.duplicate)).toHaveLength(1);
    const alerts = await prisma.alert.findMany({ where });
    expect(alerts).toHaveLength(1);
    expect(
      await prisma.appNotification.count({
        where: { organizationId, alertId: alerts[0].id },
      }),
    ).toBe(1);
    const next = { ...payload, clientEventId: randomUUID() };
    const pair = await Promise.all(
      [0, 1].map(() => api.post(events).set(headers()).send(next).expect(201)),
    );
    expect(pair.flatMap((r) => r.body.alertsCreated)).toHaveLength(1);
  }, 30000);
});
