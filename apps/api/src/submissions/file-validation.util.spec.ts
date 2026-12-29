import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  extractExtension,
  FileValidationError,
  MIME_BY_EXTENSION,
  sanitizeFileName,
  sha256Hex,
  validateFileContent,
  validateUploadInit,
} from './file-validation.util';
import { DEFAULT_MAX_UPLOAD_BYTES, SubmissionPolicy } from '../settings/submission-policy';

const policy: SubmissionPolicy = {
  maxFileSizeBytes: DEFAULT_MAX_UPLOAD_BYTES,
  allowedExtensions: ['pdf', 'docx'],
  allowReplaceWhilePending: false,
  conversionMode: 'sync',
};

async function buildDocx(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types/>');
  zip.file('word/document.xml', '<?xml version="1.0"?><w:document/>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

function expectCode(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(FileValidationError);
    expect((err as FileValidationError).code).toBe(code);
    return;
  }
  throw new Error(`Expected FileValidationError ${code}`);
}

async function expectAsyncCode(fn: () => Promise<unknown>, code: string): Promise<void> {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(FileValidationError);
    expect((err as FileValidationError).code).toBe(code);
    return;
  }
  throw new Error(`Expected FileValidationError ${code}`);
}

describe('file validation utilities', () => {
  it('sanitizes unsafe names while keeping a safe extension', () => {
    expect(sanitizeFileName('..\\..\\evil path/My Chapter (Final).PDF')).toBe('My Chapter _Final.pdf');
    expect(sanitizeFileName('..\\..\\final report.pdf')).toBe('final report.pdf');
    expect(sanitizeFileName('résumé final.docx')).toBe('r_sum_ final.docx');
    expect(sanitizeFileName('a'.repeat(200) + '.pdf')).toHaveLength(104);
  });

  it('extracts lowercase extensions only when present', () => {
    expect(extractExtension('Chapter 1.DOCX')).toBe('docx');
    expect(extractExtension('.pdf')).toBe('');
    expect(extractExtension('noext')).toBe('');
    expect(extractExtension('trailing.')).toBe('');
  });

  it('validates upload init: extension, canonical MIME, size and name', () => {
    expect(
      validateUploadInit({ fileName: 'Chapter 1.pdf', fileSize: 1000, mimeType: 'application/pdf' }, policy),
    ).toEqual({
      fileName: 'Chapter 1.pdf',
      extension: 'pdf',
      mimeType: MIME_BY_EXTENSION.pdf,
      fileSize: 1000,
    });
    expect(validateUploadInit({ fileName: 'draft.docx', fileSize: 1 }, policy).mimeType).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
  });

  it('rejects unsupported extensions, MIME mismatch, too-large files and path traversal names', () => {
    expectCode(
      () => validateUploadInit({ fileName: 'notes.txt', fileSize: 10 }, policy),
      'UNSUPPORTED_EXTENSION',
    );
    expectCode(
      () => validateUploadInit({ fileName: 'a.pdf', fileSize: 10, mimeType: 'text/plain' }, policy),
      'MIME_MISMATCH',
    );
    expectCode(
      () => validateUploadInit({ fileName: 'a.pdf', fileSize: policy.maxFileSizeBytes + 1 }, policy),
      'FILE_TOO_LARGE',
    );
    expectCode(() => validateUploadInit({ fileName: 'a.pdf', fileSize: 0 }, policy), 'INVALID_FILE_SIZE');
    expectCode(
      () => validateUploadInit({ fileName: 'folder/a.pdf', fileSize: 10 }, policy),
      'INVALID_FILE_NAME',
    );
    expectCode(
      () => validateUploadInit({ fileName: '..\\a.pdf', fileSize: 10 }, policy),
      'INVALID_FILE_NAME',
    );
    expectCode(
      () =>
        validateUploadInit({ fileName: 'draft.docx', fileSize: 100 }, { ...policy, allowedExtensions: ['pdf'] }),
      'UNSUPPORTED_EXTENSION',
    );
  });

  it('validates PDF and OOXML content signatures', async () => {
    await expect(validateFileContent(Buffer.from('%PDF-1.7\nbody'), 'pdf', policy)).resolves.toBeUndefined();
    await expectAsyncCode(() => validateFileContent(Buffer.from('plain text'), 'pdf', policy), 'CORRUPT_FILE');
    await expectAsyncCode(
      () => validateFileContent(Buffer.from('<html/>'), 'docx', policy),
      'CORRUPT_FILE',
    );

    const zip = new JSZip();
    zip.file('hello.txt', 'not a docx');
    const wrongZip = await zip.generateAsync({ type: 'nodebuffer' });
    await expectAsyncCode(() => validateFileContent(wrongZip, 'docx', policy), 'CORRUPT_FILE');

    const docx = await buildDocx();
    await expect(validateFileContent(docx, 'docx', policy)).resolves.toBeUndefined();
  });

  it('rejects empty and oversized buffers based on policy', async () => {
    await expectAsyncCode(() => validateFileContent(Buffer.alloc(0), 'pdf', policy), 'INVALID_FILE_SIZE');
    await expectAsyncCode(
      () =>
        validateFileContent(Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(100)]), 'pdf', {
          ...policy,
          maxFileSizeBytes: 20,
        }),
      'FILE_TOO_LARGE',
    );
  });

  it('computes a stable SHA-256 hex digest', () => {
    expect(sha256Hex(Buffer.from('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
