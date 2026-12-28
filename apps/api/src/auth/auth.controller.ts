import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from './current-user.decorator';
import { AuthUser } from './auth.types';

@ApiTags('auth')
@ApiBearerAuth()
@Controller('auth')
export class AuthController {
  @Get('me')
  async me(@CurrentUser() user: AuthUser): Promise<Omit<AuthUser, 'accessToken'>> {
    const { accessToken: _accessToken, ...safeUser } = user;
    return safeUser;
  }
}
