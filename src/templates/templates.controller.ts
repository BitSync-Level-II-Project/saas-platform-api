import {
  Body,
  Controller,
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
import { CreateTemplateDto } from './dto/create-template.dto.js';
import { ListTemplatesDto } from './dto/list-templates.dto.js';
import { TemplatesService } from './templates.service.js';
import { UpdateTemplateDto } from './dto/update-template.dto.js';
import { PublishTemplateDto } from './dto/publish-template.dto.js';

type RequestWithUser = Request & { user?: AuthenticatedUser };

@Controller('templates')
export class TemplatesController {
  constructor(private readonly templatesService: TemplatesService) {}

  @Post(':id/publish')
  publish(
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Body() dto: PublishTemplateDto,
    @Req() req?: RequestWithUser,
  ) {
    return this.templatesService.publish(id, dto, req?.user);
  }

  @Get(':id/published')
  findPublished(
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Req() req?: RequestWithUser,
  ) {
    return this.templatesService.findPublished(id, req?.user);
  }

  @Post()
  createDraft(@Body() dto: CreateTemplateDto, @Req() req?: RequestWithUser) {
    return this.templatesService.createDraft(dto, req?.user);
  }

  @Get()
  findAll(@Query() query: ListTemplatesDto, @Req() req?: RequestWithUser) {
    return this.templatesService.findAll(query, req?.user);
  }

  @Get(':id')
  findOne(
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Req() req?: RequestWithUser,
  ) {
    return this.templatesService.findOne(id, req?.user);
  }

  @Patch(':id')
  updateDraft(
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Body() dto: UpdateTemplateDto,
    @Req() req?: RequestWithUser,
  ) {
    return this.templatesService.updateDraft(id, dto, req?.user);
  }
}
