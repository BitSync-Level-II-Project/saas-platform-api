import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { MailService } from '../mail/mail.service.js';
import { AuthService } from './auth.service.js';
import {
  ActivateAccountDto,
  CreateMemberDto,
  ForgotPasswordDto,
  InviteManagerDto,
  LoginDto,
  RegisterOrganizationDto,
  ResendMemberActivationDto,
  ResetPasswordDto,
  TransferOwnershipDto,
  UpdateMemberStatusDto,
  UpdateMemberViewConfigDto,
  UpdateOrganizationDto,
  UpdateProfileDto,
  ViewConfigInputDto,
} from './dto/auth.dto.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly mailService: MailService,
  ) {}

  @Post('register-organization')
  registerOrganization(@Body() body: RegisterOrganizationDto) {
    return this.authService.registerOrganization(body);
  }

  @Post('login')
  login(@Body() body: LoginDto) {
    return this.authService.login(body);
  }

  @Get('me')
  getMe(@Headers('authorization') authorization?: string) {
    const session = this.authService.requireSession(authorization);
    return this.authService.getSessionBootstrap(session);
  }

  @Post('activate')
  activate(@Body() body: ActivateAccountDto) {
    return this.authService.activateAccount(body);
  }

  @Post('forgot-password')
  forgotPassword(@Body() body: ForgotPasswordDto) {
    return this.authService.requestPasswordReset(body);
  }

  @Post('reset-password')
  resetPassword(@Body() body: ResetPasswordDto) {
    return this.authService.resetPassword(body);
  }

  @Patch('profile')
  updateProfile(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: UpdateProfileDto,
  ) {
    const session = this.authService.requireSession(authorization);
    return this.authService.updateProfile(session, body);
  }

  @Patch('me/view-config')
  updateSelfViewConfig(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: ViewConfigInputDto,
  ) {
    const session = this.authService.requireSession(authorization);
    return this.authService.updateSelfViewConfig(session, body);
  }

  @Patch('organization')
  updateOrganization(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: UpdateOrganizationDto,
  ) {
    const session = this.authService.requireSession(authorization);
    return this.authService.updateOrganization(session, body);
  }

  @Get('members')
  listMembers(
    @Headers('authorization') authorization: string | undefined,
    @Query('role') role?: string,
  ) {
    const session = this.authService.requireSession(authorization);
    return this.authService.listMembers(session, role);
  }

  @Post('members')
  createMember(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: CreateMemberDto,
  ) {
    const session = this.authService.requireSession(authorization);
    return this.authService.createMember(session, body);
  }

  @Patch('members/:id/status')
  updateMemberStatus(
    @Headers('authorization') authorization: string | undefined,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateMemberStatusDto,
  ) {
    const session = this.authService.requireSession(authorization);
    return this.authService.updateMemberStatus(session, id, body);
  }

  @Patch('members/:id/view-config')
  updateMemberViewConfig(
    @Headers('authorization') authorization: string | undefined,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateMemberViewConfigDto,
  ) {
    const session = this.authService.requireSession(authorization);
    return this.authService.updateMemberViewConfig(session, id, body);
  }

  @Post('members/:id/resend-activation')
  resendMemberActivation(
    @Headers('authorization') authorization: string | undefined,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ResendMemberActivationDto,
  ) {
    const session = this.authService.requireSession(authorization);
    return this.authService.resendMemberActivation(session, id, body?.origin);
  }

  @Post('transfer-ownership')
  transferOwnership(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: TransferOwnershipDto,
  ) {
    const session = this.authService.requireSession(authorization);
    return this.authService.transferOwnership(session, body);
  }

  @Get('alerts')
  getAlerts(@Headers('authorization') authorization?: string) {
    const session = this.authService.requireSession(authorization);
    return this.authService.getAlerts(session);
  }

  @Patch('alerts/:id/resolve')
  resolveAlert(
    @Headers('authorization') authorization: string | undefined,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const session = this.authService.requireSession(authorization);
    return this.authService.resolveAlert(session, id);
  }

  // Legacy direct email dispatch routes preserved for compatibility
  @Post('invite-manager')
  async inviteManager(@Body() body: InviteManagerDto) {
    if (!body.email || !body.name || !body.workspaceCode) {
      throw new BadRequestException('name, email, and workspaceCode are required');
    }

    const activationUrl =
      body.activationUrl ||
      `http://localhost:5173/activate-account?ws=${encodeURIComponent(
        body.workspaceCode,
      )}&email=${encodeURIComponent(body.email)}`;

    const result = await this.mailService.sendActivationEmail({
      to: body.email,
      name: body.name,
      workspaceCode: body.workspaceCode,
      activationUrl,
    });

    return {
      success: result.success,
      message: result.message,
      email: body.email,
      workspaceCode: body.workspaceCode,
      activationUrl,
    };
  }

  @Post('resend-activation')
  async resendActivation(@Body() body: InviteManagerDto) {
    return this.inviteManager(body);
  }
}
