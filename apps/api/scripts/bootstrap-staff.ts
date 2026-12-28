/**
 * Operational CLI: create the first ADMIN/HOD account with a real Supabase Auth user,
 * profile, and (for HOD) department membership. Uses service-role credentials from
 * apps/api/.env. Never seeds fake trainees, supervisors, or projects.
 *
 * Example:
 *   npm run bootstrap:staff --workspace=@rp-gishari/api -- \
 *     --email admin@rp.ac.rw --password '<strong-password>' --full-name 'System Admin' --role ADMIN
 */
import 'reflect-metadata';
import { join } from 'node:path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { Pool } from 'pg';

dotenv.config({ path: join(__dirname, '../.env') });

type Role = 'ADMIN' | 'HOD';

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

async function main(): Promise<void> {
  const email = argValue('--email')?.trim().toLowerCase();
  const password = argValue('--password');
  const fullName = argValue('--full-name')?.trim();
  const role = (argValue('--role') ?? 'ADMIN').toUpperCase() as Role;
  const departmentCode = argValue('--department-code')?.trim().toUpperCase();

  if (!email || !password || !fullName || !['ADMIN', 'HOD'].includes(role)) {
    throw new Error('Required: --email --password --full-name --role ADMIN|HOD');
  }
  if (password.length < 8) throw new Error('Password must be at least 8 characters');
  if (role === 'HOD' && !departmentCode) {
    throw new Error('--department-code is required for HOD');
  }

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const dbUrl = process.env.DATABASE_URL;
  if (!url || !serviceKey || !dbUrl) {
    throw new Error('Missing SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, or DATABASE_URL in apps/api/.env');
  }

  const supabase = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const pool = new Pool({ connectionString: dbUrl, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : false });

  try {
    // The installed supabase-js admin client has no getUserByEmail; list pages of users
    // and match the lower-cased email exactly.
    let userId: string | undefined;
    for (let page = 1; !userId; page += 1) {
      const { data: listed, error: listErr } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
      if (listErr) throw listErr;
      const match = listed.users.find((user) => user.email?.toLowerCase() === email);
      if (match) {
        userId = match.id;
        break;
      }
      if (listed.users.length < 200) break;
    }

    if (!userId) {
      const { data: created, error: createErr } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });
      if (createErr || !created.user) throw createErr ?? new Error('Failed to create Auth user');
      userId = created.user.id;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO public.profiles (id, full_name, email, role)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role, updated_at = now()`,
        [userId, fullName, email, role],
      );
      if (role === 'HOD') {
        const dept = await client.query<{ id: string }>(
          'SELECT id FROM public.departments WHERE upper(code) = $1',
          [departmentCode],
        );
        if (!dept.rowCount) throw new Error(`Unknown department code: ${departmentCode}`);
        await client.query(
          `INSERT INTO public.department_memberships (profile_id, department_id, role_in_department)
           VALUES ($1, $2, 'HOD')
           ON CONFLICT (profile_id, department_id) DO NOTHING`,
          [userId, dept.rows[0].id],
        );
      }
      await client.query(
        `INSERT INTO public.audit_logs (actor_profile_id, action, entity_type, entity_id, metadata)
         VALUES ($1, 'STAFF_BOOTSTRAPPED', 'PROFILE', $2, $3::jsonb)`,
        [userId, userId, JSON.stringify({ email, role, departmentCode: departmentCode ?? null })],
      );
      await client.query('COMMIT');
      console.log(`Bootstrapped ${role}: ${email} (${userId})`);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
