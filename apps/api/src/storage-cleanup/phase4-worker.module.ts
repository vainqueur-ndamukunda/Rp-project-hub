import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { SubmissionsModule } from '../submissions/submissions.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { CleanupQueueModule } from './cleanup-queue.module';
import { Phase4WorkerService } from './phase4-worker.service';

@Module({
  imports: [DatabaseModule, SupabaseModule, CleanupQueueModule, SubmissionsModule],
  providers: [Phase4WorkerService],
  exports: [Phase4WorkerService],
})
export class Phase4WorkerModule {}
