import { Module } from '@nestjs/common';
import { AuditModule } from '../common/audit/audit.module';
import { DatabaseModule } from '../database/database.module';
import { ChapterTemplatesController } from './chapter-templates.controller';
import { ChapterTemplatesService } from './chapter-templates.service';

@Module({
  imports: [DatabaseModule, AuditModule],
  controllers: [ChapterTemplatesController],
  providers: [ChapterTemplatesService],
  exports: [ChapterTemplatesService],
})
export class ChapterTemplatesModule {}
