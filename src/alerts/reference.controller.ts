import { Controller, Get, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ReferenceService } from './reference.service.js';
import { TenantContextService } from './tenant-context.service.js';

@Controller('reference')
export class ReferenceController {
  constructor(
    private readonly referenceService: ReferenceService,
    private readonly tenantContextService: TenantContextService,
  ) {}

  @Get()
  async getReference(@Req() req: Request) {
    const context = await this.tenantContextService.getContext(req);
    return this.referenceService.getReference(context);
  }
}
