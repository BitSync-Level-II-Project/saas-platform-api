import {
  Injectable,
  UnauthorizedException,
  type NestMiddleware,
} from '@nestjs/common';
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
      if (typeof header === 'string' && header.trim().length > 0) {
        const token = header.startsWith('Bearer ')
          ? header.slice('Bearer '.length).trim()
          : '';
        const verified = token
          ? this.authService.verifyAccessToken(token)
          : null;
        if (!verified) {
          throw new UnauthorizedException({
            code: 'INVALID_CREDENTIALS',
            message: 'Invalid or expired credentials.',
          });
        }
        req.user = verified;
      }
    }
    next();
  }
}
