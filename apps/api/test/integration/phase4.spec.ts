import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import dotenv from 'dotenv';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { Pool } from 'pg';
import request from 'supertest';
import JSZip from 'jszip';
import { vi } from 'vitest';

const integrationEnvPath =
  process.env.INTEGRATION_ENV_PATH ??
  (existsSync(join(__dirname, '../../.env.local'))
    ? join(__dirname, '../../.env.local')
    : join(__dirname, '../../.env'));
dotenv.config({ path: integrationEnvPath });

const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const databaseUrl = process.env.DATABASE_URL;

const isLocalSupabase = Boolean(url && /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url));
const hasEnv =
  Boolean(url && anonKey && serviceKey && databaseUrl) &&
  (isLocalSupabase || process.env.ALLOW_HOSTED_INTEGRATION_TESTS === 'true');
const describeIntegration = hasEnv ? describe : describe.skip;

const TEST_PASSWORD = 'Phase4TestPassword!';
const SUFFIX = Date.now().toString().slice(-8);
const BUCKET = 'submissions';

const EEE_DEPT = '20000000-0000-0000-0000-000000000001';
const BC_DEPT = '20000000-0000-0000-0000-000000000002';
const ELT_OFFERING = '50000000-0000-0000-0000-000000000001';
const BC_OFFERING = '50000000-0000-0000-0000-000000000003';
const ELT_TECH = '30000000-0000-0000-0000-000000000001';
const BC_TECH = '30000000-0000-0000-0000-000000000003';
const QUALIFICATION_BTECH = '40000000-0000-0000-0000-000000000001';
const ACADEMIC_YEAR = '60000000-0000-0000-0000-000000000001';

const PDF_MIME = 'application/pdf';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const POLICY_KEYS = [
  'upload.max_file_size_bytes',
  'upload.allowed_extensions',
  'submission.allow_replace_while_pending',
  'conversion.mode',
] as const;

const DEFAULT_POLICY: Record<(typeof POLICY_KEYS)[number], unknown> = {
  'upload.max_file_size_bytes': 20_971_520,
  'upload.allowed_extensions': ['pdf', 'docx'],
  'submission.allow_replace_while_pending': false,
  'conversion.mode': 'sync',
};

interface AuthBootstrap {
  id: string;
  email: string;
  token: string;
}

function buildPdf(tag: string): Buffer {
  return Buffer.from(
    `%PDF-1.4\n% ${tag}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n`,
    'latin1',
  );
}

async function buildDocx(tag: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${tag}</w:t></w:r></w:p></w:body></w:document>`,
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

describeIntegration('Phase 4: projects, templates, submission engine, cleanup worker and policy', () => {
  let app: INestApplication;
  let service: SupabaseClient;
  let anon: SupabaseClient;
  let pool: Pool;
  let worker: import('../../src/storage-cleanup/phase4-worker.service').Phase4WorkerService;
  let converterStub: { toPdf: ReturnType<typeof vi.fn> };

  const createdAuthUserIds: string[] = [];
  const createdProfileIds: string[] = [];
  const createdTraineeIds: string[] = [];
  const createdSupervisorIds: string[] = [];
  const createdTemplateIds: string[] = [];
  const createdPaths = new Set<string>();
  const permanentPaths = new Set<string>();
  let policySnapshot: { key: string; value: unknown; updated_by: string | null }[] = [];
  let projectIds: string[] = [];

  let admin: AuthBootstrap;
  let hodEee: AuthBootstrap;
  let hodBc: AuthBootstrap;
  let traineeA: AuthBootstrap;
  let traineeB: AuthBootstrap;
  let traineeNoAssign: AuthBootstrap;
  let traineeBc: AuthBootstrap;
  let supA: AuthBootstrap;
  let supOther: AuthBootstrap;
  let supBc: AuthBootstrap;
  let supAId: string;
  let supOtherId: string;
  let supBcId: string;
  let traineeAId: string;
  let traineeBId: string;
  let traineeBcId: string;

  let inactiveTemplateId: string;
  let offeringTemplateId: string;
  let projectA: Record<string, any>;
  let projectB: Record<string, any>;
  let projectBc: Record<string, any>;
  let chaptersA: Record<string, any>[] = [];
  let submission1Id: string;
  let submission1Paths: { original_path: string; review_pdf_path: string };
  let submission2Id: string;
  let submission2Paths: { original_path: string; review_pdf_path: string };
  let chapter2SubmissionId: string;
  let chapter3SubmissionId: string;
  let finalSubmission2Id: string;

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function signIn(email: string): Promise<string> {
    const client = createClient(url!, anonKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await client.auth.signInWithPassword({ email, password: TEST_PASSWORD });
    if (error || !data.session) throw new Error(`Sign-in failed for ${email}: ${error?.message}`);
    return data.session.access_token;
  }

  async function createAuthProfile(
    role: 'ADMIN' | 'HOD' | 'SUPERVISOR' | 'TRAINEE',
    slug: string,
    fullName: string,
    departmentId?: string,
  ): Promise<AuthBootstrap> {
    const email = `p4-${slug}-${SUFFIX}@example.test`;
    const { data, error } = await service.auth.admin.createUser({
      email,
      password: TEST_PASSWORD,
      email_confirm: true,
    });
    if (error || !data.user) throw new Error(`Failed to create auth user ${email}: ${error?.message}`);
    createdAuthUserIds.push(data.user.id);
    createdProfileIds.push(data.user.id);
    await pool.query(
      'INSERT INTO public.profiles (id, full_name, email, role) VALUES ($1, $2, $3, $4)',
      [data.user.id, fullName, email, role],
    );
    if (role === 'HOD' && departmentId) {
      await pool.query(
        `INSERT INTO public.department_memberships (profile_id, department_id, role_in_department)
         VALUES ($1, $2, 'HOD')`,
        [data.user.id, departmentId],
      );
    }
    return { id: data.user.id, email, token: await signIn(email) };
  }

  async function createSupervisor(
    user: AuthBootstrap,
    departmentId: string,
    technologyId: string,
    slug: string,
  ): Promise<string> {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO public.supervisors
         (profile_id, employee_number, full_name, email, department_id, technology_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        user.id,
        `P4-SUP-${slug}-${SUFFIX}`,
        `P4 Supervisor ${slug}`,
        user.email,
        departmentId,
        technologyId,
        admin.id,
      ],
    );
    const id = res.rows[0]?.id;
    if (!id) throw new Error('Failed to create supervisor fixture');
    createdSupervisorIds.push(id);
    return id;
  }

  async function createTrainee(
    user: AuthBootstrap,
    opts: {
      registrationNumber: string;
      departmentId: string;
      technologyId: string;
      offeringId: string;
    },
  ): Promise<string> {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO public.trainees
         (registration_number, full_name, institutional_email, department_id, technology_id,
          qualification_level_id, academic_offering_id, academic_year_id,
          claimed_profile_id, claimed_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), $10)
       RETURNING id`,
      [
        opts.registrationNumber,
        `P4 Trainee ${opts.registrationNumber}`,
        user.email,
        opts.departmentId,
        opts.technologyId,
        QUALIFICATION_BTECH,
        opts.offeringId,
        ACADEMIC_YEAR,
        user.id,
        admin.id,
      ],
    );
    const id = res.rows[0]?.id;
    if (!id) throw new Error('Failed to create trainee fixture');
    createdTraineeIds.push(id);
    return id;
  }

  async function assign(traineeId: string, supervisorId: string): Promise<void> {
    await pool.query(
      `INSERT INTO public.supervisor_assignments (trainee_id, supervisor_id, assigned_by)
       VALUES ($1, $2, $3)`,
      [traineeId, supervisorId, admin.id],
    );
  }

  function putPolicy(key: string, value: unknown) {
    return http()
      .put(`/api/v1/admin/settings/${key}`)
      .set(auth(admin.token))
      .send({ value });
  }

  async function setPolicy(key: string, value: unknown): Promise<void> {
    await putPolicy(key, value).expect(200);
  }

  async function initiateUpload(
    token: string,
    targetPath: string,
    fileName: string,
    buffer: Buffer,
    mimeType: string,
  ) {
    const res = await http()
      .post(targetPath)
      .set(auth(token))
      .send({ fileName, fileSize: buffer.length, mimeType })
      .expect(201);
    createdPaths.add(res.body.path as string);
    return res.body as {
      uploadId: string;
      bucket: string;
      path: string;
      token: string;
      signedUrl: string;
      fileName: string;
      mimeType: string;
    };
  }

  async function uploadToSigned(
    init: { bucket: string; path: string; token: string },
    buffer: Buffer,
    mimeType: string,
  ): Promise<void> {
    const { error } = await anon.storage
      .from(init.bucket)
      .uploadToSignedUrl(init.path, init.token, buffer, {
        contentType: mimeType,
        upsert: false,
      });
    if (error) throw new Error(`Signed upload failed: ${error.message}`);
  }

  async function initiateAndUpload(
    token: string,
    targetPath: string,
    fileName: string,
    buffer: Buffer,
    mimeType: string,
  ) {
    const init = await initiateUpload(token, targetPath, fileName, buffer, mimeType);
    await uploadToSigned(init, buffer, mimeType);
    return init;
  }

  async function drainCleanup(maxPasses = 10) {
    const totals = {
      expiredStaging: 0,
      claimed: 0,
      deleted: 0,
      cancelled: 0,
      retried: 0,
      dead: 0,
      purged: 0,
    };
    for (let i = 0; i < maxPasses; i++) {
      const summary = await worker.runCleanupPass();
      for (const key of Object.keys(totals) as (keyof typeof totals)[]) {
        totals[key] += summary[key];
      }
      if (summary.claimed === 0) break;
    }
    return totals;
  }

  async function fetchBuffer(signedUrl: string): Promise<Buffer> {
    const res = await fetch(signedUrl);
    expect(res.status).toBe(200);
    return Buffer.from(await res.arrayBuffer());
  }

  beforeAll(async () => {
    process.env.THROTTLE_LIMIT = '1000';
    process.env.CLEANUP_ENABLED = 'false';
    process.env.CLEANUP_BATCH_SIZE = '50';
    process.env.SOFFICE_BINARY_PATH = join(__dirname, 'does-not-exist-soffice');

    const { AppModule } = await import('../../src/app.module');
    const { AllExceptionsFilter } = await import('../../src/common/filters/all-exceptions.filter');
    const { DOCUMENT_CONVERTER } = await import('../../src/submissions/conversion.service');
    const { Phase4WorkerService } = await import('../../src/storage-cleanup/phase4-worker.service');
    converterStub = { toPdf: vi.fn() };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DOCUMENT_CONVERTER)
      .useValue(converterStub)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix(process.env.API_PREFIX ?? 'api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    worker = app.get(Phase4WorkerService);

    service = createClient(url!, serviceKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    anon = createClient(url!, anonKey!, { auth: { persistSession: false, autoRefreshToken: false } });
    pool = new Pool({ connectionString: databaseUrl! });

    const snapshot = await pool.query<{ key: string; value: unknown; updated_by: string | null }>(
      'SELECT key, value, updated_by FROM public.system_settings WHERE key = ANY($1::text[])',
      [POLICY_KEYS],
    );
    policySnapshot = snapshot.rows;
    for (const key of POLICY_KEYS) {
      await pool.query(
        `UPDATE public.system_settings SET value = $1::jsonb WHERE key = $2`,
        [JSON.stringify(DEFAULT_POLICY[key]), key],
      );
    }

    admin = await createAuthProfile('ADMIN', 'admin', 'P4 Admin');
    hodEee = await createAuthProfile('HOD', 'hod-eee', 'P4 HOD EEE', EEE_DEPT);
    hodBc = await createAuthProfile('HOD', 'hod-bc', 'P4 HOD BC', BC_DEPT);

    supA = await createAuthProfile('SUPERVISOR', 'sup-a', 'P4 Supervisor A');
    supOther = await createAuthProfile('SUPERVISOR', 'sup-other', 'P4 Supervisor Other');
    supBc = await createAuthProfile('SUPERVISOR', 'sup-bc', 'P4 Supervisor BC');
    supAId = await createSupervisor(supA, EEE_DEPT, ELT_TECH, 'A');
    supOtherId = await createSupervisor(supOther, EEE_DEPT, ELT_TECH, 'OTHER');
    supBcId = await createSupervisor(supBc, BC_DEPT, BC_TECH, 'BC');

    traineeA = await createAuthProfile('TRAINEE', 'trainee-a', 'P4 Trainee A');
    traineeB = await createAuthProfile('TRAINEE', 'trainee-b', 'P4 Trainee B');
    traineeNoAssign = await createAuthProfile('TRAINEE', 'trainee-noassign', 'P4 Trainee Unassigned');
    traineeBc = await createAuthProfile('TRAINEE', 'trainee-bc', 'P4 Trainee BC');

    traineeAId = await createTrainee(traineeA, {
      registrationNumber: `P4-A-${SUFFIX}`,
      departmentId: EEE_DEPT,
      technologyId: ELT_TECH,
      offeringId: ELT_OFFERING,
    });
    traineeBId = await createTrainee(traineeB, {
      registrationNumber: `P4-B-${SUFFIX}`,
      departmentId: EEE_DEPT,
      technologyId: ELT_TECH,
      offeringId: ELT_OFFERING,
    });
    await createTrainee(traineeNoAssign, {
      registrationNumber: `P4-NO-${SUFFIX}`,
      departmentId: EEE_DEPT,
      technologyId: ELT_TECH,
      offeringId: ELT_OFFERING,
    });
    traineeBcId = await createTrainee(traineeBc, {
      registrationNumber: `P4-BC-${SUFFIX}`,
      departmentId: BC_DEPT,
      technologyId: BC_TECH,
      offeringId: BC_OFFERING,
    });

    await assign(traineeAId, supAId);
    await assign(traineeBId, supOtherId);
    await assign(traineeBcId, supBcId);
  }, 90000);

  afterAll(async () => {
    try {
      if (pool) {
        if (createdTraineeIds.length > 0) {
          const projects = await pool.query<{ id: string }>(
            'SELECT id FROM public.projects WHERE trainee_id = ANY($1::uuid[])',
            [createdTraineeIds],
          );
          projectIds = projects.rows.map((r) => r.id);
        }

        if (projectIds.length > 0) {
          const dbPaths = await pool.query<{ path: string }>(
            `SELECT original_path AS path FROM public.project_submissions WHERE project_id = ANY($1::uuid[])
             UNION SELECT review_pdf_path FROM public.project_submissions WHERE project_id = ANY($1::uuid[])
             UNION SELECT staging_path FROM public.staging_uploads WHERE project_id = ANY($1::uuid[])
             UNION SELECT original_path FROM public.submission_conversion_jobs WHERE project_id = ANY($1::uuid[])
             UNION SELECT review_pdf_path FROM public.submission_conversion_jobs WHERE project_id = ANY($1::uuid[])`,
            [projectIds],
          );
          for (const row of dbPaths.rows) createdPaths.add(row.path);
        }
        for (const path of permanentPaths) createdPaths.add(path);
        const allPaths = [...createdPaths].filter((p) => p.length > 0);
        if (service && allPaths.length > 0) {
          for (let i = 0; i < allPaths.length; i += 50) {
            await service.storage.from(BUCKET).remove(allPaths.slice(i, i + 50));
          }
        }
        if (allPaths.length > 0) {
          await pool.query(
            `DELETE FROM public.storage_cleanup_queue WHERE bucket = $1 AND path = ANY($2::text[])`,
            [BUCKET, allPaths],
          );
        }
        await pool.query(`DELETE FROM public.storage_cleanup_queue WHERE bucket LIKE 'p4-missing-bucket-%'`);

        if (projectIds.length > 0) {
          await pool.query('DELETE FROM public.repository_publications WHERE project_id = ANY($1::uuid[])', [
            projectIds,
          ]);
        }
        await pool.query(
          `DELETE FROM public.notifications
           WHERE recipient_id = ANY($1::uuid[])
              OR ($2::text[] IS NOT NULL AND metadata->>'projectId' = ANY($2::text[]))`,
          [createdProfileIds, projectIds],
        );
        if (projectIds.length > 0) {
          await pool.query('DELETE FROM public.project_submissions WHERE project_id = ANY($1::uuid[])', [
            projectIds,
          ]);
          await pool.query('DELETE FROM public.submission_conversion_jobs WHERE project_id = ANY($1::uuid[])', [
            projectIds,
          ]);
          await pool.query('DELETE FROM public.staging_uploads WHERE project_id = ANY($1::uuid[])', [projectIds]);
          await pool.query('DELETE FROM public.project_status_history WHERE project_id = ANY($1::uuid[])', [
            projectIds,
          ]);
          await pool.query('DELETE FROM public.projects WHERE id = ANY($1::uuid[])', [projectIds]);
        }
        if (createdTraineeIds.length > 0) {
          await pool.query('DELETE FROM public.supervisor_assignments WHERE trainee_id = ANY($1::uuid[])', [
            createdTraineeIds,
          ]);
          await pool.query('DELETE FROM public.trainees WHERE id = ANY($1::uuid[])', [createdTraineeIds]);
        }
        if (createdSupervisorIds.length > 0) {
          await pool.query('DELETE FROM public.supervisors WHERE id = ANY($1::uuid[])', [createdSupervisorIds]);
        }
        if (createdTemplateIds.length > 0) {
          await pool.query('DELETE FROM public.chapter_templates WHERE id = ANY($1::uuid[])', [
            createdTemplateIds,
          ]);
        }
        if (createdProfileIds.length > 0) {
          await pool.query(
            `DELETE FROM public.audit_logs
             WHERE actor_profile_id = ANY($1::uuid[])
                OR ($2::text[] IS NOT NULL AND metadata->>'projectId' = ANY($2::text[]))`,
            [createdProfileIds, projectIds],
          );
        }
        for (const row of policySnapshot) {
          await pool.query(
            `UPDATE public.system_settings SET value = $1::jsonb, updated_by = $2 WHERE key = $3`,
            [JSON.stringify(row.value), row.updated_by, row.key],
          );
        }
      }
    } finally {
      if (service) {
        for (const id of createdAuthUserIds) {
          await service.auth.admin.deleteUser(id).catch(() => undefined);
        }
      }
      if (app) await app.close();
      if (pool) await pool.end();
    }
  }, 90000);

  it('manages chapter templates with HOD/ADMIN scope, conflict handling and audit trail', async () => {
    const list = await http()
      .get(`/api/v1/chapter-templates?departmentId=${EEE_DEPT}&includeInactive=true`)
      .set(auth(hodEee.token))
      .expect(200);
    expect(list.body.length).toBeGreaterThanOrEqual(5);
    expect(list.body.every((t: { department_id: string }) => t.department_id === EEE_DEPT)).toBe(true);

    const adminList = await http()
      .get('/api/v1/chapter-templates?includeInactive=true')
      .set(auth(admin.token))
      .expect(200);
    expect(adminList.body.some((t: { department_id: string }) => t.department_id === BC_DEPT)).toBe(true);

    await http().get('/api/v1/chapter-templates').set(auth(traineeA.token)).expect(403);

    await http()
      .post('/api/v1/chapter-templates')
      .set(auth(hodEee.token))
      .send({ departmentId: BC_DEPT, position: 60, title: 'Cross-department template' })
      .expect(403);

    await http()
      .post('/api/v1/chapter-templates')
      .set(auth(hodEee.token))
      .send({
        departmentId: EEE_DEPT,
        position: 1,
        title: 'Duplicate seeded position',
      })
      .expect(409);

    const created = await http()
      .post('/api/v1/chapter-templates')
      .set(auth(hodEee.token))
      .send({
        departmentId: EEE_DEPT,
        position: 51,
        title: 'P4 Inactive Optional Template',
        isRequired: false,
        isActive: false,
      })
      .expect(201);
    inactiveTemplateId = created.body.id;
    createdTemplateIds.push(inactiveTemplateId);
    expect(created.body.is_active).toBe(false);
    expect(created.body.is_required).toBe(false);

    const updated = await http()
      .patch(`/api/v1/chapter-templates/${inactiveTemplateId}`)
      .set(auth(hodEee.token))
      .send({ title: 'P4 Inactive Optional Template Updated', position: 52 })
      .expect(200);
    expect(updated.body.title).toBe('P4 Inactive Optional Template Updated');
    expect(updated.body.position).toBe(52);

    await http()
      .patch(`/api/v1/chapter-templates/${inactiveTemplateId}`)
      .set(auth(hodEee.token))
      .send({ position: 1 })
      .expect(409);

    await http()
      .patch(`/api/v1/chapter-templates/${inactiveTemplateId}`)
      .set(auth(hodBc.token))
      .send({ title: 'Cross-department edit' })
      .expect(403);

    await http()
      .patch(`/api/v1/chapter-templates/${inactiveTemplateId}`)
      .set(auth(traineeA.token))
      .send({ title: 'Trainee edit' })
      .expect(403);

    const audit = await pool.query(
      `SELECT count(*)::int AS count FROM public.audit_logs
       WHERE action IN ('CHAPTER_TEMPLATE_CREATED', 'CHAPTER_TEMPLATE_UPDATED') AND entity_id = $1`,
      [inactiveTemplateId],
    );
    expect(audit.rows[0]?.count).toBeGreaterThanOrEqual(2);
  });

  it('creates a project from active department-default templates, initializes chapters and scopes access', async () => {
    const created = await http()
      .post('/api/v1/projects')
      .set(auth(traineeA.token))
      .send({
        title: `P4 Project A ${SUFFIX}`,
        abstract: 'Abstract for project A',
        keywords: ['eee', 'phase4'],
      })
      .expect(201);
    projectA = created.body;
    chaptersA = [...projectA.chapters].sort(
      (a: { position: number }, b: { position: number }) => a.position - b.position,
    );
    expect(projectA.department_id).toBe(EEE_DEPT);
    expect(projectA.academic_offering_id).toBe(ELT_OFFERING);
    expect(projectA.supervisor_id).toBe(supAId);
    expect(projectA.overall_status).toBe('NOT_STARTED');
    expect(projectA.permissions.is_owner).toBe(true);
    expect(projectA.permissions.can_edit_metadata).toBe(true);
    expect(chaptersA).toHaveLength(5);
    expect(chaptersA.map((c) => c.position)).toEqual([1, 2, 3, 4, 5]);
    expect(chaptersA.every((c) => c.status === 'NOT_STARTED' && c.can_submit === true)).toBe(true);
    expect(projectA.permissions.can_submit_final_book).toBe(false);
    expect(projectA.permissions.final_book_block_reason).toContain('5 remaining');

    await http()
      .post('/api/v1/projects')
      .set(auth(traineeA.token))
      .send({ title: `P4 Duplicate Project ${SUFFIX}` })
      .expect(409);

    await http()
      .post('/api/v1/projects')
      .set(auth(traineeNoAssign.token))
      .send({ title: `P4 No Assignment ${SUFFIX}` })
      .expect(409);

    const updated = await http()
      .patch(`/api/v1/projects/${projectA.id}`)
      .set(auth(traineeA.token))
      .send({
        title: `P4 Project A Updated ${SUFFIX}`,
        abstract: 'Updated abstract',
        keywords: ['updated', 'eee'],
      })
      .expect(200);
    expect(updated.body.title).toBe(`P4 Project A Updated ${SUFFIX}`);
    expect(updated.body.keywords).toEqual(['updated', 'eee']);

    await http()
      .patch(`/api/v1/projects/${projectA.id}`)
      .set(auth(traineeB.token))
      .send({ title: 'Unauthorized edit' })
      .expect(403);
    await http()
      .patch(`/api/v1/projects/${projectA.id}`)
      .set(auth(admin.token))
      .send({ title: 'Admin edit via trainee route' })
      .expect(403);

    await http().get(`/api/v1/projects/${projectA.id}`).set(auth(admin.token)).expect(200);
    await http().get(`/api/v1/projects/${projectA.id}`).set(auth(hodEee.token)).expect(200);
    await http().get(`/api/v1/projects/${projectA.id}`).set(auth(hodBc.token)).expect(403);
    await http().get(`/api/v1/projects/${projectA.id}`).set(auth(supA.token)).expect(200);
    await http().get(`/api/v1/projects/${projectA.id}`).set(auth(supOther.token)).expect(403);
    await http().get(`/api/v1/projects/${projectA.id}`).set(auth(traineeA.token)).expect(200);
    await http().get(`/api/v1/projects/${projectA.id}`).set(auth(traineeB.token)).expect(403);

    const adminList = await http()
      .get(`/api/v1/projects?search=${SUFFIX}`)
      .set(auth(admin.token))
      .expect(200);
    expect(adminList.body.meta.total).toBe(1);
    const hodList = await http()
      .get(`/api/v1/projects?search=${SUFFIX}`)
      .set(auth(hodEee.token))
      .expect(200);
    expect(hodList.body.meta.total).toBe(1);
    const otherHodList = await http()
      .get(`/api/v1/projects?search=${SUFFIX}`)
      .set(auth(hodBc.token))
      .expect(200);
    expect(otherHodList.body.meta.total).toBe(0);
    const otherSupervisorList = await http()
      .get(`/api/v1/projects?search=${SUFFIX}`)
      .set(auth(supOther.token))
      .expect(200);
    expect(otherSupervisorList.body.meta.total).toBe(0);

    const audit = await pool.query(
      `SELECT count(*)::int AS count FROM public.audit_logs WHERE entity_id = $1 AND action = 'PROJECT_UPDATED'`,
      [projectA.id],
    );
    expect(audit.rows[0]?.count).toBeGreaterThanOrEqual(1);
  });

  it('uses active offering-specific templates as an override and never rewrites copied chapters', async () => {
    const template = await http()
      .post('/api/v1/chapter-templates')
      .set(auth(hodEee.token))
      .send({
        departmentId: EEE_DEPT,
        academicOfferingId: ELT_OFFERING,
        position: 1,
        title: 'P4 Offering Specific Chapter',
        isRequired: true,
        isActive: true,
      })
      .expect(201);
    offeringTemplateId = template.body.id;
    createdTemplateIds.push(offeringTemplateId);

    const createdB = await http()
      .post('/api/v1/projects')
      .set(auth(traineeB.token))
      .send({ title: `P4 Project B ${SUFFIX}` })
      .expect(201);
    projectB = createdB.body;
    expect(projectB.chapters).toHaveLength(1);
    expect(projectB.chapters[0].template_id).toBe(offeringTemplateId);
    expect(projectB.chapters[0].title).toBe('P4 Offering Specific Chapter');

    await http()
      .patch(`/api/v1/chapter-templates/${offeringTemplateId}`)
      .set(auth(hodEee.token))
      .send({ title: 'P4 Offering Specific Renamed' })
      .expect(200);

    const unchanged = await http()
      .get(`/api/v1/projects/${projectB.id}`)
      .set(auth(traineeB.token))
      .expect(200);
    expect(unchanged.body.chapters[0].title).toBe('P4 Offering Specific Chapter');

    // Project A keeps its five copied department-default chapters.
    const projectARead = await http()
      .get(`/api/v1/projects/${projectA.id}`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(projectARead.body.chapters).toHaveLength(5);

    const createdBc = await http()
      .post('/api/v1/projects')
      .set(auth(traineeBc.token))
      .send({ title: `P4 Project BC ${SUFFIX}` })
      .expect(201);
    projectBc = createdBc.body;
    expect(projectBc.department_id).toBe(BC_DEPT);
    expect(projectBc.chapters).toHaveLength(5);

    await http().get(`/api/v1/projects/${projectBc.id}`).set(auth(hodEee.token)).expect(403);
    await http().get(`/api/v1/projects/${projectBc.id}`).set(auth(hodBc.token)).expect(200);

    const expectations: [AuthBootstrap, number][] = [
      [admin, 3],
      [hodEee, 2],
      [hodBc, 1],
      [supA, 1],
      [supOther, 1],
      [supBc, 1],
      [traineeA, 1],
      [traineeB, 1],
      [traineeBc, 1],
    ];
    for (const [user, expected] of expectations) {
      const res = await http().get(`/api/v1/projects?search=${SUFFIX}`).set(auth(user.token)).expect(200);
      expect({ email: user.email, total: res.body.meta.total }).toEqual({ email: user.email, total: expected });
    }
  });

  it('validates configurable policy settings via ADMIN-only endpoint and audits changes', async () => {
    await putPolicy('conversion.mode', 'queued').set(auth(hodEee.token)).expect(403);
    await putPolicy('conversion.mode', 'queued').set(auth(traineeA.token)).expect(403);

    await putPolicy('upload.max_file_size_bytes', 1000).expect(400);
    await putPolicy('upload.max_file_size_bytes', 104_857_601).expect(400);
    await putPolicy('upload.allowed_extensions', []).expect(400);
    await putPolicy('upload.allowed_extensions', ['exe']).expect(400);
    await putPolicy('submission.allow_replace_while_pending', 'true').expect(400);
    await putPolicy('conversion.mode', 'fast').expect(400);
    await putPolicy('auth.institutional_email_domains', ['x.test']).expect(404);

    const saved = await putPolicy('upload.max_file_size_bytes', 1_048_576).expect(200);
    expect(saved.body).toEqual({ key: 'upload.max_file_size_bytes', value: 1_048_576 });

    const settings = await http().get('/api/v1/admin/settings').set(auth(admin.token)).expect(200);
    const row = settings.body.find(
      (s: { key: string }) => s.key === 'upload.max_file_size_bytes',
    );
    expect(row.value).toBe(1_048_576);

    const audit = await pool.query(
      `SELECT count(*)::int AS count FROM public.audit_logs
       WHERE action = 'SYSTEM_SETTING_UPDATED' AND actor_profile_id = $1
         AND metadata->>'key' = 'upload.max_file_size_bytes'`,
      [admin.id],
    );
    expect(audit.rows[0]?.count).toBeGreaterThanOrEqual(1);

    await putPolicy('upload.max_file_size_bytes', DEFAULT_POLICY['upload.max_file_size_bytes']).expect(200);
    await putPolicy('upload.allowed_extensions', ['pdf', 'docx']).expect(200);
    await putPolicy('submission.allow_replace_while_pending', false).expect(200);
    await putPolicy('conversion.mode', 'sync').expect(200);
  });

  it('runs signed upload -> finalize for a chapter PDF and enforces scoped signed access', async () => {
    const ch1 = chaptersA[0]!.id as string;
    const pdf1 = buildPdf('chapter-1-v1');

    await http()
      .post(`/api/v1/chapters/${ch1}/submissions/initiate`)
      .set(auth(traineeA.token))
      .send({ fileName: 'notes.txt', fileSize: 10 })
      .expect(415);
    await http()
      .post(`/api/v1/chapters/${ch1}/submissions/initiate`)
      .set(auth(traineeA.token))
      .send({ fileName: 'draft.pdf', fileSize: 10, mimeType: 'text/plain' })
      .expect(415);
    await http()
      .post(`/api/v1/chapters/${ch1}/submissions/initiate`)
      .set(auth(traineeA.token))
      .send({ fileName: 'draft.pdf', fileSize: 20_971_521, mimeType: PDF_MIME })
      .expect(413);
    await http()
      .post(`/api/v1/chapters/${ch1}/submissions/initiate`)
      .set(auth(traineeB.token))
      .send({ fileName: 'draft.pdf', fileSize: pdf1.length, mimeType: PDF_MIME })
      .expect(403);
    await http()
      .post(`/api/v1/chapters/${ch1}/submissions/initiate`)
      .set(auth(admin.token))
      .send({ fileName: 'draft.pdf', fileSize: pdf1.length, mimeType: PDF_MIME })
      .expect(403);

    await setPolicy('upload.max_file_size_bytes', 1_048_576);
    await http()
      .post(`/api/v1/chapters/${ch1}/submissions/initiate`)
      .set(auth(traineeA.token))
      .send({ fileName: 'too-big.pdf', fileSize: 1_048_577, mimeType: PDF_MIME })
      .expect(413);
    await setPolicy('upload.max_file_size_bytes', DEFAULT_POLICY['upload.max_file_size_bytes']);

    await setPolicy('upload.allowed_extensions', ['pdf']);
    await http()
      .post(`/api/v1/chapters/${ch1}/submissions/initiate`)
      .set(auth(traineeA.token))
      .send({ fileName: 'draft.docx', fileSize: 1000, mimeType: DOCX_MIME })
      .expect(415);
    await setPolicy('upload.allowed_extensions', ['pdf', 'docx']);

    // Finalize before uploading -> 422 and staging FAILED.
    const missing = await initiateUpload(
      traineeA.token,
      `/api/v1/chapters/${ch1}/submissions/initiate`,
      'missing.pdf',
      pdf1,
      PDF_MIME,
    );
    const missingFinalize = await http()
      .post(`/api/v1/chapters/${ch1}/submissions`)
      .set(auth(traineeA.token))
      .send({ uploadId: missing.uploadId })
      .expect(422);
    expect(missingFinalize.body.code).toBe('UPLOAD_NOT_FOUND');
    const missingStaging = await pool.query('SELECT status FROM public.staging_uploads WHERE id = $1', [
      missing.uploadId,
    ]);
    expect(missingStaging.rows[0]?.status).toBe('FAILED');

    // Real signed upload then finalize.
    const init = await initiateAndUpload(
      traineeA.token,
      `/api/v1/chapters/${ch1}/submissions/initiate`,
      'Chapter 1 draft.pdf',
      pdf1,
      PDF_MIME,
    );
    expect(init.path).toMatch(/^tmp\//);
    const fin = await http()
      .post(`/api/v1/chapters/${ch1}/submissions`)
      .set(auth(traineeA.token))
      .send({ uploadId: init.uploadId })
      .expect(201);
    expect(fin.body.queued).toBe(false);
    expect(fin.body.chapter).toEqual({ id: ch1, status: 'PENDING' });
    expect(fin.body.project_overall_status).toBe('IN_PROGRESS');
    expect(fin.body.previous_submission_id).toBeNull();
    expect(fin.body.revision_count).toBe(1);
    expect(fin.body.submission).toMatchObject({
      chapter_id: ch1,
      project_id: projectA.id,
      kind: 'CHAPTER',
      file_name: 'Chapter 1 draft.pdf',
      mime_type: PDF_MIME,
      file_size: pdf1.length,
      conversion_status: 'NOT_REQUIRED',
      revision_count: 1,
    });
    submission1Id = fin.body.submission.id;
    const pathsRes = await pool.query<{ original_path: string; review_pdf_path: string }>(
      'SELECT original_path, review_pdf_path FROM public.project_submissions WHERE id = $1',
      [submission1Id],
    );
    submission1Paths = pathsRes.rows[0]!;
    permanentPaths.add(submission1Paths.original_path);
    permanentPaths.add(submission1Paths.review_pdf_path);
    expect(submission1Paths.original_path).toBe(
      `${projectA.id}/${ch1}/${submission1Id}/Chapter 1 draft.pdf`,
    );
    expect(submission1Paths.review_pdf_path).toBe(submission1Paths.original_path);

    const staging = await pool.query('SELECT status FROM public.staging_uploads WHERE id = $1', [init.uploadId]);
    expect(staging.rows[0]?.status).toBe('FINALIZED');

    const history = await pool.query(
      `SELECT entity_type, previous_status, new_status FROM public.project_status_history
       WHERE project_id = $1 ORDER BY created_at ASC`,
      [projectA.id],
    );
    expect(
      history.rows.some(
        (r) => r.entity_type === 'CHAPTER' && r.previous_status === 'NOT_STARTED' && r.new_status === 'PENDING',
      ),
    ).toBe(true);
    expect(
      history.rows.some(
        (r) => r.entity_type === 'PROJECT' && r.previous_status === 'NOT_STARTED' && r.new_status === 'IN_PROGRESS',
      ),
    ).toBe(true);

    const notifications = await pool.query(
      `SELECT count(*)::int AS count FROM public.notifications
       WHERE recipient_id = $1 AND type = 'SUBMISSION_RECEIVED' AND metadata->>'submissionId' = $2`,
      [supA.id, submission1Id],
    );
    expect(notifications.rows[0]?.count).toBe(1);

    const detail = await http()
      .get(`/api/v1/projects/${projectA.id}`)
      .set(auth(traineeA.token))
      .expect(200);
    const ch1Detail = detail.body.chapters.find((c: { id: string }) => c.id === ch1);
    expect(ch1Detail.status).toBe('PENDING');
    expect(ch1Detail.submission_id).toBe(submission1Id);
    expect(ch1Detail.can_submit).toBe(false);
    expect(ch1Detail.submit_block_reason).toContain('PENDING');
    expect(detail.body.overall_status).toBe('IN_PROGRESS');

    const meta = await http()
      .get(`/api/v1/chapters/${ch1}/submission`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(meta.body.submission.id).toBe(submission1Id);
    expect(meta.body.expiresInSeconds).toBeGreaterThanOrEqual(60);
    expect(await fetchBuffer(meta.body.reviewPdfUrl)).toEqual(pdf1);
    expect(await fetchBuffer(meta.body.originalDownloadUrl)).toEqual(pdf1);

    // Access scoping for submission metadata/links.
    await http().get(`/api/v1/submissions/${submission1Id}`).set(auth(supA.token)).expect(200);
    await http().get(`/api/v1/submissions/${submission1Id}`).set(auth(hodEee.token)).expect(200);
    await http().get(`/api/v1/submissions/${submission1Id}`).set(auth(admin.token)).expect(200);
    await http().get(`/api/v1/submissions/${submission1Id}`).set(auth(supOther.token)).expect(403);
    await http().get(`/api/v1/submissions/${submission1Id}`).set(auth(traineeB.token)).expect(403);
    await http().get(`/api/v1/submissions/${submission1Id}`).set(auth(hodBc.token)).expect(403);
    await http().get(`/api/v1/submissions/${submission1Id}`).expect(401);
    await http()
      .get('/api/v1/submissions/00000000-0000-4000-8000-000000000001')
      .set(auth(admin.token))
      .expect(404);

    // PENDING replacement is blocked by default policy.
    await http()
      .post(`/api/v1/chapters/${ch1}/submissions/initiate`)
      .set(auth(traineeA.token))
      .send({ fileName: 'replace.pdf', fileSize: pdf1.length, mimeType: PDF_MIME })
      .expect(409);
  });

  it('replaces while PENDING only when policy allows, cascades feedback and removes old access', async () => {
    const ch1 = chaptersA[0]!.id as string;
    const pdf2 = buildPdf('chapter-1-v2');

    await pool.query(
      `INSERT INTO public.review_comments (submission_id, supervisor_id, comment_text)
       VALUES ($1, $2, 'P4 comment that must cascade')`,
      [submission1Id, supA.id],
    );

    await setPolicy('submission.allow_replace_while_pending', true);

    const init = await initiateAndUpload(
      traineeA.token,
      `/api/v1/chapters/${ch1}/submissions/initiate`,
      'Chapter 1 v2.pdf',
      pdf2,
      PDF_MIME,
    );
    const fin = await http()
      .post(`/api/v1/chapters/${ch1}/submissions`)
      .set(auth(traineeA.token))
      .send({ uploadId: init.uploadId })
      .expect(201);
    expect(fin.body.revision_count).toBe(2);
    expect(fin.body.previous_submission_id).toBe(submission1Id);
    expect(fin.body.chapter).toEqual({ id: ch1, status: 'PENDING' });
    expect(fin.body.project_overall_status).toBe('IN_PROGRESS');
    submission2Id = fin.body.submission.id;
    expect(submission2Id).not.toBe(submission1Id);

    const pathsRes = await pool.query<{ original_path: string; review_pdf_path: string }>(
      'SELECT original_path, review_pdf_path FROM public.project_submissions WHERE id = $1',
      [submission2Id],
    );
    submission2Paths = pathsRes.rows[0]!;
    permanentPaths.add(submission2Paths.original_path);
    permanentPaths.add(submission2Paths.review_pdf_path);
    expect(submission2Paths.original_path).toContain(`/${submission2Id}/`);

    await http().get(`/api/v1/submissions/${submission1Id}`).set(auth(admin.token)).expect(404);
    await http().get(`/api/v1/submissions/${submission1Id}`).set(auth(traineeA.token)).expect(404);

    const comments = await pool.query(
      'SELECT count(*)::int AS count FROM public.review_comments WHERE submission_id = $1',
      [submission1Id],
    );
    expect(comments.rows[0]?.count).toBe(0);

    const replacedQueue = await pool.query(
      `SELECT status FROM public.storage_cleanup_queue
       WHERE bucket = $1 AND path = $2 AND reason = 'REPLACED'`,
      [BUCKET, submission1Paths.original_path],
    );
    expect(replacedQueue.rows.some((r) => ['PENDING', 'PROCESSING', 'DONE'].includes(r.status))).toBe(true);

    const replacedNotices = await pool.query(
      `SELECT count(*)::int AS count FROM public.notifications
       WHERE recipient_id = $1 AND type = 'SUBMISSION_REPLACED' AND metadata->>'submissionId' = $2`,
      [supA.id, submission2Id],
    );
    expect(replacedNotices.rows[0]?.count).toBe(1);

    const current = await http()
      .get(`/api/v1/chapters/${ch1}/submission`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(current.body.submission.id).toBe(submission2Id);
    expect(await fetchBuffer(current.body.reviewPdfUrl)).toEqual(pdf2);

    // Old staging object was queued for cleanup.
    const stagingQueue = await pool.query(
      `SELECT count(*)::int AS count FROM public.storage_cleanup_queue
       WHERE bucket = $1 AND path = $2 AND reason = 'STAGING_EXPIRED'`,
      [BUCKET, init.path],
    );
    expect(stagingQueue.rows[0]?.count).toBeGreaterThanOrEqual(1);

    await setPolicy('submission.allow_replace_while_pending', false);
  });

  it('rejects corrupt content, expired staging and concurrent duplicate finalizes safely', async () => {
    const ch2 = chaptersA[1]!.id as string;
    const pdf = buildPdf('chapter-2');

    // Corrupt PDF content -> 422 and no submission.
    const fakeInit2 = await initiateUpload(
      traineeA.token,
      `/api/v1/chapters/${ch2}/submissions/initiate`,
      'fake2.pdf',
      pdf,
      PDF_MIME,
    );
    await uploadToSigned(fakeInit2, Buffer.from('this is not a pdf'), PDF_MIME);
    const corrupt = await http()
      .post(`/api/v1/chapters/${ch2}/submissions`)
      .set(auth(traineeA.token))
      .send({ uploadId: fakeInit2.uploadId })
      .expect(422);
    expect(String(corrupt.body.message)).toContain('valid PDF');
    const fakeStaging = await pool.query('SELECT status FROM public.staging_uploads WHERE id = $1', [
      fakeInit2.uploadId,
    ]);
    expect(fakeStaging.rows[0]?.status).toBe('FAILED');
    const ch2Count = await pool.query(
      'SELECT count(*)::int AS count FROM public.project_submissions WHERE chapter_id = $1',
      [ch2],
    );
    expect(ch2Count.rows[0]?.count).toBe(0);

    // Expired staging upload is expired by the worker and rejected on finalize.
    const expired = await initiateAndUpload(
      traineeA.token,
      `/api/v1/chapters/${ch2}/submissions/initiate`,
      'expired.pdf',
      pdf,
      PDF_MIME,
    );
    await pool.query(
      `UPDATE public.staging_uploads SET expires_at = now() - interval '1 minute' WHERE id = $1`,
      [expired.uploadId],
    );
    await worker.runCleanupPass();
    const expiredRow = await pool.query('SELECT status FROM public.staging_uploads WHERE id = $1', [
      expired.uploadId,
    ]);
    expect(expiredRow.rows[0]?.status).toBe('EXPIRED');
    await http()
      .post(`/api/v1/chapters/${ch2}/submissions`)
      .set(auth(traineeA.token))
      .send({ uploadId: expired.uploadId })
      .expect(409);

    // Concurrent finalize with the same upload id: exactly one succeeds.
    const concurrent = await initiateAndUpload(
      traineeA.token,
      `/api/v1/chapters/${ch2}/submissions/initiate`,
      'Chapter 2 concurrent.pdf',
      pdf,
      PDF_MIME,
    );
    const finalizeUrl = `/api/v1/chapters/${ch2}/submissions`;
    const results = await Promise.all([
      http().post(finalizeUrl).set(auth(traineeA.token)).send({ uploadId: concurrent.uploadId }),
      http().post(finalizeUrl).set(auth(traineeA.token)).send({ uploadId: concurrent.uploadId }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const winner = results.find((r) => r.status === 201)!;
    chapter2SubmissionId = winner.body.submission.id;
    const winnerPaths = await pool.query<{ original_path: string; review_pdf_path: string }>(
      'SELECT original_path, review_pdf_path FROM public.project_submissions WHERE id = $1',
      [chapter2SubmissionId],
    );
    permanentPaths.add(winnerPaths.rows[0]!.original_path);
    permanentPaths.add(winnerPaths.rows[0]!.review_pdf_path);

    const ch2Rows = await pool.query(
      'SELECT id, revision_count, conversion_status FROM public.project_submissions WHERE chapter_id = $1',
      [ch2],
    );
    expect(ch2Rows.rows).toHaveLength(1);
    expect(ch2Rows.rows[0]?.revision_count).toBe(1);
    expect(ch2Rows.rows[0]?.conversion_status).toBe('NOT_REQUIRED');
    const ch2State = await pool.query('SELECT status FROM public.project_chapters WHERE id = $1', [ch2]);
    expect(ch2State.rows[0]?.status).toBe('PENDING');

    await drainCleanup();
    const folder = await service.storage.from(BUCKET).list(`${projectA.id}/${ch2}`);
    expect(folder.error).toBeNull();
    expect(folder.data?.map((entry) => entry.name)).toEqual([chapter2SubmissionId]);
  });

  it('handles Word conversion in sync mode: unavailable 503, failed 422 and converted 201', async () => {
    const { ConversionFailedError, ConversionUnavailableError } = await import(
      '../../src/submissions/conversion.service'
    );
    const ch3 = chaptersA[2]!.id as string;
    const docx1 = await buildDocx('chapter-3-attempt-1');
    const docx2 = await buildDocx('chapter-3-attempt-2');
    const docx3 = await buildDocx('chapter-3-success');
    const convertedPdf = buildPdf('chapter-3-converted');
    converterStub.toPdf.mockReset();

    await setPolicy('upload.allowed_extensions', ['pdf']);
    await http()
      .post(`/api/v1/chapters/${ch3}/submissions/initiate`)
      .set(auth(traineeA.token))
      .send({ fileName: 'Chapter 3.docx', fileSize: docx3.length, mimeType: DOCX_MIME })
      .expect(415);
    await setPolicy('upload.allowed_extensions', ['pdf', 'docx']);

    // Unavailable -> 503, nothing swapped, staging FAILED.
    converterStub.toPdf.mockRejectedValueOnce(new ConversionUnavailableError());
    const init1 = await initiateAndUpload(
      traineeA.token,
      `/api/v1/chapters/${ch3}/submissions/initiate`,
      'Chapter 3 attempt 1.docx',
      docx1,
      DOCX_MIME,
    );
    const unavailable = await http()
      .post(`/api/v1/chapters/${ch3}/submissions`)
      .set(auth(traineeA.token))
      .send({ uploadId: init1.uploadId })
      .expect(503);
    expect(String(unavailable.body.message)).toContain('LibreOffice');
    const st1 = await pool.query('SELECT status FROM public.staging_uploads WHERE id = $1', [init1.uploadId]);
    expect(st1.rows[0]?.status).toBe('FAILED');
    const orphans1 = await pool.query(
      `SELECT path, reason, status FROM public.storage_cleanup_queue
       WHERE bucket = $1 AND path LIKE $2 AND reason = 'ORPHAN_UPLOAD'`,
      [BUCKET, `${projectA.id}/${ch3}/%`],
    );
    expect(orphans1.rows.length).toBeGreaterThanOrEqual(1);
    expect(orphans1.rows[0]?.status).toBe('PENDING');
    expect(
      (
        await pool.query('SELECT count(*)::int AS count FROM public.project_submissions WHERE chapter_id = $1', [
          ch3,
        ])
      ).rows[0]?.count,
    ).toBe(0);

    // Conversion failure -> 422.
    converterStub.toPdf.mockRejectedValueOnce(new ConversionFailedError('P4 synthetic conversion failure'));
    const init2 = await initiateAndUpload(
      traineeA.token,
      `/api/v1/chapters/${ch3}/submissions/initiate`,
      'Chapter 3 attempt 2.docx',
      docx2,
      DOCX_MIME,
    );
    const failed = await http()
      .post(`/api/v1/chapters/${ch3}/submissions`)
      .set(auth(traineeA.token))
      .send({ uploadId: init2.uploadId })
      .expect(422);
    expect(String(failed.body.message)).toContain('P4 synthetic conversion failure');

    // Success -> 201 with original .docx and review.pdf.
    converterStub.toPdf.mockResolvedValueOnce(convertedPdf);
    const init3 = await initiateAndUpload(
      traineeA.token,
      `/api/v1/chapters/${ch3}/submissions/initiate`,
      'Chapter 3 Final.docx',
      docx3,
      DOCX_MIME,
    );
    const ok = await http()
      .post(`/api/v1/chapters/${ch3}/submissions`)
      .set(auth(traineeA.token))
      .send({ uploadId: init3.uploadId })
      .expect(201);
    expect(ok.body.queued).toBe(false);
    expect(ok.body.submission.conversion_status).toBe('READY');
    expect(ok.body.submission.mime_type).toBe(DOCX_MIME);
    expect(ok.body.submission.file_name).toBe('Chapter 3 Final.docx');
    chapter3SubmissionId = ok.body.submission.id;
    const paths = await pool.query<{ original_path: string; review_pdf_path: string }>(
      'SELECT original_path, review_pdf_path FROM public.project_submissions WHERE id = $1',
      [chapter3SubmissionId],
    );
    const { original_path: originalPath, review_pdf_path: reviewPath } = paths.rows[0]!;
    permanentPaths.add(originalPath);
    permanentPaths.add(reviewPath);
    expect(originalPath).toBe(`${projectA.id}/${ch3}/${chapter3SubmissionId}/Chapter 3 Final.docx`);
    expect(reviewPath).toBe(`${projectA.id}/${ch3}/${chapter3SubmissionId}/review.pdf`);
    expect(converterStub.toPdf).toHaveBeenCalledTimes(3);

    const meta = await http()
      .get(`/api/v1/submissions/${chapter3SubmissionId}`)
      .set(auth(supA.token))
      .expect(200);
    expect(await fetchBuffer(meta.body.reviewPdfUrl)).toEqual(convertedPdf);
    expect(await fetchBuffer(meta.body.originalDownloadUrl)).toEqual(docx3);
  });

  it('supports queued conversion with worker processing, in-flight uniqueness and failure isolation', async () => {
    const { ConversionFailedError } = await import('../../src/submissions/conversion.service');
    const ch4 = chaptersA[3]!.id as string;
    const ch1 = chaptersA[0]!.id as string;
    const docx = await buildDocx('chapter-4');
    const queuedPdf = buildPdf('chapter-4-converted');
    converterStub.toPdf.mockReset();
    converterStub.toPdf.mockResolvedValueOnce(queuedPdf);

    await setPolicy('conversion.mode', 'queued');
    await setPolicy('submission.allow_replace_while_pending', false);

    const init = await initiateAndUpload(
      traineeA.token,
      `/api/v1/chapters/${ch4}/submissions/initiate`,
      'Chapter 4.docx',
      docx,
      DOCX_MIME,
    );
    const queued = await http()
      .post(`/api/v1/chapters/${ch4}/submissions`)
      .set(auth(traineeA.token))
      .send({ uploadId: init.uploadId })
      .expect(202);
    expect(queued.body.queued).toBe(true);
    expect(queued.body.job).toMatchObject({
      project_id: projectA.id,
      chapter_id: ch4,
      kind: 'CHAPTER',
      file_name: 'Chapter 4.docx',
      status: 'PENDING',
      attempts: 0,
    });
    const jobId = queued.body.job.id as string;
    const jobSubmissionId = queued.body.job.submission_id as string;

    // Chapter is unchanged until conversion + swap succeed.
    const ch4Before = await pool.query('SELECT status FROM public.project_chapters WHERE id = $1', [ch4]);
    expect(ch4Before.rows[0]?.status).toBe('NOT_STARTED');
    expect(
      (
        await pool.query('SELECT count(*)::int AS count FROM public.project_submissions WHERE chapter_id = $1', [
          ch4,
        ])
      ).rows[0]?.count,
    ).toBe(0);

    // A second queued conversion while one is in flight is rejected.
    const secondInit = await initiateAndUpload(
      traineeA.token,
      `/api/v1/chapters/${ch4}/submissions/initiate`,
      'Chapter 4 second.docx',
      docx,
      DOCX_MIME,
    );
    const duplicate = await http()
      .post(`/api/v1/chapters/${ch4}/submissions`)
      .set(auth(traineeA.token))
      .send({ uploadId: secondInit.uploadId })
      .expect(409);
    expect(String(duplicate.body.message)).toContain('already in progress');

    const jobMeta = await http()
      .get(`/api/v1/conversion-jobs/${jobId}`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(jobMeta.body.status).toBe('PENDING');
    await http().get(`/api/v1/conversion-jobs/${jobId}`).set(auth(supA.token)).expect(200);
    await http().get(`/api/v1/conversion-jobs/${jobId}`).set(auth(hodEee.token)).expect(200);
    await http().get(`/api/v1/conversion-jobs/${jobId}`).set(auth(admin.token)).expect(200);
    await http().get(`/api/v1/conversion-jobs/${jobId}`).set(auth(traineeB.token)).expect(403);
    await http().get(`/api/v1/conversion-jobs/${jobId}`).set(auth(supOther.token)).expect(403);
    await http().get(`/api/v1/conversion-jobs/${jobId}`).set(auth(hodBc.token)).expect(403);

    const detailBefore = await http()
      .get(`/api/v1/projects/${projectA.id}`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(detailBefore.body.pending_conversion_jobs.map((j: { id: string }) => j.id)).toContain(jobId);

    await worker.runConversionPass();

    const ready = await http()
      .get(`/api/v1/conversion-jobs/${jobId}`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(ready.body.status).toBe('READY');
    expect(ready.body.attempts).toBe(1);
    expect(converterStub.toPdf).toHaveBeenCalledTimes(1);

    const ch4After = await pool.query('SELECT status FROM public.project_chapters WHERE id = $1', [ch4]);
    expect(ch4After.rows[0]?.status).toBe('PENDING');
    const subRow = await pool.query<{ original_path: string; review_pdf_path: string }>(
      `SELECT original_path, review_pdf_path FROM public.project_submissions
       WHERE chapter_id = $1 AND id = $2`,
      [ch4, jobSubmissionId],
    );
    expect(subRow.rows).toHaveLength(1);
    permanentPaths.add(subRow.rows[0]!.original_path);
    permanentPaths.add(subRow.rows[0]!.review_pdf_path);
    const detailAfter = await http()
      .get(`/api/v1/projects/${projectA.id}`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(detailAfter.body.pending_conversion_jobs).toHaveLength(0);
    expect(detailAfter.body.overall_status).toBe('IN_PROGRESS');
    const ch4Detail = detailAfter.body.chapters.find((c: { id: string }) => c.id === ch4);
    expect(ch4Detail.submission_file_size).toBe(docx.length);
    expect(typeof ch4Detail.submission_file_size).toBe('number');

    const meta = await http()
      .get(`/api/v1/submissions/${jobSubmissionId}`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(meta.body.submission.conversion_status).toBe('READY');
    expect(await fetchBuffer(meta.body.reviewPdfUrl)).toEqual(queuedPdf);
    expect(await fetchBuffer(meta.body.originalDownloadUrl)).toEqual(docx);

    // Queued failure leaves the previous current submission intact.
    await setPolicy('submission.allow_replace_while_pending', true);
    converterStub.toPdf.mockReset();
    converterStub.toPdf.mockRejectedValueOnce(new ConversionFailedError('P4 queued conversion failure'));
    const failInit = await initiateAndUpload(
      traineeA.token,
      `/api/v1/chapters/${ch1}/submissions/initiate`,
      'Chapter 1 queued failure.docx',
      docx,
      DOCX_MIME,
    );
    const failQueued = await http()
      .post(`/api/v1/chapters/${ch1}/submissions`)
      .set(auth(traineeA.token))
      .send({ uploadId: failInit.uploadId })
      .expect(202);
    const failJobId = failQueued.body.job.id as string;
    const failSubmissionId = failQueued.body.job.submission_id as string;

    await worker.runConversionPass();

    const failedJob = await http()
      .get(`/api/v1/conversion-jobs/${failJobId}`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(failedJob.body.status).toBe('FAILED');
    expect(failedJob.body.last_error).toContain('P4 queued conversion failure');

    const currentCh1 = await http()
      .get(`/api/v1/chapters/${ch1}/submission`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(currentCh1.body.submission.id).toBe(submission2Id);
    expect(
      (
        await pool.query('SELECT count(*)::int AS count FROM public.project_submissions WHERE chapter_id = $1', [
          ch1,
        ])
      ).rows[0]?.count,
    ).toBe(1);
    const failureNotice = await pool.query(
      `SELECT count(*)::int AS count FROM public.notifications
       WHERE recipient_id = $1 AND type = 'CONVERSION_FAILED' AND metadata->>'jobId' = $2`,
      [traineeA.id, failJobId],
    );
    expect(failureNotice.rows[0]?.count).toBe(1);
    const orphan = await pool.query(
      `SELECT status FROM public.storage_cleanup_queue
       WHERE bucket = $1 AND path LIKE $2 AND reason = 'ORPHAN_UPLOAD'`,
      [BUCKET, `${projectA.id}/${ch1}/${failSubmissionId}/%`],
    );
    expect(orphan.rows.length).toBeGreaterThanOrEqual(1);
    expect(orphan.rows[0]?.status).toBe('PENDING');

    await setPolicy('submission.allow_replace_while_pending', false);
    await setPolicy('conversion.mode', 'sync');
  });

  it('gates the final book on DONE required chapters and handles replacement and failure isolation', async () => {
    const ch1 = chaptersA[0]!.id as string;
    const ch2 = chaptersA[1]!.id as string;
    const ch3 = chaptersA[2]!.id as string;
    const ch4 = chaptersA[3]!.id as string;
    const ch5 = chaptersA[4]!.id as string;
    const finalPdf1 = buildPdf('final-book-v1');
    const finalPdf2 = buildPdf('final-book-v2');

    await setPolicy('conversion.mode', 'sync');
    await setPolicy('submission.allow_replace_while_pending', false);

    const early = await http()
      .post(`/api/v1/projects/${projectA.id}/final-book/submissions/initiate`)
      .set(auth(traineeA.token))
      .send({ fileName: 'Final Book.pdf', fileSize: finalPdf1.length, mimeType: PDF_MIME })
      .expect(409);
    expect(String(early.body.message)).toContain('5 remaining');

    // Mark chapter 5 optional, then approve required chapters 1-4 through the DB state machine.
    await pool.query('UPDATE public.project_chapters SET is_required = false WHERE id = $1', [ch5]);
    for (const chapterId of [ch1, ch2, ch3, ch4]) {
      await pool.query(`UPDATE public.project_chapters SET status = 'IN_REVIEW' WHERE id = $1`, [chapterId]);
      await pool.query(`UPDATE public.project_chapters SET status = 'DONE' WHERE id = $1`, [chapterId]);
    }
    const computed = await pool.query<{ status: string }>(
      'SELECT public.compute_project_overall_status($1)::text AS status',
      [projectA.id],
    );
    expect(computed.rows[0]?.status).toBe('IN_PROGRESS');

    const detailDone = await http()
      .get(`/api/v1/projects/${projectA.id}`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(detailDone.body.permissions.can_submit_final_book).toBe(true);
    expect(detailDone.body.chapters.find((c: { id: string }) => c.id === ch5).can_submit).toBe(true);

    const initFinal = await initiateAndUpload(
      traineeA.token,
      `/api/v1/projects/${projectA.id}/final-book/submissions/initiate`,
      'Final Book.pdf',
      finalPdf1,
      PDF_MIME,
    );
    const fin1 = await http()
      .post(`/api/v1/projects/${projectA.id}/final-book/submissions`)
      .set(auth(traineeA.token))
      .send({ uploadId: initFinal.uploadId })
      .expect(201);
    expect(fin1.body.chapter).toBeNull();
    expect(fin1.body.project_overall_status).toBe('PENDING_APPROVAL');
    expect(fin1.body.submission).toMatchObject({
      kind: 'FINAL_BOOK',
      chapter_id: null,
      revision_count: 1,
      conversion_status: 'NOT_REQUIRED',
    });
    const final1Id = fin1.body.submission.id as string;
    const detailWithFinal = await http()
      .get(`/api/v1/projects/${projectA.id}`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(detailWithFinal.body.final_book_submission.file_size).toBe(finalPdf1.length);
    expect(typeof detailWithFinal.body.final_book_submission.file_size).toBe('number');
    const final1Paths = await pool.query<{ original_path: string; review_pdf_path: string }>(
      'SELECT original_path, review_pdf_path FROM public.project_submissions WHERE id = $1',
      [final1Id],
    );
    permanentPaths.add(final1Paths.rows[0]!.original_path);
    permanentPaths.add(final1Paths.rows[0]!.review_pdf_path);

    const projectRow = await pool.query('SELECT overall_status FROM public.projects WHERE id = $1', [projectA.id]);
    expect(projectRow.rows[0]?.overall_status).toBe('PENDING_APPROVAL');
    const finalHistory = await pool.query(
      `SELECT previous_status, new_status FROM public.project_status_history
       WHERE project_id = $1 AND entity_type = 'PROJECT' AND new_status = 'PENDING_APPROVAL'
       ORDER BY created_at DESC LIMIT 1`,
      [projectA.id],
    );
    expect(finalHistory.rows[0]).toMatchObject({
      previous_status: 'IN_PROGRESS',
      new_status: 'PENDING_APPROVAL',
    });

    await http()
      .get(`/api/v1/projects/${projectA.id}/final-book/submission`)
      .set(auth(traineeA.token))
      .expect(200);
    await http()
      .get(`/api/v1/projects/${projectA.id}/final-book/submission`)
      .set(auth(supA.token))
      .expect(200);
    await http()
      .get(`/api/v1/projects/${projectA.id}/final-book/submission`)
      .set(auth(hodEee.token))
      .expect(200);
    await http()
      .get(`/api/v1/projects/${projectA.id}/final-book/submission`)
      .set(auth(traineeB.token))
      .expect(403);
    await http()
      .get(`/api/v1/projects/${projectA.id}/final-book/submission`)
      .set(auth(hodBc.token))
      .expect(403);

    // Final book can be replaced while awaiting approval (not yet approved or in publication).
    const initFinal2 = await initiateAndUpload(
      traineeA.token,
      `/api/v1/projects/${projectA.id}/final-book/submissions/initiate`,
      'Final Book v2.pdf',
      finalPdf2,
      PDF_MIME,
    );
    const fin2 = await http()
      .post(`/api/v1/projects/${projectA.id}/final-book/submissions`)
      .set(auth(traineeA.token))
      .send({ uploadId: initFinal2.uploadId })
      .expect(201);
    expect(fin2.body.revision_count).toBe(2);
    expect(fin2.body.previous_submission_id).toBe(final1Id);
    expect(fin2.body.project_overall_status).toBe('PENDING_APPROVAL');
    finalSubmission2Id = fin2.body.submission.id;
    const final2Paths = await pool.query<{ original_path: string; review_pdf_path: string }>(
      'SELECT original_path, review_pdf_path FROM public.project_submissions WHERE id = $1',
      [finalSubmission2Id],
    );
    permanentPaths.add(final2Paths.rows[0]!.original_path);
    permanentPaths.add(final2Paths.rows[0]!.review_pdf_path);

    await http().get(`/api/v1/submissions/${final1Id}`).set(auth(admin.token)).expect(404);
    const finalReplaceQueue = await pool.query(
      `SELECT status FROM public.storage_cleanup_queue
       WHERE bucket = $1 AND path = $2 AND reason = 'REPLACED'`,
      [BUCKET, final1Paths.rows[0]!.original_path],
    );
    expect(finalReplaceQueue.rows.length).toBeGreaterThanOrEqual(1);

    const currentFinal = await http()
      .get(`/api/v1/projects/${projectA.id}/final-book/submission`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(currentFinal.body.submission.id).toBe(finalSubmission2Id);
    expect(await fetchBuffer(currentFinal.body.reviewPdfUrl)).toEqual(finalPdf2);

    // Final supervisor approval locks metadata and further submissions.
    await pool.query(
      `UPDATE public.projects
       SET final_supervisor_approved_at = now(), final_supervisor_approved_by = $2
       WHERE id = $1`,
      [projectA.id, admin.id],
    );
    await http()
      .patch(`/api/v1/projects/${projectA.id}`)
      .set(auth(traineeA.token))
      .send({ title: 'Locked title change' })
      .expect(409);
    await http()
      .post(`/api/v1/projects/${projectA.id}/final-book/submissions/initiate`)
      .set(auth(traineeA.token))
      .send({ fileName: 'Final Book blocked.pdf', fileSize: finalPdf1.length, mimeType: PDF_MIME })
      .expect(409);
    const lockedChapter = await http()
      .post(`/api/v1/chapters/${ch5}/submissions/initiate`)
      .set(auth(traineeA.token))
      .send({ fileName: 'Chapter 5 blocked.pdf', fileSize: finalPdf1.length, mimeType: PDF_MIME })
      .expect(409);
    expect(String(lockedChapter.body.message)).toContain('locked');

    // A repository publication row also blocks final book replacement (FK has no cascade).
    await pool.query(
      `UPDATE public.projects
       SET final_supervisor_approved_at = NULL, final_supervisor_approved_by = NULL
       WHERE id = $1`,
      [projectA.id],
    );
    const pub = await pool.query<{ id: string }>(
      `INSERT INTO public.repository_publications (project_id, final_submission_id, published_by)
       VALUES ($1, $2, $3) RETURNING id`,
      [projectA.id, finalSubmission2Id, admin.id],
    );
    const lockedByPublication = await http()
      .post(`/api/v1/projects/${projectA.id}/final-book/submissions/initiate`)
      .set(auth(traineeA.token))
      .send({ fileName: 'Final Book publication.pdf', fileSize: finalPdf1.length, mimeType: PDF_MIME })
      .expect(409);
    expect(String(lockedByPublication.body.message)).toContain('cannot be submitted or replaced');
    await pool.query('DELETE FROM public.repository_publications WHERE id = $1', [pub.rows[0]!.id]);
  });

  it('cleans storage objects, enforces live-reference guard, expires stale staging and retries failures', async () => {
    const ch1 = chaptersA[0]!.id as string;
    const ch3 = chaptersA[2]!.id as string;

    const summary = await drainCleanup();
    expect(summary.deleted + summary.expiredStaging).toBeGreaterThan(0);

    // Old replaced submission object and staging object are gone; queue rows DONE.
    const oldFolder = await service.storage.from(BUCKET).list(`${projectA.id}/${ch1}/${submission1Id}`);
    expect(oldFolder.data ?? []).toHaveLength(0);
    const oldQueue = await pool.query(
      `SELECT status FROM public.storage_cleanup_queue
       WHERE bucket = $1 AND path = $2 AND reason = 'REPLACED'`,
      [BUCKET, submission1Paths.original_path],
    );
    expect(oldQueue.rows.some((r) => r.status === 'DONE')).toBe(true);

    // Failed conversion orphan objects were also cleaned: only the successful submission folder remains.
    const ch3Folders = await service.storage.from(BUCKET).list(`${projectA.id}/${ch3}`);
    expect(ch3Folders.data?.map((entry) => entry.name)).toEqual([chapter3SubmissionId]);

    // Current submission object remains accessible.
    const currentDownload = await service.storage.from(BUCKET).download(submission2Paths.original_path);
    expect(currentDownload.error).toBeNull();

    // Live-reference guard: a queued deletion targeting a live path is cancelled, object kept.
    const liveGuard = await pool.query<{ id: string }>(
      `INSERT INTO public.storage_cleanup_queue (bucket, path, reason, max_attempts)
       VALUES ($1, $2, 'ORPHAN_UPLOAD', 10) RETURNING id`,
      [BUCKET, submission2Paths.original_path],
    );
    await worker.runCleanupPass();
    const liveRow = await pool.query('SELECT status, last_error FROM public.storage_cleanup_queue WHERE id = $1', [
      liveGuard.rows[0]!.id,
    ]);
    expect(liveRow.rows[0]?.status).toBe('CANCELLED');
    expect(String(liveRow.rows[0]?.last_error)).toContain('referenced');
    const stillThere = await service.storage.from(BUCKET).download(submission2Paths.original_path);
    expect(stillThere.error).toBeNull();
    const stillServed = await http()
      .get(`/api/v1/submissions/${submission2Id}`)
      .set(auth(traineeA.token))
      .expect(200);
    expect(stillServed.body.reviewPdfUrl).toBeTruthy();

    // Storage failures retry with backoff and eventually become DEAD at max_attempts.
    const { SupabaseService } = await import('../../src/supabase/supabase.service');
    const supabaseService = app.get(SupabaseService);
    const storage = supabaseService.getClient().storage;
    const originalFrom = storage.from.bind(storage);
    const failingBucket = `p4-missing-bucket-${SUFFIX}`;
    const fromSpy = vi.spyOn(storage, 'from').mockImplementation(((bucket: string) => {
      if (bucket === failingBucket) {
        return {
          remove: async () => ({ data: null, error: { message: 'synthetic storage outage' } }),
        };
      }
      return originalFrom(bucket);
    }) as typeof storage.from);
    try {
      const failing = await pool.query<{ id: string }>(
        `INSERT INTO public.storage_cleanup_queue (bucket, path, reason, max_attempts)
         VALUES ($1, 'x/y.pdf', 'ORPHAN_UPLOAD', 2) RETURNING id`,
        [failingBucket],
      );
      await worker.runCleanupPass();
      const retryRow = await pool.query(
        `SELECT status, attempts, last_error, next_attempt_at > now() AS scheduled_future
         FROM public.storage_cleanup_queue WHERE id = $1`,
        [failing.rows[0]!.id],
      );
      expect(retryRow.rows[0]?.status).toBe('PENDING');
      expect(retryRow.rows[0]?.attempts).toBe(1);
      expect(retryRow.rows[0]?.last_error).toBeTruthy();
      expect(retryRow.rows[0]?.scheduled_future).toBe(true);

      await pool.query(
        `UPDATE public.storage_cleanup_queue SET next_attempt_at = now() WHERE id = $1`,
        [failing.rows[0]!.id],
      );
      await worker.runCleanupPass();
      const deadRow = await pool.query('SELECT status, attempts FROM public.storage_cleanup_queue WHERE id = $1', [
        failing.rows[0]!.id,
      ]);
      expect(deadRow.rows[0]).toMatchObject({ status: 'DEAD', attempts: 2 });
    } finally {
      fromSpy.mockRestore();
    }

    // Stale PENDING staging upload expires even if the trainee never finalizes it.
    const chB1 = projectB.chapters[0]!.id as string;
    const pdf = buildPdf('stale-staging');
    const stale = await initiateUpload(
      traineeB.token,
      `/api/v1/chapters/${chB1}/submissions/initiate`,
      'Stale staging.pdf',
      pdf,
      PDF_MIME,
    );
    await pool.query(
      `UPDATE public.staging_uploads SET expires_at = now() - interval '5 minutes' WHERE id = $1`,
      [stale.uploadId],
    );
    await worker.runCleanupPass();
    const staleRow = await pool.query('SELECT status FROM public.staging_uploads WHERE id = $1', [stale.uploadId]);
    expect(staleRow.rows[0]?.status).toBe('EXPIRED');
    const staleQueue = await pool.query(
      `SELECT status FROM public.storage_cleanup_queue
       WHERE bucket = $1 AND path = $2 AND reason = 'STAGING_EXPIRED'`,
      [BUCKET, stale.path],
    );
    expect(staleQueue.rows.length).toBeGreaterThanOrEqual(1);
  });
});
