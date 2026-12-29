import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import { SupabaseService } from '../supabase/supabase.service';
import { SubmissionsService } from '../submissions/submissions.service';
import { CleanupQueueService, CleanupQueueItem } from './cleanup-queue.service';
import { Phase4WorkerService } from './phase4-worker.service';

function configFrom(values: Record<string, string>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

function queueItem(overrides: Partial<CleanupQueueItem>): CleanupQueueItem {
  return {
    id: 'item-1',
    bucket: 'submissions',
    path: 'p/file.pdf',
    reason: 'REPLACED',
    status: 'PROCESSING',
    attempts: 1,
    max_attempts: 10,
    next_attempt_at: new Date(),
    locked_until: new Date(),
    last_error: null,
    ...overrides,
  };
}

describe('Phase4WorkerService', () => {
  let removeMock: ReturnType<typeof vi.fn>;
  let fromMock: ReturnType<typeof vi.fn>;
  let cleanup: {
    claimBatch: ReturnType<typeof vi.fn>;
    isPathReferenced: ReturnType<typeof vi.fn>;
    markCancelled: ReturnType<typeof vi.fn>;
    markDone: ReturnType<typeof vi.fn>;
    markRetryOrDead: ReturnType<typeof vi.fn>;
    purgeDone: ReturnType<typeof vi.fn>;
  };
  let submissions: { processPendingConversionJobs: ReturnType<typeof vi.fn> };
  let db: { withTransaction: ReturnType<typeof vi.fn> };
  let clientQuery: ReturnType<typeof vi.fn>;
  let scheduler: { addInterval: ReturnType<typeof vi.fn>; doesExist: ReturnType<typeof vi.fn>; deleteInterval: ReturnType<typeof vi.fn> };
  let supabase: { getBucket: () => string; getClient: () => unknown };

  function makeWorker(values: Record<string, string> = {}): Phase4WorkerService {
    return new Phase4WorkerService(
      configFrom({
        CLEANUP_ENABLED: 'false',
        CLEANUP_MAX_ATTEMPTS: '5',
        CLEANUP_DONE_RETENTION_DAYS: '7',
        ...values,
      }),
      db as unknown as DatabaseService,
      supabase as unknown as SupabaseService,
      cleanup as unknown as CleanupQueueService,
      submissions as unknown as SubmissionsService,
      scheduler as unknown as SchedulerRegistry,
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    removeMock = vi.fn().mockResolvedValue({ data: [], error: null });
    fromMock = vi.fn().mockReturnValue({ remove: removeMock });
    cleanup = {
      claimBatch: vi.fn().mockResolvedValue([]),
      isPathReferenced: vi.fn(),
      markCancelled: vi.fn().mockResolvedValue(undefined),
      markDone: vi.fn().mockResolvedValue(undefined),
      markRetryOrDead: vi.fn().mockResolvedValue('RETRY'),
      purgeDone: vi.fn().mockResolvedValue(0),
    };
    submissions = { processPendingConversionJobs: vi.fn().mockResolvedValue([]) };
    clientQuery = vi.fn().mockResolvedValue({ rowCount: 2 });
    db = {
      withTransaction: vi.fn(async (fn: (client: { query: ReturnType<typeof vi.fn> }) => unknown) =>
        fn({ query: clientQuery }),
      ),
    };
    scheduler = { addInterval: vi.fn(), doesExist: vi.fn().mockReturnValue(true), deleteInterval: vi.fn() };
    supabase = {
      getBucket: () => 'submissions',
      getClient: () => ({ storage: { from: fromMock } }),
    };
  });

  it('expires stale staging uploads, deletes queued files, cancels live references and retries failures', async () => {
    const live = queueItem({ id: 'live', path: 'project/live.pdf' });
    const ok = queueItem({ id: 'ok', path: 'project/old.pdf' });
    const fails = queueItem({ id: 'fail', path: 'project/fail.pdf', attempts: 2, max_attempts: 5 });
    cleanup.claimBatch.mockResolvedValue([live, ok, fails]);
    cleanup.isPathReferenced.mockImplementation(async (path: string) => path === 'project/live.pdf');
    removeMock.mockImplementation(async (paths: string[]) => {
      if (paths[0] === 'project/fail.pdf') return { data: null, error: { message: 'storage down' } };
      return { data: [], error: null };
    });
    cleanup.purgeDone.mockResolvedValue(4);

    const summary = await makeWorker().runCleanupPass();

    expect(summary).toEqual({
      expiredStaging: 2,
      claimed: 3,
      deleted: 1,
      cancelled: 1,
      retried: 1,
      dead: 0,
      purged: 4,
    });
    expect(cleanup.markCancelled).toHaveBeenCalledWith('live', expect.stringContaining('referenced'));
    expect(cleanup.markDone).toHaveBeenCalledWith('ok');
    expect(removeMock).toHaveBeenCalledWith(['project/old.pdf']);
    expect(removeMock).toHaveBeenCalledWith(['project/fail.pdf']);
    expect(cleanup.markRetryOrDead).toHaveBeenCalledWith(
      'fail',
      2,
      expect.any(Number),
      'storage down',
      3600,
    );
    expect(cleanup.purgeDone).toHaveBeenCalledWith(7);
    expect(clientQuery).toHaveBeenCalledWith(
      expect.stringContaining("status = 'EXPIRED'"),
      ['submissions', 5],
    );
  });

  it('marks an item DEAD when the queue reports exhausted retries', async () => {
    cleanup.claimBatch.mockResolvedValue([
      queueItem({ id: 'dead', path: 'project/dead.pdf', attempts: 10, max_attempts: 10 }),
    ]);
    cleanup.isPathReferenced.mockResolvedValue(false);
    removeMock.mockResolvedValue({ data: null, error: { message: 'nope' } });
    cleanup.markRetryOrDead.mockResolvedValue('DEAD');

    const summary = await makeWorker().runCleanupPass();

    expect(summary.dead).toBe(1);
    expect(summary.retried).toBe(0);
  });

  it('processes queued conversion jobs in the conversion pass', async () => {
    submissions.processPendingConversionJobs.mockResolvedValue([{ jobId: 'job-1', status: 'READY' }]);
    const worker = makeWorker();
    await worker.runConversionPass();
    expect(submissions.processPendingConversionJobs).toHaveBeenCalledWith(3);
  });

  it('registers and clears the single scheduler interval only when enabled', () => {
    const disabled = makeWorker({ CLEANUP_ENABLED: 'false' });
    disabled.onModuleInit();
    expect(scheduler.addInterval).not.toHaveBeenCalled();

    const enabled = makeWorker({ CLEANUP_ENABLED: 'true' });
    enabled.onModuleInit();
    expect(scheduler.addInterval).toHaveBeenCalledWith('phase4-worker', expect.anything());
    enabled.onApplicationShutdown();
    expect(scheduler.deleteInterval).toHaveBeenCalledWith('phase4-worker');
  });
});
