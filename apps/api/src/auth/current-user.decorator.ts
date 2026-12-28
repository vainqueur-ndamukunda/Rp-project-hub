import { createParamDecorator, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { AuthIdentity, AuthUser } from './auth.types';

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const request = ctx.switchToHttp().getRequest<{ user?: AuthUser }>();
    if (!request.user) {
      throw new UnauthorizedException('Authenticated profile required');
    }
    return request.user;
  },
);

export const CurrentIdentity = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthIdentity => {
    const request = ctx.switchToHttp().getRequest<{ authIdentity?: AuthIdentity }>();
    if (!request.authIdentity) {
      throw new UnauthorizedException('Authentication required');
    }
    return request.authIdentity;
  },
);
