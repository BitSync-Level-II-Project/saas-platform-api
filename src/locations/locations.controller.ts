import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { CreateLocationDto } from './dto/create-location.dto.js';
import { UpdateLocationDto } from './dto/update-location.dto.js';
import { LocationsService } from './locations.service.js';

@Controller('sites/:siteId/locations')
export class LocationsController {
  constructor(private readonly locationsService: LocationsService) {}

  // 1. List all locations in a site: GET /api/v1/sites/:siteId/locations
  @Get()
  findAll(
    @Param('siteId', new ParseUUIDPipe({ version: '4' }))
    siteId: string,
  ) {
    return this.locationsService.findAll(siteId);
  }

  // 2. Get a single location: GET /api/v1/sites/:siteId/locations/:id
  @Get(':id')
  findOne(
    @Param('siteId', new ParseUUIDPipe({ version: '4' }))
    siteId: string,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
  ) {
    return this.locationsService.findOne(siteId, id);
  }

  // 3. Create a location in a site: POST /api/v1/sites/:siteId/locations
  @Post()
  create(
    @Param('siteId', new ParseUUIDPipe({ version: '4' }))
    siteId: string,
    @Body() dto: CreateLocationDto,
  ) {
    return this.locationsService.create(siteId, dto);
  }

  // 4. Update a location: PATCH /api/v1/sites/:siteId/locations/:id
  @Patch(':id')
  update(
    @Param('siteId', new ParseUUIDPipe({ version: '4' }))
    siteId: string,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Body() dto: UpdateLocationDto,
  ) {
    return this.locationsService.update(siteId, id, dto);
  }

  // 5. Delete a location: DELETE /api/v1/sites/:siteId/locations/:id
  @Delete(':id')
  remove(
    @Param('siteId', new ParseUUIDPipe({ version: '4' }))
    siteId: string,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
  ) {
    return this.locationsService.remove(siteId, id);
  }
}
