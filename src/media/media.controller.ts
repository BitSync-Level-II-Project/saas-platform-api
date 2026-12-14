import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { IsOptional, IsString, IsUUID } from 'class-validator';
import type { Request } from 'express';

import { TasksService } from '../tasks/tasks.service.js';
import { MediaService } from './media.service.js';

type WorkerRequest = Request & {
  user?: { userId: string; organizationId: string; role: string };
};

class PresignUploadDto {
  @IsUUID()
  taskId!: string;

  @IsOptional()
  @IsString()
  contentType?: string;
}

@Controller('media')
export class MediaController {
  constructor(
    private readonly mediaService: MediaService,
    private readonly tasksService: TasksService,
  ) {}

  @Post('presign')
  @HttpCode(200)
  async presign(
    @Req() request: WorkerRequest,
    @Body() dto: PresignUploadDto,
  ) {
    const user = request.user;
    if (!user?.userId || !user.organizationId) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Sign in to upload photos.',
      });
    }
    if (user.role !== 'WORKER') {
      throw new ForbiddenException({
        code: 'WORKER_ROLE_REQUIRED',
        message: 'A worker account is required.',
      });
    }

    await this.tasksService.findOneAssignedToWorker(
      { organizationId: user.organizationId, userId: user.userId },
      dto.taskId,
    );

    return this.mediaService.createUploadUrl({
      organizationId: user.organizationId,
      taskId: dto.taskId,
      contentType: dto.contentType,
    });
  }
}
