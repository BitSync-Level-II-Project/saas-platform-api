import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../auth/dev-worker-auth.service.js';
import { CreateSiteDto } from './dto/create-site.dto.js';
import { ListSitesDto } from './dto/list-sites.dto.js';
import { UpdateSiteDto } from './dto/update-site.dto.js';
import { SitesService } from './sites.service.js';

type RequestWithUser = Request & { user?: AuthenticatedUser };

@Controller('sites')
export class SitesController {
  constructor(private readonly sitesService: SitesService) {}

  // 1. Register a new site: POST /api/v1/sites
  @Post()
  create(@Body() dto: CreateSiteDto, @Req() req?: RequestWithUser) {
    return this.sitesService.create(dto, req?.user);
  }

  // 2. Search & list sites: GET /api/v1/sites
  @Get()
  findAll(@Query() query: ListSitesDto, @Req() req?: RequestWithUser) {
    return this.sitesService.findAll(query, req?.user);
  }

  // 3. Get site details by ID: GET /api/v1/sites/:id
  @Get(':id')
  findOne(
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Req() req?: RequestWithUser,
  ) {
    return this.sitesService.findOne(id, req?.user);
  }

  // 4. Update site details or toggle status: PATCH /api/v1/sites/:id
  @Patch(':id')
  update(
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Body() dto: UpdateSiteDto,
    @Req() req?: RequestWithUser,
  ) {
    return this.sitesService.update(id, dto, req?.user);
  }

  // 5. Delete a site: DELETE /api/v1/sites/:id
  @Delete(':id')
  remove(
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Req() req?: RequestWithUser,
  ) {
    return this.sitesService.remove(id, req?.user);
  }
}
