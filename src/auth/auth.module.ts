import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { DevWorkerAuthMiddleware } from './dev-worker-auth.middleware.js';
import { DevWorkerAuthService } from './dev-worker-auth.service.js';

@Module({
  imports: [MailModule, PrismaModule],
  controllers: [AuthController],
  providers: [AuthService, DevWorkerAuthService, DevWorkerAuthMiddleware],
  exports: [AuthService, DevWorkerAuthService, DevWorkerAuthMiddleware],
})
export class AuthModule {}
