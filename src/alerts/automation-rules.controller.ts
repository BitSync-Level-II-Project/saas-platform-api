import {
  ParseUUIDPipe,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { AutomationRulesService } from './automation-rules.service.js';
import { TenantContextService } from './tenant-context.service.js';
import {
  CreateRuleDto,
  DeleteRuleDto,
  ListRulesDto,
  SetRuleEnabledDto,
  UpdateRuleDto,
} from './dto/rule.dto.js';

@Controller('automation-rules')
export class AutomationRulesController {
  constructor(
    private readonly rulesService: AutomationRulesService,
    private readonly tenantContextService: TenantContextService,
  ) {}

  @Post()
  async create(@Req() req: Request, @Body() dto: CreateRuleDto) {
    const context = await this.tenantContextService.getContext(req, true);
    return this.rulesService.create(context, dto);
  }

  @Get()
  async findAll(@Req() req: Request, @Query() query: ListRulesDto) {
    const context = await this.tenantContextService.getContext(req);
    return this.rulesService.findAll(context, query);
  }

  @Get(':id')
  async findOne(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    const context = await this.tenantContextService.getContext(req);
    return this.rulesService.findOne(context, id);
  }

  @Patch(':id')
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRuleDto,
  ) {
    const context = await this.tenantContextService.getContext(req, true);
    return this.rulesService.update(context, id, dto);
  }

  @Patch(':id/enabled')
  async setEnabled(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetRuleEnabledDto,
  ) {
    const context = await this.tenantContextService.getContext(req, true);
    return this.rulesService.setEnabled(context, id, dto.enabled);
  }

  @Delete(':id')
  async remove(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeleteRuleDto,
  ) {
    const context = await this.tenantContextService.getContext(req, true);
    return this.rulesService.remove(context, id, dto?.reason);
  }
}
