import { describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  ConversionFailedError,
  ConversionService,
  ConversionUnavailableError,
  DocumentConverter,
  SofficeDocumentConverter,
} from './conversion.service';

describe('ConversionService', () => {
  it('delegates to the injected document converter', async () => {
    const converter: DocumentConverter = {
      toPdf: vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4 converted')),
    };
    const service = new ConversionService(converter);
    const out = await service.convertDocxToPdf(Buffer.from('docx'), 'draft.docx');
    expect(out.subarray(0, 5).toString()).toBe('%PDF-');
    expect(converter.toPdf).toHaveBeenCalledWith(expect.any(Buffer), 'draft.docx');
  });

  it('uses distinct error classes for unavailable vs failed conversion', () => {
    expect(new ConversionUnavailableError()).toBeInstanceOf(Error);
    expect(new ConversionUnavailableError().name).toBe('ConversionUnavailableError');
    expect(new ConversionFailedError('bad').name).toBe('ConversionFailedError');
  });
});

describe('SofficeDocumentConverter', () => {
  it('fails explicitly with ConversionUnavailableError when the soffice binary is missing', async () => {
    const missing = join(tmpdir(), `rp-missing-soffice-${Date.now()}`, 'soffice-does-not-exist');
    const config = {
      get: (key: string) => (key === 'SOFFICE_BINARY_PATH' ? missing : undefined),
    } as unknown as ConfigService;
    const converter = new SofficeDocumentConverter(config);
    await expect(converter.toPdf(Buffer.from('PK'), 'draft.docx')).rejects.toBeInstanceOf(
      ConversionUnavailableError,
    );
  });

  it('accepts a custom timeout setting without throwing before spawn', async () => {
    const missing = join(tmpdir(), `rp-missing-soffice-${Date.now()}`, 'soffice-does-not-exist');
    const config = {
      get: (key: string) =>
        key === 'SOFFICE_BINARY_PATH' ? missing : key === 'CONVERSION_TIMEOUT_MS' ? '1500' : undefined,
    } as unknown as ConfigService;
    const converter = new SofficeDocumentConverter(config);
    await expect(converter.toPdf(Buffer.from('PK'), 'draft.docx')).rejects.toBeInstanceOf(
      ConversionUnavailableError,
    );
  });
});
