import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../auth/dev-worker-auth.service.js';
import { AssignTaskDto } from './dto/assign-task.dto.js';
import { CreateTaskDto } from './dto/create-task.dto.js';
import { ListTasksDto } from './dto/list-tasks.dto.js';
import { UpdateTaskDto } from './dto/update-task.dto.js';
import { TasksService } from './tasks.service.js';

type RequestWithUser = Request & { user?: AuthenticatedUser };

@Controller('tasks')
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Post()
  create(@Body() dto: CreateTaskDto, @Req() req?: RequestWithUser) {
    return this.tasksService.create(dto, req?.user);
  }

  @Get()
  findAll(@Query() query: ListTasksDto, @Req() req?: RequestWithUser) {
    return this.tasksService.findAll(query, req?.user);
  }

  @Get(':id')
  findOne(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req?: RequestWithUser,
  ) {
    return this.tasksService.findOne(id, req?.user);
  }

  @Patch(':id')
  update(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateTaskDto,
    @Req() req?: RequestWithUser,
  ) {
    return this.tasksService.update(id, dto, req?.user);
  }

  @Put(':id/assignment')
  assign(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: AssignTaskDto,
    @Req() req?: RequestWithUser,
  ) {
    return this.tasksService.assign(id, dto, req?.user);
  }

  @Delete(':id/assignment')
  unassign(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req?: RequestWithUser,
  ) {
    return this.tasksService.unassign(id, req?.user);
  }

  @Delete(':id')
  archive(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req?: RequestWithUser,
  ) {
    return this.tasksService.archive(id, req?.user);
  }
}
