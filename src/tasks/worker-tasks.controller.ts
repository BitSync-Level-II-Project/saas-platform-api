import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';

import { TasksService } from './tasks.service.js';

type WorkerRequest = Request & {
  user?: { userId: string; organizationId: string; role: string };
};

@Controller('worker/tasks')
export class WorkerTasksController {
  constructor(private readonly tasksService: TasksService) {}

  private assertWorker(request: WorkerRequest) {
    const user = request.user;
    if (!user?.userId || !user.organizationId) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Sign in to view your tasks.',
      });
    }
    if (user.role !== 'WORKER') {
      throw new ForbiddenException({
        code: 'WORKER_ROLE_REQUIRED',
        message: 'A worker account is required.',
      });
    }
    return { organizationId: user.organizationId, userId: user.userId };
  }

  @Get()
  findAll(@Req() request: WorkerRequest) {
    const worker = this.assertWorker(request);
    return this.tasksService.findAssignedToWorker(worker);
  }

  @Get(':taskId')
  findOne(
    @Req() request: WorkerRequest,
    @Param('taskId') taskId: string,
  ) {
    const worker = this.assertWorker(request);
    return this.tasksService.findOneAssignedToWorker(worker, taskId);
  }
}
