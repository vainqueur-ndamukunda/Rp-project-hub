import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import { SubmissionsService } from '../submissions/submissions.service';
import { SupabaseService } from '../supabase/supabase.service';
import { CleanupQueueService } from './cleanup-queue.service';

const WORKER_INTERVAL_NAME = 'phase4-worker';
const CONVERSION_BATCH_SIZE = 3;

export interface CleanupPassSummary {
  expiredStaging: number;
  claimed: number;
  deleted: number;
  cancelled: number;
  retried: number;
  dead: number;
  purged: number;
}

function positiveInt(raw: string | undefined, fallback: number, min = 1): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  const value = Math.trunc(parsed);
  return value >= min ? value : fallback;
}

/**
 * Single in-process background worker (registered through @nestjs/schedule's SchedulerRegistry)
 * that runs two cooperative passes:
 *  - queued Word-to-PDF conversion jobs (every CONVERSION_POLL_MS, default 5s)
 *  - storage cleanup (every CLEANUP_INTERVAL_MS, default 45s): expires stale staging uploads,
 *    drains storage_cleanup_queue via the Storage API, enforces the live-reference guard, and
 *    purges old DONE rows.
 * CLEANUP_ENABLED=false disables the in-process worker entirely (used by integration tests
 * and maintenance runs; queued conversion jobs can then be driven manually).
 */
@Injectable()
export class Phase4WorkerService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(Phase4WorkerService.name);
  private ticking = false;
  private conversionRunning = false;
  private cleanupRunning = false;
  private lastCleanupAt = 0;

  constructor(
    private readonly config: ConfigService,
    private readonly db: DatabaseService,
    private readonly supabase: SupabaseService,
    private readonly cleanup: CleanupQueueService,
    private readonly submissions: SubmissionsService,
    private readonly scheduler: SchedulerRegistry,
  ) {}

  private get enabled(): boolean {
    return (this.config.get<string>('CLEANUP_ENABLED') ?? 'true') !== 'false';
  }

  private cleanupIntervalMs(): number {
    return positiveInt(this.config.get<string>('CLEANUP_INTERVAL_MS'), 45000, 1000);
  }

  private conversionPollMs(): number {
    return positiveInt(this.config.get<string>('CONVERSION_POLL_MS'), 5000, 1000);
  }

  private lockMinutes(): number {
    return positiveInt(this.config.get<string>('CLEANUP_LOCK_MINUTES'), 5);
  }

  private maxAttempts(): number {
    return positiveInt(this.config.get<string>('CLEANUP_MAX_ATTEMPTS'), 10);
  }

  private batchSize(): number {
    return positiveInt(this.config.get<string>('CLEANUP_BATCH_SIZE'), 20);
  }

  private backoffCapSeconds(): number {
    return positiveInt(this.config.get<string>('CLEANUP_BACKOFF_CAP_SECONDS'), 3600);
  }

  private doneRetentionDays(): number {
    return positiveInt(this.config.get<string>('CLEANUP_DONE_RETENTION_DAYS'), 7, 0);
  }

  onModuleInit(): void {
    if (!this.enabled) {
      this.logger.log('In-process Phase 4 worker is disabled (CLEANUP_ENABLED=false)');
      return;
    }
    const intervalMs = Math.max(1000, Math.min(this.cleanupIntervalMs(), this.conversionPollMs()));
    const handle = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.scheduler.addInterval(WORKER_INTERVAL_NAME, handle);
    this.logger.log(
      `Phase 4 worker started: tick=${intervalMs}ms cleanup=${this.cleanupIntervalMs()}ms conversionPoll=${this.conversionPollMs()}ms`,
    );
  }

  onApplicationShutdown(): void {
    try {
      if (this.scheduler.doesExist('interval', WORKER_INTERVAL_NAME)) {
        this.scheduler.deleteInterval(WORKER_INTERVAL_NAME);
      }
    } catch {
      // Registry may already be torn down during shutdown; nothing to clean up.
    }
  }

  /** One scheduler tick: process queued conversions, then cleanup when its interval is due. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.runConversionPass();
      const now = Date.now();
      if (this.lastCleanupAt === 0 || now - this.lastCleanupAt >= this.cleanupIntervalMs()) {
        this.lastCleanupAt = now;
        await this.runCleanupPass();
      }
    } finally {
      this.ticking = false;
    }
  }

  async runConversionPass(): Promise<void> {
    if (this.conversionRunning) return;
    this.conversionRunning = true;
    try {
      const results = await this.submissions.processPendingConversionJobs(CONVERSION_BATCH_SIZE);
      if (results.length > 0) {
        this.logger.log(
          `Processed ${results.length} conversion job(s): ${results
            .map((r) => `${r.jobId}=${r.status}`)
            .join(', ')}`,
        );
      }
    } catch (err) {
      this.logger.error(
        'Conversion worker pass failed',
        err instanceof Error ? err.stack : String(err),
      );
    } finally {
      this.conversionRunning = false;
    }
  }

  async runCleanupPass(): Promise<CleanupPassSummary> {
    const summary: CleanupPassSummary = {
      expiredStaging: 0,
      claimed: 0,
      deleted: 0,
      cancelled: 0,
      retried: 0,
      dead: 0,
      purged: 0,
    };
    if (this.cleanupRunning) return summary;
    this.cleanupRunning = true;
    try {
      summary.expiredStaging = await this.expireStaleStaging();
      const items = await this.cleanup.claimBatch(this.batchSize(), this.lockMinutes());
      summary.claimed = items.length;
      const maxRetries = this.maxAttempts();
      const capSeconds = this.backoffCapSeconds();

      for (const item of items) {
        try {
          if (await this.cleanup.isPathReferenced(item.path)) {
            const reason = 'Cancelled: path is still referenced by a current submission';
            await this.cleanup.markCancelled(item.id, reason);
            summary.cancelled += 1;
            this.logger.warn(
              `ALERT cleanup intent cancelled for live-referenced path ${item.bucket}/${item.path} (queue id ${item.id})`,
            );
            continue;
          }

          const { error } = await this.supabase
            .getClient()
            .storage.from(item.bucket)
            .remove([item.path]);
          if (error) {
            throw new Error(error.message || 'Storage remove failed');
          }
          await this.cleanup.markDone(item.id);
          summary.deleted += 1;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          try {
            const outcome = await this.cleanup.markRetryOrDead(
              item.id,
              item.attempts,
              Math.min(item.max_attempts, maxRetries),
              message,
              capSeconds,
            );
            if (outcome === 'DEAD') {
              summary.dead += 1;
              this.logger.error(
                `ALERT cleanup queue item ${item.id} for ${item.bucket}/${item.path} is DEAD after ${item.attempts} attempt(s): ${message}`,
              );
            } else {
              summary.retried += 1;
              this.logger.warn(
                `Cleanup of ${item.bucket}/${item.path} failed (attempt ${item.attempts}); scheduled retry: ${message}`,
              );
            }
          } catch (updateErr) {
            this.logger.error(
              `Failed to update cleanup queue item ${item.id} after error`,
              updateErr instanceof Error ? updateErr.stack : String(updateErr),
            );
          }
        }
      }

      summary.purged = await this.cleanup.purgeDone(this.doneRetentionDays());
      return summary;
    } catch (err) {
      this.logger.error(
        'Cleanup worker pass failed',
        err instanceof Error ? err.stack : String(err),
      );
      return summary;
    } finally {
      this.cleanupRunning = false;
    }
  }

  private async expireStaleStaging(): Promise<number> {
    const bucket = this.supabase.getBucket();
    const maxAttempts = this.maxAttempts();
    return this.db.withTransaction(async (client) => {
      const result = await client.query(
        `WITH expired AS (
           UPDATE public.staging_uploads
           SET status = 'EXPIRED', updated_at = now()
           WHERE status = 'PENDING' AND expires_at <= now()
           RETURNING staging_path
         )
         INSERT INTO public.storage_cleanup_queue (bucket, path, reason, max_attempts)
         SELECT $1, staging_path, 'STAGING_EXPIRED'::public.cleanup_reason, $2
         FROM expired
         ON CONFLICT DO NOTHING`,
        [bucket, maxAttempts],
      );
      return result.rowCount ?? 0;
    });
  }
}
