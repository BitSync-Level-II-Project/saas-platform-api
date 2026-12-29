import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isUUID } from 'class-validator';
import type { AuthenticatedUser } from '../auth/dev-worker-auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { AssigneeType, TaskStatus } from '../generated/prisma/enums.js';
import type { AssignTaskDto } from './dto/assign-task.dto.js';
import type { CreateTaskDto } from './dto/create-task.dto.js';
import type { ListTasksDto } from './dto/list-tasks.dto.js';
import type { UpdateTaskDto } from './dto/update-task.dto.js';
import type {
  TaskAssigneeActor,
  TaskSubmissionContext,
  TaskWorkflowEvent,
} from './tasks.types.js';

const STATUS_LABEL = {
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In progress',
  IN_REVIEW: 'In review',
  COMPLETE: 'Complete',
} as const;

const ASSIGNEE_LABEL = {
  WORKER: 'Worker',
  STATIONED_PHONE: 'Stationed phone',
} as const;

// Task.number is a PostgreSQL INTEGER, so it cannot be larger than this.
const MAX_TASK_NUMBER = 2_147_483_647;

// Single source of truth for the review workflow.
// Worker submits -> In review. Approve -> Complete. Reject -> In progress.
// A new attempt after a reject is SUBMITTED again (In progress -> In review).
const WORKFLOW: Record<TaskWorkflowEvent, { from: TaskStatus[]; to: TaskStatus }> = {
  SUBMITTED: { from: ['ASSIGNED', 'IN_PROGRESS'], to: 'IN_REVIEW' },
  APPROVED: { from: ['IN_REVIEW'], to: 'COMPLETE' },
  REJECTED: { from: ['IN_REVIEW'], to: 'IN_PROGRESS' },
};

const TASK_INCLUDE = {
  templateVersion: {
    select: { id: true, templateId: true, version: true, name: true },
  },
} satisfies Prisma.TaskInclude;

type TaskWithVersion = Prisma.TaskGetPayload<{ include: typeof TASK_INCLUDE }>;

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private getDevelopmentContext() {
    const enabled =
      this.config.get<string>('NODE_ENV') === 'development' &&
      this.config.get<string>('ENABLE_TASK_DEV_API') === 'true';

    if (!enabled) {
      throw new NotFoundException();
    }

    const organizationId = this.config.get<string>('DEV_ORGANIZATION_ID')?.trim();
    const userId = this.config.get<string>('DEV_USER_ID')?.trim();

    if (!organizationId || !userId) {
      throw new ServiceUnavailableException(
        'Task development context is not configured.',
      );
    }

    return { organizationId, userId };
  }

  private resolveContext(authenticatedUser?: AuthenticatedUser) {
    if (authenticatedUser?.organizationId && authenticatedUser?.userId) {
      const allowedTemplateCreatorIds = [authenticatedUser.userId];
      if (
        authenticatedUser.role === 'SUPERVISOR' &&
        authenticatedUser.ownerManagerId
      ) {
        allowedTemplateCreatorIds.push(authenticatedUser.ownerManagerId);
      }

      return {
        organizationId: authenticatedUser.organizationId,
        userId: authenticatedUser.userId,
        role: authenticatedUser.role,
        scopedToUser: authenticatedUser.role !== 'COMPANY_ADMIN',
        allowedTemplateCreatorIds,
      };
    }
    return {
      ...this.getDevelopmentContext(),
      role: undefined as string | undefined,
      scopedToUser: false,
      allowedTemplateCreatorIds: [] as string[],
    };
  }

  private buildTaskScope(context: {
    userId: string;
    role?: string;
    scopedToUser: boolean;
  }): Prisma.TaskWhereInput {
    if (!context.scopedToUser) {
      return {};
    }

    if (context.role === 'SUPERVISOR') {
      return {
        OR: [
          { createdById: context.userId },
          { supervisorId: context.userId },
        ],
      };
    }

    return {
      OR: [
        { createdById: context.userId },
        { templateVersion: { template: { createdById: context.userId } } },
      ],
    };
  }

  private toResponse(task: TaskWithVersion) {
    return {
      id: task.id,
      code: `TSK-${1000 + task.number}`,
      title: task.title,
      site: task.site,
      location: task.location,
      templateVersionId: task.templateVersionId,
      templateName: task.templateVersion.name,
      templateVersion: task.templateVersion.version,
      supervisorId: task.supervisorId,
      dueDate: task.dueDate.toISOString().slice(0, 10),
      instructions: task.instructions,
      status: STATUS_LABEL[task.status],
      assigneeType: task.assigneeType ? ASSIGNEE_LABEL[task.assigneeType] : null,
      assigneeId: task.assigneeId,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
    };
  }

  private async getRecord(
    id: string,
    organizationId: string,
    scopeWhere?: Prisma.TaskWhereInput,
  ) {
    const task = await this.prisma.task.findFirst({
      where: {
        id,
        organizationId,
        ...scopeWhere,
        archivedAt: null,
      },
      include: TASK_INCLUDE,
    });

    if (!task) {
      throw new NotFoundException(`Task with ID "${id}" was not found.`);
    }

    return task;
  }

  // The version must exist and belong to this organization (it exists only if published)
  private async assertPublishedVersion(
    organizationId: string,
    templateVersionId: string,
    allowedTemplateCreatorIds?: string[],
  ) {
    const version = await this.prisma.templateVersion.findFirst({
      where: {
        id: templateVersionId,
        organizationId,
        ...(allowedTemplateCreatorIds
          ? { template: { createdById: { in: allowedTemplateCreatorIds } } }
          : {}),
      },
      select: { id: true },
    });

    if (!version) {
      throw new BadRequestException('Published template version was not found.');
    }
  }

  // 1. Create a task
  async create(dto: CreateTaskDto, authenticatedUser?: AuthenticatedUser) {
    const context = this.resolveContext(authenticatedUser);
    await this.assertPublishedVersion(
      context.organizationId,
      dto.templateVersionId,
      context.scopedToUser ? context.allowedTemplateCreatorIds : undefined,
    );

    const task = await this.prisma.task.create({
      data: {
        organizationId: context.organizationId,
        createdById: context.userId,
        title: dto.title.trim(),
        site: dto.site.trim(),
        location: dto.location.trim(),
        templateVersionId: dto.templateVersionId,
        supervisorId: dto.supervisorId.trim(),
        dueDate: new Date(dto.dueDate),
        instructions: dto.instructions?.trim() ?? '',
        status: 'ASSIGNED',
      },
      include: TASK_INCLUDE,
    });

    return this.toResponse(task);
  }

  // 2. List tasks with search, status filter and pagination
  async findAll(query: ListTasksDto, authenticatedUser?: AuthenticatedUser) {
    const context = this.resolveContext(authenticatedUser);
    const { page, limit, search, status } = query;

    // "TSK-1042" or "1042" style search matches the task code. The number is
    // only used when it fits the INTEGER column; otherwise the search falls
    // back to normal text matching.
    const codeMatch = search?.match(/^(?:tsk-?)?(\d{4,})$/i);
    const parsedNumber = codeMatch ? Number(codeMatch[1]) - 1000 : undefined;
    const codeNumber =
      parsedNumber !== undefined &&
      Number.isInteger(parsedNumber) &&
      parsedNumber > 0 &&
      parsedNumber <= MAX_TASK_NUMBER
        ? parsedNumber
        : undefined;

    const scopeWhere = this.buildTaskScope(context);
    const searchWhere: Prisma.TaskWhereInput | undefined = search
      ? {
          OR: [
            { title: { contains: search, mode: 'insensitive' as const } },
            { site: { contains: search, mode: 'insensitive' as const } },
            { location: { contains: search, mode: 'insensitive' as const } },
            {
              templateVersion: {
                name: { contains: search, mode: 'insensitive' as const },
              },
            },
            ...(codeNumber !== undefined ? [{ number: codeNumber }] : []),
          ],
        }
      : undefined;

    const hasScope = Object.keys(scopeWhere).length > 0;
    const where: Prisma.TaskWhereInput = {
      organizationId: context.organizationId,
      archivedAt: null,
      ...(status ? { status } : {}),
      ...(hasScope && searchWhere
        ? { AND: [scopeWhere, searchWhere] }
        : hasScope
          ? scopeWhere
          : searchWhere),
    };

    const [total, items] = await Promise.all([
      this.prisma.task.count({ where }),
      this.prisma.task.findMany({
        where,
        include: TASK_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      items: items.map((t) => this.toResponse(t)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  // 3. Get one task
  async findOne(id: string, authenticatedUser?: AuthenticatedUser) {
    const context = this.resolveContext(authenticatedUser);
    return this.toResponse(
      await this.getRecord(
        id,
        context.organizationId,
        this.buildTaskScope(context),
      ),
    );
  }

  // 4. Edit a task (status is not editable here)
  async update(
    id: string,
    dto: UpdateTaskDto,
    authenticatedUser?: AuthenticatedUser,
  ) {
    const context = this.resolveContext(authenticatedUser);
    await this.getRecord(
      id,
      context.organizationId,
      this.buildTaskScope(context),
    );

    const task = await this.prisma.task.update({
      where: {
        id_organizationId: { id, organizationId: context.organizationId },
      },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.supervisorId !== undefined
          ? { supervisorId: dto.supervisorId.trim() }
          : {}),
        ...(dto.dueDate !== undefined ? { dueDate: new Date(dto.dueDate) } : {}),
        ...(dto.instructions !== undefined
          ? { instructions: dto.instructions.trim() }
          : {}),
      },
      include: TASK_INCLUDE,
    });

    return this.toResponse(task);
  }

  // 5. Assign a worker or stationed phone
  // The status check is part of the UPDATE itself, so a task that moved to
  // In review or Complete (for example a submit that committed first) is never
  // changed from a stale read.
  private async changeAssignment(
    id: string,
    organizationId: string,
    data: Pick<Prisma.TaskUpdateManyMutationInput, 'assigneeType' | 'assigneeId'>,
    scopeWhere?: Prisma.TaskWhereInput,
  ) {
    const where: Prisma.TaskWhereInput = {
      id,
      organizationId,
      ...scopeWhere,
      archivedAt: null,
    };

    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.task.updateMany({
        where: { ...where, status: { in: ['ASSIGNED', 'IN_PROGRESS'] } },
        data,
      });

      const task = await tx.task.findFirst({ where, include: TASK_INCLUDE });

      if (!task) {
        throw new NotFoundException('Task not found.');
      }

      if (count === 0) {
        throw new ConflictException('Task assignment is locked.');
      }

      return this.toResponse(task);
    });
  }

  async assign(
    id: string,
    dto: AssignTaskDto,
    authenticatedUser?: AuthenticatedUser,
  ) {
    const context = this.resolveContext(authenticatedUser);

    return this.changeAssignment(
      id,
      context.organizationId,
      {
        assigneeType: dto.assigneeType,
        assigneeId: dto.assigneeId.trim(),
      },
      this.buildTaskScope(context),
    );
  }

  // 6. Unassign
  async unassign(id: string, authenticatedUser?: AuthenticatedUser) {
    const context = this.resolveContext(authenticatedUser);

    return this.changeAssignment(
      id,
      context.organizationId,
      {
        assigneeType: null,
        assigneeId: null,
      },
      this.buildTaskScope(context),
    );
  }

  // 7. Archive (soft delete, so history is kept)
  async archive(id: string, authenticatedUser?: AuthenticatedUser) {
    const context = this.resolveContext(authenticatedUser);
    await this.getRecord(
      id,
      context.organizationId,
      this.buildTaskScope(context),
    );

    await this.prisma.task.update({
      where: {
        id_organizationId: { id, organizationId: context.organizationId },
      },
      data: { archivedAt: new Date() },
    });

    return {
      success: true,
      message: `Task with ID "${id}" was archived.`,
    };
  }

  // ---------------------------------------------------------------------
  // Internal methods for the submission module (not exposed over HTTP).
  // Pass the same `tx` from prisma.$transaction so the task status change
  // and the submission/review save succeed or fail together.
  // ---------------------------------------------------------------------

  // Returns what the submission service needs. Throws NotFoundException if the
  // task does not exist in this organization, and ForbiddenException if a
  // workerId is given and the task is not assigned to that worker.
  async getSubmissionContext(
    params: {
      organizationId: string;
      taskId: string;
      workerId?: string;
      assigneeType?: AssigneeType;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<TaskSubmissionContext> {
    const db: Prisma.TransactionClient = tx ?? this.prisma;

    const task = await db.task.findFirst({
      where: {
        id: params.taskId,
        organizationId: params.organizationId,
        archivedAt: null,
      },
      select: {
        id: true,
        organizationId: true,
        assigneeType: true,
        assigneeId: true,
        supervisorId: true,
        templateVersionId: true,
        status: true,
      },
    });

    if (!task) {
      throw new NotFoundException(`Task with ID "${params.taskId}" was not found.`);
    }

    const assignedWorkerId = task.assigneeType === 'WORKER' ? task.assigneeId : null;
    const expectedType = params.assigneeType ?? 'WORKER';

    if (
      params.workerId !== undefined &&
      (task.assigneeType !== expectedType || task.assigneeId !== params.workerId)
    ) {
      throw new ForbiddenException('This task is not assigned to the caller.');
    }

    return {
      taskId: task.id,
      organizationId: task.organizationId,
      assignedWorkerId,
      assigneeType: task.assigneeType,
      supervisorId: task.supervisorId,
      templateVersionId: task.templateVersionId,
      status: task.status,
    };
  }

  // Moves the task along the workflow. The update only happens if the current
  // status allows the event, so a double submit or double approve gets a 409.
  async applyWorkflowEvent(
    params: { organizationId: string; taskId: string; event: TaskWorkflowEvent },
    tx?: Prisma.TransactionClient,
  ): Promise<TaskStatus> {
    const db: Prisma.TransactionClient = tx ?? this.prisma;
    const rule = WORKFLOW[params.event];

    const result = await db.task.updateMany({
      where: {
        id: params.taskId,
        organizationId: params.organizationId,
        archivedAt: null,
        status: { in: rule.from },
      },
      data: { status: rule.to },
    });

    if (result.count === 0) {
      const current = await db.task.findFirst({
        where: {
          id: params.taskId,
          organizationId: params.organizationId,
          archivedAt: null,
        },
        select: { status: true },
      });

      if (!current) {
        throw new NotFoundException(`Task with ID "${params.taskId}" was not found.`);
      }

      throw new ConflictException(
        `A task that is ${STATUS_LABEL[current.status]} cannot accept the ${params.event} event.`,
      );
    }

    return rule.to;
  }

  // Worker and stationed-phone task list matching docs/worker-mobile-api-contract.md
  async findAssignedToAssignee(actor: TaskAssigneeActor) {
    const tasks = await this.prisma.task.findMany({
      where: {
        organizationId: actor.organizationId,
        assigneeType: actor.assigneeType,
        assigneeId: actor.assigneeId,
        archivedAt: null,
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
    });

    return {
      items: tasks.map((task) => ({
        id: task.id,
        code: `TSK-${1000 + task.number}`,
        title: task.title,
        status: task.status,
        site: task.site,
        location: task.location,
        dueDate: task.dueDate.toISOString().slice(0, 10),
      })),
    };
  }

  async findAssignedToWorker(worker: {
    organizationId: string;
    userId: string;
  }) {
    return this.findAssignedToAssignee({
      organizationId: worker.organizationId,
      assigneeType: 'WORKER',
      assigneeId: worker.userId,
    });
  }

  // Worker and stationed-phone task detail + pinned published form
  async findOneAssignedToAssignee(actor: TaskAssigneeActor, taskId: string) {
    if (!isUUID(taskId)) {
      throw new NotFoundException({
        code: 'TASK_NOT_FOUND',
        message: 'Task unavailable.',
      });
    }

    const task = await this.prisma.task.findFirst({
      where: {
        id: taskId,
        organizationId: actor.organizationId,
        assigneeType: actor.assigneeType,
        assigneeId: actor.assigneeId,
        archivedAt: null,
      },
      include: {
        templateVersion: {
          select: {
            id: true,
            version: true,
            name: true,
            fields: true,
          },
        },
      },
    });

    if (!task) {
      throw new NotFoundException({
        code: 'TASK_NOT_FOUND',
        message: 'Task unavailable.',
      });
    }

    const fields = Array.isArray(task.templateVersion.fields)
      ? task.templateVersion.fields
      : [];
    const requiresPhoto = fields.some((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return false;
      }
      const field = item as Record<string, unknown>;
      return field.type === 'photo' && field.required === true;
    });

    return {
      id: task.id,
      code: `TSK-${1000 + task.number}`,
      title: task.title,
      status: task.status,
      site: task.site,
      location: task.location,
      dueDate: task.dueDate.toISOString().slice(0, 10),
      supervisorName: task.supervisorId,
      instructions: task.instructions,
      templateVersionId: task.templateVersionId,
      evidencePolicy: requiresPhoto ? ('required' as const) : ('optional' as const),
      form: {
        versionId: task.templateVersion.id,
        version: task.templateVersion.version,
        name: task.templateVersion.name,
        fields,
      },
    };
  }

  async findOneAssignedToWorker(
    worker: { organizationId: string; userId: string },
    taskId: string,
  ) {
    return this.findOneAssignedToAssignee(
      {
        organizationId: worker.organizationId,
        assigneeType: 'WORKER',
        assigneeId: worker.userId,
      },
      taskId,
    );
  }
}