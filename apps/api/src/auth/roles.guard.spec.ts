import { describe, expect, it, vi } from 'vitest';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { AuthUser } from './auth.types';

function contextWith(user?: AuthUser): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  const reflector = { getAllAndOverride: vi.fn() } as unknown as Reflector;
  const guard = new RolesGuard(reflector);

  it('allows when no roles metadata is present', () => {
    vi.mocked(reflector.getAllAndOverride).mockReturnValue(undefined);
    expect(guard.canActivate(contextWith())).toBe(true);
  });

  it('allows matching role', () => {
    vi.mocked(reflector.getAllAndOverride).mockReturnValue(['HOD', 'ADMIN']);
    const user = { role: 'HOD' } as AuthUser;
    expect(guard.canActivate(contextWith(user))).toBe(true);
  });

  it('denies role not in allow-list', () => {
    vi.mocked(reflector.getAllAndOverride).mockReturnValue(['HOD', 'ADMIN']);
    const user = { role: 'TRAINEE' } as AuthUser;
    expect(() => guard.canActivate(contextWith(user))).toThrow(/Role not permitted/);
  });

  it('denies missing authenticated user', () => {
    vi.mocked(reflector.getAllAndOverride).mockReturnValue(['HOD']);
    expect(() => guard.canActivate(contextWith())).toThrow(/Authenticated profile required/);
  });
});
