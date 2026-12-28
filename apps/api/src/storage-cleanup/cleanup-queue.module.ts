import { Module } from '@nestjs/common';
import { CleanupQueueService } from './cleanup-queue.service';

@Module({
  providers: [CleanupQueueService],
  exports: [CleanupQueueService],
})
export class CleanupQueueModule {}
