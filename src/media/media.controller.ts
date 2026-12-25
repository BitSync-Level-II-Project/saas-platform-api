import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
} from '@nestjs/common';
import { IsOptional, IsString, IsUUID } from 'class-validator';
import type { Request } from 'express';

import { assertFieldAssignee } from '../auth/field-assignee.js';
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
    const actor = assertFieldAssignee(request, 'Sign in to upload photos.');

    await this.tasksService.findOneAssignedToAssignee(
      {
        organizationId: actor.organizationId,
        assigneeType: actor.assigneeType,
        assigneeId: actor.userId,
      },
      dto.taskId,
    );

    return this.mediaService.createUploadUrl({
      organizationId: actor.organizationId,
      taskId: dto.taskId,
      contentType: dto.contentType,
    });
  }
}
