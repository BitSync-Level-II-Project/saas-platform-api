import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
  const supervisorId = randomUUID();
  const password = randomUUID();
  const workerEmail = 'test-worker@example.test';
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
    })
      .overrideProvider(ConfigService)
      .useValue(
        new ConfigService({
          NODE_ENV: 'development',
          ENABLE_ALERTS_DEV_API: 'true',
          ENABLE_WORKER_DEV_AUTH: 'true',
          DEV_ORGANIZATION_ID: organizationId,
          DEV_USER_ID: managerId,
          DEV_SUPERVISOR_ID: supervisorId,
          DEV_WORKER_ID: randomUUID(),
          DEV_WORKER_EMAIL: workerEmail,
          DEV_WORKER_PASSWORD: password,
        }),
      )
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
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
        ]);
      }
    } finally {
      await app?.close();
    }
  }, 30000);

  it('returns saved locations and rejects worker access', async () => {
    const api = request(app.getHttpServer());
    const site = await prisma.site.create({
      data: { organizationId, name: 'Review site', city: 'Colombo' },
    });
    const location = await prisma.location.create({
      data: { organizationId, siteId: site.id, name: 'Bay' },
    });
    const ref = await api.get('/api/v1/reference').expect(200);
    expect(ref.body.locations).toEqual([
      { id: location.id, siteId: site.id, name: 'Bay' },
    ]);
    const login = await api
      .post('/api/v1/auth/login')
      .send({ email: workerEmail, password })
      .expect(200);
    for (const path of [rules, '/api/v1/alerts', '/api/v1/audit-logs']) {
      await api
        .get(path)
        .set('Authorization', 'Bearer ' + login.body.accessToken)
        .expect(403);
    }
  });

  it('enforces tenant scope across the complete rule lifecycle', async () => {
    const api = request(app.getHttpServer());
    await api
      .get(rules + '/invalid')

      .expect(400);
    await api
      .post(rules)

      .send({ ...sample, thresholdValue: undefined })
      .expect(400);
    await api
      .post(rules)

      .send({ ...sample, operator: 'BETWEEN', thresholdMax: 80 })
      .expect(400);
    const { body: rule } = await api
      .post(rules)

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
      await api.get(url).expect(404);
      await api
        .patch(url)

        .send({ name: 'Wrong tenant' })
        .expect(404);
      await api.delete(url).expect(404);
    } finally {
      await prisma.automationRule.delete({ where: { id: foreign.id } });
    }
    await api.patch(path).send({ operator: null }).expect(400);
    await api.get(path).expect(200);
    const list = await api
      .get(rules + '?search=Review&severity=HIGH')

      .expect(200);
    expect(list.body.items.map((r: { id: string }) => r.id)).toContain(rule.id);
    await api
      .patch(path)

      .send({ thresholdValue: 21 })
      .expect(400);
    await api
      .patch(path)

      .send({ thresholdValue: 10 })
      .expect(200);
    expect((await api.get(path).expect(200)).body).toMatchObject({
      thresholdValue: 10,
      thresholdMax: 20,
    });
    await api
      .patch(path + '/enabled')

      .send({ enabled: false })
      .expect(200);
    await api
      .delete(path)

      .send({ reason: 'test' })
      .expect(200, { ok: true });
    await api.get(path).expect(404);
    await api.patch(path).send({ name: 'Reopen' }).expect(404);
    expect(
      (
        await prisma.automationRule.findUniqueOrThrow({
          where: { id: rule.id },
        })
      ).deletedAt,
    ).toBeTruthy();
    const logs = await api
      .get('/api/v1/audit-logs?resourceId=' + rule.id)

      .expect(200);
    expect(logs.body.total).toBe(4);
  });

  it('deduplicates a threshold breach, notifies the manager, and audits each transition', async () => {
    const api = request(app.getHttpServer());
    await api
      .post('/api/v1/automation-rules')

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

      .send(reading)
      .expect(201);
    expect(first.body.alertsCreated).toHaveLength(1);
    const duplicate = await api
      .post('/api/v1/events')

      .send(reading)
      .expect(201);
    expect(duplicate.body).toMatchObject({
      duplicate: true,
      alertsCreated: [],
    });

    await api
      .get('/api/v1/notifications/unread-count')

      .expect(200, { count: 1 });
    const inbox = await api
      .get('/api/v1/notifications')

      .expect(200);
    await api
      .patch('/api/v1/notifications/' + inbox.body[0].id + '/read')

      .expect(200);
    await api
      .get('/api/v1/notifications/unread-count')

      .expect(200, { count: 0 });
    const [alertId] = first.body.alertsCreated;
    for (const action of ['acknowledge', 'escalate', 'resolve']) {
      await api
        .post(`/api/v1/alerts/${alertId}/${action}`)

        .send({ note: 'Checked locally' })
        .expect(201);
    }
    const audit = await api
      .get('/api/v1/audit-logs?resourceType=Alert')

      .expect(200);
    expect(audit.body.items).toEqual(
      expect.arrayContaining(
        ['ALERT_ACKNOWLEDGED', 'ALERT_ESCALATED', 'ALERT_RESOLVED'].map(
          (action) => expect.objectContaining({ action, resourceId: alertId }),
        ),
      ),
    );
  }, 30000);

  it.each([
    {
      action: 'escalate',
      status: 'ESCALATED',
      recipientId: managerId,
      level: 1,
    },
    {
      action: 'resolve',
      status: 'RESOLVED',
      recipientId: supervisorId,
      level: 0,
    },
  ] as const)(
    'rolls back a notification failure during $action and retries once',
    async ({ action, status, recipientId, level }) => {
      const api = request(app.getHttpServer());
      const fieldKey = `retry-${action}`;
      await api
        .post(rules)
        .send({ ...sample, fieldKey })
        .expect(201);
      const { body: result } = await api
        .post(events)
        .send({ clientEventId: randomUUID(), payload: { [fieldKey]: 85 } })
        .expect(201);
      expect(result.alertsCreated).toHaveLength(1);

      const [alertId] = result.alertsCreated;
      const path = `/api/v1/alerts/${alertId}/${action}`;
      const send = () => api.post(path).send({ note: 'Retried after failure' });
      const alertWhere = { organizationId, id: alertId };
      const actionWhere = {
        organizationId,
        alertId,
        action: action.toUpperCase(),
      };
      const type = `ALERT_${status}`;
      const notificationWhere = { organizationId, alertId, type };
      const auditWhere = { organizationId, resourceId: alertId, action: type };
      const notifications = app.get(NotificationsService);
      const notify = notifications.notify.bind(notifications);
      let failedNotificationId: string | undefined;
      const spy = vi
        .spyOn(notifications, 'notify')
        .mockImplementationOnce(async (params, tx) => {
          // Fail after the actual insert and its audit write to test partial delivery.
          failedNotificationId = (await notify(params, tx))?.id;
          throw new Error('Injected notification failure after insert');
        });
      try {
        await send().expect(500);
      } finally {
        spy.mockRestore();
      }

      expect(failedNotificationId).toBeDefined();
      expect(
        await prisma.alert.findFirstOrThrow({ where: alertWhere }),
      ).toMatchObject({
        status: 'NEW',
        escalationLevel: 0,
      });
      expect(await prisma.alertAction.count({ where: actionWhere })).toBe(0);
      expect(await prisma.auditLog.count({ where: auditWhere })).toBe(0);
      expect(
        await prisma.appNotification.count({ where: notificationWhere }),
      ).toBe(0);
      expect(
        await prisma.auditLog.count({
          where: { organizationId, resourceId: failedNotificationId },
        }),
      ).toBe(0);

      const { body: retried } = await send().expect(201);
      expect(retried).toMatchObject({ status, escalationLevel: level });
      await send().expect(409);
      expect(await prisma.alertAction.count({ where: actionWhere })).toBe(1);
      expect(await prisma.auditLog.count({ where: auditWhere })).toBe(1);
      const delivered = await prisma.appNotification.findMany({
        where: notificationWhere,
        select: { id: true, recipientId: true },
      });
      expect(delivered).toEqual([{ id: expect.any(String), recipientId }]);
      expect(
        await prisma.auditLog.count({
          where: {
            organizationId,
            action: 'NOTIFICATION_GENERATED',
            resourceId: delivered[0].id,
          },
        }),
      ).toBe(1);
    },
    30000,
  );

  it('rolls back partial effects and serializes concurrent retries', async () => {
    const api = request(app.getHttpServer());
    const rule = await api
      .post(rules)

      .send({ ...sample, fieldKey: 'humidity' })
      .expect(201);
    const payload = { clientEventId: randomUUID(), payload: { humidity: 90 } };
    const send = () => api.post(events).send(payload).expect(201);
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
    const inbox = await prisma.appNotification.findMany({
      where: { organizationId, alertId: alerts[0].id },
      select: { recipientId: true },
    });
    expect(inbox.map((row) => row.recipientId).sort()).toEqual(
      [managerId, supervisorId].sort(),
    );
    const next = { ...payload, clientEventId: randomUUID() };
    const pair = await Promise.all(
      [0, 1].map(() => api.post(events).send(next).expect(201)),
    );
    expect(pair.flatMap((r) => r.body.alertsCreated)).toHaveLength(1);
  }, 30000);
});
