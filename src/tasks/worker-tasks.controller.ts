import { Controller, Get, Param, Req } from '@nestjs/common';
import type { Request } from 'express';

import { assertFieldAssignee } from '../auth/field-assignee.js';
import { TasksService } from './tasks.service.js';

type WorkerRequest = Request & {
  user?: { userId: string; organizationId: string; role: string };
};

@Controller(['worker/tasks', 'stationed/tasks'])
export class WorkerTasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Get()
  findAll(@Req() request: WorkerRequest) {
    const actor = assertFieldAssignee(request, 'Sign in to view your tasks.');
    return this.tasksService.findAssignedToAssignee({
      organizationId: actor.organizationId,
      assigneeType: actor.assigneeType,
      assigneeId: actor.userId,
    });
  }

  @Get(':taskId')
  findOne(
    @Req() request: WorkerRequest,
    @Param('taskId') taskId: string,
  ) {
    const actor = assertFieldAssignee(request, 'Sign in to view your tasks.');
    return this.tasksService.findOneAssignedToAssignee(
      {
        organizationId: actor.organizationId,
        assigneeType: actor.assigneeType,
        assigneeId: actor.userId,
      },
      taskId,
    );
  }
}
