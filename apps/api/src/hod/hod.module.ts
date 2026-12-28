import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../common/audit/audit.module';
import { DatabaseModule } from '../database/database.module';
import { SettingsModule } from '../settings/settings.module';
import { AcademicAdminService } from './academic-admin.service';
import { HodController } from './hod.controller';

@Module({
  imports: [DatabaseModule, AuthModule, AuditModule, SettingsModule],
  controllers: [HodController],
  providers: [AcademicAdminService],
})
export class HodModule {}
