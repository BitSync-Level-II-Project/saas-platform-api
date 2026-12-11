import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { CreateSubmissionDto } from './dto/create-submission.dto.js';
import { CreateSubmissionReviewDto } from './dto/create-submission-review.dto.js';
import { SubmissionsService } from './submissions.service.js';

type AuthenticatedRequest = Request & {
  user?: { userId: string; organizationId: string; role: string };
};

@Controller('submissions')
export class SubmissionsController {
  constructor(private readonly submissions: SubmissionsService) {}

  private resolveManagerContext(request: AuthenticatedRequest) {
    const user = request.user;
    if (user?.userId && user?.organizationId) {
      if (user.role !== 'MANAGER' && user.role !== 'SUPERVISOR') {
        throw new ForbiddenException({
          code: 'MANAGER_OR_SUPERVISOR_REQUIRED',
          message: 'Manager or supervisor access is required.',
        });
      }
      return this.submissions.resolveReadContext(user);
    }

    return this.submissions.resolveReadContext();
  }

  @Get()
  findAll(@Req() request: AuthenticatedRequest) {
    const context = this.resolveManagerContext(request);
    return this.submissions.findAll(context);
  }

  @Get(':id')
  findOne(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    const context = this.resolveManagerContext(request);
    return this.submissions.findOne(context, id);
  }

  @Post(':id/reviews')
  review(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: CreateSubmissionReviewDto,
  ) {
    const context = this.resolveManagerContext(request);
    return this.submissions.reviewSubmission(context, id, dto);
  }

  @Post()
  async submit(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateSubmissionDto,
    @Res() response: Response,
  ) {
    const user = request.user;
    if (!user?.userId || !user.organizationId) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Sign in to submit this task.',
      });
    }
    if (user.role !== 'WORKER') {
      throw new ForbiddenException({
        code: 'WORKER_ROLE_REQUIRED',
        message: 'A worker account is required.',
      });
    }

    const result = await this.submissions.submit(user, dto);
    response.status(result.created ? 201 : 200).json(result.receipt);
  }
}
