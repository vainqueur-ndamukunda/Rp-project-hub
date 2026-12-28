import { describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { ExecutionContext, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SignJWT } from 'jose';
import { DatabaseService } from '../database/database.service';
import { SupabaseService } from '../supabase/supabase.service';
import { SupabaseJwtGuard } from './supabase-jwt.guard';
import { ALLOW_UNPROFILED_KEY } from './allow-unprofiled.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';
import type { AuthUser } from './auth.types';

const SECRET = 'unit-test-secret-with-at-least-32-characters-long';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const DEPT_ID = '20000000-0000-0000-0000-000000000001';
const secretKey = new TextEncoder().encode(SECRET);

async function signToken(role = 'authenticated', sub = USER_ID): Promise<string> {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(secretKey);
}

interface GuardHarness {
  guard: SupabaseJwtGuard;
  request: { headers: Record<string, string>; user?: AuthUser; authIdentity?: unknown };
  query: ReturnType<typeof vi.fn>;
  getUser: ReturnType<typeof vi.fn>;
  setRouteFlags(flags: { isPublic?: boolean; allowUnprofiled?: boolean }): void;
  context(): ExecutionContext;
}

function makeHarness(overrides?: {
  profile?: Record<string, unknown> | null;
  userLookupResult?: { data: { user: unknown }; error: unknown };
}): GuardHarness {
  const request: GuardHarness['request'] = { headers: {} };
  let flags = { isPublic: false, allowUnprofiled: false };

  const profile =
    overrides?.profile === undefined
      ? { id: USER_ID, full_name: 'HOD One', email: 'hod@example.test', role: 'HOD', is_active: true }
      : overrides.profile;

  const query = vi.fn(async (sql: string) => {
    if (sql.includes('FROM public.profiles')) {
      return { rows: profile ? [profile] : [], rowCount: profile ? 1 : 0 };
    }
    if (sql.includes('FROM public.department_memberships')) {
      return { rows: [{ department_id: DEPT_ID, role_in_department: 'HOD', is_active: true }], rowCount: 1 };
    }
    if (sql.includes('claimed_profile_id')) {
      return { rows: [{ trainee_id: null, supervisor_id: null }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const getUser = vi.fn(async () => {
    if (overrides?.userLookupResult) return overrides.userLookupResult;
    return {
      data: {
        user: {
          id: USER_ID,
          email: 'hod@example.test',
          email_confirmed_at: '2026-01-01T00:00:00.000Z',
        },
      },
      error: null,
    };
  });

  const reflector = {
    getAllAndOverride: vi.fn((key: string) => {
      if (key === IS_PUBLIC_KEY) return flags.isPublic;
      if (key === ALLOW_UNPROFILED_KEY) return flags.allowUnprofiled;
      return undefined;
    }),
  } as unknown as Reflector;

  const config = new ConfigService({
    SUPABASE_URL: 'http://127.0.0.1:54321',
    SUPABASE_JWT_SECRET: SECRET,
  });
  const db = { query } as unknown as DatabaseService;
  const supabase = { getClient: () => ({ auth: { getUser } }) } as unknown as SupabaseService;
  const guard = new SupabaseJwtGuard(config, db, supabase, reflector);

  return {
    guard,
    request,
    query,
    getUser,
    setRouteFlags(next) {
      flags = { isPublic: flags.isPublic, allowUnprofiled: flags.allowUnprofiled, ...next };
    },
    context() {
      const handler = () => undefined;
      return {
        getHandler: () => handler,
        getClass: () => class {},
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext;
    },
  };
}

describe('SupabaseJwtGuard', () => {
  it('skips verification entirely for @Public routes', async () => {
    const h = makeHarness();
    h.setRouteFlags({ isPublic: true });
    await expect(h.guard.canActivate(h.context())).resolves.toBe(true);
    expect(h.getUser).not.toHaveBeenCalled();
    expect(h.query).not.toHaveBeenCalled();
  });

  it('rejects missing or malformed Authorization headers with 401', async () => {
    const h = makeHarness();
    await expect(h.guard.canActivate(h.context())).rejects.toBeInstanceOf(UnauthorizedException);
    h.request.headers.authorization = 'Basic abc';
    await expect(h.guard.canActivate(h.context())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects an invalid or expired signature with 401 before calling Supabase Auth', async () => {
    const h = makeHarness();
    h.request.headers.authorization = 'Bearer invalid.token.value';
    await expect(h.guard.canActivate(h.context())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(h.getUser).not.toHaveBeenCalled();
  });

  it('rejects a token whose role claim is not authenticated', async () => {
    const h = makeHarness();
    h.request.headers.authorization = `Bearer ${await signToken('anon')}`;
    await expect(h.guard.canActivate(h.context())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('loads an active profile and department scope from the database, not the token', async () => {
    const h = makeHarness();
    h.request.headers.authorization = `Bearer ${await signToken()}`;
    await expect(h.guard.canActivate(h.context())).resolves.toBe(true);
    expect(h.request.user?.id).toBe(USER_ID);
    expect(h.request.user?.role).toBe('HOD');
    expect(h.request.user?.departmentIds).toEqual([DEPT_ID]);
    expect(h.request.user?.emailConfirmed).toBe(true);
    expect(h.request.user?.accessToken).toBeTruthy();
  });

  it('returns 401 when the token is valid but no active profile exists', async () => {
    const h = makeHarness({ profile: null });
    h.request.headers.authorization = `Bearer ${await signToken()}`;
    await expect(h.guard.canActivate(h.context())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('returns 401 when the profile is inactive', async () => {
    const h = makeHarness({
      profile: { id: USER_ID, full_name: 'Inactive', email: 'hod@example.test', role: 'HOD', is_active: false },
    });
    h.request.headers.authorization = `Bearer ${await signToken()}`;
    await expect(h.guard.canActivate(h.context())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('allows @AllowUnprofiled claim routes with a verified identity and no profile query', async () => {
    const h = makeHarness({ profile: null });
    h.setRouteFlags({ allowUnprofiled: true });
    h.request.headers.authorization = `Bearer ${await signToken()}`;
    await expect(h.guard.canActivate(h.context())).resolves.toBe(true);
    expect(h.query).not.toHaveBeenCalled();
    expect(h.request.user).toBeUndefined();
    expect(h.request.authIdentity).toEqual({
      id: USER_ID,
      email: 'hod@example.test',
      emailConfirmed: true,
    });
  });

  it('returns 401 when Supabase Auth rejects the access token', async () => {
    const h = makeHarness({
      userLookupResult: { data: { user: null }, error: { message: 'invalid JWT' } },
    });
    h.request.headers.authorization = `Bearer ${await signToken()}`;
    await expect(h.guard.canActivate(h.context())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('returns 503 when Supabase Auth is unreachable rather than treating the user as unauthenticated', async () => {
    const h = makeHarness();
    h.getUser.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    h.request.headers.authorization = `Bearer ${await signToken()}`;
    await expect(h.guard.canActivate(h.context())).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
