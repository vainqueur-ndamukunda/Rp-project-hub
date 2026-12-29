import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { FinalizeUploadDto, InitiateUploadDto } from './dto/submissions.dto';
import { SubmissionsService } from './submissions.service';

@ApiTags('submissions')
@ApiBearerAuth()
@Controller()
export class SubmissionsController {
  constructor(private readonly submissions: SubmissionsService) {}

  @Post('chapters/:chapterId/submissions/initiate')
  @Roles('TRAINEE')
  initiateChapterSubmission(
    @CurrentUser() user: AuthUser,
    @Param('chapterId', new ParseUUIDPipe()) chapterId: string,
    @Body() dto: InitiateUploadDto,
  ) {
    return this.submissions.initiateChapterSubmission(user, chapterId, dto);
  }

  @Post('chapters/:chapterId/submissions')
  @Roles('TRAINEE')
  async finalizeChapterSubmission(
    @CurrentUser() user: AuthUser,
    @Param('chapterId', new ParseUUIDPipe()) chapterId: string,
    @Body() dto: FinalizeUploadDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.submissions.finalizeChapterSubmission(user, chapterId, dto.uploadId);
    response.status(result.queued ? HttpStatus.ACCEPTED : HttpStatus.CREATED);
    return result;
  }

  @Get('chapters/:chapterId/submission')
  getChapterSubmission(
    @CurrentUser() user: AuthUser,
    @Param('chapterId', new ParseUUIDPipe()) chapterId: string,
  ) {
    return this.submissions.getCurrentChapterSubmission(user, chapterId);
  }

  @Post('projects/:projectId/final-book/submissions/initiate')
  @Roles('TRAINEE')
  initiateFinalBookSubmission(
    @CurrentUser() user: AuthUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: InitiateUploadDto,
  ) {
    return this.submissions.initiateFinalBookSubmission(user, projectId, dto);
  }

  @Post('projects/:projectId/final-book/submissions')
  @Roles('TRAINEE')
  async finalizeFinalBookSubmission(
    @CurrentUser() user: AuthUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: FinalizeUploadDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.submissions.finalizeFinalBookSubmission(user, projectId, dto.uploadId);
    response.status(result.queued ? HttpStatus.ACCEPTED : HttpStatus.CREATED);
    return result;
  }

  @Get('projects/:projectId/final-book/submission')
  getFinalBookSubmission(
    @CurrentUser() user: AuthUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ) {
    return this.submissions.getFinalBookSubmission(user, projectId);
  }

  @Get('submissions/:submissionId')
  getSubmission(
    @CurrentUser() user: AuthUser,
    @Param('submissionId', new ParseUUIDPipe()) submissionId: string,
  ) {
    return this.submissions.getSubmissionById(user, submissionId);
  }

  @Get('conversion-jobs/:jobId')
  getConversionJob(
    @CurrentUser() user: AuthUser,
    @Param('jobId', new ParseUUIDPipe()) jobId: string,
  ) {
    return this.submissions.getConversionJob(user, jobId);
  }
}
