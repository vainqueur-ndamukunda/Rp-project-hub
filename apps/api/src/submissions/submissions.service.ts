import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { AuthUser } from '../auth/auth.types';
import { AuditService } from '../common/audit/audit.service';
import { DatabaseService } from '../database/database.service';
import { SettingsService } from '../settings/settings.service';
import {
  MAX_MAX_UPLOAD_BYTES,
  SupportedUploadExtension,
  SubmissionPolicy,
} from '../settings/submission-policy';
import { CleanupQueueService } from '../storage-cleanup/cleanup-queue.service';
import { SupabaseService } from '../supabase/supabase.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { ConversionFailedError, ConversionService, ConversionUnavailableError } from './conversion.service';
import {
  extractExtension,
  FileValidationError,
  MIME_BY_EXTENSION,
  sha256Hex,
  validateFileContent,
  validateUploadInit,
} from './file-validation.util';
import {
  chapterSubmissionBlockReason,
  finalBookBlockReason,
  isProjectLockedAfterApproval,
} from './submission-state.util';
import { InitiateUploadDto } from './dto/submissions.dto';

interface Queryable {
  query<T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<QueryResult<T>>;
}

interface StagingRow extends QueryResultRow {
  id: string;
  project_id: string;
  chapter_id: string | null;
  kind: 'CHAPTER' | 'FINAL_BOOK';
  uploaded_by: string;
  staging_path: string;
  file_name: string;
  mime_type: string;
  file_size: string | number;
  status: 'PENDING' | 'FINALIZED' | 'EXPIRED' | 'FAILED';
  expires_at: Date;
}

interface SubmissionRow extends QueryResultRow {
  id: string;
  project_id: string;
  chapter_id: string | null;
  kind: 'CHAPTER' | 'FINAL_BOOK';
  submitted_by: string;
  original_path: string;
  review_pdf_path: string;
  file_name: string;
  mime_type: string;
  file_size: string | number;
  checksum_sha256: string;
  conversion_status: 'NOT_REQUIRED' | 'PROCESSING' | 'READY' | 'FAILED';
  revision_count: number;
  submitted_at: Date;
}

interface ConversionJobRow extends QueryResultRow {
  id: string;
  project_id: string;
  chapter_id: string | null;
  kind: 'CHAPTER' | 'FINAL_BOOK';
  submission_id: string;
  submitted_by: string;
  original_path: string;
  review_pdf_path: string;
  file_name: string;
  mime_type: string;
  file_size: string | number;
  checksum_sha256: string;
  status: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED' | 'CANCELLED';
  attempts: number;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
}

interface TargetProjectRow extends QueryResultRow {
  id: string;
  trainee_id: string;
  supervisor_id: string;
  department_id: string;
  title: string;
  overall_status: string;
  final_supervisor_approved_at: Date | null;
  publication_approved_at: Date | null;
  trainee_profile_id: string | null;
  trainee_name: string;
  trainee_registration_number: string;
  supervisor_profile_id: string | null;
  supervisor_name: string;
  publication_status: string | null;
  has_active_assignment: boolean;
}

interface TargetChapterRow extends QueryResultRow {
  id: string;
  project_id: string;
  title: string;
  status: string;
}

type SubmissionKind = 'CHAPTER' | 'FINAL_BOOK';

const MAX_CONVERSION_ATTEMPTS = 3;

@Injectable()
export class SubmissionsService {
  private readonly logger = new Logger(SubmissionsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService,
    private readonly settings: SettingsService,
    private readonly supabase: SupabaseService,
    private readonly audit: AuditService,
    private readonly cleanup: CleanupQueueService,
    private readonly access: ProjectAccessService,
    private readonly conversions: ConversionService,
  ) {}

  private async rows<T extends QueryResultRow>(runner: Queryable, sql: string, params: unknown[] = []): Promise<T[]> {
    const result = await runner.query<T>(sql, params);
    return result.rows;
  }

  private get bucket(): string {
    return this.supabase.getBucket();
  }

  private get maxCleanupAttempts(): number {
    const raw = Number(this.config.get<string>('CLEANUP_MAX_ATTEMPTS') ?? 10);
    return Number.isInteger(raw) && raw > 0 ? raw : 10;
  }

  private stagingTtlHours(): number {
    const raw = Number(this.config.get<string>('STAGING_UPLOAD_TTL_HOURS') ?? 2);
    return Number.isFinite(raw) && raw > 0 ? raw : 2;
  }

  private mapFileError(err: FileValidationError): HttpException {
    switch (err.code) {
      case 'UNSUPPORTED_EXTENSION':
      case 'MIME_MISMATCH':
        return new UnsupportedMediaTypeException(err.message);
      case 'FILE_TOO_LARGE':
        return new PayloadTooLargeException(err.message);
      case 'CORRUPT_FILE':
        return new UnprocessableEntityException(err.message);
      default:
        return new BadRequestException(err.message);
    }
  }

  private async enqueueOrphans(paths: string[]): Promise<void> {
    try {
      await this.cleanup.enqueueDetached(this.bucket, paths, 'ORPHAN_UPLOAD', this.maxCleanupAttempts);
    } catch (err) {
      this.logger.error(
        `Failed to enqueue orphan cleanup for ${paths.join(', ')}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  private async failStaging(staging: StagingRow): Promise<void> {
    await this.db.query(
      `UPDATE public.staging_uploads SET status = 'FAILED', updated_at = now()
       WHERE id = $1 AND status = 'PENDING'`,
      [staging.id],
    );
    try {
      await this.cleanup.enqueueDetached(this.bucket, [staging.staging_path], 'STAGING_EXPIRED', this.maxCleanupAttempts);
    } catch (err) {
      this.logger.error(
        `Failed to enqueue staging cleanup for ${staging.staging_path}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  private async expireStaging(staging: StagingRow): Promise<void> {
    await this.db.query(
      `UPDATE public.staging_uploads SET status = 'EXPIRED', updated_at = now()
       WHERE id = $1 AND status = 'PENDING'`,
      [staging.id],
    );
    try {
      await this.cleanup.enqueueDetached(this.bucket, [staging.staging_path], 'STAGING_EXPIRED', this.maxCleanupAttempts);
    } catch (err) {
      this.logger.error(
        `Failed to enqueue expired staging cleanup for ${staging.staging_path}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  private approvalState(project: TargetProjectRow) {
    return {
      finalSupervisorApprovedAt: project.final_supervisor_approved_at,
      publicationApprovedAt: project.publication_approved_at,
      publicationStatus: project.publication_status,
      overallStatus: project.overall_status,
    };
  }

  private async verifyTarget(
    runner: Queryable,
    input: {
      actorProfileId: string;
      projectId: string;
      kind: SubmissionKind;
      chapterId?: string;
      policy: SubmissionPolicy;
      lock: boolean;
    },
  ): Promise<{ project: TargetProjectRow; chapter: TargetChapterRow | null }> {
    let chapter: TargetChapterRow | null = null;
    if (input.kind === 'CHAPTER') {
      const chapters = await this.rows<TargetChapterRow>(
        runner,
        `SELECT id, project_id, title, status::text AS status
         FROM public.project_chapters
         WHERE id = $1 AND project_id = $2
         ${input.lock ? 'FOR UPDATE' : ''}`,
        [input.chapterId, input.projectId],
      );
      chapter = chapters[0] ?? null;
      if (!chapter) throw new NotFoundException('Chapter not found');
    }

    const projects = await this.rows<TargetProjectRow>(
      runner,
      `SELECT p.id, p.trainee_id, p.supervisor_id, p.department_id, p.title,
              p.overall_status::text AS overall_status,
              p.final_supervisor_approved_at, p.publication_approved_at,
              t.claimed_profile_id AS trainee_profile_id,
              t.full_name AS trainee_name,
              t.registration_number AS trainee_registration_number,
              s.profile_id AS supervisor_profile_id,
              s.full_name AS supervisor_name,
              rp.status::text AS publication_status,
              EXISTS (
                SELECT 1 FROM public.supervisor_assignments sa
                WHERE sa.trainee_id = p.trainee_id AND sa.is_active = true AND sa.supervisor_id = p.supervisor_id
              ) AS has_active_assignment
       FROM public.projects p
       JOIN public.trainees t ON t.id = p.trainee_id
       JOIN public.supervisors s ON s.id = p.supervisor_id
       LEFT JOIN public.repository_publications rp ON rp.project_id = p.id
       WHERE p.id = $1
       ${input.lock ? 'FOR UPDATE OF p' : ''}`,
      [input.projectId],
    );
    const project = projects[0];
    if (!project) throw new NotFoundException('Project not found');
    if (project.trainee_profile_id !== input.actorProfileId) {
      throw new ForbiddenException('Only the project trainee can submit work for this project');
    }
    if (!project.has_active_assignment) {
      throw new ConflictException('An active supervisor assignment is required to submit work');
    }

    const locked = isProjectLockedAfterApproval(this.approvalState(project));
    if (input.kind === 'CHAPTER' && chapter) {
      const reason = chapterSubmissionBlockReason(chapter.status, input.policy, locked);
      if (reason) throw new ConflictException(reason);
    } else {
      const counts = await this.rows<{ count: number }>(
        runner,
        `SELECT count(*)::int AS count FROM public.project_chapters
         WHERE project_id = $1 AND is_required = true AND status <> 'DONE'`,
        [input.projectId],
      );
      const reason = finalBookBlockReason({
        requiredChaptersNotDone: counts[0]?.count ?? 0,
        projectLocked: locked,
        hasPublicationRow: project.publication_status !== null,
      });
      if (reason) throw new ConflictException(reason);
    }
    return { project, chapter };
  }

  private async createStagingUpload(
    user: AuthUser,
    target: { projectId: string; chapterId: string | null; kind: SubmissionKind },
    dto: InitiateUploadDto,
    policy: SubmissionPolicy,
    stateCheck: () => Promise<void>,
  ) {
    await stateCheck();
    let validated;
    try {
      validated = validateUploadInit(
        { fileName: dto.fileName, fileSize: dto.fileSize, mimeType: dto.mimeType },
        policy,
      );
    } catch (err) {
      if (err instanceof FileValidationError) throw this.mapFileError(err);
      throw err;
    }

    const uploadId = randomUUID();
    const stagingPath = `tmp/${uploadId}/${validated.fileName}`;
    const expiresAt = new Date(Date.now() + this.stagingTtlHours() * 3600 * 1000);
    const storage = this.supabase.getClient().storage.from(this.bucket);
    const { data: signed, error } = await storage.createSignedUploadUrl(stagingPath, { upsert: false });
    if (error || !signed) {
      throw new ServiceUnavailableException('Could not create a signed upload URL. Try again shortly.');
    }

    await this.db.query(
      `INSERT INTO public.staging_uploads
         (id, project_id, chapter_id, kind, uploaded_by, staging_path, file_name, mime_type, file_size, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        uploadId,
        target.projectId,
        target.chapterId,
        target.kind,
        user.id,
        stagingPath,
        validated.fileName,
        validated.mimeType,
        validated.fileSize,
        expiresAt,
      ],
    );

    return {
      uploadId,
      bucket: this.bucket,
      path: stagingPath,
      token: signed.token,
      signedUrl: signed.signedUrl,
      expiresAt: expiresAt.toISOString(),
      fileName: validated.fileName,
      mimeType: validated.mimeType,
      fileSize: validated.fileSize,
    };
  }

  async initiateChapterSubmission(user: AuthUser, chapterId: string, dto: InitiateUploadDto) {
    const chapterRes = await this.db.query<{ id: string; project_id: string; status: string }>(
      `SELECT id, project_id, status::text AS status FROM public.project_chapters WHERE id = $1`,
      [chapterId],
    );
    const chapter = chapterRes.rows[0];
    if (!chapter) throw new NotFoundException('Chapter not found');
    const context = await this.access.assertProjectViewable(user, chapter.project_id);
    if (!context.isOwner) throw new ForbiddenException('Only the project trainee can upload to this chapter');
    const policy = await this.settings.getSubmissionPolicy();
    return this.createStagingUpload(
      user,
      { projectId: chapter.project_id, chapterId: chapter.id, kind: 'CHAPTER' },
      dto,
      policy,
      async () => {
        await this.verifyTarget(this.db, {
          actorProfileId: user.id,
          projectId: chapter.project_id,
          kind: 'CHAPTER',
          chapterId: chapter.id,
          policy,
          lock: false,
        });
      },
    );
  }

  async initiateFinalBookSubmission(user: AuthUser, projectId: string, dto: InitiateUploadDto) {
    const context = await this.access.assertProjectViewable(user, projectId);
    if (!context.isOwner) throw new ForbiddenException('Only the project trainee can upload the final book');
    const policy = await this.settings.getSubmissionPolicy();
    return this.createStagingUpload(user, { projectId, chapterId: null, kind: 'FINAL_BOOK' }, dto, policy, async () => {
      await this.verifyTarget(this.db, {
        actorProfileId: user.id,
        projectId,
        kind: 'FINAL_BOOK',
        policy,
        lock: false,
      });
    });
  }

  async finalizeChapterSubmission(user: AuthUser, chapterId: string, uploadId: string) {
    const chapterRes = await this.db.query<{ id: string; project_id: string }>(
      'SELECT id, project_id FROM public.project_chapters WHERE id = $1',
      [chapterId],
    );
    const chapter = chapterRes.rows[0];
    if (!chapter) throw new NotFoundException('Chapter not found');
    return this.finalizeUpload(user, { kind: 'CHAPTER', projectId: chapter.project_id, chapterId: chapter.id }, uploadId);
  }

  async finalizeFinalBookSubmission(user: AuthUser, projectId: string, uploadId: string) {
    return this.finalizeUpload(user, { kind: 'FINAL_BOOK', projectId, chapterId: null }, uploadId);
  }

  private async finalizeUpload(
    user: AuthUser,
    target: { kind: SubmissionKind; projectId: string; chapterId: string | null },
    uploadId: string,
  ) {
    const policy = await this.settings.getSubmissionPolicy();
    const targetState = await this.verifyTarget(this.db, {
      actorProfileId: user.id,
      projectId: target.projectId,
      kind: target.kind,
      chapterId: target.chapterId ?? undefined,
      policy,
      lock: false,
    });

    const stagingRes = await this.db.query<StagingRow>('SELECT * FROM public.staging_uploads WHERE id = $1', [
      uploadId,
    ]);
    const staging = stagingRes.rows[0];
    if (
      !staging ||
      staging.project_id !== target.projectId ||
      staging.kind !== target.kind ||
      (target.kind === 'CHAPTER' ? staging.chapter_id !== target.chapterId : staging.chapter_id !== null)
    ) {
      throw new NotFoundException('Upload not found');
    }
    if (staging.uploaded_by !== user.id) {
      throw new ForbiddenException('This upload belongs to another user');
    }
    if (staging.status !== 'PENDING') {
      throw new ConflictException(
        staging.status === 'FINALIZED'
          ? 'Upload has already been finalized'
          : `Upload is no longer valid (${staging.status})`,
      );
    }
    if (new Date(staging.expires_at).getTime() <= Date.now()) {
      await this.expireStaging(staging);
      throw new ConflictException('Upload has expired; start a new upload');
    }

    const storage = this.supabase.getClient().storage.from(this.bucket);
    const { data: blob, error: downloadError } = await storage.download(staging.staging_path);
    if (downloadError || !blob) {
      await this.failStaging(staging);
      throw new UnprocessableEntityException({
        message: 'The file has not been uploaded to storage. Upload the file before finalizing.',
        code: 'UPLOAD_NOT_FOUND',
      });
    }
    const buffer = Buffer.from(await blob.arrayBuffer());

    const extension = extractExtension(staging.file_name) as SupportedUploadExtension;
    if (!(extension in MIME_BY_EXTENSION)) {
      await this.failStaging(staging);
      throw new BadRequestException('Uploaded file name has an unsupported extension');
    }
    try {
      await validateFileContent(buffer, extension, policy);
    } catch (err) {
      await this.failStaging(staging);
      if (err instanceof FileValidationError) throw this.mapFileError(err);
      throw err;
    }

    const checksumSha256 = sha256Hex(buffer);
    const mimeType = MIME_BY_EXTENSION[extension];
    const submissionId = randomUUID();
    const prefix = `${target.projectId}/${target.chapterId ?? 'FINAL'}/${submissionId}`;
    const originalPath = `${prefix}/${staging.file_name}`;
    const isPdf = extension === 'pdf';
    const reviewPdfPath = isPdf ? originalPath : `${prefix}/review.pdf`;

    const { error: uploadError } = await storage.upload(originalPath, buffer, {
      contentType: mimeType,
      upsert: false,
    });
    if (uploadError) {
      throw new BadGatewayException('Failed to store the submission in storage');
    }

    const submissionBase = {
      id: submissionId,
      fileName: staging.file_name,
      mimeType,
      fileSize: buffer.length,
      checksumSha256,
      originalPath,
      reviewPdfPath,
    };

    if (isPdf) {
      try {
        const result = await this.applySwap({
          actorProfileId: user.id,
          projectId: target.projectId,
          chapterId: target.chapterId,
          kind: target.kind,
          submission: { ...submissionBase, conversionStatus: 'NOT_REQUIRED' },
          staging: { id: staging.id, stagingPath: staging.staging_path, markFinalized: true },
        });
        return this.formatSwapResult(result);
      } catch (err) {
        await this.enqueueOrphans([originalPath]);
        await this.failStaging(staging);
        throw err;
      }
    }

    if (policy.conversionMode === 'queued') {
      let job: ConversionJobRow;
      try {
        job = await this.queueConversionJob({
          actorProfileId: user.id,
          projectId: target.projectId,
          chapterId: target.chapterId,
          kind: target.kind,
          uploadId: staging.id,
          policy,
          submission: submissionBase,
        });
      } catch (err) {
        await this.enqueueOrphans([originalPath]);
        throw err;
      }
      return { queued: true as const, job: this.toJobDto(job) };
    }

    let pdf: Buffer;
    try {
      pdf = await this.conversions.convertDocxToPdf(buffer, staging.file_name);
    } catch (err) {
      await this.enqueueOrphans([originalPath]);
      await this.failStaging(staging);
      if (err instanceof ConversionUnavailableError) throw new ServiceUnavailableException(err.message);
      if (err instanceof ConversionFailedError) throw new UnprocessableEntityException(err.message);
      throw err;
    }

    const { error: pdfUploadError } = await storage.upload(reviewPdfPath, pdf, {
      contentType: 'application/pdf',
      upsert: false,
    });
    if (pdfUploadError) {
      await this.enqueueOrphans([originalPath]);
      await this.failStaging(staging);
      throw new BadGatewayException('Failed to store the converted PDF in storage');
    }

    try {
      const result = await this.applySwap({
        actorProfileId: user.id,
        projectId: target.projectId,
        chapterId: target.chapterId,
        kind: target.kind,
        submission: { ...submissionBase, conversionStatus: 'READY' },
        staging: { id: staging.id, stagingPath: staging.staging_path, markFinalized: true },
      });
      return this.formatSwapResult(result);
    } catch (err) {
      await this.enqueueOrphans([originalPath, reviewPdfPath]);
      await this.failStaging(staging);
      throw err;
    }
  }

  private async queueConversionJob(input: {
    actorProfileId: string;
    projectId: string;
    chapterId: string | null;
    kind: SubmissionKind;
    uploadId: string;
    policy: SubmissionPolicy;
    submission: {
      id: string;
      fileName: string;
      mimeType: string;
      fileSize: number;
      checksumSha256: string;
      originalPath: string;
      reviewPdfPath: string;
    };
  }): Promise<ConversionJobRow> {
    try {
      return await this.db.withTransaction(async (client) => {
        await this.verifyTarget(client, {
          actorProfileId: input.actorProfileId,
          projectId: input.projectId,
          kind: input.kind,
          chapterId: input.chapterId ?? undefined,
          policy: input.policy,
          lock: true,
        });
        const stRows = await this.rows<StagingRow>(
          client,
          'SELECT * FROM public.staging_uploads WHERE id = $1 FOR UPDATE',
          [input.uploadId],
        );
        const staging = stRows[0];
        if (
          !staging ||
          staging.project_id !== input.projectId ||
          staging.kind !== input.kind ||
          (input.kind === 'CHAPTER' ? staging.chapter_id !== input.chapterId : staging.chapter_id !== null)
        ) {
          throw new ConflictException('Upload is no longer valid');
        }
        if (staging.uploaded_by !== input.actorProfileId) {
          throw new ForbiddenException('This upload belongs to another user');
        }
        if (staging.status !== 'PENDING') {
          throw new ConflictException('Upload has already been used or is no longer valid');
        }
        if (new Date(staging.expires_at).getTime() <= Date.now()) {
          throw new ConflictException('Upload has expired; start a new upload');
        }
        await client.query(
          `UPDATE public.staging_uploads SET status = 'FINALIZED', updated_at = now() WHERE id = $1`,
          [staging.id],
        );
        await this.cleanup.enqueue(
          client,
          this.bucket,
          staging.staging_path,
          'STAGING_EXPIRED',
          this.maxCleanupAttempts,
        );
        const inserted = await client.query<ConversionJobRow>(
          `INSERT INTO public.submission_conversion_jobs
             (project_id, chapter_id, kind, submission_id, submitted_by, original_path, review_pdf_path,
              file_name, mime_type, file_size, checksum_sha256)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING *`,
          [
            input.projectId,
            input.kind === 'CHAPTER' ? input.chapterId : null,
            input.kind,
            input.submission.id,
            input.actorProfileId,
            input.submission.originalPath,
            input.submission.reviewPdfPath,
            input.submission.fileName,
            input.submission.mimeType,
            input.submission.fileSize,
            input.submission.checksumSha256,
          ],
        );
        const job = inserted.rows[0];
        if (!job) throw new Error('Failed to create conversion job');
        await this.audit.write(
          {
            actorProfileId: input.actorProfileId,
            action: 'SUBMISSION_CONVERSION_QUEUED',
            entityType: 'SUBMISSION',
            entityId: input.submission.id,
            metadata: {
              jobId: job.id,
              projectId: input.projectId,
              chapterId: input.chapterId,
              kind: input.kind,
              fileName: input.submission.fileName,
            },
          },
          client,
        );
        return job;
      });
    } catch (err) {
      if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505') {
        throw new ConflictException('A conversion is already in progress for this chapter or final book');
      }
      throw err;
    }
  }

  private async applySwap(input: {
    actorProfileId: string;
    projectId: string;
    chapterId: string | null;
    kind: SubmissionKind;
    submission: {
      id: string;
      fileName: string;
      mimeType: string;
      fileSize: number;
      checksumSha256: string;
      originalPath: string;
      reviewPdfPath: string;
      conversionStatus: 'NOT_REQUIRED' | 'READY';
    };
    staging: { id: string; stagingPath: string; markFinalized: boolean } | null;
    convertJobId?: string;
  }) {
    return this.db.withTransaction(async (client) => {
      const policy = await this.settings.getSubmissionPolicy(client);
      const { project, chapter } = await this.verifyTarget(client, {
        actorProfileId: input.actorProfileId,
        projectId: input.projectId,
        kind: input.kind,
        chapterId: input.chapterId ?? undefined,
        policy,
        lock: true,
      });

      if (input.staging) {
        const stRows = await this.rows<StagingRow>(
          client,
          'SELECT * FROM public.staging_uploads WHERE id = $1 FOR UPDATE',
          [input.staging.id],
        );
        const staging = stRows[0];
        if (!staging) throw new ConflictException('Upload is no longer valid');
        if (
          staging.project_id !== input.projectId ||
          staging.kind !== input.kind ||
          (input.kind === 'CHAPTER' ? staging.chapter_id !== input.chapterId : staging.chapter_id !== null)
        ) {
          throw new ConflictException('Upload does not match this submission target');
        }
        if (input.staging.markFinalized) {
          if (staging.status !== 'PENDING') {
            throw new ConflictException('Upload has already been used or is no longer valid');
          }
          if (new Date(staging.expires_at).getTime() <= Date.now()) {
            throw new ConflictException('Upload has expired; start a new upload');
          }
          await client.query(
            `UPDATE public.staging_uploads SET status = 'FINALIZED', updated_at = now() WHERE id = $1`,
            [staging.id],
          );
        } else if (staging.status !== 'FINALIZED') {
          throw new ConflictException('Upload is not ready for this submission');
        }
      }

      let old: SubmissionRow | null = null;
      if (input.kind === 'CHAPTER') {
        const oldRows = await this.rows<SubmissionRow>(
          client,
          'SELECT * FROM public.project_submissions WHERE chapter_id = $1 FOR UPDATE',
          [input.chapterId],
        );
        old = oldRows[0] ?? null;
      } else {
        const oldRows = await this.rows<SubmissionRow>(
          client,
          `SELECT * FROM public.project_submissions WHERE project_id = $1 AND kind = 'FINAL_BOOK' FOR UPDATE`,
          [input.projectId],
        );
        old = oldRows[0] ?? null;
      }

      // Any other in-flight conversion for this chapter/final book is now stale: cancel it
      // so it can never overwrite this newer submission when it finishes later.
      if (input.convertJobId) {
        await client.query(
          `UPDATE public.submission_conversion_jobs
           SET status = 'CANCELLED', locked_until = NULL,
               last_error = 'Superseded by a newer submission', updated_at = now()
           WHERE project_id = $1 AND kind = 'CHAPTER' AND chapter_id = $2
             AND status IN ('PENDING', 'PROCESSING') AND id <> $3`,
          [input.projectId, input.chapterId, input.convertJobId],
        );
      } else if (input.kind === 'CHAPTER') {
        await client.query(
          `UPDATE public.submission_conversion_jobs
           SET status = 'CANCELLED', locked_until = NULL,
               last_error = 'Superseded by a newer submission', updated_at = now()
           WHERE project_id = $1 AND kind = 'CHAPTER' AND chapter_id = $2
             AND status IN ('PENDING', 'PROCESSING')`,
          [input.projectId, input.chapterId],
        );
      } else {
        await client.query(
          `UPDATE public.submission_conversion_jobs
           SET status = 'CANCELLED', locked_until = NULL,
               last_error = 'Superseded by a newer submission', updated_at = now()
           WHERE project_id = $1 AND kind = 'FINAL_BOOK' AND chapter_id IS NULL
             AND status IN ('PENDING', 'PROCESSING')`,
          [input.projectId],
        );
      }

      if (old) {
        await client.query('DELETE FROM public.project_submissions WHERE id = $1', [old.id]);
      }
      const revisionCount = (old?.revision_count ?? 0) + 1;
      const inserted = await client.query<SubmissionRow>(
        `INSERT INTO public.project_submissions
           (id, project_id, chapter_id, kind, submitted_by, original_path, review_pdf_path,
            file_name, mime_type, file_size, checksum_sha256, conversion_status, revision_count)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         RETURNING *`,
        [
          input.submission.id,
          input.projectId,
          input.kind === 'CHAPTER' ? input.chapterId : null,
          input.kind,
          input.actorProfileId,
          input.submission.originalPath,
          input.submission.reviewPdfPath,
          input.submission.fileName,
          input.submission.mimeType,
          input.submission.fileSize,
          input.submission.checksumSha256,
          input.submission.conversionStatus,
          revisionCount,
        ],
      );
      const newSubmission = inserted.rows[0];
      if (!newSubmission) throw new Error('Failed to create submission');

      if (input.kind === 'CHAPTER' && chapter && chapter.status !== 'PENDING') {
        await client.query(`UPDATE public.project_chapters SET status = 'PENDING' WHERE id = $1`, [chapter.id]);
        await client.query(
          `INSERT INTO public.project_status_history
             (project_id, chapter_id, entity_type, previous_status, new_status, actor_id, reason)
           VALUES ($1, $2, 'CHAPTER', $3, 'PENDING', $4, $5)`,
          [
            input.projectId,
            chapter.id,
            chapter.status,
            input.actorProfileId,
            old ? 'Chapter resubmitted' : 'Chapter submitted',
          ],
        );
      }

      if (old) {
        const oldPaths = [...new Set([old.original_path, old.review_pdf_path].filter((p) => p.length > 0))];
        for (const path of oldPaths) {
          await this.cleanup.enqueue(client, this.bucket, path, 'REPLACED', this.maxCleanupAttempts);
        }
      }
      if (input.staging?.markFinalized) {
        await this.cleanup.enqueue(
          client,
          this.bucket,
          input.staging.stagingPath,
          'STAGING_EXPIRED',
          this.maxCleanupAttempts,
        );
      }

      const statusRes = await client.query<{ status: string }>(
        'SELECT public.compute_project_overall_status($1)::text AS status',
        [input.projectId],
      );
      const newOverall = statusRes.rows[0]?.status ?? project.overall_status;
      if (newOverall !== project.overall_status) {
        await client.query(
          'UPDATE public.projects SET overall_status = $2::public.project_overall_status WHERE id = $1',
          [input.projectId, newOverall],
        );
        await client.query(
          `INSERT INTO public.project_status_history
             (project_id, chapter_id, entity_type, previous_status, new_status, actor_id, reason)
           VALUES ($1, NULL, 'PROJECT', $2, $3, $4, $5)`,
          [
            input.projectId,
            project.overall_status,
            newOverall,
            input.actorProfileId,
            input.kind === 'CHAPTER' ? 'Status updated after chapter submission' : 'Status updated after final book submission',
          ],
        );
      }

      await this.audit.write(
        {
          actorProfileId: input.actorProfileId,
          action: old ? 'SUBMISSION_REPLACED' : 'SUBMISSION_CREATED',
          entityType: 'SUBMISSION',
          entityId: newSubmission.id,
          metadata: {
            projectId: input.projectId,
            chapterId: input.chapterId,
            kind: input.kind,
            fileName: input.submission.fileName,
            revisionCount,
            previousSubmissionId: old?.id ?? null,
            checksumSha256: input.submission.checksumSha256,
            conversionStatus: input.submission.conversionStatus,
          },
        },
        client,
      );

      if (project.supervisor_profile_id) {
        const itemLabel = input.kind === 'CHAPTER' ? `chapter "${chapter?.title ?? ''}"` : 'the final book';
        const title = old ? 'Submission replaced' : 'New submission received';
        const body = old
          ? `${project.trainee_name} replaced the submission for ${itemLabel}.`
          : `${project.trainee_name} submitted ${itemLabel}.`;
        await client.query(
          `INSERT INTO public.notifications (recipient_id, type, title, body, link, metadata)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
          [
            project.supervisor_profile_id,
            old ? 'SUBMISSION_REPLACED' : 'SUBMISSION_RECEIVED',
            title,
            body,
            `/app/projects/${input.projectId}`,
            JSON.stringify({
              projectId: input.projectId,
              chapterId: input.chapterId,
              submissionId: newSubmission.id,
              kind: input.kind,
            }),
          ],
        );
      }

      if (input.convertJobId) {
        const jobUpdate = await client.query(
          `UPDATE public.submission_conversion_jobs
           SET status = 'READY', locked_until = NULL, last_error = NULL, updated_at = now()
           WHERE id = $1 AND status IN ('PENDING', 'PROCESSING')`,
          [input.convertJobId],
        );
        if (jobUpdate.rowCount !== 1) {
          throw new Error('Conversion job state changed before the submission swap');
        }
      }

      return {
        submission: newSubmission,
        chapter: input.kind === 'CHAPTER' && chapter ? { id: chapter.id, status: 'PENDING' } : null,
        projectOverallStatus: newOverall,
        previousSubmissionId: old?.id ?? null,
        revisionCount,
      };
    });
  }

  private toSubmissionDto(row: SubmissionRow) {
    return {
      id: row.id,
      project_id: row.project_id,
      chapter_id: row.chapter_id,
      kind: row.kind,
      submitted_by: row.submitted_by,
      file_name: row.file_name,
      mime_type: row.mime_type,
      file_size: Number(row.file_size),
      checksum_sha256: row.checksum_sha256,
      conversion_status: row.conversion_status,
      revision_count: row.revision_count,
      submitted_at: row.submitted_at,
    };
  }

  private toJobDto(row: ConversionJobRow) {
    return {
      id: row.id,
      project_id: row.project_id,
      chapter_id: row.chapter_id,
      kind: row.kind,
      submission_id: row.submission_id,
      file_name: row.file_name,
      status: row.status,
      attempts: row.attempts,
      last_error: row.last_error,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  private formatSwapResult(result: {
    submission: SubmissionRow;
    chapter: { id: string; status: string } | null;
    projectOverallStatus: string;
    previousSubmissionId: string | null;
    revisionCount: number;
  }) {
    return {
      queued: false as const,
      submission: this.toSubmissionDto(result.submission),
      chapter: result.chapter,
      project_overall_status: result.projectOverallStatus,
      previous_submission_id: result.previousSubmissionId,
      revision_count: result.revisionCount,
    };
  }

  private canAccessProjectRow(
    user: AuthUser,
    row: {
      department_id: string;
      supervisor_profile_id: string | null;
      trainee_profile_id: string | null;
      has_active_assignment: boolean;
    },
  ): boolean {
    if (user.role === 'ADMIN') return true;
    if (user.role === 'HOD') return user.departmentIds.includes(row.department_id);
    if (user.role === 'SUPERVISOR') {
      return row.supervisor_profile_id === user.id && row.has_active_assignment;
    }
    if (user.role === 'TRAINEE') return row.trainee_profile_id === user.id;
    return false;
  }

  async getSubmissionById(user: AuthUser, submissionId: string) {
    const rows = await this.rows<
      SubmissionRow & {
        project_title: string;
        trainee_name: string;
        chapter_title: string | null;
        department_id: string;
        supervisor_profile_id: string | null;
        trainee_profile_id: string | null;
        has_active_assignment: boolean;
      }
    >(
      this.db,
      `SELECT ps.*, p.title AS project_title, p.department_id,
              t.full_name AS trainee_name,
              t.claimed_profile_id AS trainee_profile_id,
              c.title AS chapter_title,
              s.profile_id AS supervisor_profile_id,
              EXISTS (
                SELECT 1 FROM public.supervisor_assignments sa
                WHERE sa.trainee_id = p.trainee_id AND sa.is_active = true AND sa.supervisor_id = p.supervisor_id
              ) AS has_active_assignment
       FROM public.project_submissions ps
       JOIN public.projects p ON p.id = ps.project_id
       JOIN public.trainees t ON t.id = p.trainee_id
       JOIN public.supervisors s ON s.id = p.supervisor_id
       LEFT JOIN public.project_chapters c ON c.id = ps.chapter_id
       WHERE ps.id = $1`,
      [submissionId],
    );
    const row = rows[0];
    if (!row) throw new NotFoundException('Submission not found');
    if (!this.canAccessProjectRow(user, row)) {
      throw new ForbiddenException('You do not have access to this submission');
    }

    const rawTtl = Number(this.config.get<string>('SIGNED_URL_TTL_SECONDS') ?? 120);
    const ttl = Math.min(300, Math.max(60, Number.isFinite(rawTtl) ? Math.trunc(rawTtl) : 120));
    const storage = this.supabase.getClient().storage.from(this.bucket);
    const [reviewRes, downloadRes] = await Promise.all([
      storage.createSignedUrl(row.review_pdf_path, ttl),
      storage.createSignedUrl(row.original_path, ttl, { download: row.file_name }),
    ]);
    if (reviewRes.error || !reviewRes.data || downloadRes.error || !downloadRes.data) {
      throw new BadGatewayException('Failed to create signed access links for this submission');
    }

    return {
      submission: {
        ...this.toSubmissionDto(row),
        project_title: row.project_title,
        chapter_title: row.chapter_title,
        trainee_name: row.trainee_name,
      },
      reviewPdfUrl: reviewRes.data.signedUrl,
      originalDownloadUrl: downloadRes.data.signedUrl,
      expiresInSeconds: ttl,
    };
  }

  async getCurrentChapterSubmission(user: AuthUser, chapterId: string) {
    const chapterRes = await this.db.query<{ project_id: string }>(
      'SELECT project_id FROM public.project_chapters WHERE id = $1',
      [chapterId],
    );
    const chapter = chapterRes.rows[0];
    if (!chapter) throw new NotFoundException('Chapter not found');
    await this.access.assertProjectViewable(user, chapter.project_id);
    const subRes = await this.db.query<{ id: string }>(
      'SELECT id FROM public.project_submissions WHERE chapter_id = $1',
      [chapterId],
    );
    const submission = subRes.rows[0];
    if (!submission) throw new NotFoundException('No submission has been made for this chapter');
    return this.getSubmissionById(user, submission.id);
  }

  async getFinalBookSubmission(user: AuthUser, projectId: string) {
    await this.access.assertProjectViewable(user, projectId);
    const subRes = await this.db.query<{ id: string }>(
      `SELECT id FROM public.project_submissions WHERE project_id = $1 AND kind = 'FINAL_BOOK'`,
      [projectId],
    );
    const submission = subRes.rows[0];
    if (!submission) throw new NotFoundException('No final book has been submitted for this project');
    return this.getSubmissionById(user, submission.id);
  }

  async getConversionJob(user: AuthUser, jobId: string) {
    const rows = await this.rows<
      ConversionJobRow & {
        department_id: string;
        supervisor_profile_id: string | null;
        trainee_profile_id: string | null;
        has_active_assignment: boolean;
      }
    >(
      this.db,
      `SELECT j.*, p.department_id,
              t.claimed_profile_id AS trainee_profile_id,
              s.profile_id AS supervisor_profile_id,
              EXISTS (
                SELECT 1 FROM public.supervisor_assignments sa
                WHERE sa.trainee_id = p.trainee_id AND sa.is_active = true AND sa.supervisor_id = p.supervisor_id
              ) AS has_active_assignment
       FROM public.submission_conversion_jobs j
       JOIN public.projects p ON p.id = j.project_id
       JOIN public.trainees t ON t.id = p.trainee_id
       JOIN public.supervisors s ON s.id = p.supervisor_id
       WHERE j.id = $1`,
      [jobId],
    );
    const job = rows[0];
    if (!job) throw new NotFoundException('Conversion job not found');
    if (!this.canAccessProjectRow(user, job)) {
      throw new ForbiddenException('You do not have access to this conversion job');
    }
    return this.toJobDto(job);
  }

  /** Claims and processes queued Word-to-PDF conversion jobs. Called by the in-process worker. */
  async processPendingConversionJobs(limit = 5) {
    const claimed = await this.db.withTransaction(async (client) => {
      const result = await client.query<ConversionJobRow>(
        `WITH candidates AS (
           SELECT id FROM public.submission_conversion_jobs
           WHERE status = 'PENDING'
              OR (status = 'PROCESSING' AND locked_until IS NOT NULL AND locked_until < now())
           ORDER BY created_at ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED
         )
         UPDATE public.submission_conversion_jobs j
         SET status = 'PROCESSING',
             locked_until = now() + interval '5 minutes',
             attempts = j.attempts + 1,
             updated_at = now()
         FROM candidates c
         WHERE j.id = c.id
         RETURNING j.*`,
        [limit],
      );
      return result.rows;
    });

    const results: { jobId: string; status: string; error?: string; submission?: unknown }[] = [];
    for (const job of claimed) {
      if (job.attempts > MAX_CONVERSION_ATTEMPTS) {
        const message = 'Conversion attempts exceeded';
        await this.failConversionJob(job, message, [job.original_path]);
        results.push({ jobId: job.id, status: 'FAILED', error: message });
        continue;
      }
      results.push(await this.processClaimedConversionJob(job));
    }
    return results;
  }

  private async failConversionJob(job: ConversionJobRow, error: string, orphanPaths: string[]): Promise<void> {
    const safeError = error.slice(0, 1000);
    const updated = await this.db.query(
      `UPDATE public.submission_conversion_jobs
       SET status = 'FAILED', locked_until = NULL, last_error = $2, updated_at = now()
       WHERE id = $1 AND status IN ('PENDING', 'PROCESSING')`,
      [job.id, safeError],
    );
    await this.enqueueOrphans(orphanPaths);
    // A job cancelled because a newer submission won the race should not notify the trainee of a failure.
    if (!updated.rowCount) return;
    try {
      await this.audit.write({
        actorProfileId: null,
        action: 'SUBMISSION_CONVERSION_FAILED',
        entityType: 'SUBMISSION',
        entityId: job.submission_id,
        metadata: {
          jobId: job.id,
          projectId: job.project_id,
          chapterId: job.chapter_id,
          kind: job.kind,
          error: safeError,
        },
      });
      await this.db.query(
        `INSERT INTO public.notifications (recipient_id, type, title, body, link, metadata)
         VALUES ($1, 'CONVERSION_FAILED', $2, $3, $4, $5::jsonb)`,
        [
          job.submitted_by,
          'Document conversion failed',
          `We could not convert "${job.file_name}" to PDF. Your previous submission (if any) is unchanged.`,
          '/app/project',
          JSON.stringify({ jobId: job.id, projectId: job.project_id, chapterId: job.chapter_id }),
        ],
      );
    } catch (err) {
      this.logger.error(
        `Failed to record conversion failure for job ${job.id}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  private async processClaimedConversionJob(job: ConversionJobRow) {
    const storage = this.supabase.getClient().storage.from(this.bucket);
    const { data: blob, error: downloadError } = await storage.download(job.original_path);
    if (downloadError || !blob) {
      const message = 'Stored original file could not be read for conversion';
      await this.failConversionJob(job, message, [job.original_path]);
      return { jobId: job.id, status: 'FAILED', error: message };
    }
    const originalBuffer = Buffer.from(await blob.arrayBuffer());
    const policy = await this.settings.getSubmissionPolicy();
    try {
      await validateFileContent(originalBuffer, 'docx', { ...policy, maxFileSizeBytes: MAX_MAX_UPLOAD_BYTES });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Original file failed validation';
      await this.failConversionJob(job, message, [job.original_path]);
      return { jobId: job.id, status: 'FAILED', error: message };
    }

    let pdf: Buffer;
    try {
      pdf = await this.conversions.convertDocxToPdf(originalBuffer, job.file_name);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Word-to-PDF conversion failed';
      await this.failConversionJob(job, message, [job.original_path]);
      return { jobId: job.id, status: 'FAILED', error: message };
    }

    // upsert handles a retry after a previous attempt uploaded review.pdf and then crashed
    // before the database swap; the path belongs to this job's unique submission id and
    // is not referenced by any current submission until the swap commits.
    const { error: uploadError } = await storage.upload(job.review_pdf_path, pdf, {
      contentType: 'application/pdf',
      upsert: true,
    });
    if (uploadError) {
      const message = 'Failed to store converted PDF in storage';
      await this.failConversionJob(job, message, [job.original_path]);
      return { jobId: job.id, status: 'FAILED', error: message };
    }

    try {
      const swap = await this.applySwap({
        actorProfileId: job.submitted_by,
        projectId: job.project_id,
        chapterId: job.chapter_id,
        kind: job.kind,
        submission: {
          id: job.submission_id,
          fileName: job.file_name,
          mimeType: job.mime_type,
          fileSize: Number(job.file_size),
          checksumSha256: job.checksum_sha256,
          originalPath: job.original_path,
          reviewPdfPath: job.review_pdf_path,
          conversionStatus: 'READY',
        },
        staging: null,
        convertJobId: job.id,
      });
      return {
        jobId: job.id,
        status: 'READY',
        submission: this.toSubmissionDto(swap.submission),
        project_overall_status: swap.projectOverallStatus,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Submission swap failed after conversion';
      await this.failConversionJob(job, message, [job.original_path, job.review_pdf_path]);
      return { jobId: job.id, status: 'FAILED', error: message };
    }
  }
}
