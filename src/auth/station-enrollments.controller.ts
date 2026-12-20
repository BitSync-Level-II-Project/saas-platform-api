import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

import { DevWorkerAuthService } from './dev-worker-auth.service.js';

export class StationEnrollmentDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  code!: string;
}

@Controller('station-enrollments')
export class StationEnrollmentsController {
  constructor(private readonly authService: DevWorkerAuthService) {}

  @Post()
  @HttpCode(200)
  enroll(@Body() dto: StationEnrollmentDto) {
    return this.authService.enrollStation(dto.code);
  }
}
