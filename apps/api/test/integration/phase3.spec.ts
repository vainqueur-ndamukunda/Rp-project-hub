import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import dotenv from 'dotenv';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { Pool } from 'pg';
import request from 'supertest';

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
const mailpitUrl = process.env.MAILPIT_URL ?? 'http://127.0.0.1:54324';

const isLocalSupabase = Boolean(url && /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url));
const hasEnv =
  Boolean(url && anonKey && serviceKey && databaseUrl) &&
  (isLocalSupabase || process.env.ALLOW_HOSTED_INTEGRATION_TESTS === 'true');
const describeIntegration = hasEnv ? describe : describe.skip;

const EEE_DEPARTMENT_ID = '20000000-0000-0000-0000-000000000001';
const ELT_OFFERING_ID = '50000000-0000-0000-0000-000000000001';
const ACADEMIC_YEAR_ID = '60000000-0000-0000-0000-000000000001';
const TEST_DOMAIN = 'example.test';

interface AuthBootstrap {
  id: string;
  email: string;
  token: string;
}

async function signIn(email: string, password: string): Promise<string> {
  const client = createClient(url!, anonKey!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`Sign-in failed for ${email}: ${error?.message}`);
  return data.session.access_token;
}

async function getLatestOtp(toEmail: string): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const res = await fetch(`${mailpitUrl}/api/v1/messages?search=${encodeURIComponent(toEmail)}`);
    if (!res.ok) throw new Error(`Mailpit API error ${res.status}`);
    const data = (await res.json()) as { messages: { ID: string; To: { Address: string }[] }[] };
    const match = data.messages.find((m) => m.To?.some((t) => t.Address.toLowerCase() === toEmail.toLowerCase()));
    if (match) {
      const body = await fetch(`${mailpitUrl}/api/v1/message/${match.ID}`);
      const detail = (await body.json()) as { Text?: string; HTML?: string };
      const code = (detail.Text ?? detail.HTML ?? '').match(/\b\d{6}\b/)?.[0];
      if (code) return code;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No OTP found in Mailpit for ${toEmail}`);
}

async function verifyOtp(email: string, token: string): Promise<string> {
  const client = createClient(url!, anonKey!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.verifyOtp({ email, token, type: 'email' });
  if (error || !data.session) throw new Error(`OTP verification failed: ${error?.message}`);
  return data.session.access_token;
}

describeIntegration('Phase 3: JWT auth, OTP claim, HOD administration and assignments', () => {
  let app: INestApplication;
  let service: SupabaseClient;
  let anon: SupabaseClient;
  let pool: Pool;
  const createdAuthUserIds: string[] = [];
  let admin: AuthBootstrap;
  let hod: AuthBootstrap;
  let originalDomainsSetting: { value: unknown; updated_by: string | null } | null = null;
  const password = 'Phase3TestPassword!';
  const suffix = Date.now().toString().slice(-8);

  async function createStaff(role: 'ADMIN' | 'HOD', email: string): Promise<AuthBootstrap> {
    const { data, error } = await service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error || !data.user) throw new Error(`Failed to create ${role}: ${error?.message}`);
    createdAuthUserIds.push(data.user.id);
    await pool.query(
      'INSERT INTO public.profiles (id, full_name, email, role) VALUES ($1, $2, $3, $4)',
      [data.user.id, `Phase3 ${role}`, email, role],
    );
    if (role === 'HOD') {
      await pool.query(
        `INSERT INTO public.department_memberships (profile_id, department_id, role_in_department)
         VALUES ($1, $2, 'HOD')`,
        [data.user.id, EEE_DEPARTMENT_ID],
      );
    }
    return { id: data.user.id, email, token: await signIn(email, password) };
  }

  beforeAll(async () => {
    process.env.THROTTLE_LIMIT = '1000';
    const { AppModule } = await import('../../src/app.module');
    const { AllExceptionsFilter } = await import('../../src/common/filters/all-exceptions.filter');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix(process.env.API_PREFIX ?? 'api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    service = createClient(url!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
    anon = createClient(url!, anonKey!, { auth: { persistSession: false, autoRefreshToken: false } });
    pool = new Pool({ connectionString: databaseUrl! });

    admin = await createStaff('ADMIN', `p3-admin-${suffix}@${TEST_DOMAIN}`);
    hod = await createStaff('HOD', `p3-hod-${suffix}@${TEST_DOMAIN}`);

    // Confirmed decision: no domain is guessed; claim must be 503 before ADMIN configures one.
    // Remember any local configuration so running tests does not wipe a developer's setting.
    const previous = await pool.query<{ value: unknown; updated_by: string | null }>(
      `SELECT value, updated_by FROM public.system_settings WHERE key = 'auth.institutional_email_domains'`,
    );
    originalDomainsSetting = previous.rows[0] ?? null;
    await pool.query(`UPDATE public.system_settings SET value = '[]'::jsonb WHERE key = 'auth.institutional_email_domains'`);
  }, 60000);

  afterAll(async () => {
    if (pool) {
      await pool.query(`DELETE FROM public.supervisor_assignments WHERE trainee_id IN (SELECT id FROM public.trainees WHERE registration_number LIKE 'P3-%' OR registration_number LIKE 'P3I-%')`);
      await pool.query(`DELETE FROM public.trainees WHERE registration_number LIKE 'P3-%' OR registration_number LIKE 'P3I-%'`);
      await pool.query(`DELETE FROM public.supervisors WHERE email LIKE 'p3-%@${TEST_DOMAIN}'`);
      await pool.query(`DELETE FROM public.audit_logs WHERE actor_profile_id = ANY($1::uuid[])`, [createdAuthUserIds]);
      if (originalDomainsSetting) {
        await pool.query(
          `UPDATE public.system_settings SET value = $1::jsonb, updated_by = $2 WHERE key = 'auth.institutional_email_domains'`,
          [JSON.stringify(originalDomainsSetting.value), originalDomainsSetting.updated_by],
        );
      } else {
        await pool.query(`UPDATE public.system_settings SET value = '[]'::jsonb, updated_by = NULL WHERE key = 'auth.institutional_email_domains'`);
      }
    }
    for (const id of createdAuthUserIds) {
      await service.auth.admin.deleteUser(id);
    }
    if (app) await app.close();
    if (pool) await pool.end();
  }, 60000);

  it('rejects missing/invalid JWT and returns real profile for a valid token', async () => {
    await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);
    await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', 'Bearer invalid.token.value').expect(401);

    const res = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${hod.token}`)
      .expect(200);
    expect(res.body.role).toBe('HOD');
    expect(res.body.departmentIds).toContain(EEE_DEPARTMENT_ID);
    expect(res.body.accessToken).toBeUndefined();
  });

  it('disables claim with 503 until ADMIN configures institutional email domains', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/trainees/lookup/UNKNOWN-123')
      .expect(503);
    await request(app.getHttpServer())
      .post('/api/v1/auth/claim/start')
      .send({ registrationNumber: 'P3-NO-1' })
      .expect(503);
  });

  it('lets ADMIN configure domains and enforces ADMIN-only settings access', async () => {
    await request(app.getHttpServer())
      .put('/api/v1/admin/settings/institutional-email-domains')
      .set('Authorization', `Bearer ${hod.token}`)
      .send({ domains: [TEST_DOMAIN] })
      .expect(403);

    const res = await request(app.getHttpServer())
      .put('/api/v1/admin/settings/institutional-email-domains')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ domains: [`@${TEST_DOMAIN}`] })
      .expect(200);
    expect(res.body.value).toEqual([TEST_DOMAIN]);
  });

  it('scopes form reference data to the HOD department and blocks cross-department trainee registration', async () => {
    const hodReference = await request(app.getHttpServer())
      .get('/api/v1/hod/reference')
      .set('Authorization', `Bearer ${hod.token}`)
      .expect(200);
    expect(hodReference.body.departments.map((d: { code: string }) => d.code)).toEqual(['EEE']);
    expect(hodReference.body.offerings.length).toBeGreaterThan(0);
    expect(
      hodReference.body.offerings.every((o: { department_id: string }) => o.department_id === EEE_DEPARTMENT_ID),
    ).toBe(true);
    expect(hodReference.body.academicYears.some((y: { id: string; is_active: boolean }) => y.id === ACADEMIC_YEAR_ID && y.is_active)).toBe(true);
    expect(hodReference.body.maxWorkload).toBe(15);

    const adminReference = await request(app.getHttpServer())
      .get('/api/v1/hod/reference')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(adminReference.body.departments.length).toBeGreaterThan(1);
    expect(
      adminReference.body.offerings.some((o: { id: string }) => o.id === '50000000-0000-0000-0000-000000000003'),
    ).toBe(true);

    // A HOD of EEE cannot register a trainee into the Building Construction offering.
    await request(app.getHttpServer())
      .post('/api/v1/hod/trainees')
      .set('Authorization', `Bearer ${hod.token}`)
      .send({
        registrationNumber: `P3-XDEPT-${suffix}`,
        fullName: 'Wrong Department',
        institutionalEmail: `p3-xdept-${suffix}@${TEST_DOMAIN}`,
        academicOfferingId: '50000000-0000-0000-0000-000000000003',
        academicYearId: ACADEMIC_YEAR_ID,
      })
      .expect(403);

    // Trainees/supervisors (or other roles) cannot read HOD reference data.
    await request(app.getHttpServer()).get('/api/v1/hod/reference').expect(401);
  });

  it('registers trainees/supervisors with HOD department scoping and rejects wrong domains', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/hod/trainees')
      .set('Authorization', `Bearer ${hod.token}`)
      .send({
        registrationNumber: `P3-BAD-${suffix}`,
        fullName: 'Wrong Domain',
        institutionalEmail: 'someone@other.test',
        academicOfferingId: ELT_OFFERING_ID,
        academicYearId: ACADEMIC_YEAR_ID,
      })
      .expect(400);

    const res = await request(app.getHttpServer())
      .post('/api/v1/hod/trainees')
      .set('Authorization', `Bearer ${hod.token}`)
      .send({
        registrationNumber: `P3-TRN-${suffix}`,
        fullName: 'Trainee One',
        institutionalEmail: `p3-trn-${suffix}@${TEST_DOMAIN}`,
        academicOfferingId: ELT_OFFERING_ID,
        academicYearId: ACADEMIC_YEAR_ID,
      })
      .expect(201);
    expect(res.body.departmentId).toBe(EEE_DEPARTMENT_ID);

    await request(app.getHttpServer())
      .post('/api/v1/hod/trainees')
      .set('Authorization', `Bearer ${hod.token}`)
      .send({
        registrationNumber: `P3-TRN-${suffix}`,
        fullName: 'Duplicate Trainee',
        institutionalEmail: `p3-trn-dup-${suffix}@${TEST_DOMAIN}`,
        academicOfferingId: ELT_OFFERING_ID,
        academicYearId: ACADEMIC_YEAR_ID,
      })
      .expect(409);

    await request(app.getHttpServer())
      .post('/api/v1/hod/supervisors')
      .set('Authorization', `Bearer ${hod.token}`)
      .send({
        employeeNumber: `P3-SUP-${suffix}`,
        fullName: 'Supervisor One',
        email: `p3-sup-${suffix}@${TEST_DOMAIN}`,
        departmentId: EEE_DEPARTMENT_ID,
        technologyId: '30000000-0000-0000-0000-000000000001',
      })
      .expect(201);
  });

  it('activates a trainee ONLY via institutional email OTP and blocks reg-number-only claim', async () => {
    const reg = `P3-TRN-${suffix}`;
    const email = `p3-trn-${suffix}@${TEST_DOMAIN}`;

    // Registration number alone never claims an account.
    await request(app.getHttpServer())
      .post('/api/v1/auth/claim/complete')
      .send({ registrationNumber: reg })
      .expect(401);

    const lookup = await request(app.getHttpServer()).get(`/api/v1/trainees/lookup/${reg}`).expect(200);
    expect(lookup.body.maskedInstitutionalEmail).toContain('*');
    expect(lookup.body.maskedInstitutionalEmail).toContain(`@${TEST_DOMAIN}`);

    const start = await request(app.getHttpServer())
      .post('/api/v1/auth/claim/start')
      .send({ registrationNumber: reg })
      .expect(201);
    expect(start.body.email).toBe(email);

    const wrongToken = await verifyOtp(email, '000000').catch(() => null);
    expect(wrongToken).toBeNull();

    const otp = await getLatestOtp(email);
    const claimedToken = await verifyOtp(email, otp);

    // Already has a valid token, but complete without Bearer is rejected.
    await request(app.getHttpServer()).post('/api/v1/auth/claim/complete').send({ registrationNumber: reg }).expect(401);

    const completed = await request(app.getHttpServer())
      .post('/api/v1/auth/claim/complete')
      .set('Authorization', `Bearer ${claimedToken}`)
      .send({ registrationNumber: reg })
      .expect(201);
    expect(completed.body.role).toBe('TRAINEE');
    createdAuthUserIds.push(completed.body.profileId);

    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${claimedToken}`)
      .expect(200);
    expect(me.body.role).toBe('TRAINEE');
    expect(me.body.traineeId).toBe(completed.body.traineeId);

    await request(app.getHttpServer())
      .post('/api/v1/auth/claim/complete')
      .set('Authorization', `Bearer ${claimedToken}`)
      .send({ registrationNumber: reg })
      .expect(409);
  });

  it('blocks claiming with a verified email that does not match the registered institutional email', async () => {
    const otherEmail = `p3-other-${suffix}@${TEST_DOMAIN}`;
    const { data, error } = await service.auth.admin.createUser({
      email: otherEmail,
      password,
      email_confirm: true,
    });
    if (error || !data.user) throw new Error(error?.message);
    createdAuthUserIds.push(data.user.id);
    const otherToken = await signIn(otherEmail, password);

    await request(app.getHttpServer())
      .post('/api/v1/auth/claim/supervisor/complete')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ employeeNumber: `P3-SUP-${suffix}` })
      .expect(401);
  });

  it('activates a supervisor via institutional email OTP', async () => {
    const employeeNumber = `P3-SUP-${suffix}`;
    const email = `p3-sup-${suffix}@${TEST_DOMAIN}`;
    await request(app.getHttpServer()).get(`/api/v1/supervisors/lookup/${employeeNumber}`).expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/auth/claim/supervisor/start')
      .send({ employeeNumber })
      .expect(201);
    const otp = await getLatestOtp(email);
    const token = await verifyOtp(email, otp);

    const completed = await request(app.getHttpServer())
      .post('/api/v1/auth/claim/supervisor/complete')
      .set('Authorization', `Bearer ${token}`)
      .send({ employeeNumber })
      .expect(201);
    expect(completed.body.role).toBe('SUPERVISOR');
    createdAuthUserIds.push(completed.body.profileId);
  });

  it('imports trainees with preview report, duplicate detection and all-or-nothing commit', async () => {
    const goodCsv = [
      'registration_number,full_name,institutional_email,academic_year_label,technology_code,qualification_level_code',
      `P3I-01-${suffix},Import One,p3i01-${suffix}@${TEST_DOMAIN},2026/2027,ELT,BTECH`,
      `P3I-02-${suffix},Import Two,p3i02-${suffix}@${TEST_DOMAIN},2026/2027,ELT,BTECH`,
    ].join('\n');

    const preview = await request(app.getHttpServer())
      .post('/api/v1/hod/trainees/import')
      .set('Authorization', `Bearer ${hod.token}`)
      .send({ csv: goodCsv, dryRun: true })
      .expect(201);
    expect(preview.body.totalRows).toBe(2);
    expect(preview.body.validRows).toBe(2);
    expect(preview.body.createdIds).toBeUndefined();

    const badCsv = `${goodCsv}\nP3I-01-${suffix},Duplicate,p3i01dup-${suffix}@${TEST_DOMAIN},2026/2027,ELT,BTECH`;
    const bad = await request(app.getHttpServer())
      .post('/api/v1/hod/trainees/import')
      .set('Authorization', `Bearer ${hod.token}`)
      .send({ csv: badCsv, dryRun: false })
      .expect(400);
    expect(bad.body.report.invalidRows).toBe(1);

    const count = await pool.query(`SELECT count(*)::int AS count FROM public.trainees WHERE registration_number LIKE 'P3I-%'`);
    expect(count.rows[0]?.count).toBe(0);

    const committed = await request(app.getHttpServer())
      .post('/api/v1/hod/trainees/import')
      .set('Authorization', `Bearer ${hod.token}`)
      .send({ csv: goodCsv, dryRun: false })
      .expect(201);
    expect(committed.body.createdIds).toHaveLength(2);
  });

  it('assigns supervisors individually and in bulk with transactional rollback and audit rows', async () => {
    const trainees = await pool.query<{ id: string }>(
      `SELECT id FROM public.trainees WHERE registration_number LIKE 'P3I-%' OR registration_number = $1 ORDER BY registration_number`,
      [`P3-TRN-${suffix}`],
    );
    const traineeIds = trainees.rows.map((r) => r.id);
    expect(traineeIds.length).toBe(3);

    const supOne = await pool.query<{ id: string }>('SELECT id FROM public.supervisors WHERE employee_number = $1', [`P3-SUP-${suffix}`]);
    const supervisorOneId = supOne.rows[0]?.id;
    expect(supervisorOneId).toBeTruthy();

    const supTwo = await request(app.getHttpServer())
      .post('/api/v1/hod/supervisors')
      .set('Authorization', `Bearer ${hod.token}`)
      .send({
        employeeNumber: `P3-SUP2-${suffix}`,
        fullName: 'Supervisor Two',
        email: `p3-sup2-${suffix}@${TEST_DOMAIN}`,
        departmentId: EEE_DEPARTMENT_ID,
        maxWorkloadOverride: 1,
      })
      .expect(201);
    const supervisorTwoId = supTwo.body.id as string;

    await request(app.getHttpServer())
      .post('/api/v1/hod/assignments')
      .set('Authorization', `Bearer ${hod.token}`)
      .send({ traineeId: traineeIds[0], supervisorId: supervisorOneId })
      .expect(201);

    // Bulk with one invalid item (supervisor two cap = 1, second item must exceed it) rolls back all.
    const badBulk = await request(app.getHttpServer())
      .post('/api/v1/hod/assignments/bulk')
      .set('Authorization', `Bearer ${hod.token}`)
      .send({
        items: [
          { traineeId: traineeIds[1], supervisorId: supervisorTwoId },
          { traineeId: traineeIds[2], supervisorId: supervisorTwoId },
        ],
      })
      .expect(400);
    expect(badBulk.body.report.some((r: { ok: boolean }) => r.ok)).toBe(true);
    expect(badBulk.body.report.some((r: { ok: boolean }) => !r.ok)).toBe(true);

    const activeAfterRollback = await pool.query(
      `SELECT count(*)::int AS count FROM public.supervisor_assignments WHERE is_active = true AND trainee_id = ANY($1::uuid[])`,
      [traineeIds],
    );
    expect(activeAfterRollback.rows[0]?.count).toBe(1);

    // Reassign trainee 0 from sup one to sup two: closes previous assignment.
    const reassigned = await request(app.getHttpServer())
      .post('/api/v1/hod/assignments')
      .set('Authorization', `Bearer ${hod.token}`)
      .send({ traineeId: traineeIds[0], supervisorId: supervisorTwoId, reason: 'Workload balancing' })
      .expect(201);
    expect(reassigned.body.previousAssignmentId).toBeTruthy();

    const audit = await pool.query(
      `SELECT count(*)::int AS count FROM public.audit_logs WHERE action = 'SUPERVISOR_ASSIGNED' AND actor_profile_id = $1`,
      [hod.id],
    );
    expect(audit.rows[0]?.count).toBeGreaterThanOrEqual(2);

    const hodAssignments = await request(app.getHttpServer())
      .get('/api/v1/hod/assignments')
      .set('Authorization', `Bearer ${hod.token}`)
      .expect(200);
    expect(hodAssignments.body.every((a: { department_id: string }) => a.department_id === EEE_DEPARTMENT_ID)).toBe(true);
    const testAssignments = hodAssignments.body.filter((a: { trainee_id: string }) => traineeIds.includes(a.trainee_id));
    // Initial assignment + reassignment are both kept as history; only the reassignment is active.
    expect(testAssignments).toHaveLength(2);
    expect(testAssignments.filter((a: { is_active: boolean }) => a.is_active)).toHaveLength(1);
  });
});
