import { Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';

export type CleanupReason = 'REPLACED' | 'ORPHAN_UPLOAD' | 'CONVERSION_TEMP' | 'STAGING_EXPIRED';
export type CleanupStatus = 'PENDING' | 'PROCESSING' | 'DONE' | 'DEAD' | 'CANCELLED';

export interface CleanupQueueItem {
  id: string;
  bucket: string;
  path: string;
  reason: CleanupReason;
  status: CleanupStatus;
  attempts: number;
  max_attempts: number;
  next_attempt_at: Date;
  locked_until: Date | null;
  last_error: string | null;
}

/**
 * Pure exponential backoff with jitter, capped at capSeconds.
 * Attempt 1 -> ~2s, attempt 2 -> ~4s, ... capped.
 */
export function computeBackoffSeconds(attempts: number, capSeconds: number, random: () => number = Math.random): number {
  const base = Math.min(capSeconds, 2 ** Math.max(1, attempts));
  const jitter = base * (0.5 + random() * 0.5);
  return Math.min(capSeconds, Math.max(1, Math.ceil(jitter)));
}

@Injectable()
export class CleanupQueueService {
  constructor(private readonly db: DatabaseService) {}

  /** Inserts a deletion intent inside an existing transaction (e.g. the submission swap). */
  async enqueue(
    client: PoolClient,
    bucket: string,
    path: string,
    reason: CleanupReason,
    maxAttempts = 10,
  ): Promise<void> {
    await client.query(
      `INSERT INTO public.storage_cleanup_queue (bucket, path, reason, max_attempts)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [bucket, path, reason, maxAttempts],
    );
  }

  /**
   * Best-effort insertion outside an existing transaction (e.g. orphan cleanup after a
   * swap transaction rolled back). Duplicate active intents are ignored.
   */
  async enqueueDetached(
    bucket: string,
    paths: readonly string[],
    reason: CleanupReason,
    maxAttempts = 10,
  ): Promise<void> {
    const uniquePaths = [...new Set(paths.filter((path) => path.length > 0))];
    for (const path of uniquePaths) {
      await this.db.query(
        `INSERT INTO public.storage_cleanup_queue (bucket, path, reason, max_attempts)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [bucket, path, reason, maxAttempts],
      );
    }
  }

  /**
   * Short claim transaction. Reclaims PROCESSING rows whose lock expired (worker crash)
   * and picks PENDING rows due for retry, using FOR UPDATE SKIP LOCKED so multiple
   * workers never claim the same row. Callers perform Storage API calls AFTER this returns.
   */
  async claimBatch(limit: number, lockMinutes: number): Promise<CleanupQueueItem[]> {
    return this.db.withTransaction(async (client) => {
      const result = await client.query<CleanupQueueItem>(
        `WITH candidates AS (
           SELECT id
           FROM public.storage_cleanup_queue
           WHERE (status = 'PENDING' AND next_attempt_at <= now())
              OR (status = 'PROCESSING' AND locked_until IS NOT NULL AND locked_until < now())
           ORDER BY next_attempt_at ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED
         )
         UPDATE public.storage_cleanup_queue q
         SET status = 'PROCESSING',
             locked_until = now() + ($2::int * interval '1 minute'),
             attempts = q.attempts + 1,
             updated_at = now()
         FROM candidates c
         WHERE q.id = c.id
         RETURNING q.id, q.bucket, q.path, q.reason, q.status, q.attempts, q.max_attempts,
                   q.next_attempt_at, q.locked_until, q.last_error`,
        [limit, lockMinutes],
      );
      return result.rows;
    });
  }

  /** Live-reference guard: returns true when the path is still referenced by a current submission. */
  async isPathReferenced(path: string): Promise<boolean> {
    const result = await this.db.query<{ referenced: boolean }>(
      'SELECT public.is_referenced_submission_path($1) AS referenced',
      [path],
    );
    return result.rows[0]?.referenced ?? false;
  }

  async markCancelled(id: string, reason: string): Promise<void> {
    await this.db.query(
      `UPDATE public.storage_cleanup_queue
       SET status = 'CANCELLED', locked_until = NULL, last_error = $2, updated_at = now()
       WHERE id = $1`,
      [id, reason],
    );
  }

  async markDone(id: string): Promise<void> {
    await this.db.query(
      `UPDATE public.storage_cleanup_queue
       SET status = 'DONE', locked_until = NULL, last_error = NULL, updated_at = now()
       WHERE id = $1`,
      [id],
    );
  }

  async markRetryOrDead(id: string, attempts: number, maxAttempts: number, error: string, capSeconds: number): Promise<'RETRY' | 'DEAD'> {
    const dead = attempts >= maxAttempts;
    if (dead) {
      await this.db.query(
        `UPDATE public.storage_cleanup_queue
         SET status = 'DEAD', locked_until = NULL, last_error = $2, updated_at = now()
         WHERE id = $1`,
        [id, error.slice(0, 2000)],
      );
      return 'DEAD';
    }
    const delay = computeBackoffSeconds(attempts, capSeconds);
    await this.db.query(
      `UPDATE public.storage_cleanup_queue
       SET status = 'PENDING', locked_until = NULL, next_attempt_at = now() + ($2::int * interval '1 second'),
           last_error = $3, updated_at = now()
       WHERE id = $1`,
      [id, delay, error.slice(0, 2000)],
    );
    return 'RETRY';
  }

  async purgeDone(retentionDays: number): Promise<number> {
    const result = await this.db.query(
      `DELETE FROM public.storage_cleanup_queue
       WHERE status = 'DONE' AND updated_at < now() - ($1::int * interval '1 day')`,
      [retentionDays],
    );
    return result.rowCount ?? 0;
  }
}
