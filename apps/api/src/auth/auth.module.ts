import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DatabaseModule } from '../database/database.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { AuthController } from './auth.controller';
import { ClaimController } from './claim.controller';
import { ClaimService } from './claim.service';
import { RolesGuard } from './roles.guard';
import { SupabaseJwtGuard } from './supabase-jwt.guard';

@Module({
  imports: [DatabaseModule, SupabaseModule],
  controllers: [AuthController, ClaimController],
  providers: [
    SupabaseJwtGuard,
    RolesGuard,
    ClaimService,
    // Order matters: authenticate first, then enforce role metadata.
    { provide: APP_GUARD, useClass: SupabaseJwtGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [SupabaseJwtGuard, RolesGuard],
})
export class AuthModule {}
