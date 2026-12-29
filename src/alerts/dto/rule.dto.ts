import {
  IsUUID,
  ValidateIf,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import type { Notify, Operator, Severity } from '../types.js';

export class CreateRuleDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsUUID()
  @IsOptional()
  siteId?: string;

  @IsUUID()
  @IsOptional()
  locationId?: string;

  @IsUUID()
  @IsOptional()
  templateId?: string;

  @IsString()
  @IsNotEmpty()
  fieldKey!: string;

  @IsIn(['GT', 'GTE', 'LT', 'LTE', 'EQ', 'NEQ', 'BETWEEN'])
  operator!: Operator;

  @IsNumber()
  @IsOptional()
  thresholdValue?: number;

  @IsNumber()
  @IsOptional()
  thresholdMax?: number;

  @IsIn(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
  severity!: Severity;

  @IsIn(['SUPERVISOR', 'SUPERVISOR_MANAGER'])
  @ValidateIf((_, value) => value !== undefined)
  notify?: Notify;

  @IsBoolean()
  @ValidateIf((_, value) => value !== undefined)
  enabled?: boolean;

  @IsInt()
  @Min(0)
  @ValidateIf((_, value) => value !== undefined)
  cooldownMinutes?: number;
}

export class UpdateRuleDto {
  @IsString()
  @ValidateIf((_, value) => value !== undefined)
  name?: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsUUID()
  @IsOptional()
  siteId?: string;

  @IsUUID()
  @IsOptional()
  locationId?: string;

  @IsUUID()
  @IsOptional()
  templateId?: string;

  @IsString()
  @ValidateIf((_, value) => value !== undefined)
  fieldKey?: string;

  @IsIn(['GT', 'GTE', 'LT', 'LTE', 'EQ', 'NEQ', 'BETWEEN'])
  @ValidateIf((_, value) => value !== undefined)
  operator?: Operator;

  @IsNumber()
  @IsOptional()
  thresholdValue?: number;

  @IsNumber()
  @IsOptional()
  thresholdMax?: number;

  @IsIn(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
  @ValidateIf((_, value) => value !== undefined)
  severity?: Severity;

  @IsIn(['SUPERVISOR', 'SUPERVISOR_MANAGER'])
  @ValidateIf((_, value) => value !== undefined)
  notify?: Notify;

  @IsBoolean()
  @ValidateIf((_, value) => value !== undefined)
  enabled?: boolean;

  @IsInt()
  @Min(0)
  @ValidateIf((_, value) => value !== undefined)
  cooldownMinutes?: number;
}

export class SetRuleEnabledDto {
  @IsBoolean()
  enabled!: boolean;
}

export class DeleteRuleDto {
  @IsString()
  @IsOptional()
  reason?: string;
}

export class ListRulesDto {
  @IsOptional()
  @IsIn(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
  severity?: Severity;
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  pageSize?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  limit?: number;

  @IsString()
  @IsOptional()
  search?: string;

  @IsUUID()
  @IsOptional()
  siteId?: string;

  @IsUUID()
  @IsOptional()
  templateId?: string;

  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return undefined;
  })
  @IsBoolean()
  @IsOptional()
  enabled?: boolean;
}
