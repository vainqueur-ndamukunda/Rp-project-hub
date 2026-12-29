import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { validateEnvironment } from './common/config/env.validation';
import { DatabaseModule } from './database/database.module';
import { SupabaseModule } from './supabase/supabase.module';
import { CleanupQueueModule } from './storage-cleanup/cleanup-queue.module';
import { Phase4WorkerModule } from './storage-cleanup/phase4-worker.module';
import { AuthModule } from './auth/auth.module';
import { AdminModule } from './admin/admin.module';
import { HodModule } from './hod/hod.module';
import { SettingsModule } from './settings/settings.module';
import { AuditModule } from './common/audit/audit.module';
import { ProjectsModule } from './projects/projects.module';
import { ChapterTemplatesModule } from './chapter-templates/chapter-templates.module';
import { SubmissionsModule } from './submissions/submissions.module';
import { HealthController } from './health/health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Resolve relative to this module (works from both src/ and dist/ and any cwd).
      // apps/api/.env takes precedence over root .env (which may target hosted Supabase).
      envFilePath: [join(__dirname, '../.env'), join(__dirname, '../../../.env')],
      validate: validateEnvironment,
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => [
        {
          ttl: Number(config.get<string>('THROTTLE_TTL_MS') ?? 60000),
          limit: Number(config.get<string>('THROTTLE_LIMIT') ?? 100),
        },
      ],
    }),
    ScheduleModule.forRoot(),
    DatabaseModule,
    SupabaseModule,
    CleanupQueueModule,
    SettingsModule,
    AuditModule,
    AuthModule,
    AdminModule,
    HodModule,
    ProjectsModule,
    ChapterTemplatesModule,
    SubmissionsModule,
    Phase4WorkerModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
