import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SubmissionsService } from '../submissions/submissions.service.js';
import { TasksService } from '../tasks/tasks.service.js';
import { TemplatesService } from '../templates/templates.service.js';
import { AuthController } from './auth.controller.js';
import { signSessionToken, verifySessionToken } from './auth.crypto.js';
import type { AuthService } from './auth.service.js';
import type {
  AuthenticatedUser,
  DevWorkerAuthService,
} from './dev-worker-auth.service.js';

const ORG_ID = 'org-alpha';
const MANAGER_1: AuthenticatedUser = {
  userId: 'manager-1',
  organizationId: ORG_ID,
  role: 'MANAGER',
};
const SUPERVISOR_1: AuthenticatedUser = {
  userId: 'supervisor-1',
  organizationId: ORG_ID,
  role: 'SUPERVISOR',
  ownerManagerId: 'manager-1',
};
const MANAGER_2: AuthenticatedUser = {
  userId: 'manager-2',
  organizationId: ORG_ID,
  role: 'MANAGER',
};
const SUPERVISOR_2: AuthenticatedUser = {
  userId: 'supervisor-2',
  organizationId: ORG_ID,
  role: 'SUPERVISOR',
  ownerManagerId: 'manager-2',
};

const TEMPLATE_ID = '11111111-1111-4111-8111-111111111111';
const VERSION_ID = '22222222-2222-4222-8222-222222222222';
const TASK_ID = '33333333-3333-4333-8333-333333333333';
const SUBMISSION_ID = '44444444-4444-4444-8444-444444444444';
const ATTEMPT_ID = '55555555-5555-4555-8555-555555555555';

describe('Auth crypto secret enforcement', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('fails closed in production when AUTH_JWT_SECRET is unset, even if DATABASE_URL is present', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.AUTH_JWT_SECRET;
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';

    expect(() =>
      signSessionToken({
        sub: MANAGER_1.userId,
        orgId: ORG_ID,
        role: 'MANAGER',
      }),
    ).toThrow(/AUTH_JWT_SECRET/);
  });

  it('round-trips ownerManagerId in session tokens', () => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_JWT_SECRET = 'test-secret-for-unit-suite';

    const token = signSessionToken({
      sub: SUPERVISOR_1.userId,
      orgId: ORG_ID,
      role: 'SUPERVISOR',
      ownerManagerId: MANAGER_1.userId,
    });

    const verified = verifySessionToken(token);
    expect(verified).toMatchObject({
      sub: SUPERVISOR_1.userId,
      orgId: ORG_ID,
      role: 'SUPERVISOR',
      ownerManagerId: MANAGER_1.userId,
    });
  });
});

describe('AuthController email route protection', () => {
  const sendInviteSpy = vi
    .fn()
    .mockResolvedValue({ success: true, message: 'Activation email sent' });
  const requireSessionSpy = vi.fn();
  const controller = new AuthController(
    { requireSession: requireSessionSpy } as unknown as AuthService,
    {} as unknown as DevWorkerAuthService,
    { sendActivationEmail: sendInviteSpy } as unknown as MailService,
  );

  beforeEach(() => {
    sendInviteSpy.mockClear();
    requireSessionSpy.mockReset();
  });

  it('rejects unauthenticated requests to invite-manager and resend-activation', async () => {
    requireSessionSpy.mockImplementation(() => {
      throw new UnauthorizedException('Missing or invalid Authorization header.');
    });

    await expect(
      controller.inviteManager(undefined, {
        name: 'New Manager',
        email: 'new@acme.com',
        workspaceCode: 'ACME-1234',
        activationUrl: 'http://localhost:5173/activate?token=abc',
      }),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      controller.resendActivation(undefined, {
        name: 'New Manager',
        email: 'new@acme.com',
        workspaceCode: 'ACME-1234',
        activationUrl: 'http://localhost:5173/activate?token=abc',
      }),
    ).rejects.toThrow(UnauthorizedException);
    expect(sendInviteSpy).not.toHaveBeenCalled();
  });

  it('restricts invite-manager to COMPANY_ADMIN and resend-activation to COMPANY_ADMIN or MANAGER', async () => {
    requireSessionSpy.mockReturnValue({
      sub: MANAGER_1.userId,
      orgId: ORG_ID,
      role: 'MANAGER',
    });

    await expect(
      controller.inviteManager('Bearer mgr-token', {
        name: 'Another Manager',
        email: 'mgr2@acme.com',
        workspaceCode: 'ACME-1234',
        activationUrl: 'http://localhost:5173/activate?token=abc',
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      controller.resendActivation('Bearer mgr-token', {
        name: 'Sup 1',
        email: 'sup1@acme.com',
        workspaceCode: 'ACME-1234',
        activationUrl: 'http://localhost:5173/activate?token=def',
      }),
    ).resolves.toMatchObject({ success: true, email: 'sup1@acme.com' });

    requireSessionSpy.mockReturnValue({
      sub: SUPERVISOR_1.userId,
      orgId: ORG_ID,
      role: 'SUPERVISOR',
      ownerManagerId: MANAGER_1.userId,
    });

    await expect(
      controller.resendActivation('Bearer sup-token', {
        name: 'Sup 1',
        email: 'sup1@acme.com',
        workspaceCode: 'ACME-1234',
        activationUrl: 'http://localhost:5173/activate?token=def',
      }),
    ).rejects.toThrow(ForbiddenException);
  });
});

describe('Cross-account Manager -> Supervisor -> Worker workflow with isolation', () => {
  const configMock = {
    get: vi.fn(() => undefined),
  } as unknown as ConfigService;

  it('lets Supervisor S1 access Manager M1 published templates while blocking unrelated M2/S2', async () => {
    const templateRow = {
      id: TEMPLATE_ID,
      organizationId: ORG_ID,
      createdById: MANAGER_1.userId,
      name: 'Safety Checklist',
      description: 'Daily dock inspection',
      metadata: { industry: 'Logistics', process: 'Safety', site: 'Colombo' },
      fields: [{ id: 'f-1', type: 'yes-no', label: 'Clear?', required: true }],
      draftRevision: 1,
      createdAt: new Date('2026-12-10T08:00:00.000Z'),
      updatedAt: new Date('2026-12-10T08:00:00.000Z'),
      versions: [
        {
          version: 1,
          sourceDraftRevision: 1,
          publishedAt: new Date('2026-12-10T09:00:00.000Z'),
        },
      ],
    };

    const versionRow = {
      id: VERSION_ID,
      templateId: TEMPLATE_ID,
      organizationId: ORG_ID,
      version: 1,
      sourceDraftRevision: 1,
      publishedAt: new Date('2026-12-10T09:00:00.000Z'),
      name: templateRow.name,
      description: templateRow.description,
      metadata: templateRow.metadata,
      fields: templateRow.fields,
    };

    const matchesCreators = (
      where: { createdById?: { in?: string[] } } | undefined,
    ) => {
      const allowed = where?.createdById?.in;
      return !allowed || allowed.includes(templateRow.createdById);
    };

    const prismaMock = {
      template: {
        findMany: vi.fn(async ({ where }) =>
          where.organizationId === ORG_ID && matchesCreators(where)
            ? [templateRow]
            : [],
        ),
        findFirst: vi.fn(async ({ where }) =>
          where.id === TEMPLATE_ID &&
          where.organizationId === ORG_ID &&
          matchesCreators(where)
            ? templateRow
            : null,
        ),
      },
      templateVersion: {
        findFirst: vi.fn(async ({ where }) =>
          where.templateId === TEMPLATE_ID &&
          where.organizationId === ORG_ID &&
          matchesCreators(where.template)
            ? versionRow
            : null,
        ),
      },
    };

    const templatesService = new TemplatesService(
      prismaMock as unknown as PrismaService,
      configMock,
    );

    // Manager M1 and authorized Supervisor S1 can read the template & published version
    const s1List = await templatesService.findAll(
      { page: 1, limit: 20, status: 'all' },
      SUPERVISOR_1,
    );
    expect(s1List.items).toHaveLength(1);
    await expect(
      templatesService.findPublished(TEMPLATE_ID, SUPERVISOR_1),
    ).resolves.toMatchObject({ versionId: VERSION_ID });

    // Unrelated Manager M2 and Supervisor S2 in the same org cannot read M1's template
    const m2List = await templatesService.findAll(
      { page: 1, limit: 20, status: 'all' },
      MANAGER_2,
    );
    expect(m2List.items).toHaveLength(0);
    const s2List = await templatesService.findAll(
      { page: 1, limit: 20, status: 'all' },
      SUPERVISOR_2,
    );
    expect(s2List.items).toHaveLength(0);
    await expect(
      templatesService.findPublished(TEMPLATE_ID, SUPERVISOR_2),
    ).rejects.toThrow(NotFoundException);
  });

  it('lets Supervisor S1 create tasks from M1 published templates while blocking M2/S2', async () => {
    const createdTask = {
      id: TASK_ID,
      number: 1,
      organizationId: ORG_ID,
      createdById: SUPERVISOR_1.userId,
      title: 'Inspect Dock A',
      site: 'Colombo',
      location: 'Dock A',
      templateVersionId: VERSION_ID,
      supervisorId: SUPERVISOR_1.userId,
      dueDate: new Date('2026-12-20T00:00:00.000Z'),
      instructions: 'Check bay doors',
      status: 'ASSIGNED' as const,
      assigneeType: null,
      assigneeId: null,
      archivedAt: null,
      createdAt: new Date('2026-12-11T08:00:00.000Z'),
      updatedAt: new Date('2026-12-11T08:00:00.000Z'),
      templateVersion: {
        id: VERSION_ID,
        templateId: TEMPLATE_ID,
        version: 1,
        name: 'Safety Checklist',
      },
    };

    const prismaMock = {
      templateVersion: {
        findFirst: vi.fn(async ({ where }) => {
          const allowed = where?.template?.createdById?.in as
            | string[]
            | undefined;
          if (
            where.id === VERSION_ID &&
            where.organizationId === ORG_ID &&
            (!allowed || allowed.includes(MANAGER_1.userId))
          ) {
            return { id: VERSION_ID };
          }
          return null;
        }),
      },
      task: {
        create: vi.fn(async () => createdTask),
      },
    };

    const tasksService = new TasksService(
      prismaMock as unknown as PrismaService,
      configMock,
    );

    // S1 (managed by M1) can create a task from M1's published template
    await expect(
      tasksService.create(
        {
          title: 'Inspect Dock A',
          site: 'Colombo',
          location: 'Dock A',
          templateVersionId: VERSION_ID,
          supervisorId: SUPERVISOR_1.userId,
          dueDate: '2026-12-20',
          instructions: 'Check bay doors',
        },
        SUPERVISOR_1,
      ),
    ).resolves.toMatchObject({ id: TASK_ID, supervisorId: SUPERVISOR_1.userId });

    // Unrelated Manager M2 & Supervisor S2 cannot create tasks using M1's template
    await expect(
      tasksService.create(
        {
          title: 'Unauthorized Task',
          site: 'Colombo',
          location: 'Dock B',
          templateVersionId: VERSION_ID,
          supervisorId: SUPERVISOR_2.userId,
          dueDate: '2026-12-20',
        },
        SUPERVISOR_2,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      tasksService.create(
        {
          title: 'Unauthorized Task',
          site: 'Colombo',
          location: 'Dock B',
          templateVersionId: VERSION_ID,
          supervisorId: MANAGER_2.userId,
          dueDate: '2026-12-20',
        },
        MANAGER_2,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('lets responsible Supervisor S1 and Manager M1 review worker submission while blocking M2/S2', async () => {
    const submittedAt = new Date('2026-12-12T10:00:00.000Z');
    const submissionRow = {
      id: SUBMISSION_ID,
      taskId: TASK_ID,
      templateVersionId: VERSION_ID,
      createdAt: submittedAt,
      templateVersion: {
        id: VERSION_ID,
        templateId: TEMPLATE_ID,
        version: 1,
        name: 'Safety Checklist',
        fields: [{ id: 'f-1', label: 'Clear?', type: 'yes-no' }],
        template: { createdById: MANAGER_1.userId },
      },
      attempts: [
        {
          id: ATTEMPT_ID,
          attemptNumber: 1,
          submittedById: 'worker-1',
          answers: [{ fieldId: 'f-1', value: true }],
          submittedAt,
          review: null,
        },
      ],
    };

    const taskRow = {
      id: TASK_ID,
      number: 1,
      site: 'Colombo',
      location: 'Dock A',
      assigneeType: 'WORKER' as const,
      createdById: SUPERVISOR_1.userId,
      supervisorId: SUPERVISOR_1.userId,
    };

    const prismaMock = {
      submission: {
        findMany: vi.fn(async () => [submissionRow]),
        findFirst: vi.fn(async () => submissionRow),
      },
      task: {
        findMany: vi.fn(async () => [taskRow]),
        findFirst: vi.fn(async () => taskRow),
      },
    };

    const submissionsService = new SubmissionsService(
      prismaMock as unknown as PrismaService,
      {} as TasksService,
      {} as TemplatesService,
      configMock,
    );

    // Responsible Supervisor S1 can see and inspect the submission for review
    const s1Ctx = submissionsService.resolveReadContext(SUPERVISOR_1);
    const s1All = await submissionsService.findAll(s1Ctx);
    expect(s1All.total).toBe(1);
    await expect(
      submissionsService.findOne(s1Ctx, SUBMISSION_ID),
    ).resolves.toMatchObject({ id: SUBMISSION_ID, submittedBy: 'worker-1' });

    // Owning Manager M1 can also see and inspect the submission
    const m1Ctx = submissionsService.resolveReadContext(MANAGER_1);
    const m1All = await submissionsService.findAll(m1Ctx);
    expect(m1All.total).toBe(1);
    await expect(
      submissionsService.findOne(m1Ctx, SUBMISSION_ID),
    ).resolves.toMatchObject({ id: SUBMISSION_ID });

    // Unrelated Manager M2 and Supervisor S2 in the same org CANNOT see it
    const m2Ctx = submissionsService.resolveReadContext(MANAGER_2);
    expect((await submissionsService.findAll(m2Ctx)).total).toBe(0);
    await expect(
      submissionsService.findOne(m2Ctx, SUBMISSION_ID),
    ).rejects.toThrow(NotFoundException);

    const s2Ctx = submissionsService.resolveReadContext(SUPERVISOR_2);
    expect((await submissionsService.findAll(s2Ctx)).total).toBe(0);
    await expect(
      submissionsService.findOne(s2Ctx, SUBMISSION_ID),
    ).rejects.toThrow(NotFoundException);
  });
});
