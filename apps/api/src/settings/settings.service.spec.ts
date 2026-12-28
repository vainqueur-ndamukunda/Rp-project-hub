import { describe, expect, it, vi } from 'vitest';
import { ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { SettingsService } from './settings.service';

describe('SettingsService', () => {
  it('throws 503 when institutional email domains are unconfigured', async () => {
    const db = { getPool: () => ({ query: vi.fn().mockResolvedValue({ rows: [] }) }) } as unknown as DatabaseService;
    const service = new SettingsService(db);
    await expect(service.getConfiguredEmailDomains()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('normalizes configured domains and strips leading @', async () => {
    const db = {
      getPool: () => ({ query: vi.fn().mockResolvedValue({ rows: [{ value: ['@RP.AC.RW', 'rp.ac.rw', 'gishari.rp.ac.rw'] }] }) }),
    } as unknown as DatabaseService;
    const service = new SettingsService(db);
    await expect(service.getConfiguredEmailDomains()).resolves.toEqual(['rp.ac.rw', 'gishari.rp.ac.rw']);
  });
});
