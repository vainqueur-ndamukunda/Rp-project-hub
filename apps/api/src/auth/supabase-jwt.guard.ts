import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { DatabaseService } from '../database/database.service';
import { SupabaseService } from '../supabase/supabase.service';
import { AuthIdentity, AuthUser, DepartmentMembership, UserRole } from './auth.types';
import { ALLOW_UNPROFILED_KEY } from './allow-unprofiled.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';

interface ProfileRow {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  is_active: boolean;
}

interface MembershipRow {
  department_id: string;
  role_in_department: string;
  is_active: boolean;
}

const VALID_ROLES: readonly UserRole[] = ['ADMIN', 'HOD', 'SUPERVISOR', 'TRAINEE'];

/**
 * Verifies a Supabase Auth access token (HS256 with SUPABASE_JWT_SECRET or RS256 via JWKS),
 * confirms the user is still valid with Supabase Auth, and loads the active profile from the DB.
 * The token is never trusted for role or department scope — those come only from public.profiles
 * and public.department_memberships.
 */
@Injectable()
export class SupabaseJwtGuard implements CanActivate {
  private readonly logger = new Logger(SupabaseJwtGuard.name);
  private readonly jwks: ReturnType<typeof createRemoteJWKSet> | null;
  private readonly jwtSecret: Uint8Array | null;

  constructor(
    private readonly config: ConfigService,
    private readonly db: DatabaseService,
    private readonly supabase: SupabaseService,
    private readonly reflector: Reflector,
  ) {
    const secret = this.config.get<string>('SUPABASE_JWT_SECRET');
    const supabaseUrl = this.config.get<string>('SUPABASE_URL');
    // Always derive JWKS from the same SUPABASE_URL used for Auth/Storage so local and
    // hosted deployments cannot accidentally mix signing keys from different projects.
    const jwksUrl = supabaseUrl
      ? `${supabaseUrl.replace(/\/$/, '')}/auth/v1/.well-known/jwks.json`
      : undefined;
    this.jwtSecret = secret ? new TextEncoder().encode(secret) : null;
    this.jwks = jwksUrl ? createRemoteJWKSet(new URL(jwksUrl)) : null;
    if (!this.jwtSecret && !this.jwks) {
      throw new ServiceUnavailableException('JWT verification secret or JWKS URL is not configured');
    }
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()])) {
      return true;
    }
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      user?: AuthUser;
      authIdentity?: AuthIdentity;
    }>();

    const authHeader = request.headers.authorization;
    const token = Array.isArray(authHeader) ? authHeader[0] : authHeader;
    if (!token || !/^Bearer\s+\S+$/i.test(token)) {
      throw new UnauthorizedException('Bearer access token required');
    }
    const accessToken = token.replace(/^Bearer\s+/i, '');

    let sub: string;
    try {
      const verified = await jwtVerify(accessToken, async (header) => {
        if (header.alg?.startsWith('RS') || header.alg?.startsWith('ES')) {
          if (!this.jwks) throw new Error('JWKS not configured');
          return this.jwks(header);
        }
        if (!this.jwtSecret) throw new Error('JWT secret not configured');
        return this.jwtSecret;
      });
      sub = verified.payload.sub ?? '';
      if (verified.payload.role !== 'authenticated' || !sub) {
        throw new Error('Unexpected token role or missing sub');
      }
    } catch (err) {
      this.logger.debug(`JWT verification failed: ${err instanceof Error ? err.message : String(err)}`);
      throw new UnauthorizedException('Invalid or expired access token');
    }

    let authUser;
    try {
      const { data, error } = await this.supabase.getClient().auth.getUser(accessToken);
      if (error || !data.user || data.user.id !== sub) {
        throw new UnauthorizedException('Access token is no longer valid');
      }
      authUser = data.user;
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new ServiceUnavailableException('Identity provider unavailable');
    }

    const identity: AuthIdentity = {
      id: authUser.id,
      email: authUser.email ?? '',
      emailConfirmed: Boolean(authUser.email_confirmed_at ?? authUser.confirmed_at),
    };
    request.authIdentity = identity;

    if (this.reflector.getAllAndOverride<boolean>(ALLOW_UNPROFILED_KEY, [context.getHandler(), context.getClass()])) {
      return true;
    }

    const profileResult = await this.db.query<ProfileRow>(
      `SELECT id, full_name, email, role, is_active
       FROM public.profiles WHERE id = $1`,
      [sub],
    );
    const profile = profileResult.rows[0];
    if (!profile || !profile.is_active || !VALID_ROLES.includes(profile.role)) {
      throw new UnauthorizedException('Active profile not found');
    }

    const [membershipsResult, linksResult] = await Promise.all([
      this.db.query<MembershipRow>(
        `SELECT department_id, role_in_department, is_active
         FROM public.department_memberships WHERE profile_id = $1 ORDER BY created_at`,
        [sub],
      ),
      this.db.query<{ trainee_id: string | null; supervisor_id: string | null }>(
        `SELECT
           (SELECT id FROM public.trainees WHERE claimed_profile_id = $1) AS trainee_id,
           (SELECT id FROM public.supervisors WHERE profile_id = $1) AS supervisor_id`,
        [sub],
      ),
    ]);

    const memberships: DepartmentMembership[] = membershipsResult.rows.map((r) => ({
      departmentId: r.department_id,
      roleInDepartment: r.role_in_department,
      isActive: r.is_active,
    }));

    request.user = {
      id: profile.id,
      email: identity.email || profile.email,
      emailConfirmed: identity.emailConfirmed,
      role: profile.role,
      fullName: profile.full_name,
      isActive: profile.is_active,
      departmentIds: memberships.filter((m) => m.isActive).map((m) => m.departmentId),
      memberships,
      traineeId: linksResult.rows[0]?.trainee_id ?? null,
      supervisorId: linksResult.rows[0]?.supervisor_id ?? null,
      accessToken,
    };
    return true;
  }
}
