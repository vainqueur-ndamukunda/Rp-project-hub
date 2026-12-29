import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { AuthUser } from '../auth/auth.types';
import { DatabaseService } from '../database/database.service';

export interface ProjectAccessRow {
  id: string;
  trainee_id: string;
  supervisor_id: string;
  department_id: string;
  academic_offering_id: string;
  qualification_level_id: string;
  academic_year_id: string;
  title: string;
  abstract: string;
  keywords: string[];
  overall_status: string;
  final_supervisor_approved_at: Date | null;
  publication_approved_at: Date | null;
  created_at: Date;
  updated_at: Date;
  trainee_profile_id: string | null;
  trainee_name: string;
  trainee_registration_number: string;
  supervisor_profile_id: string | null;
  supervisor_name: string;
  supervisor_email: string;
  has_active_assignment: boolean;
  publication_status: string | null;
}

export interface ProjectAccessContext {
  project: ProjectAccessRow;
  isOwner: boolean;
  canView: boolean;
  canManage: boolean;
}

export function assertActiveAssignment(project: ProjectAccessRow): void {
  if (!project.has_active_assignment) {
    throw new ForbiddenException('Project has no active supervisor assignment');
  }
}

@Injectable()
export class ProjectAccessService {
  constructor(private readonly db: DatabaseService) {}

  async loadProjectForUser(
    user: AuthUser,
    projectId: string,
    options: { client?: PoolClient; forUpdate?: boolean } = {},
  ): Promise<ProjectAccessContext> {
    const sql = `SELECT p.id, p.trainee_id, p.supervisor_id, p.department_id, p.academic_offering_id,
              p.qualification_level_id, p.academic_year_id, p.title, p.abstract, p.keywords,
              p.overall_status::text AS overall_status, p.final_supervisor_approved_at,
              p.publication_approved_at, p.created_at, p.updated_at,
              t.claimed_profile_id AS trainee_profile_id,
              t.full_name AS trainee_name,
              t.registration_number AS trainee_registration_number,
              s.profile_id AS supervisor_profile_id,
              s.full_name AS supervisor_name,
              s.email AS supervisor_email,
              EXISTS (
                SELECT 1 FROM public.supervisor_assignments sa
                WHERE sa.trainee_id = p.trainee_id
                  AND sa.is_active = true
                  AND sa.supervisor_id = p.supervisor_id
              ) AS has_active_assignment,
              rp.status::text AS publication_status
       FROM public.projects p
       JOIN public.trainees t ON t.id = p.trainee_id
       JOIN public.supervisors s ON s.id = p.supervisor_id
       LEFT JOIN public.repository_publications rp ON rp.project_id = p.id
       WHERE p.id = $1
       ${options.forUpdate ? 'FOR UPDATE OF p' : ''}`;
    const result = options.client
      ? await options.client.query<ProjectAccessRow>(sql, [projectId])
      : await this.db.query<ProjectAccessRow>(sql, [projectId]);
    const project = result.rows[0];
    if (!project) throw new NotFoundException('Project not found');

    const isOwner = user.role === 'TRAINEE' && project.trainee_profile_id === user.id;
    const isAdmin = user.role === 'ADMIN';
    const isHodOfDepartment = user.role === 'HOD' && user.departmentIds.includes(project.department_id);
    const isActiveSupervisor =
      user.role === 'SUPERVISOR' &&
      project.supervisor_profile_id === user.id &&
      project.has_active_assignment;
    const canView = isAdmin || isHodOfDepartment || isActiveSupervisor || isOwner;
    return { project, isOwner, canView, canManage: isOwner };
  }

  async assertProjectViewable(
    user: AuthUser,
    projectId: string,
    options: { client?: PoolClient; forUpdate?: boolean } = {},
  ): Promise<ProjectAccessContext> {
    const context = await this.loadProjectForUser(user, projectId, options);
    if (!context.canView) throw new ForbiddenException('You do not have access to this project');
    return context;
  }
}
