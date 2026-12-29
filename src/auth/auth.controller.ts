import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';

import {
  DevWorkerAuthService,
  type AuthenticatedUser,
} from './dev-worker-auth.service.js';
import { StationedPairDto } from './dto/stationed-pair.dto.js';
import { WorkerLoginDto } from './dto/worker-login.dto.js';

type RequestWithUser = Request & { user?: AuthenticatedUser };

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: DevWorkerAuthService) {}

  @Post('login')
  @HttpCode(200)
  login(@Body() dto: WorkerLoginDto) {
    return this.authService.login(dto.email, dto.password);
  }

  @Post('stationed/pair')
  @HttpCode(200)
  pairStationed(@Body() dto: StationedPairDto) {
    return this.authService.pairStationed(dto.pin);
  }

  @Get('me')
  me(@Req() request: RequestWithUser) {
    if (!request.user?.userId || !request.user?.organizationId) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Sign in required.',
      });
    }
    return request.user;
  }
}
