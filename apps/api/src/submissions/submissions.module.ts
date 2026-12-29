import { Module } from '@nestjs/common';
import { AuditModule } from '../common/audit/audit.module';
import { DatabaseModule } from '../database/database.module';
import { ProjectsModule } from '../projects/projects.module';
import { CleanupQueueModule } from '../storage-cleanup/cleanup-queue.module';
import { SupabaseModule } from '../supabase/supabase.module';
import {
  ConversionService,
  DOCUMENT_CONVERTER,
  SofficeDocumentConverter,
} from './conversion.service';
import { SubmissionsController } from './submissions.controller';
import { SubmissionsService } from './submissions.service';

@Module({
  imports: [DatabaseModule, SupabaseModule, AuditModule, ProjectsModule, CleanupQueueModule],
  controllers: [SubmissionsController],
  providers: [
    SubmissionsService,
    ConversionService,
    { provide: DOCUMENT_CONVERTER, useClass: SofficeDocumentConverter },
  ],
  exports: [SubmissionsService, ConversionService],
})
export class SubmissionsModule {}
