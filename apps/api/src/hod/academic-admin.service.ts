import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PoolClient } from 'pg';
import { AuthUser } from '../auth/auth.types';
import { AuditService } from '../common/audit/audit.service';
import { DatabaseService } from '../database/database.service';
import { SettingsService } from '../settings/settings.service';
import { parseCsv } from './csv.util';
import {
  AssignSupervisorDto,
  BulkAssignSupervisorsDto,
  RegisterSupervisorDto,
  RegisterTraineeDto,
} from './dto/hod.dto';

interface OfferingRow {
  id: string;
  department_id: string;
  programme_id: string | null;
  technology_id: string | null;
  qualification_level_id: string;
  is_active: boolean;
  department_name: string;
  qualification_code: string;
}

@Injectable()
export class AcademicAdminService {
  constructor(
    private readonly db: DatabaseService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  private assertDepartmentScope(user: AuthUser, departmentId: string): void {
    if (user.role !== 'ADMIN' && !user.departmentIds.includes(departmentId)) {
      throw new ForbiddenException('Department is outside your assigned scope');
    }
  }

  private async assertAllowedEmailDomain(email: string): Promise<void> {
    const allowedDomains = await this.settings.getConfiguredEmailDomains();
    const domain = email.trim().toLowerCase().split('@')[1];
    if (!domain || !allowedDomains.includes(domain)) {
      throw new BadRequestException('Institutional email domain is not in the configured allow-list');
    }
  }

  private async resolveOffering(
    client: PoolClient,
    input: { academicOfferingId?: string; technologyCode?: string; programmeCode?: string; qualificationLevelCode?: string },
  ): Promise<OfferingRow> {
    if (input.academicOfferingId) {
      const res = await client.query<OfferingRow>(
        `SELECT o.id, o.department_id, o.programme_id, o.technology_id, o.qualification_level_id, o.is_active,
                d.name AS department_name, ql.code AS qualification_code
         FROM public.academic_offerings o
         JOIN public.departments d ON d.id = o.department_id
         JOIN public.qualification_levels ql ON ql.id = o.qualification_level_id
         WHERE o.id = $1`,
        [input.academicOfferingId],
      );
      const row = res.rows[0];
      if (!row || !row.is_active) throw new BadRequestException('Unknown or inactive academic offering');
      return row;
    }

    const qualificationCode = input.qualificationLevelCode?.trim().toUpperCase();
    if (!qualificationCode) throw new BadRequestException('qualification_level_code is required');
    const techCode = input.technologyCode?.trim().toUpperCase();
    const progCode = input.programmeCode?.trim().toUpperCase();
    if (Boolean(techCode) === Boolean(progCode)) {
      throw new BadRequestException('Provide exactly one of technology_code or programme_code');
    }

    const res = await client.query<OfferingRow>(
      `SELECT o.id, o.department_id, o.programme_id, o.technology_id, o.qualification_level_id, o.is_active,
              d.name AS department_name, ql.code AS qualification_code
       FROM public.academic_offerings o
       JOIN public.departments d ON d.id = o.department_id
       JOIN public.qualification_levels ql ON ql.id = o.qualification_level_id
       LEFT JOIN public.technologies te ON te.id = o.technology_id
       LEFT JOIN public.programmes pr ON pr.id = o.programme_id
       WHERE o.is_active = true AND ql.code = $1
         AND ($2::text IS NOT NULL AND upper(te.code) = $2 OR $3::text IS NOT NULL AND upper(pr.code) = $3)`,
      [qualificationCode, techCode ?? null, progCode ?? null],
    );
    const row = res.rows[0];
    if (!row) throw new BadRequestException('No active academic offering matches those codes');
    return row;
  }

  private async resolveAcademicYear(
    client: PoolClient,
    input: { academicYearId?: string; academicYearLabel?: string },
  ): Promise<string> {
    if (input.academicYearId) {
      const res = await client.query('SELECT id FROM public.academic_years WHERE id = $1 AND is_active = true', [input.academicYearId]);
      if (!res.rowCount) throw new BadRequestException('Unknown or inactive academic year');
      return res.rows[0].id as string;
    }
    if (input.academicYearLabel) {
      const res = await client.query('SELECT id FROM public.academic_years WHERE lower(label) = lower($1) AND is_active = true', [input.academicYearLabel.trim()]);
      if (!res.rowCount) throw new BadRequestException(`Unknown or inactive academic year: ${input.academicYearLabel}`);
      return res.rows[0].id as string;
    }
    throw new BadRequestException('Academic year is required');
  }

  private async insertTrainee(
    client: PoolClient,
    actorId: string,
    data: {
      registrationNumber: string;
      fullName: string;
      institutionalEmail: string;
      offering: OfferingRow;
      academicYearId: string;
    },
  ): Promise<string> {
    const res = await client.query<{ id: string }>(
      `INSERT INTO public.trainees
         (registration_number, full_name, institutional_email, department_id, programme_id,
          technology_id, qualification_level_id, academic_offering_id, academic_year_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [
        data.registrationNumber.trim(),
        data.fullName.trim(),
        data.institutionalEmail.trim().toLowerCase(),
        data.offering.department_id,
        data.offering.programme_id,
        data.offering.technology_id,
        data.offering.qualification_level_id,
        data.offering.id,
        data.academicYearId,
        actorId,
      ],
    );
    const created = res.rows[0];
    if (!created) throw new Error('Failed to insert trainee');
    const id = created.id;
    await this.audit.write(
      {
        actorProfileId: actorId,
        action: 'TRAINEE_REGISTERED',
        entityType: 'TRAINEE',
        entityId: id,
        metadata: { registrationNumber: data.registrationNumber },
      },
      client,
    );
    return id;
  }

  async registerTrainee(user: AuthUser, dto: RegisterTraineeDto) {
    await this.assertAllowedEmailDomain(dto.institutionalEmail);
    return this.db.withTransaction(async (client) => {
      const offering = await this.resolveOffering(client, { academicOfferingId: dto.academicOfferingId });
      this.assertDepartmentScope(user, offering.department_id);
      const academicYearId = await this.resolveAcademicYear(client, { academicYearId: dto.academicYearId });

      const dup = await client.query('SELECT 1 FROM public.trainees WHERE lower(registration_number) = lower($1)', [dto.registrationNumber.trim()]);
      if (dup.rowCount && dup.rowCount > 0) {
        throw new ConflictException('Registration number already exists');
      }
      const id = await this.insertTrainee(client, user.id, {
        registrationNumber: dto.registrationNumber,
        fullName: dto.fullName,
        institutionalEmail: dto.institutionalEmail,
        offering,
        academicYearId,
      });
      return { id, registrationNumber: dto.registrationNumber.trim(), departmentId: offering.department_id };
    });
  }

  /** Active reference data needed by HOD/ADMIN forms, scoped to the caller's departments. */
  async getReferenceData(user: AuthUser) {
    const isAdmin = user.role === 'ADMIN';
    const scope = [isAdmin, user.departmentIds];
    const [departments, academicYears, offerings, programmes, technologies, maxWorkload] = await Promise.all([
      this.db.query(
        `SELECT id, code, name FROM public.departments
         WHERE is_active = true AND ($1::boolean OR id = ANY($2::uuid[]))
         ORDER BY name`,
        scope,
      ),
      this.db.query(
        `SELECT id, label, starts_on, ends_on, is_active FROM public.academic_years
         ORDER BY starts_on DESC`,
      ),
      this.db.query(
        `SELECT o.id, o.department_id, d.name AS department_name, d.code AS department_code,
                o.programme_id, pr.name AS programme_name, o.technology_id, te.name AS technology_name,
                o.qualification_level_id, ql.name AS qualification_name, ql.code AS qualification_code
         FROM public.academic_offerings o
         JOIN public.departments d ON d.id = o.department_id
         JOIN public.qualification_levels ql ON ql.id = o.qualification_level_id
         LEFT JOIN public.programmes pr ON pr.id = o.programme_id
         LEFT JOIN public.technologies te ON te.id = o.technology_id
         WHERE o.is_active = true AND ($1::boolean OR o.department_id = ANY($2::uuid[]))
         ORDER BY d.name, coalesce(pr.name, te.name)`,
        scope,
      ),
      this.db.query(
        `SELECT id, department_id, code, name FROM public.programmes
         WHERE is_active = true AND ($1::boolean OR department_id = ANY($2::uuid[]))
         ORDER BY name`,
        scope,
      ),
      this.db.query(
        `SELECT id, department_id, code, name FROM public.technologies
         WHERE is_active = true AND ($1::boolean OR department_id = ANY($2::uuid[]))
         ORDER BY name`,
        scope,
      ),
      this.settings.getMaxWorkload(),
    ]);
    return {
      departments: departments.rows,
      academicYears: academicYears.rows,
      offerings: offerings.rows,
      programmes: programmes.rows,
      technologies: technologies.rows,
      maxWorkload,
    };
  }

  async listTrainees(user: AuthUser, limit = 50, offset = 0) {
    return this.db.query(
      `SELECT t.id, t.registration_number, t.full_name, t.institutional_email, t.claimed_at,
              t.department_id, t.programme_id, t.technology_id, d.name AS department_name,
              coalesce(pr.name, te.name) AS academic_track, ql.name AS qualification_level,
              ay.label AS academic_year
       FROM public.trainees t
       JOIN public.departments d ON d.id = t.department_id
       JOIN public.qualification_levels ql ON ql.id = t.qualification_level_id
       JOIN public.academic_years ay ON ay.id = t.academic_year_id
       LEFT JOIN public.programmes pr ON pr.id = t.programme_id
       LEFT JOIN public.technologies te ON te.id = t.technology_id
       WHERE ($1::boolean OR t.department_id = ANY($2::uuid[]))
       ORDER BY t.created_at DESC LIMIT $3 OFFSET $4`,
      [user.role === 'ADMIN', user.departmentIds, Math.min(Math.max(limit, 1), 200), Math.max(offset, 0)],
    ).then((r) => r.rows);
  }

  async importTrainees(user: AuthUser, csvText: string, dryRun: boolean) {
    let parsed: { headers: string[]; rows: Record<string, string>[] };
    try {
      parsed = parseCsv(csvText);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : 'Invalid CSV');
    }

    const errors: { row: number; message: string }[] = [];
    const prepared: {
      row: number;
      registrationNumber: string;
      fullName: string;
      institutionalEmail: string;
      offering: OfferingRow;
      academicYearId: string;
    }[] = [];
    const seenRegistrations = new Set<string>();
    const allowedDomains = await this.settings.getConfiguredEmailDomains();

    // Resolve reference data in one client without opening a write transaction.
    const client = await this.db.getPool().connect();
    try {
      for (const [i, r] of parsed.rows.entries()) {
        const rowNumber = i + 2; // 1-based including header
        const reg = (r.registration_number ?? '').trim();
        const name = (r.full_name ?? '').trim();
        const email = (r.institutional_email ?? '').trim().toLowerCase();
        try {
          if (!/^[A-Za-z0-9/-]{3,64}$/.test(reg)) throw new Error('Invalid registration_number');
          if (!name || name.length > 200) throw new Error('Invalid full_name');
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Invalid institutional_email');
          const emailDomain = email.split('@')[1] ?? '';
          if (!allowedDomains.includes(emailDomain)) throw new Error('Institutional email domain not allowed');
          const key = reg.toLowerCase();
          if (seenRegistrations.has(key)) throw new Error('Duplicate registration_number within file');
          seenRegistrations.add(key);

          const offering = await this.resolveOffering(client, {
            academicOfferingId: r.academic_offering_id,
            technologyCode: r.technology_code,
            programmeCode: r.programme_code,
            qualificationLevelCode: r.qualification_level_code,
          });
          this.assertDepartmentScope(user, offering.department_id);
          const academicYearId = await this.resolveAcademicYear(client, {
            academicYearId: r.academic_year_id,
            academicYearLabel: r.academic_year_label,
          });
          const dup = await client.query('SELECT 1 FROM public.trainees WHERE lower(registration_number) = lower($1)', [reg]);
          if (dup.rowCount && dup.rowCount > 0) throw new Error('Registration number already exists in database');

          prepared.push({ row: rowNumber, registrationNumber: reg, fullName: name, institutionalEmail: email, offering, academicYearId });
        } catch (err) {
          errors.push({ row: rowNumber, message: err instanceof Error ? err.message : 'Validation failed' });
        }
      }
    } finally {
      client.release();
    }

    const report = {
      totalRows: parsed.rows.length,
      validRows: prepared.length,
      invalidRows: errors.length,
      errors,
      preview: prepared.map((p) => ({
        row: p.row,
        registrationNumber: p.registrationNumber,
        fullName: p.fullName,
        institutionalEmail: p.institutionalEmail,
        department: p.offering.department_name,
      })),
    };

    if (dryRun || errors.length > 0) {
      if (!dryRun) {
        throw new BadRequestException({ message: 'Import validation failed; no rows were written', report });
      }
      return report;
    }

    const createdIds = await this.db.withTransaction(async (tx) => {
      const ids: string[] = [];
      for (const p of prepared) {
        ids.push(await this.insertTrainee(tx, user.id, p));
      }
      await this.audit.write(
        { actorProfileId: user.id, action: 'TRAINEE_IMPORT_COMMITTED', entityType: 'TRAINEE', metadata: { count: ids.length } },
        tx,
      );
      return ids;
    });
    return { ...report, createdIds };
  }

  async registerSupervisor(user: AuthUser, dto: RegisterSupervisorDto) {
    await this.assertAllowedEmailDomain(dto.email);
    this.assertDepartmentScope(user, dto.departmentId);
    return this.db.withTransaction(async (client) => {
      const dept = await client.query('SELECT id FROM public.departments WHERE id = $1 AND is_active = true', [dto.departmentId]);
      if (!dept.rowCount) throw new BadRequestException('Unknown or inactive department');

      if (dto.programmeId) {
        const p = await client.query('SELECT 1 FROM public.programmes WHERE id = $1 AND department_id = $2 AND is_active = true', [dto.programmeId, dto.departmentId]);
        if (!p.rowCount) throw new BadRequestException('Programme does not belong to department');
      }
      if (dto.technologyId) {
        const t = await client.query('SELECT 1 FROM public.technologies WHERE id = $1 AND department_id = $2 AND is_active = true', [dto.technologyId, dto.departmentId]);
        if (!t.rowCount) throw new BadRequestException('Technology does not belong to department');
      }
      if (dto.employeeNumber) {
        const dup = await client.query('SELECT 1 FROM public.supervisors WHERE lower(employee_number) = lower($1)', [dto.employeeNumber.trim()]);
        if (dup.rowCount && dup.rowCount > 0) throw new ConflictException('Employee number already exists');
      }

      const res = await client.query<{ id: string }>(
        `INSERT INTO public.supervisors
           (employee_number, full_name, email, department_id, programme_id, technology_id,
            max_workload_override, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [
          dto.employeeNumber?.trim() ?? null,
          dto.fullName.trim(),
          dto.email.trim().toLowerCase(),
          dto.departmentId,
          dto.programmeId ?? null,
          dto.technologyId ?? null,
          dto.maxWorkloadOverride ?? null,
          user.id,
        ],
      );
      const created = res.rows[0];
      if (!created) throw new Error('Failed to insert supervisor');
      const id = created.id;
      await this.audit.write(
        { actorProfileId: user.id, action: 'SUPERVISOR_REGISTERED', entityType: 'SUPERVISOR', entityId: id, metadata: { employeeNumber: dto.employeeNumber ?? null } },
        client,
      );
      return { id, fullName: dto.fullName.trim() };
    });
  }

  async listAssignments(user: AuthUser) {
    const result = await this.db.query(
      `SELECT sa.id, sa.trainee_id, t.registration_number, t.full_name AS trainee_name,
              t.department_id, d.name AS department_name,
              sa.supervisor_id, s.full_name AS supervisor_name,
              sa.is_active, sa.assigned_at, sa.closed_at, sa.close_reason
       FROM public.supervisor_assignments sa
       JOIN public.trainees t ON t.id = sa.trainee_id
       JOIN public.supervisors s ON s.id = sa.supervisor_id
       JOIN public.departments d ON d.id = t.department_id
       WHERE ($1::boolean OR t.department_id = ANY($2::uuid[]))
       ORDER BY sa.is_active DESC, sa.assigned_at DESC
       LIMIT 300`,
      [user.role === 'ADMIN', user.departmentIds],
    );
    return result.rows;
  }

  async listSupervisors(user: AuthUser) {
    const result = await this.db.query(
      `SELECT s.id, s.employee_number, s.full_name, s.email, s.department_id, s.programme_id,
              s.technology_id, s.max_workload_override, s.is_active, s.profile_id,
              d.name AS department_name,
              coalesce(pr.name, te.name) AS academic_track,
              (SELECT count(*)::int FROM public.supervisor_assignments sa
               WHERE sa.supervisor_id = s.id AND sa.is_active = true) AS active_workload
       FROM public.supervisors s
       JOIN public.departments d ON d.id = s.department_id
       LEFT JOIN public.programmes pr ON pr.id = s.programme_id
       LEFT JOIN public.technologies te ON te.id = s.technology_id
       WHERE ($1::boolean OR s.department_id = ANY($2::uuid[]))
       ORDER BY s.created_at DESC`,
      [user.role === 'ADMIN', user.departmentIds],
    );
    return result.rows;
  }

  private async assignOne(client: PoolClient, user: AuthUser, dto: AssignSupervisorDto) {
    // Lock supervisor row first to serialize concurrent workload checks.
    const supRes = await client.query<{
      id: string; profile_id: string | null; full_name: string; department_id: string;
      programme_id: string | null; technology_id: string | null;
      max_workload_override: number | null; is_active: boolean;
    }>(
      `SELECT id, profile_id, full_name, department_id, programme_id, technology_id,
              max_workload_override, is_active
       FROM public.supervisors WHERE id = $1 FOR UPDATE`,
      [dto.supervisorId],
    );
    const sup = supRes.rows[0];
    if (!sup) throw new BadRequestException('Unknown supervisor');
    this.assertDepartmentScope(user, sup.department_id);
    if (!sup.is_active) throw new ConflictException('Supervisor is inactive');

    const trRes = await client.query<{
      id: string; full_name: string; department_id: string;
      programme_id: string | null; technology_id: string | null; claimed_profile_id: string | null;
    }>(
      `SELECT id, full_name, department_id, programme_id, technology_id, claimed_profile_id
       FROM public.trainees WHERE id = $1`,
      [dto.traineeId],
    );
    const tr = trRes.rows[0];
    if (!tr) throw new BadRequestException('Unknown trainee');
    this.assertDepartmentScope(user, tr.department_id);
    if (sup.department_id !== tr.department_id) throw new BadRequestException('Supervisor department does not match trainee department');
    if (sup.programme_id && sup.programme_id !== tr.programme_id) throw new BadRequestException('Supervisor programme scope does not match trainee');
    if (sup.technology_id && sup.technology_id !== tr.technology_id) throw new BadRequestException('Supervisor technology scope does not match trainee');

    const currentRes = await client.query<{ id: string; supervisor_id: string }>(
      `SELECT id, supervisor_id FROM public.supervisor_assignments WHERE trainee_id = $1 AND is_active = true`,
      [tr.id],
    );
    const current = currentRes.rows[0] ?? null;
    if (current?.supervisor_id === sup.id) {
      throw new ConflictException('Trainee is already assigned to this supervisor');
    }

    const cap = Math.min(sup.max_workload_override ?? Infinity, await this.settings.getMaxWorkload(client));
    const loadRes = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM public.supervisor_assignments WHERE supervisor_id = $1 AND is_active = true`,
      [sup.id],
    );
    const activeLoad = loadRes.rows[0]?.count ?? 0;
    if (activeLoad >= cap) {
      throw new ConflictException(`Supervisor workload cap reached (${cap})`);
    }

    let previousAssignmentId: string | null = null;
    if (current) {
      previousAssignmentId = current.id;
      await client.query(
        `UPDATE public.supervisor_assignments
         SET is_active = false, closed_at = now(), close_reason = $1
         WHERE id = $2`,
        [dto.reason ?? 'Reassigned by HOD/ADMIN', current.id],
      );
    }

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO public.supervisor_assignments (trainee_id, supervisor_id, assigned_by)
       VALUES ($1, $2, $3) RETURNING id`,
      [tr.id, sup.id, user.id],
    );
    const insertedRow = inserted.rows[0];
    if (!insertedRow) throw new Error('Failed to insert supervisor assignment');
    const assignmentId = insertedRow.id;

    // Keep existing project's supervisor consistent (DB trigger enforces this).
    await client.query(
      `UPDATE public.projects SET supervisor_id = $1 WHERE trainee_id = $2`,
      [sup.id, tr.id],
    );

    await this.audit.write(
      {
        actorProfileId: user.id,
        action: 'SUPERVISOR_ASSIGNED',
        entityType: 'SUPERVISOR_ASSIGNMENT',
        entityId: assignmentId,
        metadata: { traineeId: tr.id, supervisorId: sup.id, previousAssignmentId },
      },
      client,
    );
    if (sup.profile_id) {
      await client.query(
        `INSERT INTO public.notifications (recipient_id, type, title, body, link, metadata)
         VALUES ($1, 'ASSIGNMENT', $2, $3, $4, $5::jsonb)`,
        [
          sup.profile_id,
          'New trainee assigned',
          `${tr.full_name} has been assigned to you for supervision.`,
          '/supervisor/assignments',
          JSON.stringify({ assignmentId, traineeId: tr.id }),
        ],
      );
    }
    return { assignmentId, traineeId: tr.id, supervisorId: sup.id, previousAssignmentId };
  }

  async assignSupervisor(user: AuthUser, dto: AssignSupervisorDto) {
    return this.db.withTransaction((client) => this.assignOne(client, user, dto));
  }

  async bulkAssignSupervisors(user: AuthUser, dto: BulkAssignSupervisorsDto) {
    class BulkAssignmentError extends Error {
      constructor(public readonly report: { index: number; ok: boolean; error?: string; result?: unknown }[]) {
        super('Bulk assignment failed; all items were rolled back');
      }
    }
    try {
      const results = await this.db.withTransaction(async (client) => {
        const report: { index: number; ok: boolean; error?: string; result?: unknown }[] = [];
        for (const [i, item] of dto.items.entries()) {
          try {
            const result = await this.assignOne(client, user, item);
            report.push({ index: i, ok: true, result });
          } catch (err) {
            report.push({ index: i, ok: false, error: err instanceof Error ? err.message : 'Assignment failed' });
            // Throw so the entire transaction rolls back; no partial state can commit.
            throw new BulkAssignmentError(report);
          }
        }
        return report;
      });
      return { total: dto.items.length, committed: true, results };
    } catch (err) {
      if (err instanceof BulkAssignmentError) {
        throw new BadRequestException({
          message: 'Bulk assignment failed; all items were rolled back',
          report: err.report,
        });
      }
      throw err;
    }
  }
}
