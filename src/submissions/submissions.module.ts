import { Module } from '@nestjs/common';

import { MediaModule } from '../media/media.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { StationSessionController } from './station-session.controller.js';
import { SubmissionsController } from './submissions.controller.js';
import { SubmissionsService } from './submissions.service.js';

@Module({
  imports: [PrismaModule, TasksModule, TemplatesModule, MediaModule],
  controllers: [SubmissionsController, StationSessionController],
  providers: [SubmissionsService],
})
export class SubmissionsModule {}
