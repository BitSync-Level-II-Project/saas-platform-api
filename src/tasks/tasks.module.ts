import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { TasksController } from './tasks.controller.js';
import { TasksService } from './tasks.service.js';
import { WorkerTasksController } from './worker-tasks.controller.js';

@Module({
  imports: [PrismaModule],
  controllers: [TasksController, WorkerTasksController],
  providers: [TasksService],
  exports: [TasksService],
})
export class TasksModule {}
