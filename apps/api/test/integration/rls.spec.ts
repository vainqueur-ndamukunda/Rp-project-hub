import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import dotenv from 'dotenv';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';

const integrationEnvPath =
  process.env.INTEGRATION_ENV_PATH ??
  (existsSync(join(__dirname, '../../.env.local'))
    ? join(__dirname, '../../.env.local')
    : join(__dirname, '../../.env'));
dotenv.config({ path: integrationEnvPath });

// Accept both our .env names and `supabase status -o env` names.
const url = process.env.SUPABASE_URL ?? process.env.API_URL;
const anonKey = process.env.SUPABASE_ANON_KEY ?? process.env.ANON_KEY ?? process.env.PUBLISHABLE_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SERVICE_ROLE_KEY ?? process.env.SECRET_KEY;
const jwtSecret = process.env.SUPABASE_JWT_SECRET ?? process.env.JWT_SECRET;
const databaseUrl = process.env.DATABASE_URL ?? process.env.DB_URL;

const isLocalSupabase = Boolean(url && /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url));
const hasIntegrationEnv =
  Boolean(url && anonKey && serviceKey && jwtSecret && databaseUrl) &&
  (isLocalSupabase || process.env.ALLOW_HOSTED_INTEGRATION_TESTS === 'true');
const describeIntegration = hasIntegrationEnv ? describe : describe.skip;

const EEE_DEPARTMENT_ID = '20000000-0000-0000-0000-000000000001';

function clientWithToken(userId: string, email: string): SupabaseClient {
  const token = jwt.sign({ sub: userId, role: 'authenticated', aud: 'authenticated', email }, jwtSecret!, {
    expiresIn: '1h',
  });
  return createClient(url!, anonKey!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

describeIntegration('Phase 2: RLS, private storage and institutional migrations', () => {
  let service: SupabaseClient;
  let anon: SupabaseClient;
  let pool: Pool;
  const createdUserIds: string[] = [];
  let adminId: string;
  let hodId: string;

  beforeAll(async () => {
    for (const [name, value] of Object.entries({ url, anonKey, serviceKey, jwtSecret, databaseUrl })) {
      if (!value) throw new Error(`Missing ${name} for integration tests`);
    }
    service = createClient(url!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
    anon = createClient(url!, anonKey!, { auth: { persistSession: false, autoRefreshToken: false } });
    pool = new Pool({ connectionString: databaseUrl! });

    for (const [role, email] of [
      ['ADMIN', 'rls-admin@example.test'],
      ['HOD', 'rls-hod@example.test'],
    ] as const) {
      const { data, error } = await service.auth.admin.createUser({
        email,
        password: 'TestPassword123!',
        email_confirm: true,
      });
      if (error || !data.user) throw new Error(`Failed to create ${role} test user: ${error?.message}`);
      createdUserIds.push(data.user.id);
      await pool.query(
        'INSERT INTO public.profiles (id, full_name, email, role) VALUES ($1, $2, $3, $4)',
        [data.user.id, `RLS ${role}`, email, role],
      );
      if (role === 'ADMIN') adminId = data.user.id;
      if (role === 'HOD') {
        hodId = data.user.id;
        await pool.query(
          'INSERT INTO public.department_memberships (profile_id, department_id, role_in_department) VALUES ($1, $2, $3)',
          [hodId, EEE_DEPARTMENT_ID, 'HOD'],
        );
      }
    }
  });

  afterAll(async () => {
    for (const id of createdUserIds) {
      await service.auth.admin.deleteUser(id);
    }
    await pool.end();
  });

  it('seeds only supplied institutional structure (no fake academic/user/project records)', async () => {
    const { count: deptCount } = await service.from('departments').select('*', { count: 'exact', head: true });
    const { count: techCount } = await service.from('technologies').select('*', { count: 'exact', head: true });
    const { count: templateCount } = await service.from('chapter_templates').select('*', { count: 'exact', head: true });
    const { count: levelCount } = await service.from('qualification_levels').select('*', { count: 'exact', head: true });
    const { count: campusCount } = await service.from('campuses').select('*', { count: 'exact', head: true });
    expect(campusCount).toBe(1);
    expect(deptCount).toBe(4);
    expect(techCount).toBe(6);
    expect(templateCount).toBe(20);
    expect(levelCount).toBe(1);

    // The seed migration must not fabricate users, trainees, supervisors, projects or submissions.
    const seedSql = readFileSync(
      join(__dirname, '../../../../supabase/migrations/0011_seed_gishari_institutional_data.sql'),
      'utf8',
    );
    for (const table of ['profiles', 'trainees', 'supervisors', 'projects', 'project_submissions']) {
      expect(seedSql).not.toMatch(new RegExp(`INSERT\\s+INTO\\s+public\\.${table}\\b`, 'i'));
    }

    // Independent of any local demo data: every trainee/supervisor in the DB was created
    // by a real staff profile via the application, never by a migration/seed.
    const { rows } = await pool.query<{ trainees_without_creator: number; supervisors_without_creator: number }>(
      `SELECT (SELECT count(*) FROM public.trainees WHERE created_by IS NULL)::int AS trainees_without_creator,
              (SELECT count(*) FROM public.supervisors WHERE created_by IS NULL)::int AS supervisors_without_creator`,
    );
    expect(rows[0]).toEqual({ trainees_without_creator: 0, supervisors_without_creator: 0 });
  });

  it('denies anon direct access to user tables, queue tables and private storage objects', async () => {
    for (const table of ['trainees', 'projects', 'project_submissions', 'storage_cleanup_queue', 'staging_uploads', 'audit_logs', 'submission_conversion_jobs']) {
      const { data } = await anon.from(table).select('*');
      expect(data ?? []).toHaveLength(0);
    }
    const { data: objects } = await anon.storage.from('submissions').list('', { limit: 10 });
    expect(objects ?? []).toHaveLength(0);
  });

  it('denies authenticated direct writes on all user-facing tables', async () => {
    const admin = clientWithToken(adminId, 'rls-admin@example.test');
    const { error: insertError } = await admin.from('departments').insert({
      campus_id: '10000000-0000-0000-0000-000000000001',
      name: 'Unauthorized Department',
      code: 'UNAUTH',
    });
    expect(insertError).not.toBeNull();
    expect(insertError?.code).toBe('42501');

    const { data: queueRows } = await admin.from('storage_cleanup_queue').select('*');
    expect(queueRows ?? []).toHaveLength(0);
    const { data: stagingRows } = await admin.from('staging_uploads').select('*');
    expect(stagingRows ?? []).toHaveLength(0);
    const { data: auditRows } = await admin.from('audit_logs').select('*');
    expect(auditRows ?? []).toHaveLength(0);

    const { data: jobRows, error: jobError } = await admin.from('submission_conversion_jobs').select('*');
    expect(jobRows ?? []).toHaveLength(0);
    expect(jobError).toBeNull();
    const { error: jobInsertError } = await admin.from('submission_conversion_jobs').insert({
      project_id: '00000000-0000-4000-8000-000000000001',
      chapter_id: '00000000-0000-4000-8000-000000000002',
      submission_id: '00000000-0000-4000-8000-000000000003',
      submitted_by: adminId,
      kind: 'CHAPTER',
      file_name: 'blocked.docx',
      original_path: 'tmp/x/blocked.docx',
      review_pdf_path: 'tmp/x/review.pdf',
      mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      file_size: 123,
      checksum_sha256: 'a'.repeat(64),
    });
    expect(jobInsertError).not.toBeNull();
    expect(jobInsertError?.code).toBe('42501');
  });

  it('allows HOD to read institutional reference data but not internal queue/audit tables', async () => {
    const hod = clientWithToken(hodId, 'rls-hod@example.test');
    const { data: departments, error } = await hod.from('departments').select('id, name');
    expect(error).toBeNull();
    expect(departments?.length).toBe(4);

    // Chapter templates are readable institutional reference data for authenticated staff.
    // Seed creates 5 templates per department across 4 departments = 20 total.
    const { data: templates, error: templatesError } = await hod
      .from('chapter_templates')
      .select('id, department_id');
    expect(templatesError).toBeNull();
    expect(templates?.length).toBe(20);
    const deptIds = new Set((templates ?? []).map((t) => t.department_id));
    expect(deptIds.has(EEE_DEPARTMENT_ID)).toBe(true);

    const { data: queue } = await hod.from('storage_cleanup_queue').select('*');
    expect(queue ?? []).toHaveLength(0);
  });

  it('service role bypasses RLS for backend-only queue operations', async () => {
    const { error } = await service.from('system_settings').upsert({
      key: 'rls.integration.test',
      value: { ok: true },
      description: 'temporary integration test setting',
    });
    expect(error).toBeNull();
    const { data } = await service.from('system_settings').select('value').eq('key', 'rls.integration.test');
    expect(data).toHaveLength(1);
    await service.from('system_settings').delete().eq('key', 'rls.integration.test');
  });

  it('creates a private submissions bucket with working signed upload and signed view URLs', async () => {
    const { data: buckets, error } = await service.storage.listBuckets();
    expect(error).toBeNull();
    const bucket = buckets?.find((b) => b.id === 'submissions');
    expect(bucket).toBeDefined();
    expect(bucket?.public).toBe(false);

    const path = `rls-integration/${Date.now()}.pdf`;
    const { data: upload, error: uploadErr } = await service.storage
      .from('submissions')
      .createSignedUploadUrl(path);
    expect(uploadErr).toBeNull();
    expect(upload?.token).toBeTruthy();
    expect(upload?.signedUrl).toBeTruthy();

    const { error: putErr } = await service.storage
      .from('submissions')
      .uploadToSignedUrl(path, upload!.token, Buffer.from('%PDF-1.4\n'), {
        contentType: 'application/pdf',
        upsert: false,
      });
    expect(putErr).toBeNull();

    const { data: signed, error: signedErr } = await service.storage
      .from('submissions')
      .createSignedUrl(path, 120);
    expect(signedErr).toBeNull();
    expect(signed?.signedUrl).toContain('token=');

    const { data: removed, error: removeErr } = await service.storage.from('submissions').remove([path]);
    expect(removeErr).toBeNull();
    // Supabase storage may return the full path or basename depending on API version.
    expect(removed?.some((f) => f.name === path || f.name === path.split('/').pop())).toBe(true);
  });
});
