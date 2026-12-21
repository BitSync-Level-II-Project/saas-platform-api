import {
  ParseUUIDPipe,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { AlertsService } from './alerts.service.js';
import { TenantContextService } from './tenant-context.service.js';
import { ActOnAlertDto, ListAlertsDto } from './dto/alert.dto.js';

@Controller('alerts')
export class AlertsController {
  constructor(
    private readonly alertsService: AlertsService,
    private readonly tenantContextService: TenantContextService,
  ) {}

  @Get()
  async findAll(@Req() req: Request, @Query() query: ListAlertsDto) {
    const context = await this.tenantContextService.getContext(req);
    return this.alertsService.findAll(context, query);
  }

  @Get(':id')
  async findOne(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    const context = await this.tenantContextService.getContext(req);
    return this.alertsService.findOne(context, id);
  }

  @Post(':id/acknowledge')
  async acknowledge(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ActOnAlertDto,
  ) {
    const context = await this.tenantContextService.getContext(req);
    return this.alertsService.actOnAlert(context, id, 'acknowledge', dto?.note);
  }

  @Post(':id/escalate')
  async escalate(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ActOnAlertDto,
  ) {
    const context = await this.tenantContextService.getContext(req);
    return this.alertsService.actOnAlert(context, id, 'escalate', dto?.note);
  }

  @Post(':id/resolve')
  async resolve(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ActOnAlertDto,
  ) {
    const context = await this.tenantContextService.getContext(req);
    return this.alertsService.actOnAlert(context, id, 'resolve', dto?.note);
  }
}
