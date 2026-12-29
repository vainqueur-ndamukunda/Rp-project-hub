import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_UPLOAD_BYTES,
  MAX_MAX_UPLOAD_BYTES,
  MIN_MAX_UPLOAD_BYTES,
  normalizePolicySetting,
  normalizeSubmissionPolicy,
} from './submission-policy';

describe('submission policy normalization', () => {
  it('validates and normalizes each editable setting', () => {
    expect(normalizePolicySetting('upload.max_file_size_bytes', MIN_MAX_UPLOAD_BYTES)).toBe(
      MIN_MAX_UPLOAD_BYTES,
    );
    expect(normalizePolicySetting('upload.max_file_size_bytes', MAX_MAX_UPLOAD_BYTES)).toBe(
      MAX_MAX_UPLOAD_BYTES,
    );
    expect(normalizePolicySetting('upload.allowed_extensions', ['.PDF', 'docx', 'pdf'])).toEqual([
      'pdf',
      'docx',
    ]);
    expect(normalizePolicySetting('submission.allow_replace_while_pending', true)).toBe(true);
    expect(normalizePolicySetting('conversion.mode', 'queued')).toBe('queued');
  });

  it('rejects out-of-range, empty and unknown settings', () => {
    expect(() => normalizePolicySetting('upload.max_file_size_bytes', MIN_MAX_UPLOAD_BYTES - 1)).toThrow();
    expect(() => normalizePolicySetting('upload.max_file_size_bytes', MAX_MAX_UPLOAD_BYTES + 1)).toThrow();
    expect(() => normalizePolicySetting('upload.max_file_size_bytes', 1.5)).toThrow();
    expect(() => normalizePolicySetting('upload.max_file_size_bytes', String(MIN_MAX_UPLOAD_BYTES))).toThrow();
    expect(() => normalizePolicySetting('upload.allowed_extensions', [])).toThrow();
    expect(() => normalizePolicySetting('upload.allowed_extensions', ['exe'])).toThrow();
    expect(() => normalizePolicySetting('submission.allow_replace_while_pending', 'true')).toThrow();
    expect(() => normalizePolicySetting('conversion.mode', 'async')).toThrow();
    expect(() => normalizePolicySetting('auth.institutional_email_domains', ['x.test'])).toThrow();
  });

  it('falls back conservatively when stored policy rows are missing or invalid', () => {
    expect(normalizeSubmissionPolicy({})).toEqual({
      maxFileSizeBytes: DEFAULT_MAX_UPLOAD_BYTES,
      allowedExtensions: ['pdf', 'docx'],
      allowReplaceWhilePending: false,
      conversionMode: 'sync',
    });

    expect(
      normalizeSubmissionPolicy({
        maxFileSizeBytes: 500,
        allowedExtensions: ['exe', 'PDF', 'pdf'],
        allowReplaceWhilePending: 'yes',
        conversionMode: 'queued',
      }),
    ).toEqual({
      maxFileSizeBytes: DEFAULT_MAX_UPLOAD_BYTES,
      allowedExtensions: ['pdf'],
      allowReplaceWhilePending: false,
      conversionMode: 'queued',
    });
  });
});
