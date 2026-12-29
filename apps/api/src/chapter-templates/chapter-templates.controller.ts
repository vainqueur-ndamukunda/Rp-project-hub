import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { ChapterTemplatesService } from './chapter-templates.service';
import {
  CreateChapterTemplateDto,
  ListChapterTemplatesQueryDto,
  UpdateChapterTemplateDto,
} from './dto/chapter-templates.dto';

@ApiTags('chapter-templates')
@ApiBearerAuth()
@Roles('HOD', 'ADMIN')
@Controller('chapter-templates')
export class ChapterTemplatesController {
  constructor(private readonly templates: ChapterTemplatesService) {}

  @Get()
  listTemplates(@CurrentUser() user: AuthUser, @Query() query: ListChapterTemplatesQueryDto) {
    return this.templates.listTemplates(user, query);
  }

  @Post()
  createTemplate(@CurrentUser() user: AuthUser, @Body() dto: CreateChapterTemplateDto) {
    return this.templates.createTemplate(user, dto);
  }

  @Patch(':templateId')
  updateTemplate(
    @CurrentUser() user: AuthUser,
    @Param('templateId') templateId: string,
    @Body() dto: UpdateChapterTemplateDto,
  ) {
    return this.templates.updateTemplate(user, templateId, dto);
  }
}
