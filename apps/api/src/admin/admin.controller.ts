import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { AdminService } from './admin.service';
import { UpdateEmailDomainsDto, UpdatePolicySettingDto } from './dto/admin.dto';

@ApiTags('admin')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('settings')
  getSettings(@CurrentUser() user: AuthUser) {
    return this.admin.getSettings(user);
  }

  @Put('settings/institutional-email-domains')
  setInstitutionalEmailDomains(@CurrentUser() user: AuthUser, @Body() dto: UpdateEmailDomainsDto) {
    return this.admin.setInstitutionalEmailDomains(user, dto.domains);
  }

  @Put('settings/:key')
  updatePolicySetting(
    @CurrentUser() user: AuthUser,
    @Param('key') key: string,
    @Body() dto: UpdatePolicySettingDto,
  ) {
    return this.admin.updatePolicySetting(user, key, dto.value);
  }
}
