import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

import {
  DevWorkerAuthService,
  type AuthenticatedUser,
} from './dev-worker-auth.service.js';

type RequestWithUser = Request & { user?: AuthenticatedUser };

@Injectable()
export class DevWorkerAuthMiddleware implements NestMiddleware {
  constructor(private readonly authService: DevWorkerAuthService) {}

  use(req: RequestWithUser, _res: Response, next: NextFunction) {
    if (!req.user) {
      const header = req.headers.authorization;
      if (typeof header === 'string' && header.startsWith('Bearer ')) {
        const token = header.slice('Bearer '.length).trim();
        if (token) {
          const verified = this.authService.verifyAccessToken(token);
          if (verified) {
            req.user = verified;
          }
        }
      }
    }
    next();
  }
}
