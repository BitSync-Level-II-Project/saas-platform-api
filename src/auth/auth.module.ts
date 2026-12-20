import { Module } from '@nestjs/common';

import { AuthController } from './auth.controller.js';
import { DevWorkerAuthMiddleware } from './dev-worker-auth.middleware.js';
import { DevWorkerAuthService } from './dev-worker-auth.service.js';
import { StationEnrollmentsController } from './station-enrollments.controller.js';

@Module({
  controllers: [AuthController, StationEnrollmentsController],
  providers: [DevWorkerAuthService, DevWorkerAuthMiddleware],
  exports: [DevWorkerAuthService, DevWorkerAuthMiddleware],
})
export class AuthModule {}
