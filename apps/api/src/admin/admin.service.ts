import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthUser } from '../auth/auth.types';
import { AuditService } from '../common/audit/audit.service';
import { DatabaseService } from '../database/database.service';
import { normalizePolicySetting, PHASE4_POLICY_KEYS } from '../settings/submission-policy';

@Injectable()
export class AdminService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async getSettings(user: AuthUser) {
    const res = await this.db.query('SELECT key, value, description, updated_at FROM public.system_settings ORDER BY key');
    return res.rows;
  }

  async setInstitutionalEmailDomains(user: AuthUser, domains: string[]) {
    const normalized = [...new Set(domains.map((d) => d.trim().toLowerCase().replace(/^@/, '')))];
    return this.db.withTransaction(async (client) => {
      await client.query(
        `INSERT INTO public.system_settings (key, value, description, updated_by)
         VALUES ('auth.institutional_email_domains', $1::jsonb,
                 'Allowed institutional email domains for OTP account activation (Open Decision #8)', $2)
         ON CONFLICT (key) DO UPDATE
           SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [JSON.stringify(normalized), user.id],
      );
      await this.audit.write(
        {
          actorProfileId: user.id,
          action: 'EMAIL_DOMAINS_UPDATED',
          entityType: 'SYSTEM_SETTING',
          metadata: { key: 'auth.institutional_email_domains', domains: normalized },
        },
        client,
      );
      return { key: 'auth.institutional_email_domains', value: normalized };
    });
  }

  async updatePolicySetting(user: AuthUser, key: string, value: unknown) {
    if (!(PHASE4_POLICY_KEYS as readonly string[]).includes(key)) {
      throw new NotFoundException('Unknown or non-editable setting');
    }
    let normalized: unknown;
    try {
      normalized = normalizePolicySetting(key, value);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : 'Invalid setting value');
    }
    return this.db.withTransaction(async (client) => {
      const existing = await client.query('SELECT key FROM public.system_settings WHERE key = $1', [key]);
      if (!existing.rowCount) throw new NotFoundException('Setting not found');
      await client.query(
        `UPDATE public.system_settings
         SET value = $1::jsonb, updated_by = $2, updated_at = now()
         WHERE key = $3`,
        [JSON.stringify(normalized), user.id, key],
      );
      await this.audit.write(
        {
          actorProfileId: user.id,
          action: 'SYSTEM_SETTING_UPDATED',
          entityType: 'SYSTEM_SETTING',
          metadata: { key, value: normalized },
        },
        client,
      );
      return { key, value: normalized };
    });
  }
}
