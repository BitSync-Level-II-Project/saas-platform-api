import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { UserRole, UserStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MailService } from '../mail/mail.service.js';
import {
  generateRandomToken,
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  type SessionTokenPayload,
} from './auth.crypto.js';
import {
  getDefaultViewConfig,
  normalizeViewConfig,
  type UserViewConfig,
} from './view-config.js';
import type {
  ActivateAccountDto,
  CreateMemberDto,
  ForgotPasswordDto,
  LoginDto,
  RegisterOrganizationDto,
  ResetPasswordDto,
  TransferOwnershipDto,
  UpdateMemberStatusDto,
  UpdateMemberViewConfigDto,
  UpdateOrganizationDto,
  UpdateProfileDto,
  ViewConfigInputDto,
} from './dto/auth.dto.js';

function computeInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'ST';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatRoleLabel(role: UserRole): string {
  switch (role) {
    case 'COMPANY_ADMIN':
      return 'Company Admin';
    case 'MANAGER':
      return 'Manager';
    case 'SUPERVISOR':
      return 'Supervisor';
    case 'WORKER':
      return 'Worker';
  }
}

function mapStatusToUi(status: UserStatus): 'Active' | 'Pending' | 'Deactivated' {
  switch (status) {
    case 'ACTIVE':
      return 'Active';
    case 'PENDING':
      return 'Pending';
    case 'DEACTIVATED':
      return 'Deactivated';
  }
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
  ) {}

  private serializeUser(
    user: {
      id: string;
      organizationId: string;
      name: string;
      email: string;
      role: UserRole;
      status: UserStatus;
      scope: string;
      avatarInitials: string;
      viewConfig: unknown;
      lastLoginAt: Date | null;
      createdAt: Date;
    },
    workspaceCode: string,
  ) {
    return {
      id: user.id,
      organizationId: user.organizationId,
      name: user.name,
      email: user.email,
      role: user.role,
      status: mapStatusToUi(user.status),
      scope: user.scope,
      avatarInitials: user.avatarInitials,
      workspaceCode,
      viewConfig: normalizeViewConfig(user.role, user.viewConfig),
      lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
      createdAt: user.createdAt.toISOString(),
    };
  }

  private serializeOrg(org: {
    id: string;
    name: string;
    workspaceCode: string;
    contactEmail: string;
    phoneNumber: string;
    createdAt: Date;
  }) {
    return {
      id: org.id,
      name: org.name,
      workspaceCode: org.workspaceCode,
      contactEmail: org.contactEmail,
      phoneNumber: org.phoneNumber,
      createdAt: org.createdAt.toISOString(),
    };
  }

  private serializeLog(log: {
    id: string;
    memberName: string;
    memberRole: string;
    activity: string;
    createdAt: Date;
  }) {
    return {
      id: log.id,
      memberName: log.memberName,
      memberRole: log.memberRole,
      activity: log.activity,
      when: log.createdAt.toISOString(),
    };
  }

  private serializeAlert(alert: {
    id: string;
    title: string;
    description: string;
    severity: 'HIGH' | 'MEDIUM' | 'LOW';
    status: 'OPEN' | 'RESOLVED';
    createdAt: Date;
    resolvedAt: Date | null;
  }) {
    return {
      id: alert.id,
      title: alert.title,
      description: alert.description,
      severity: alert.severity.toLowerCase() as 'high' | 'medium' | 'low',
      status: alert.status === 'OPEN' ? ('Open' as const) : ('Resolved' as const),
      timestamp: alert.createdAt.toISOString(),
      resolvedAt: alert.resolvedAt ? alert.resolvedAt.toISOString() : null,
    };
  }

  requireSession(authorizationHeader?: string): SessionTokenPayload {
    if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing or invalid Authorization header.');
    }
    const token = authorizationHeader.slice('Bearer '.length).trim();
    const payload = verifySessionToken(token);
    if (!payload) {
      throw new UnauthorizedException('Session expired or invalid. Please sign in again.');
    }
    return payload;
  }

  private async generateUniqueWorkspaceCode(orgName: string): Promise<string> {
    const prefix =
      orgName
        .replace(/[^a-zA-Z]/g, '')
        .slice(0, 4)
        .toUpperCase() || 'SYNC';

    for (let attempt = 0; attempt < 10; attempt++) {
      const suffix = generateRandomToken(3).slice(0, 4).toUpperCase();
      const candidate = `${prefix}-${suffix}`;
      const exists = await this.prisma.organization.findUnique({
        where: { workspaceCode: candidate },
        select: { id: true },
      });
      if (!exists) return candidate;
    }

    return `${prefix}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
  }

  private getFrontendOrigin(requestedOrigin?: string): string {
    const cleanRequested = requestedOrigin?.trim().replace(/\/+$/, '') || '';
    const isRequestedLocal =
      !cleanRequested ||
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(cleanRequested);

    if (!isRequestedLocal) {
      return cleanRequested;
    }

    const publicUrl = process.env.PUBLIC_APP_URL?.trim().replace(/\/+$/, '');
    if (publicUrl) {
      return publicUrl;
    }

    return (
      cleanRequested ||
      process.env.FRONTEND_ORIGIN?.split(',')[0]?.trim().replace(/\/+$/, '') ||
      'http://localhost:5173'
    );
  }

  async registerOrganization(dto: RegisterOrganizationDto) {
    const orgName = dto.name.trim();
    const adminName = dto.adminName.trim();
    const email = dto.email.trim().toLowerCase();
    const phoneNumber = (dto.phone ?? '').trim();

    if (!orgName || !adminName || !email || !dto.password) {
      throw new BadRequestException('Organization name, admin name, email, and password are required.');
    }

    const workspaceCode = await this.generateUniqueWorkspaceCode(orgName);
    const passwordHash = hashPassword(dto.password);
    const defaultAdminView = getDefaultViewConfig('COMPANY_ADMIN');

    const { organization, adminUser } = await this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: orgName,
          workspaceCode,
          contactEmail: email,
          phoneNumber,
        },
      });

      const user = await tx.user.create({
        data: {
          organizationId: org.id,
          name: adminName,
          email,
          passwordHash,
          role: 'COMPANY_ADMIN',
          status: 'ACTIVE',
          scope: 'Organization-wide',
          avatarInitials: computeInitials(adminName),
          viewConfig: defaultAdminView as unknown as Prisma.InputJsonValue,
          lastLoginAt: new Date(),
        },
      });

      await tx.accountActivityLog.create({
        data: {
          organizationId: org.id,
          userId: user.id,
          memberName: adminName,
          memberRole: 'Company Admin',
          activity: `Organization workspace ${workspaceCode} provisioned`,
        },
      });

      await tx.accountAlert.create({
        data: {
          organizationId: org.id,
          title: 'Organization workspace initialized',
          description: `Workspace ${workspaceCode} was created with ${adminName} as primary Company Admin.`,
          severity: 'LOW',
          status: 'RESOLVED',
          resolvedAt: new Date(),
        },
      });

      return { organization: org, adminUser: user };
    });

    const token = signSessionToken({
      sub: adminUser.id,
      orgId: organization.id,
      role: adminUser.role,
    });

    return {
      workspaceCode: organization.workspaceCode,
      token,
      organization: this.serializeOrg(organization),
      user: this.serializeUser(adminUser, organization.workspaceCode),
    };
  }

  async login(dto: LoginDto) {
    const cleanWorkspace = (dto.workspaceCode ?? '').trim().toUpperCase();
    if (!cleanWorkspace) {
      throw new BadRequestException('Workspace code is required.');
    }
    const cleanEmail = dto.email.trim().toLowerCase();
    const cleanPassword = dto.password;

    const organization = await this.prisma.organization.findFirst({
      where: {
        workspaceCode: {
          equals: cleanWorkspace,
          mode: 'insensitive',
        },
      },
    });

    if (!organization) {
      throw new UnauthorizedException(
        'Organization workspace not found. Please check your workspace code.',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: {
        organizationId_email: {
          organizationId: organization.id,
          email: cleanEmail,
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException(
        `No account found with ${cleanEmail} in workspace ${organization.workspaceCode}.`,
      );
    }

    if (!verifyPassword(cleanPassword, user.passwordHash)) {
      throw new UnauthorizedException('Invalid password. Please try again.');
    }

    if (user.status === 'DEACTIVATED') {
      throw new ForbiddenException(
        'This account has been deactivated. Please contact your company administrator.',
      );
    }

    if (user.status === 'PENDING') {
      throw new ForbiddenException(
        'Account activation is pending. Please open the activation link sent to your email.',
      );
    }

    const updatedUser = await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    await this.prisma.accountActivityLog.create({
      data: {
        organizationId: organization.id,
        userId: user.id,
        memberName: user.name,
        memberRole: formatRoleLabel(user.role),
        activity: 'Signed in',
      },
    });

    const normalizedConfig = normalizeViewConfig(updatedUser.role, updatedUser.viewConfig);
    const token = signSessionToken({
      sub: updatedUser.id,
      orgId: organization.id,
      role: updatedUser.role,
      ...(normalizedConfig.ownerManagerId
        ? { ownerManagerId: normalizedConfig.ownerManagerId }
        : {}),
    });

    return {
      token,
      user: this.serializeUser(updatedUser, organization.workspaceCode),
      organization: this.serializeOrg(organization),
    };
  }

  async getSessionBootstrap(session: SessionTokenPayload) {
    const user = await this.prisma.user.findUnique({
      where: { id: session.sub },
      include: { organization: true },
    });

    if (!user || user.organizationId !== session.orgId) {
      throw new UnauthorizedException('User session is no longer valid.');
    }

    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException('Account is not active.');
    }

    const [members, logs, alerts] = await Promise.all([
      this.prisma.user.findMany({
        where: { organizationId: user.organizationId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.accountActivityLog.findMany({
        where: { organizationId: user.organizationId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.prisma.accountAlert.findMany({
        where: { organizationId: user.organizationId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);

    const ws = user.organization.workspaceCode;
    const serializedMembers = members.map((m) => this.serializeUser(m, ws));
    const primaryAdmin =
      serializedMembers.find((m) => m.role === 'COMPANY_ADMIN' && m.status === 'Active') ||
      serializedMembers.find((m) => m.role === 'COMPANY_ADMIN') ||
      null;

    // Company Admins see full organization scope; Managers/Supervisors/Workers only see their own scoped data
    if (user.role === 'COMPANY_ADMIN') {
      return {
        user: this.serializeUser(user, ws),
        organization: this.serializeOrg(user.organization),
        primaryAdmin,
        members: serializedMembers,
        managers: serializedMembers.filter((m) => m.role === 'MANAGER'),
        supervisors: serializedMembers.filter((m) => m.role === 'SUPERVISOR'),
        activityLogs: logs.map((l) => this.serializeLog(l)),
        alerts: alerts.map((a) => this.serializeAlert(a)),
      };
    }

    const ownedSupervisors = serializedMembers.filter(
      (m) =>
        m.role === 'SUPERVISOR' &&
        m.viewConfig.ownerManagerId === user.id,
    );
    const ownedMembers = serializedMembers.filter(
      (m) => m.id === user.id || m.viewConfig.ownerManagerId === user.id,
    );
    const ownedNames = new Set([user.name, ...ownedSupervisors.map((s) => s.name)]);
    const ownedEmails = [user.email.toLowerCase(), ...ownedSupervisors.map((s) => s.email.toLowerCase())];

    const scopedLogs = logs.filter(
      (l) => l.userId === user.id || ownedNames.has(l.memberName),
    );
    const scopedAlerts = alerts.filter((a) => {
      const desc = a.description.toLowerCase();
      return ownedEmails.some((em) => desc.includes(em));
    });

    return {
      user: this.serializeUser(user, ws),
      organization: this.serializeOrg(user.organization),
      primaryAdmin,
      members: ownedMembers,
      managers: user.role === 'MANAGER' ? [this.serializeUser(user, ws)] : [],
      supervisors: ownedSupervisors,
      activityLogs: scopedLogs.map((l) => this.serializeLog(l)),
      alerts: scopedAlerts.map((a) => this.serializeAlert(a)),
    };
  }

  async updateOrganization(session: SessionTokenPayload, dto: UpdateOrganizationDto) {
    if (session.role !== 'COMPANY_ADMIN') {
      throw new ForbiddenException('Only a Company Admin can update organization details.');
    }

    const actor = await this.prisma.user.findUnique({ where: { id: session.sub } });
    if (!actor) throw new UnauthorizedException();

    const updated = await this.prisma.organization.update({
      where: { id: session.orgId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.contactEmail !== undefined ? { contactEmail: dto.contactEmail.trim().toLowerCase() } : {}),
        ...(dto.phoneNumber !== undefined ? { phoneNumber: dto.phoneNumber.trim() } : {}),
      },
    });

    await this.prisma.accountActivityLog.create({
      data: {
        organizationId: session.orgId,
        userId: actor.id,
        memberName: actor.name,
        memberRole: formatRoleLabel(actor.role),
        activity: 'Organization details updated',
      },
    });

    return this.serializeOrg(updated);
  }

  async updateProfile(session: SessionTokenPayload, dto: UpdateProfileDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: session.sub },
      include: { organization: true },
    });
    if (!user) throw new UnauthorizedException();

    const cleanName = dto.name.trim();
    const cleanEmail = dto.email.trim().toLowerCase();

    if (cleanEmail !== user.email) {
      const conflict = await this.prisma.user.findUnique({
        where: {
          organizationId_email: {
            organizationId: user.organizationId,
            email: cleanEmail,
          },
        },
      });
      if (conflict && conflict.id !== user.id) {
        throw new ConflictException(`Another user in this workspace already uses ${cleanEmail}.`);
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const nextUser = await tx.user.update({
        where: { id: user.id },
        data: {
          name: cleanName,
          email: cleanEmail,
          avatarInitials: computeInitials(cleanName),
          ...(dto.password?.trim() ? { passwordHash: hashPassword(dto.password.trim()) } : {}),
        },
      });

      if (user.role === 'COMPANY_ADMIN') {
        await tx.organization.update({
          where: { id: user.organizationId },
          data: { contactEmail: cleanEmail },
        });
      }

      await tx.accountActivityLog.create({
        data: {
          organizationId: user.organizationId,
          userId: user.id,
          memberName: cleanName,
          memberRole: formatRoleLabel(user.role),
          activity: 'Profile & credentials updated',
        },
      });

      return nextUser;
    });

    return this.serializeUser(updated, user.organization.workspaceCode);
  }

  async listMembers(session: SessionTokenPayload, roleFilter?: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: session.orgId },
    });
    if (!org) throw new NotFoundException('Organization not found.');

    const validRoles: UserRole[] = ['COMPANY_ADMIN', 'MANAGER', 'SUPERVISOR', 'WORKER'];
    const role = roleFilter && validRoles.includes(roleFilter.toUpperCase() as UserRole)
      ? (roleFilter.toUpperCase() as UserRole)
      : undefined;

    const members = await this.prisma.user.findMany({
      where: {
        organizationId: session.orgId,
        ...(role ? { role } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    const serialized = members.map((m) => this.serializeUser(m, org.workspaceCode));
    if (session.role === 'COMPANY_ADMIN') {
      return serialized;
    }
    return serialized.filter(
      (m) => m.id === session.sub || m.viewConfig.ownerManagerId === session.sub,
    );
  }

  async createMember(session: SessionTokenPayload, dto: CreateMemberDto) {
    const targetRole: UserRole = dto.role ?? 'MANAGER';

    if (targetRole === 'MANAGER' && session.role !== 'COMPANY_ADMIN') {
      throw new ForbiddenException('Only a Company Admin can register Managers.');
    }
    if (
      (targetRole === 'SUPERVISOR' || targetRole === 'WORKER') &&
      session.role !== 'COMPANY_ADMIN' &&
      session.role !== 'MANAGER'
    ) {
      throw new ForbiddenException('Only Admins or Managers can register field team members.');
    }

    const [actor, org] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: session.sub } }),
      this.prisma.organization.findUnique({ where: { id: session.orgId } }),
    ]);
    if (!actor || !org) throw new UnauthorizedException();

    const cleanName = dto.name.trim();
    const cleanEmail = dto.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({
      where: {
        organizationId_email: {
          organizationId: org.id,
          email: cleanEmail,
        },
      },
    });
    if (existing) {
      throw new ConflictException(`An account with ${cleanEmail} already exists in this workspace.`);
    }

    const activationToken = generateRandomToken(24);
    const activationTokenExpiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7);
    const viewConfig = normalizeViewConfig(targetRole, {
      ...dto.viewConfig,
      ...(actor.role === 'MANAGER' ? { ownerManagerId: actor.id } : {}),
    });
    const scope = dto.scope?.trim() || (targetRole === 'SUPERVISOR' ? 'Warehouse-scoped' : 'Organization-wide');

    const createdUser = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          organizationId: org.id,
          name: cleanName,
          email: cleanEmail,
          // Random unguessable hash until user sets their password during activation
          passwordHash: hashPassword(generateRandomToken(16)),
          role: targetRole,
          status: 'PENDING',
          scope,
          avatarInitials: computeInitials(cleanName),
          viewConfig: viewConfig as unknown as Prisma.InputJsonValue,
          activationToken,
          activationTokenExpiresAt,
        },
      });

      await tx.accountActivityLog.create({
        data: {
          organizationId: org.id,
          userId: actor.id,
          memberName: cleanName,
          memberRole: formatRoleLabel(targetRole),
          activity: `Account registered by ${actor.name} · Activation pending`,
        },
      });

      await tx.accountAlert.create({
        data: {
          organizationId: org.id,
          title: `${formatRoleLabel(targetRole)} activation pending`,
          description: `${cleanName} (${cleanEmail}) was registered and needs to complete account activation.`,
          severity: 'MEDIUM',
          status: 'OPEN',
        },
      });

      return user;
    });

    const origin = this.getFrontendOrigin(dto.origin);
    const activationUrl = `${origin}/activate-account?ws=${encodeURIComponent(
      org.workspaceCode,
    )}&email=${encodeURIComponent(cleanEmail)}&token=${encodeURIComponent(activationToken)}`;

    const emailResult = await this.mailService.sendActivationEmail({
      to: cleanEmail,
      name: cleanName,
      workspaceCode: org.workspaceCode,
      activationUrl,
      roleLabel: formatRoleLabel(targetRole),
    });

    return {
      user: this.serializeUser(createdUser, org.workspaceCode),
      workspaceCode: org.workspaceCode,
      activationUrl,
      emailSent: emailResult.success,
      emailMessage: emailResult.message,
    };
  }

  async resendMemberActivation(session: SessionTokenPayload, memberId: string, requestedOrigin?: string) {
    if (session.role !== 'COMPANY_ADMIN' && session.role !== 'MANAGER') {
      throw new ForbiddenException('Insufficient permissions to resend activation links.');
    }

    const member = await this.prisma.user.findFirst({
      where: { id: memberId, organizationId: session.orgId },
      include: { organization: true },
    });
    if (!member) throw new NotFoundException('Member not found in your organization.');

    const activationToken = generateRandomToken(24);
    const activationTokenExpiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7);

    await this.prisma.user.update({
      where: { id: member.id },
      data: { activationToken, activationTokenExpiresAt },
    });

    await this.prisma.accountActivityLog.create({
      data: {
        organizationId: session.orgId,
        userId: session.sub,
        memberName: member.name,
        memberRole: formatRoleLabel(member.role),
        activity: 'Activation email resent',
      },
    });

    const origin = this.getFrontendOrigin(requestedOrigin);
    const activationUrl = `${origin}/activate-account?ws=${encodeURIComponent(
      member.organization.workspaceCode,
    )}&email=${encodeURIComponent(member.email)}&token=${encodeURIComponent(activationToken)}`;

    const emailResult = await this.mailService.sendActivationEmail({
      to: member.email,
      name: member.name,
      workspaceCode: member.organization.workspaceCode,
      activationUrl,
      roleLabel: formatRoleLabel(member.role),
    });

    return {
      email: member.email,
      name: member.name,
      workspaceCode: member.organization.workspaceCode,
      activationUrl,
      emailSent: emailResult.success,
      emailMessage: emailResult.message,
    };
  }

  async updateMemberStatus(
    session: SessionTokenPayload,
    memberId: string,
    dto: UpdateMemberStatusDto,
  ) {
    const member = await this.prisma.user.findFirst({
      where: { id: memberId, organizationId: session.orgId },
      include: { organization: true },
    });
    if (!member) throw new NotFoundException('Member not found.');

    if (member.role === 'COMPANY_ADMIN') {
      throw new ForbiddenException('Cannot change status of the primary Company Admin directly.');
    }
    if (member.role === 'MANAGER' && session.role !== 'COMPANY_ADMIN') {
      throw new ForbiddenException('Only a Company Admin can manage Manager accounts.');
    }
    if (session.role !== 'COMPANY_ADMIN' && session.role !== 'MANAGER') {
      throw new ForbiddenException('Insufficient permissions.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.user.update({
        where: { id: member.id },
        data: {
          status: dto.status,
          ...(dto.status === 'ACTIVE'
            ? { activationToken: null, activationTokenExpiresAt: null }
            : {}),
        },
      });

      if (dto.status === 'ACTIVE') {
        await tx.accountAlert.updateMany({
          where: {
            organizationId: session.orgId,
            status: 'OPEN',
            description: { contains: member.email },
          },
          data: { status: 'RESOLVED', resolvedAt: new Date() },
        });
      }

      await tx.accountActivityLog.create({
        data: {
          organizationId: session.orgId,
          userId: session.sub,
          memberName: member.name,
          memberRole: formatRoleLabel(member.role),
          activity:
            dto.status === 'ACTIVE'
              ? 'Account activated'
              : dto.status === 'DEACTIVATED'
                ? 'Account deactivated'
                : 'Account set to pending',
        },
      });

      return next;
    });

    return this.serializeUser(updated, member.organization.workspaceCode);
  }

  async updateMemberViewConfig(
    session: SessionTokenPayload,
    memberId: string,
    dto: UpdateMemberViewConfigDto,
  ) {
    const member = await this.prisma.user.findFirst({
      where: { id: memberId, organizationId: session.orgId },
      include: { organization: true },
    });
    if (!member) throw new NotFoundException('Member not found.');

    const isSelf = member.id === session.sub;
    if (!isSelf) {
      if (member.role === 'COMPANY_ADMIN') {
        throw new ForbiddenException('Cannot modify another Company Admin view configuration.');
      }
      if (member.role === 'MANAGER' && session.role !== 'COMPANY_ADMIN') {
        throw new ForbiddenException('Only Company Admin can customize a Manager view.');
      }
      if (session.role !== 'COMPANY_ADMIN' && session.role !== 'MANAGER') {
        throw new ForbiddenException('Insufficient permissions to customize member views.');
      }
    }

    const nextRole: UserRole =
      !isSelf && session.role === 'COMPANY_ADMIN' && dto.role ? dto.role : member.role;
    const mergedRaw = {
      ...normalizeViewConfig(nextRole, member.viewConfig),
      ...dto.viewConfig,
    };
    const normalized: UserViewConfig = normalizeViewConfig(nextRole, mergedRaw);

    const actor = await this.prisma.user.findUnique({ where: { id: session.sub } });

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.user.update({
        where: { id: member.id },
        data: {
          role: nextRole,
          ...(dto.scope !== undefined ? { scope: dto.scope.trim() || member.scope } : {}),
          viewConfig: normalized as unknown as Prisma.InputJsonValue,
        },
      });

      await tx.accountActivityLog.create({
        data: {
          organizationId: session.orgId,
          userId: session.sub,
          memberName: member.name,
          memberRole: formatRoleLabel(nextRole),
          activity: `Custom workspace view updated by ${actor?.name ?? 'Admin'} (${normalized.allowedModules.length} modules enabled)`,
        },
      });

      return next;
    });

    return this.serializeUser(updated, member.organization.workspaceCode);
  }

  async updateSelfViewConfig(session: SessionTokenPayload, dto: ViewConfigInputDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: session.sub },
      include: { organization: true },
    });
    if (!user) throw new UnauthorizedException();

    const current = normalizeViewConfig(user.role, user.viewConfig);
    // Users can personalize layout preferences & landing tab within their authorized modules,
    // while Admins can also adjust their own allowedModules.
    const allowedModules =
      user.role === 'COMPANY_ADMIN' && dto.allowedModules
        ? dto.allowedModules
        : current.allowedModules;

    const normalized = normalizeViewConfig(user.role, {
      ...current,
      ...dto,
      allowedModules,
      warehouseAccess: current.warehouseAccess,
    });

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        viewConfig: normalized as unknown as Prisma.InputJsonValue,
      },
    });

    return this.serializeUser(updated, user.organization.workspaceCode);
  }

  async activateAccount(dto: ActivateAccountDto) {
    const cleanWorkspace = dto.workspaceCode.trim().toUpperCase();
    const cleanEmail = dto.email.trim().toLowerCase();

    const org = await this.prisma.organization.findFirst({
      where: {
        workspaceCode: { equals: cleanWorkspace, mode: 'insensitive' },
      },
    });
    if (!org) {
      throw new NotFoundException(`Organization workspace ${cleanWorkspace} not found.`);
    }

    const user = await this.prisma.user.findUnique({
      where: {
        organizationId_email: {
          organizationId: org.id,
          email: cleanEmail,
        },
      },
    });

    if (!user) {
      throw new NotFoundException(
        `No invited account found for ${cleanEmail} in workspace ${org.workspaceCode}.`,
      );
    }

    if (user.status === 'DEACTIVATED') {
      throw new ForbiddenException('This account has been deactivated by an administrator.');
    }

    if (dto.token && user.activationToken && dto.token !== user.activationToken) {
      throw new BadRequestException('Invalid activation token. Please request a fresh activation link.');
    }

    if (user.activationTokenExpiresAt && user.activationTokenExpiresAt < new Date()) {
      throw new BadRequestException('This activation link has expired. Please ask your admin to resend it.');
    }

    const passwordHash = hashPassword(dto.password);

    const activatedUser = await this.prisma.$transaction(async (tx) => {
      if (user.role === 'COMPANY_ADMIN') {
        await tx.user.updateMany({
          where: {
            organizationId: org.id,
            role: 'COMPANY_ADMIN',
            id: { not: user.id },
          },
          data: {
            role: 'MANAGER',
            scope: 'Organization-wide',
            viewConfig: getDefaultViewConfig('MANAGER') as unknown as Prisma.InputJsonValue,
          },
        });

        await tx.organization.update({
          where: { id: org.id },
          data: { contactEmail: cleanEmail },
        });
      }

      const nextUser = await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          status: 'ACTIVE',
          activationToken: null,
          activationTokenExpiresAt: null,
          lastLoginAt: new Date(),
        },
      });

      await tx.accountAlert.updateMany({
        where: {
          organizationId: org.id,
          status: 'OPEN',
          description: { contains: cleanEmail },
        },
        data: { status: 'RESOLVED', resolvedAt: new Date() },
      });

      await tx.accountActivityLog.create({
        data: {
          organizationId: org.id,
          userId: user.id,
          memberName: user.name,
          memberRole: formatRoleLabel(user.role),
          activity: 'Account activated via invitation link',
        },
      });

      return nextUser;
    });

    const activatedConfig = normalizeViewConfig(activatedUser.role, activatedUser.viewConfig);
    const token = signSessionToken({
      sub: activatedUser.id,
      orgId: org.id,
      role: activatedUser.role,
      ...(activatedConfig.ownerManagerId
        ? { ownerManagerId: activatedConfig.ownerManagerId }
        : {}),
    });

    return {
      token,
      user: this.serializeUser(activatedUser, org.workspaceCode),
      organization: this.serializeOrg(org),
    };
  }

  async transferOwnership(session: SessionTokenPayload, dto: TransferOwnershipDto) {
    if (session.role !== 'COMPANY_ADMIN') {
      throw new ForbiddenException('Only the current Company Admin can transfer ownership.');
    }

    const [currentAdmin, org] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: session.sub } }),
      this.prisma.organization.findUnique({ where: { id: session.orgId } }),
    ]);
    if (!currentAdmin || !org) throw new UnauthorizedException();

    if (dto.type === 'existing') {
      if (!dto.userId) {
        throw new BadRequestException('Please select an active Manager to transfer ownership to.');
      }

      const target = await this.prisma.user.findFirst({
        where: { id: dto.userId, organizationId: org.id },
      });
      if (!target) {
        throw new NotFoundException('Selected manager not found in this organization.');
      }
      if (target.role === 'COMPANY_ADMIN') {
        throw new BadRequestException('Selected user is already the Company Admin.');
      }
      if (target.status !== 'ACTIVE') {
        throw new BadRequestException('Ownership can only be transferred to an Active user.');
      }

      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: target.id },
          data: {
            role: 'COMPANY_ADMIN',
            status: 'ACTIVE',
            viewConfig: getDefaultViewConfig('COMPANY_ADMIN') as unknown as Prisma.InputJsonValue,
          },
        });

        await tx.user.update({
          where: { id: currentAdmin.id },
          data: {
            role: 'MANAGER',
            scope: 'Organization-wide',
            viewConfig: getDefaultViewConfig('MANAGER') as unknown as Prisma.InputJsonValue,
          },
        });

        await tx.organization.update({
          where: { id: org.id },
          data: { contactEmail: target.email },
        });

        await tx.accountActivityLog.create({
          data: {
            organizationId: org.id,
            userId: currentAdmin.id,
            memberName: currentAdmin.name,
            memberRole: 'Company Admin',
            activity: `Ownership transferred to ${target.name} (${target.email})`,
          },
        });
      });

      // Re-issue token for the demoted former admin (now MANAGER)
      const nextToken = signSessionToken({
        sub: currentAdmin.id,
        orgId: org.id,
        role: 'MANAGER',
      });

      return {
        success: true,
        newAdminName: target.name,
        newAdminEmail: target.email,
        demotedToken: nextToken,
      };
    }

    // type === 'new'
    const cleanName = dto.name?.trim() || '';
    const cleanEmail = dto.email?.trim().toLowerCase() || '';
    if (!cleanName || !cleanEmail) {
      throw new BadRequestException('Name and work email are required for the new Company Admin.');
    }

    const existing = await this.prisma.user.findUnique({
      where: {
        organizationId_email: {
          organizationId: org.id,
          email: cleanEmail,
        },
      },
    });
    if (existing) {
      throw new ConflictException(
        `An account with ${cleanEmail} already exists in this workspace. Choose "Existing Manager" instead.`,
      );
    }

    const activationToken = generateRandomToken(24);
    const activationTokenExpiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          organizationId: org.id,
          name: cleanName,
          email: cleanEmail,
          passwordHash: hashPassword(generateRandomToken(16)),
          role: 'COMPANY_ADMIN',
          status: 'PENDING',
          scope: 'Organization-wide',
          avatarInitials: computeInitials(cleanName),
          viewConfig: getDefaultViewConfig('COMPANY_ADMIN') as unknown as Prisma.InputJsonValue,
          activationToken,
          activationTokenExpiresAt,
        },
      });

      await tx.accountActivityLog.create({
        data: {
          organizationId: org.id,
          userId: currentAdmin.id,
          memberName: currentAdmin.name,
          memberRole: 'Company Admin',
          activity: `Ownership transfer initiated for ${cleanName} (${cleanEmail})`,
        },
      });
    });

    const origin = this.getFrontendOrigin(dto.origin);
    const activationUrl = `${origin}/activate-account?ws=${encodeURIComponent(
      org.workspaceCode,
    )}&email=${encodeURIComponent(cleanEmail)}&token=${encodeURIComponent(activationToken)}`;

    await this.mailService.sendActivationEmail({
      to: cleanEmail,
      name: cleanName,
      workspaceCode: org.workspaceCode,
      activationUrl,
      roleLabel: 'Company Admin',
    });

    return {
      success: true,
      newAdminName: cleanName,
      newAdminEmail: cleanEmail,
      activationUrl,
    };
  }

  async requestPasswordReset(dto: ForgotPasswordDto) {
    const cleanWorkspace = dto.workspaceCode.trim().toUpperCase();
    const cleanEmail = dto.email.trim().toLowerCase();

    const org = await this.prisma.organization.findFirst({
      where: { workspaceCode: { equals: cleanWorkspace, mode: 'insensitive' } },
    });
    if (!org) {
      throw new NotFoundException(`Workspace ${cleanWorkspace} not found.`);
    }

    const user = await this.prisma.user.findUnique({
      where: {
        organizationId_email: {
          organizationId: org.id,
          email: cleanEmail,
        },
      },
    });
    if (!user) {
      throw new NotFoundException(`No account found with ${cleanEmail} in workspace ${org.workspaceCode}.`);
    }

    const resetToken = generateRandomToken(24);
    const resetTokenExpiresAt = new Date(Date.now() + 1000 * 60 * 60); // 1 hour

    await this.prisma.user.update({
      where: { id: user.id },
      data: { resetToken, resetTokenExpiresAt },
    });

    const origin = this.getFrontendOrigin(dto.origin);
    const resetUrl = `${origin}/reset-password?ws=${encodeURIComponent(
      org.workspaceCode,
    )}&email=${encodeURIComponent(cleanEmail)}&token=${encodeURIComponent(resetToken)}`;

    const mailRes = await this.mailService.sendPasswordResetEmail({
      to: cleanEmail,
      name: user.name,
      workspaceCode: org.workspaceCode,
      resetUrl,
    });

    await this.prisma.accountActivityLog.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        memberName: user.name,
        memberRole: formatRoleLabel(user.role),
        activity: 'Password reset requested',
      },
    });

    return {
      success: true,
      emailSent: mailRes.success,
      resetUrl,
    };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const cleanWorkspace = dto.workspaceCode.trim().toUpperCase();
    const cleanEmail = dto.email.trim().toLowerCase();

    const org = await this.prisma.organization.findFirst({
      where: { workspaceCode: { equals: cleanWorkspace, mode: 'insensitive' } },
    });
    if (!org) throw new NotFoundException('Workspace not found.');

    const user = await this.prisma.user.findUnique({
      where: {
        organizationId_email: {
          organizationId: org.id,
          email: cleanEmail,
        },
      },
    });
    if (!user || !user.resetToken || user.resetToken !== dto.token) {
      throw new BadRequestException('Invalid password reset token.');
    }
    if (!user.resetTokenExpiresAt || user.resetTokenExpiresAt < new Date()) {
      throw new BadRequestException('Password reset token has expired. Please request a new one.');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: hashPassword(dto.password),
        resetToken: null,
        resetTokenExpiresAt: null,
        status: user.status === 'PENDING' ? 'ACTIVE' : user.status,
      },
    });

    await this.prisma.accountActivityLog.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        memberName: user.name,
        memberRole: formatRoleLabel(user.role),
        activity: 'Password reset completed',
      },
    });

    return { success: true };
  }

  async getAlerts(session: SessionTokenPayload) {
    const alerts = await this.prisma.accountAlert.findMany({
      where: { organizationId: session.orgId },
      orderBy: { createdAt: 'desc' },
    });
    return alerts.map((a) => this.serializeAlert(a));
  }

  async resolveAlert(session: SessionTokenPayload, alertId: string) {
    const existing = await this.prisma.accountAlert.findFirst({
      where: { id: alertId, organizationId: session.orgId },
    });
    if (!existing) throw new NotFoundException('Alert not found.');

    const updated = await this.prisma.accountAlert.update({
      where: { id: existing.id },
      data: { status: 'RESOLVED', resolvedAt: new Date() },
    });

    return this.serializeAlert(updated);
  }
}
