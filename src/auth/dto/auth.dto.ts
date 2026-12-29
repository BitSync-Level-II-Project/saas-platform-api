import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class ViewConfigInputDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedModules?: string[];

  @IsOptional()
  @IsString()
  defaultLanding?: string;

  @IsOptional()
  @IsIn(['comfortable', 'compact'])
  density?: 'comfortable' | 'compact';

  @IsOptional()
  @IsBoolean()
  showKpiCards?: boolean;

  @IsOptional()
  @IsBoolean()
  showAlertBanner?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  warehouseAccess?: string[];

  @IsOptional()
  @IsString()
  customWelcomeNote?: string;
}

export class RegisterOrganizationDto {
  @IsString()
  @MinLength(2)
  name: string;

  @IsString()
  @MinLength(2)
  adminName: string;

  @IsEmail()
  email: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsString()
  @MinLength(6)
  password: string;
}

export class LoginDto {
  @IsOptional()
  @IsString()
  workspaceCode?: string;

  @IsEmail()
  email: string;

  @IsString()
  password: string;
}

export class ActivateAccountDto {
  @IsString()
  workspaceCode: string;

  @IsEmail()
  email: string;

  @IsString()
  @MinLength(6)
  password: string;

  @IsOptional()
  @IsString()
  token?: string;
}

export class ForgotPasswordDto {
  @IsString()
  workspaceCode: string;

  @IsEmail()
  email: string;

  @IsOptional()
  @IsString()
  origin?: string;
}

export class ResetPasswordDto {
  @IsString()
  workspaceCode: string;

  @IsEmail()
  email: string;

  @IsString()
  token: string;

  @IsString()
  @MinLength(6)
  password: string;
}

export class UpdateProfileDto {
  @IsString()
  @MinLength(2)
  name: string;

  @IsEmail()
  email: string;

  @IsOptional()
  @IsString()
  password?: string;
}

export class UpdateOrganizationDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsEmail()
  contactEmail?: string;

  @IsOptional()
  @IsString()
  phoneNumber?: string;
}

export class CreateMemberDto {
  @IsString()
  @MinLength(2)
  name: string;

  @IsEmail()
  email: string;

  @IsOptional()
  @IsIn(['MANAGER', 'SUPERVISOR', 'WORKER'])
  role?: 'MANAGER' | 'SUPERVISOR' | 'WORKER';

  @IsOptional()
  @IsString()
  scope?: string;

  @IsOptional()
  @IsString()
  origin?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => ViewConfigInputDto)
  viewConfig?: ViewConfigInputDto;
}

export class UpdateMemberStatusDto {
  @IsIn(['ACTIVE', 'DEACTIVATED', 'PENDING'])
  status: 'ACTIVE' | 'DEACTIVATED' | 'PENDING';
}

export class UpdateMemberViewConfigDto {
  @IsOptional()
  @IsString()
  scope?: string;

  @IsOptional()
  @IsIn(['MANAGER', 'SUPERVISOR', 'WORKER'])
  role?: 'MANAGER' | 'SUPERVISOR' | 'WORKER';

  @ValidateNested()
  @Type(() => ViewConfigInputDto)
  viewConfig: ViewConfigInputDto;
}

export class TransferOwnershipDto {
  @IsIn(['existing', 'new'])
  type: 'existing' | 'new';

  @IsOptional()
  @IsString()
  userId?: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  origin?: string;
}

export class InviteManagerDto {
  @IsString()
  name: string;

  @IsEmail()
  email: string;

  @IsString()
  workspaceCode: string;

  @IsOptional()
  @IsString()
  activationUrl?: string;
}

export class ResendMemberActivationDto {
  @IsOptional()
  @IsString()
  origin?: string;
}
