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
      const stationHeader = req.headers['x-station-key'];
      const stationKey =
        typeof stationHeader === 'string' ? stationHeader.trim() : '';

      if (stationKey.length > 0) {
        const verified = this.authService.verifyAccessToken(stationKey);
        if (!verified || verified.role !== 'STATIONED_PHONE') {
          throw new UnauthorizedException({
            code: 'INVALID_CREDENTIALS',
            message: 'Invalid or expired station key.',
          });
        }
        req.user = verified;
      } else {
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
    }
    next();
  }
}
