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
} from '@nestjs/common';
import { CreateSiteDto } from './dto/create-site.dto.js';
import { ListSitesDto } from './dto/list-sites.dto.js';
import { UpdateSiteDto } from './dto/update-site.dto.js';
import { SitesService } from './sites.service.js';

@Controller('sites')
export class SitesController {
  constructor(private readonly sitesService: SitesService) {}

  // 1. Register a new site: POST /api/v1/sites
  @Post()
  create(@Body() dto: CreateSiteDto) {
    return this.sitesService.create(dto);
  }

  // 2. Search & list sites: GET /api/v1/sites
  @Get()
  findAll(@Query() query: ListSitesDto) {
    return this.sitesService.findAll(query);
  }

  // 3. Get site details by ID: GET /api/v1/sites/:id
  @Get(':id')
  findOne(
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
  ) {
    return this.sitesService.findOne(id);
  }

  // 4. Update site details or toggle status: PATCH /api/v1/sites/:id
  @Patch(':id')
  update(
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Body() dto: UpdateSiteDto,
  ) {
    return this.sitesService.update(id, dto);
  }

  // 5. Delete a site: DELETE /api/v1/sites/:id
  @Delete(':id')
  remove(
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
  ) {
    return this.sitesService.remove(id);
  }
}
