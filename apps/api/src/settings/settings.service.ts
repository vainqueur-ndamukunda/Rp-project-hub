import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import { normalizeSubmissionPolicy, SubmissionPolicy } from './submission-policy';

@Injectable()
export class SettingsService {
  constructor(private readonly db: DatabaseService) {}

  async getJson<T>(key: string, client?: PoolClient): Promise<T | null> {
    const runner = client ?? this.db.getPool();
    const result = await runner.query<{ value: T }>(
      'SELECT value FROM public.system_settings WHERE key = $1',
      [key],
    );
    return result.rows[0]?.value ?? null;
  }

  /**
   * Returns configured institutional email domains (lowercase, no leading '@').
   * Throws 503 when unset so no institutional domain is ever guessed.
   */
  async getConfiguredEmailDomains(): Promise<string[]> {
    const value = await this.getJson<unknown>('auth.institutional_email_domains');
    if (!Array.isArray(value)) {
      throw new ServiceUnavailableException(
        'Institutional email domains are not configured. An ADMIN must set auth.institutional_email_domains before accounts can be activated.',
      );
    }
    const domains = value
      .filter((d): d is string => typeof d === 'string')
      .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
      .filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d));
    if (domains.length === 0) {
      throw new ServiceUnavailableException(
        'Institutional email domains are not configured. An ADMIN must set auth.institutional_email_domains before accounts can be activated.',
      );
    }
    return [...new Set(domains)];
  }

  async getMaxWorkload(client?: PoolClient): Promise<number> {
    const value = await this.getJson<unknown>('assignment.max_workload', client);
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 15;
  }

  /** Typed Phase 4 upload/submission/conversion policy with conservative technical fallbacks. */
  async getSubmissionPolicy(client?: PoolClient): Promise<SubmissionPolicy> {
    const runner = client ?? this.db.getPool();
    const result = await runner.query<{ key: string; value: unknown }>(
      `SELECT key, value FROM public.system_settings
       WHERE key IN (
         'upload.max_file_size_bytes',
         'upload.allowed_extensions',
         'submission.allow_replace_while_pending',
         'conversion.mode'
       )`,
    );
    const byKey = new Map(result.rows.map((row) => [row.key, row.value]));
    return normalizeSubmissionPolicy({
      maxFileSizeBytes: byKey.get('upload.max_file_size_bytes'),
      allowedExtensions: byKey.get('upload.allowed_extensions'),
      allowReplaceWhilePending: byKey.get('submission.allow_replace_while_pending'),
      conversionMode: byKey.get('conversion.mode'),
    });
  }
}
