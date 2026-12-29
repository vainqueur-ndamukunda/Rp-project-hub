import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient, QueryResultRow } from 'pg';
import { AuthUser } from '../auth/auth.types';
import { AuditService } from '../common/audit/audit.service';
import { DatabaseService } from '../database/database.service';
import { SettingsService } from '../settings/settings.service';
import {
  chapterSubmissionBlockReason,
  finalBookBlockReason,
  isProjectLockedAfterApproval,
} from '../submissions/submission-state.util';
import { CreateProjectDto, ListProjectsQueryDto, UpdateProjectDto } from './dto/projects.dto';
import { assertActiveAssignment, ProjectAccessService } from './project-access.service';

interface TraineeForProject {
  id: string;
  full_name: string;
  registration_number: string;
  department_id: string;
  academic_offering_id: string;
  qualification_level_id: string;
  academic_year_id: string;
  claimed_profile_id: string;
}

interface AssignmentForProject {
  supervisor_id: string;
  profile_id: string | null;
}

interface TemplateForProject {
  id: string;
  position: number;
  title: string;
  is_required: boolean;
}

interface QueryOptions {
  client?: PoolClient;
  forUpdate?: boolean;
}

@Injectable()
export class ProjectsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly access: ProjectAccessService,
  ) {}

  private queryFn(client?: PoolClient) {
    return async <T extends QueryResultRow>(sql: string, params: unknown[] = []) => {
      const result = client ? await client.query<T>(sql, params) : await this.db.query<T>(sql, params);
      return result.rows;
    };
  }

  async createProject(user: AuthUser, dto: CreateProjectDto) {
    if (user.role !== 'TRAINEE' || !user.traineeId) {
      throw new ConflictException('Only an activated trainee can create a project');
    }
    const created = await this.db.withTransaction(async (client) => {
      const traineeRes = await client.query<TraineeForProject>(
        `SELECT id, full_name, registration_number, department_id, academic_offering_id,
                qualification_level_id, academic_year_id, claimed_profile_id
         FROM public.trainees
         WHERE id = $1 AND claimed_profile_id = $2
         FOR UPDATE`,
        [user.traineeId, user.id],
      );
      const trainee = traineeRes.rows[0];
      if (!trainee) throw new ConflictException('Trainee record is not linked to this account');

      const existing = await client.query('SELECT id FROM public.projects WHERE trainee_id = $1', [trainee.id]);
      if (existing.rowCount) throw new ConflictException('You already have a project');

      const assignmentRes = await client.query<AssignmentForProject>(
        `SELECT sa.supervisor_id, s.profile_id
         FROM public.supervisor_assignments sa
         JOIN public.supervisors s ON s.id = sa.supervisor_id
         WHERE sa.trainee_id = $1 AND sa.is_active = true`,
        [trainee.id],
      );
      const assignment = assignmentRes.rows[0];
      if (!assignment) {
        throw new ConflictException('An active supervisor assignment is required before creating a project');
      }

      // Offering-specific active templates override department defaults; if none exist,
      // the department default templates apply. Templates are copied, never referenced live.
      let templatesRes = await client.query<TemplateForProject>(
        `SELECT id, position, title, is_required
         FROM public.chapter_templates
         WHERE department_id = $1 AND academic_offering_id = $2 AND is_active = true
         ORDER BY position ASC`,
        [trainee.department_id, trainee.academic_offering_id],
      );
      if (templatesRes.rows.length === 0) {
        templatesRes = await client.query<TemplateForProject>(
          `SELECT id, position, title, is_required
           FROM public.chapter_templates
           WHERE department_id = $1 AND academic_offering_id IS NULL AND is_active = true
           ORDER BY position ASC`,
          [trainee.department_id],
        );
      }
      const templates = templatesRes.rows;
      if (templates.length === 0) {
        throw new ConflictException(
          'No active chapter templates are configured for your offering or department. Ask your HOD or ADMIN to configure them.',
        );
      }

      const projectRes = await client.query<{ id: string }>(
        `INSERT INTO public.projects
           (trainee_id, supervisor_id, department_id, academic_offering_id, qualification_level_id,
            academic_year_id, title, abstract, keywords)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [
          trainee.id,
          assignment.supervisor_id,
          trainee.department_id,
          trainee.academic_offering_id,
          trainee.qualification_level_id,
          trainee.academic_year_id,
          dto.title,
          dto.abstract ?? '',
          dto.keywords ?? [],
        ],
      );
      const projectId = projectRes.rows[0]?.id;
      if (!projectId) throw new Error('Failed to create project');

      for (const template of templates) {
        await client.query(
          `INSERT INTO public.project_chapters (project_id, template_id, position, title, is_required)
           VALUES ($1, $2, $3, $4, $5)`,
          [projectId, template.id, template.position, template.title, template.is_required],
        );
      }

      await this.audit.write(
        {
          actorProfileId: user.id,
          action: 'PROJECT_CREATED',
          entityType: 'PROJECT',
          entityId: projectId,
          metadata: {
            traineeId: trainee.id,
            supervisorId: assignment.supervisor_id,
            templateIds: templates.map((t) => t.id),
            chapterCount: templates.length,
          },
        },
        client,
      );

      if (assignment.profile_id) {
        await client.query(
          `INSERT INTO public.notifications (recipient_id, type, title, body, link, metadata)
           VALUES ($1, 'PROJECT_CREATED', $2, $3, $4, $5::jsonb)`,
          [
            assignment.profile_id,
            'New final-year project created',
            `${trainee.full_name} created their project: ${dto.title}`,
            `/app/projects/${projectId}`,
            JSON.stringify({ projectId, traineeId: trainee.id }),
          ],
        );
      }

      return projectId;
    });

    return this.getProjectDetail(user, created);
  }

  async updateProject(user: AuthUser, projectId: string, dto: UpdateProjectDto) {
    const fields: string[] = [];
    const values: unknown[] = [];
    if (dto.title !== undefined) {
      values.push(dto.title);
      fields.push(`title = $${values.length}`);
    }
    if (dto.abstract !== undefined) {
      values.push(dto.abstract);
      fields.push(`abstract = $${values.length}`);
    }
    if (dto.keywords !== undefined) {
      values.push(dto.keywords);
      fields.push(`keywords = $${values.length}::text[]`);
    }
    if (fields.length === 0) {
      return this.getProjectDetail(user, projectId);
    }

    await this.db.withTransaction(async (client) => {
      const context = await this.access.assertProjectViewable(user, projectId, { client, forUpdate: true });
      if (!context.isOwner) {
        throw new ConflictException('Only the project trainee can edit project details');
      }
      const locked = isProjectLockedAfterApproval({
        finalSupervisorApprovedAt: context.project.final_supervisor_approved_at,
        publicationApprovedAt: context.project.publication_approved_at,
        publicationStatus: context.project.publication_status,
        overallStatus: context.project.overall_status,
      });
      if (locked) {
        throw new ConflictException('Project details are locked after final approval or publication');
      }
      const params = [...values, projectId];
      await client.query(`UPDATE public.projects SET ${fields.join(', ')} WHERE id = $${params.length}`, params);
      await this.audit.write(
        {
          actorProfileId: user.id,
          action: 'PROJECT_UPDATED',
          entityType: 'PROJECT',
          entityId: projectId,
          metadata: {
            fields: [
              dto.title !== undefined ? 'title' : null,
              dto.abstract !== undefined ? 'abstract' : null,
              dto.keywords !== undefined ? 'keywords' : null,
            ].filter(Boolean),
          },
        },
        client,
      );
    });

    return this.getProjectDetail(user, projectId);
  }

  async listProjects(user: AuthUser, filters: ListProjectsQueryDto) {
    const page = filters.page ?? 1;
    const limit = filters.limit ?? 20;
    const clauses: string[] = [];
    const params: unknown[] = [];
    const add = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };

    if (user.role === 'HOD') {
      clauses.push(`p.department_id = ANY(${add(user.departmentIds)}::uuid[])`);
    } else if (user.role === 'SUPERVISOR') {
      if (user.supervisorId) {
        clauses.push(
          `EXISTS (
             SELECT 1 FROM public.supervisor_assignments sa
             WHERE sa.trainee_id = p.trainee_id AND sa.is_active = true AND sa.supervisor_id = ${add(user.supervisorId)}::uuid
           )`,
        );
      } else {
        clauses.push('FALSE');
      }
    } else if (user.role === 'TRAINEE') {
      clauses.push(`t.claimed_profile_id = ${add(user.id)}::uuid`);
    }

    if (filters.status) clauses.push(`p.overall_status = ${add(filters.status)}::public.project_overall_status`);
    if (filters.departmentId) clauses.push(`p.department_id = ${add(filters.departmentId)}::uuid`);
    if (filters.search && filters.search.trim().length > 0) {
      const pattern = `%${filters.search.trim()}%`;
      const p = add(pattern);
      clauses.push(
        `(p.title ILIKE ${p} OR p.abstract ILIKE ${p} OR t.full_name ILIKE ${p} OR t.registration_number ILIKE ${p})`,
      );
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const from = `
      FROM public.projects p
      JOIN public.trainees t ON t.id = p.trainee_id
      JOIN public.supervisors s ON s.id = p.supervisor_id
      JOIN public.departments d ON d.id = p.department_id
      JOIN public.academic_years ay ON ay.id = p.academic_year_id
      JOIN public.academic_offerings o ON o.id = p.academic_offering_id
      LEFT JOIN public.programmes pr ON pr.id = o.programme_id
      LEFT JOIN public.technologies te ON te.id = o.technology_id`;

    const countRes = await this.db.query<{ total: number }>(
      `SELECT count(*)::int AS total ${from} ${where}`,
      params,
    );
    const total = countRes.rows[0]?.total ?? 0;

    const limitParam = add(limit);
    const offsetParam = add((page - 1) * limit);
    const rows = await this.db.query(
      `SELECT p.id, p.title, p.overall_status, p.updated_at, p.created_at,
              p.trainee_id, t.registration_number, t.full_name AS trainee_name,
              p.supervisor_id, s.full_name AS supervisor_name,
              p.department_id, d.name AS department_name, d.code AS department_code,
              p.academic_year_id, ay.label AS academic_year_label,
              coalesce(pr.name, te.name) AS academic_track,
              (SELECT count(*)::int FROM public.project_chapters c WHERE c.project_id = p.id) AS chapter_count,
              (SELECT count(*)::int FROM public.project_chapters c WHERE c.project_id = p.id AND c.status = 'DONE') AS chapters_done,
              EXISTS (SELECT 1 FROM public.project_submissions ps WHERE ps.project_id = p.id AND ps.kind = 'FINAL_BOOK') AS has_final_book
       ${from} ${where}
       ORDER BY p.updated_at DESC, p.id ASC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params,
    );
    return { data: rows.rows, meta: { page, limit, total } };
  }

  async getProjectDetail(user: AuthUser, projectId: string) {
    return this.loadDetail(user, projectId, {});
  }

  private async loadDetail(user: AuthUser, projectId: string, options: QueryOptions) {
    const context = await this.access.assertProjectViewable(user, projectId, options);
    const query = this.queryFn(options.client);
    const project = context.project;
    const policy = await this.settings.getSubmissionPolicy(options.client);

    const [metaRows, chapterRows, finalRows, jobRows, historyRows] = await Promise.all([
      query<{
        department_name: string;
        department_code: string;
        qualification_name: string;
        academic_year_label: string;
        academic_track: string | null;
      }>(
        `SELECT d.name AS department_name, d.code AS department_code, ql.name AS qualification_name,
                ay.label AS academic_year_label, coalesce(pr.name, te.name) AS academic_track
         FROM public.projects p
         JOIN public.departments d ON d.id = p.department_id
         JOIN public.qualification_levels ql ON ql.id = p.qualification_level_id
         JOIN public.academic_years ay ON ay.id = p.academic_year_id
         JOIN public.academic_offerings o ON o.id = p.academic_offering_id
         LEFT JOIN public.programmes pr ON pr.id = o.programme_id
         LEFT JOIN public.technologies te ON te.id = o.technology_id
         WHERE p.id = $1`,
        [projectId],
      ),
      query<{
        id: string;
        project_id: string;
        template_id: string;
        position: number;
        title: string;
        is_required: boolean;
        status: string;
        created_at: Date;
        updated_at: Date;
        submission_id: string | null;
        submission_file_name: string | null;
        submission_mime_type: string | null;
        submission_file_size: string | number | null;
        submission_conversion_status: string | null;
        submission_revision_count: number | null;
        submission_submitted_at: Date | null;
      }>(
        `SELECT c.id, c.project_id, c.template_id, c.position, c.title, c.is_required, c.status::text AS status,
                c.created_at, c.updated_at,
                ps.id AS submission_id, ps.file_name AS submission_file_name,
                ps.mime_type AS submission_mime_type, ps.file_size AS submission_file_size,
                ps.conversion_status::text AS submission_conversion_status,
                ps.revision_count AS submission_revision_count, ps.submitted_at AS submission_submitted_at
         FROM public.project_chapters c
         LEFT JOIN public.project_submissions ps ON ps.chapter_id = c.id
         WHERE c.project_id = $1
         ORDER BY c.position ASC`,
        [projectId],
      ),
      query<{
        id: string;
        project_id: string;
        kind: string;
        file_name: string;
        mime_type: string;
        file_size: string | number;
        conversion_status: string;
        revision_count: number;
        submitted_at: Date;
      }>(
        `SELECT id, project_id, kind::text AS kind, file_name, mime_type, file_size,
                conversion_status::text AS conversion_status, revision_count, submitted_at
         FROM public.project_submissions
         WHERE project_id = $1 AND kind = 'FINAL_BOOK'`,
        [projectId],
      ),
      query<{
        id: string;
        chapter_id: string | null;
        kind: string;
        submission_id: string;
        file_name: string;
        status: string;
        attempts: number;
        last_error: string | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT id, chapter_id, kind::text AS kind, submission_id, file_name,
                status::text AS status, attempts, last_error, created_at, updated_at
         FROM public.submission_conversion_jobs
         WHERE project_id = $1 AND status IN ('PENDING', 'PROCESSING')
         ORDER BY created_at DESC`,
        [projectId],
      ),
      query<{
        id: string;
        chapter_id: string | null;
        entity_type: string;
        previous_status: string;
        new_status: string;
        actor_id: string;
        actor_name: string;
        reason: string | null;
        created_at: Date;
      }>(
        `SELECT h.id, h.chapter_id, h.entity_type, h.previous_status, h.new_status,
                h.actor_id, pr.full_name AS actor_name, h.reason, h.created_at
         FROM public.project_status_history h
         JOIN public.profiles pr ON pr.id = h.actor_id
         WHERE h.project_id = $1
         ORDER BY h.created_at DESC, h.id DESC
         LIMIT 100`,
        [projectId],
      ),
    ]);

    const locked = isProjectLockedAfterApproval({
      finalSupervisorApprovedAt: project.final_supervisor_approved_at,
      publicationApprovedAt: project.publication_approved_at,
      publicationStatus: project.publication_status,
      overallStatus: project.overall_status,
    });
    const hasPublicationRow = project.publication_status !== null;
    const assignmentOk = project.has_active_assignment;

    const chapters = chapterRows.map((row) => {
      const reason = chapterSubmissionBlockReason(row.status, policy, locked);
      const blockReason = reason ?? (!assignmentOk ? 'No active supervisor assignment.' : null);
      return {
        ...row,
        submission_file_size: row.submission_file_size === null ? null : Number(row.submission_file_size),
        can_submit: context.isOwner && blockReason === null,
        submit_block_reason: context.isOwner ? blockReason : null,
      };
    });

    const requiredChaptersNotDone = chapters.filter((c) => c.is_required && c.status !== 'DONE').length;
    const rawFinalReason = finalBookBlockReason({
      requiredChaptersNotDone,
      projectLocked: locked,
      hasPublicationRow,
    });
    const finalReason = rawFinalReason ?? (!assignmentOk ? 'No active supervisor assignment.' : null);
    const meta = metaRows[0];
    const finalBookSubmission = finalRows[0] ? { ...finalRows[0], file_size: Number(finalRows[0].file_size) } : null;

    return {
      id: project.id,
      trainee_id: project.trainee_id,
      supervisor_id: project.supervisor_id,
      department_id: project.department_id,
      academic_offering_id: project.academic_offering_id,
      qualification_level_id: project.qualification_level_id,
      academic_year_id: project.academic_year_id,
      title: project.title,
      abstract: project.abstract,
      keywords: project.keywords,
      overall_status: project.overall_status,
      final_supervisor_approved_at: project.final_supervisor_approved_at,
      publication_approved_at: project.publication_approved_at,
      publication_status: project.publication_status,
      created_at: project.created_at,
      updated_at: project.updated_at,
      trainee_name: project.trainee_name,
      trainee_registration_number: project.trainee_registration_number,
      supervisor_name: project.supervisor_name,
      supervisor_email: project.supervisor_email,
      has_active_assignment: assignmentOk,
      department_name: meta?.department_name ?? null,
      department_code: meta?.department_code ?? null,
      qualification_name: meta?.qualification_name ?? null,
      academic_year_label: meta?.academic_year_label ?? null,
      academic_track: meta?.academic_track ?? null,
      submission_policy: {
        max_file_size_bytes: policy.maxFileSizeBytes,
        allowed_extensions: policy.allowedExtensions,
        allow_replace_while_pending: policy.allowReplaceWhilePending,
        conversion_mode: policy.conversionMode,
      },
      permissions: {
        is_owner: context.isOwner,
        can_edit_metadata: context.isOwner && !locked,
        can_submit_final_book: context.isOwner && finalReason === null,
        final_book_block_reason: context.isOwner ? finalReason : null,
      },
      chapters,
      final_book_submission: finalBookSubmission,
      pending_conversion_jobs: jobRows,
      status_history: historyRows,
    };
  }
}
