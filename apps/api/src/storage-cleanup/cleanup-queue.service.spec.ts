import { describe, expect, it, vi, beforeEach } from 'vitest';
import { CleanupQueueService, computeBackoffSeconds } from './cleanup-queue.service';
import { DatabaseService } from '../database/database.service';

describe('computeBackoffSeconds', () => {
  it('grows exponentially with jitter and stays within bounds', () => {
    expect(computeBackoffSeconds(1, 3600, () => 0)).toBe(1);
    expect(computeBackoffSeconds(1, 3600, () => 1)).toBe(2);
    expect(computeBackoffSeconds(3, 3600, () => 0.5)).toBe(6);
    expect(computeBackoffSeconds(30, 3600, () => 1)).toBe(3600);
  });

  it('never returns zero or negative delay', () => {
    for (let attempt = 0; attempt < 15; attempt++) {
      expect(computeBackoffSeconds(attempt, 60, () => 0)).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('CleanupQueueService', () => {
  const mockDb = {
    query: vi.fn(),
    withTransaction: vi.fn(),
  } as unknown as DatabaseService;
  const service = new CleanupQueueService(mockDb);

  beforeEach(() => vi.clearAllMocks());

  it('claims rows with FOR UPDATE SKIP LOCKED and reclaims expired locks', async () => {
    const client = { query: vi.fn().mockResolvedValue({ rows: [{ id: 'row-1', path: 'a/b.pdf' }] }) };
    (mockDb.withTransaction as ReturnType<typeof vi.fn>).mockImplementation(async (fn: (c: typeof client) => unknown) => fn(client));

    const rows = await service.claimBatch(20, 5);

    expect(rows).toHaveLength(1);
    const [sql, params] = client.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(sql).toContain("status = 'PROCESSING' AND locked_until IS NOT NULL AND locked_until < now()");
    expect(params).toEqual([20, 5]);
  });

  it('calls the live-reference guard function', async () => {
    (mockDb.query as ReturnType<typeof vi.fn>).mockResolvedValue({ rows: [{ referenced: true }] });
    await expect(service.isPathReferenced('project/chapter/file.pdf')).resolves.toBe(true);
    expect(mockDb.query).toHaveBeenCalledWith(
      'SELECT public.is_referenced_submission_path($1) AS referenced',
      ['project/chapter/file.pdf'],
    );
  });

  it('marks DEAD when attempts reach max_attempts', async () => {
    (mockDb.query as ReturnType<typeof vi.fn>).mockResolvedValue({ rows: [] });
    await expect(service.markRetryOrDead('id', 10, 10, 'storage outage', 3600)).resolves.toBe('DEAD');
    const call = (mockDb.query as ReturnType<typeof vi.fn>).mock.calls[0] as [string, unknown[]];
    expect(call[0]).toContain("status = 'DEAD'");
  });

  it('reschedules with backoff when attempts remain', async () => {
    (mockDb.query as ReturnType<typeof vi.fn>).mockResolvedValue({ rows: [] });
    await expect(service.markRetryOrDead('id', 2, 10, 'temporary failure', 3600)).resolves.toBe('RETRY');
    const call = (mockDb.query as ReturnType<typeof vi.fn>).mock.calls[0] as [string, unknown[]];
    expect(call[0]).toContain("status = 'PENDING'");
    expect(call[0]).toContain('next_attempt_at');
  });

  it('enqueues inside the provided transaction client', async () => {
    const client = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    await service.enqueue(client as never, 'submissions', 'p/old.pdf', 'REPLACED', 10);
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO public.storage_cleanup_queue'),
      ['submissions', 'p/old.pdf', 'REPLACED', 10],
    );
  });
});
