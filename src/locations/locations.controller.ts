import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../auth/dev-worker-auth.service.js';
import { CreateLocationDto } from './dto/create-location.dto.js';
import { UpdateLocationDto } from './dto/update-location.dto.js';
import { LocationsService } from './locations.service.js';

type RequestWithUser = Request & { user?: AuthenticatedUser };

@Controller('sites/:siteId/locations')
export class LocationsController {
  constructor(private readonly locationsService: LocationsService) {}

  @Get()
  findAll(
    @Param('siteId', new ParseUUIDPipe({ version: '4' }))
    siteId: string,
    @Req() req?: RequestWithUser,
  ) {
    return req?.user
      ? this.locationsService.findAll(siteId, req.user)
      : this.locationsService.findAll(siteId);
  }

  @Get(':id')
  findOne(
    @Param('siteId', new ParseUUIDPipe({ version: '4' }))
    siteId: string,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Req() req?: RequestWithUser,
  ) {
    return req?.user
      ? this.locationsService.findOne(siteId, id, req.user)
      : this.locationsService.findOne(siteId, id);
  }

  @Post()
  create(
    @Param('siteId', new ParseUUIDPipe({ version: '4' }))
    siteId: string,
    @Body() dto: CreateLocationDto,
    @Req() req?: RequestWithUser,
  ) {
    return req?.user
      ? this.locationsService.create(siteId, dto, req.user)
      : this.locationsService.create(siteId, dto);
  }

  @Patch(':id')
  update(
    @Param('siteId', new ParseUUIDPipe({ version: '4' }))
    siteId: string,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Body() dto: UpdateLocationDto,
    @Req() req?: RequestWithUser,
  ) {
    return req?.user
      ? this.locationsService.update(siteId, id, dto, req.user)
      : this.locationsService.update(siteId, id, dto);
  }

  @Delete(':id')
  remove(
    @Param('siteId', new ParseUUIDPipe({ version: '4' }))
    siteId: string,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Req() req?: RequestWithUser,
  ) {
    return req?.user
      ? this.locationsService.remove(siteId, id, req.user)
      : this.locationsService.remove(siteId, id);
  }
}
