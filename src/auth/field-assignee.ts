import {
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';

export type FieldAssigneeRole = 'WORKER' | 'STATIONED_PHONE';

export type FieldAssigneeActor = {
  organizationId: string;
  userId: string;
  assigneeType: FieldAssigneeRole;
};

type ActorRequest = Request & {
  user?: { userId: string; organizationId: string; role: string };
};

export function assertFieldAssignee(
  request: ActorRequest,
  authRequiredMessage: string,
): FieldAssigneeActor {
  const user = request.user;
  if (!user?.userId || !user.organizationId) {
    throw new UnauthorizedException({
      code: 'AUTH_REQUIRED',
      message: authRequiredMessage,
    });
  }
  if (user.role !== 'WORKER' && user.role !== 'STATIONED_PHONE') {
    throw new ForbiddenException({
      code: 'WORKER_ROLE_REQUIRED',
      message: 'A worker account or paired stationed phone is required.',
    });
  }
  return {
    organizationId: user.organizationId,
    userId: user.userId,
    assigneeType: user.role,
  };
}
