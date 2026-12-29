import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PoolClient, QueryResultRow } from 'pg';
import { AuthUser } from '../auth/auth.types';
import { AuditService } from '../common/audit/audit.service';
import { DatabaseService } from '../database/database.service';
import {
  CreateChapterTemplateDto,
  ListChapterTemplatesQueryDto,
  UpdateChapterTemplateDto,
} from './dto/chapter-templates.dto';

interface ChapterTemplateRow extends QueryResultRow {
  id: string;
  department_id: string;
  academic_offering_id: string | null;
  position: number;
  title: string;
  is_required: boolean;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
  department_name: string;
  department_code: string;
  academic_track: string | null;
}

const SELECT_TEMPLATE = `
  SELECT ct.id, ct.department_id, ct.academic_offering_id, ct.position, ct.title,
         ct.is_required, ct.is_active, ct.created_at, ct.updated_at,
         d.name AS department_name, d.code AS department_code,
         coalesce(pr.name, te.name) AS academic_track
  FROM public.chapter_templates ct
  JOIN public.departments d ON d.id = ct.department_id
  LEFT JOIN public.academic_offerings o ON o.id = ct.academic_offering_id
  LEFT JOIN public.programmes pr ON pr.id = o.programme_id
  LEFT JOIN public.technologies te ON te.id = o.technology_id`;

@Injectable()
export class ChapterTemplatesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  private assertDepartmentScope(user: AuthUser, departmentId: string): void {
    if (user.role !== 'ADMIN' && !user.departmentIds.includes(departmentId)) {
      throw new ForbiddenException('Department is outside your assigned scope');
    }
  }

  private isUniqueViolation(err: unknown): boolean {
    return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
  }

  async listTemplates(user: AuthUser, query: ListChapterTemplatesQueryDto) {
    if (query.departmentId) this.assertDepartmentScope(user, query.departmentId);
    const includeInactive = query.includeInactive ?? true;
    const result = await this.db.query<ChapterTemplateRow>(
      `${SELECT_TEMPLATE}
       WHERE ($1::boolean OR ct.department_id = ANY($2::uuid[]))
         AND ($3::uuid IS NULL OR ct.department_id = $3)
         AND ($4::uuid IS NULL OR ct.academic_offering_id = $4)
         AND ($5::boolean OR ct.is_active = true)
       ORDER BY d.name ASC, (ct.academic_offering_id IS NOT NULL) ASC, coalesce(pr.name, te.name) ASC, ct.position ASC`,
      [
        user.role === 'ADMIN',
        user.departmentIds,
        query.departmentId ?? null,
        query.academicOfferingId ?? null,
        includeInactive,
      ],
    );
    return result.rows;
  }

  private async fetchOne(client: PoolClient, id: string): Promise<ChapterTemplateRow> {
    const res = await client.query<ChapterTemplateRow>(`${SELECT_TEMPLATE} WHERE ct.id = $1`, [id]);
    const row = res.rows[0];
    if (!row) throw new NotFoundException('Chapter template not found');
    return row;
  }

  async createTemplate(user: AuthUser, dto: CreateChapterTemplateDto) {
    this.assertDepartmentScope(user, dto.departmentId);
    try {
      return await this.db.withTransaction(async (client) => {
        const dept = await client.query('SELECT id FROM public.departments WHERE id = $1 AND is_active = true', [
          dto.departmentId,
        ]);
        if (!dept.rowCount) throw new BadRequestException('Unknown or inactive department');

        const offeringId = dto.academicOfferingId ?? null;
        if (offeringId) {
          const offering = await client.query(
            'SELECT 1 FROM public.academic_offerings WHERE id = $1 AND department_id = $2 AND is_active = true',
            [offeringId, dto.departmentId],
          );
          if (!offering.rowCount) {
            throw new BadRequestException('Academic offering does not belong to the selected department or is inactive');
          }
        }

        const inserted = await client.query<{ id: string }>(
          `INSERT INTO public.chapter_templates
             (department_id, academic_offering_id, position, title, is_required, is_active)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [
            dto.departmentId,
            offeringId,
            dto.position,
            dto.title,
            dto.isRequired ?? true,
            dto.isActive ?? true,
          ],
        );
        const id = inserted.rows[0]?.id;
        if (!id) throw new Error('Failed to insert chapter template');
        await this.audit.write(
          {
            actorProfileId: user.id,
            action: 'CHAPTER_TEMPLATE_CREATED',
            entityType: 'CHAPTER_TEMPLATE',
            entityId: id,
            metadata: {
              departmentId: dto.departmentId,
              academicOfferingId: offeringId,
              position: dto.position,
              title: dto.title,
              isRequired: dto.isRequired ?? true,
            },
          },
          client,
        );
        return this.fetchOne(client, id);
      });
    } catch (err) {
      if (this.isUniqueViolation(err)) {
        throw new ConflictException('A chapter template already exists at this position for the selected scope');
      }
      throw err;
    }
  }

  async updateTemplate(user: AuthUser, id: string, dto: UpdateChapterTemplateDto) {
    const fields: string[] = [];
    const values: unknown[] = [];
    if (dto.position !== undefined) {
      values.push(dto.position);
      fields.push(`position = $${values.length}`);
    }
    if (dto.title !== undefined) {
      values.push(dto.title);
      fields.push(`title = $${values.length}`);
    }
    if (dto.isRequired !== undefined) {
      values.push(dto.isRequired);
      fields.push(`is_required = $${values.length}`);
    }
    if (dto.isActive !== undefined) {
      values.push(dto.isActive);
      fields.push(`is_active = $${values.length}`);
    }

    try {
      return await this.db.withTransaction(async (client) => {
        const existing = await client.query<{ id: string; department_id: string }>(
          'SELECT id, department_id FROM public.chapter_templates WHERE id = $1 FOR UPDATE',
          [id],
        );
        const row = existing.rows[0];
        if (!row) throw new NotFoundException('Chapter template not found');
        this.assertDepartmentScope(user, row.department_id);
        if (fields.length === 0) return this.fetchOne(client, id);

        values.push(id);
        await client.query(
          `UPDATE public.chapter_templates SET ${fields.join(', ')} WHERE id = $${values.length}`,
          values,
        );
        await this.audit.write(
          {
            actorProfileId: user.id,
            action: 'CHAPTER_TEMPLATE_UPDATED',
            entityType: 'CHAPTER_TEMPLATE',
            entityId: id,
            metadata: {
              fields: [
                dto.position !== undefined ? 'position' : null,
                dto.title !== undefined ? 'title' : null,
                dto.isRequired !== undefined ? 'isRequired' : null,
                dto.isActive !== undefined ? 'isActive' : null,
              ].filter(Boolean),
            },
          },
          client,
        );
        return this.fetchOne(client, id);
      });
    } catch (err) {
      if (this.isUniqueViolation(err)) {
        throw new ConflictException('A chapter template already exists at this position for the selected scope');
      }
      throw err;
    }
  }
}
