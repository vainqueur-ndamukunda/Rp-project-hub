import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';

const mockPool = {
  query: vi.fn(),
  connect: vi.fn(),
  end: vi.fn(),
};
const mockClient = {
  query: vi.fn(),
  release: vi.fn(),
};

vi.mock('pg', () => ({
  Pool: vi.fn().mockImplementation(function MockPool() {
    return mockPool;
  }),
}));

import { DatabaseService } from './database.service';

describe('DatabaseService', () => {
  const config = {
    getOrThrow: vi.fn((key: string) => (key === 'DATABASE_URL' ? 'postgresql://localhost/test' : undefined)),
    get: vi.fn(),
  } as unknown as ConfigService;
  let service: DatabaseService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new DatabaseService(config);
  });

  it('reports healthy when SELECT 1 succeeds', async () => {
    mockPool.query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
    await expect(service.healthCheck()).resolves.toBe(true);
  });

  it('reports unhealthy when SELECT 1 fails', async () => {
    mockPool.query.mockRejectedValue(new Error('connection refused'));
    await expect(service.healthCheck()).resolves.toBe(false);
  });

  it('commits a successful transaction and releases the client', async () => {
    mockPool.connect.mockResolvedValue(mockClient);
    mockClient.query.mockResolvedValue({ rows: [] });
    await expect(service.withTransaction(async () => 'done')).resolves.toBe('done');
    expect(mockClient.query.mock.calls.map((c) => c[0])).toEqual(['BEGIN', 'COMMIT']);
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back and releases the client on error', async () => {
    mockPool.connect.mockResolvedValue(mockClient);
    mockClient.query.mockResolvedValue({ rows: [] });
    await expect(
      service.withTransaction(async () => {
        throw new Error('swap failed');
      }),
    ).rejects.toThrow('swap failed');
    expect(mockClient.query.mock.calls.map((c) => c[0])).toEqual(['BEGIN', 'ROLLBACK']);
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });
});
