import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';

import { TasksService } from '../tasks/tasks.service.js';
import { SubmissionsService } from './submissions.service.js';

type StationRequest = Request & {
  user?: { userId: string; organizationId: string; role: string };
};

type UploadedPhotoFile = {
  buffer?: Buffer;
  mimetype?: string;
};

export class StationCaptureDto {
  @IsUUID()
  captureId!: string;

  @IsUUID()
  taskId!: string;

  @IsUUID()
  versionId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  label!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  capturedAt!: string;
}

@Controller('station-session')
export class StationSessionController {
  constructor(
    private readonly tasks: TasksService,
    private readonly submissions: SubmissionsService,
    private readonly config: ConfigService,
  ) {}

  private assertStation(request: StationRequest) {
    const user = request.user;
    if (!user?.userId || !user.organizationId) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Pair this station before accessing station sessions.',
      });
    }
    if (user.role !== 'STATIONED_PHONE') {
      throw new ForbiddenException({
        code: 'STATIONED_ROLE_REQUIRED',
        message: 'A paired stationed phone is required.',
      });
    }
    return { organizationId: user.organizationId, userId: user.userId };
  }

  @Get('me')
  me(@Req() request: StationRequest) {
    const station = this.assertStation(request);
    const stationName =
      this.config.get<string>('DEV_STATIONED_NAME')?.trim() || 'Receiving 01';
    return this.tasks.findStationSessionState(
      {
        organizationId: station.organizationId,
        assigneeId: station.userId,
      },
      stationName,
    );
  }

  @Post('captures')
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: 2 * 1024 * 1024 },
    }),
  )
  async uploadCapture(
    @Req() request: StationRequest,
    @Body() dto: StationCaptureDto,
    @UploadedFile() file: UploadedPhotoFile | undefined,
    @Res() response: Response,
  ) {
    const station = this.assertStation(request);
    if (!file?.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Captured photo is required.');
    }

    const result = await this.submissions.recordStationCapture(station, dto, {
      buffer: file.buffer,
      mimetype: file.mimetype,
    });
    response.status(result.created ? 201 : 200).json(result.receipt);
  }
}
