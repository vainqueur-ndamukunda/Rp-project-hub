import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import type { SubmissionPolicy, SupportedUploadExtension } from '../settings/submission-policy';

export const MIME_BY_EXTENSION: Record<SupportedUploadExtension, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export type FileValidationErrorCode =
  | 'INVALID_FILE_NAME'
  | 'UNSUPPORTED_EXTENSION'
  | 'MIME_MISMATCH'
  | 'FILE_TOO_LARGE'
  | 'INVALID_FILE_SIZE'
  | 'CORRUPT_FILE';

export class FileValidationError extends Error {
  constructor(
    public readonly code: FileValidationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'FileValidationError';
  }
}

export interface ValidatedUploadInit {
  fileName: string;
  extension: SupportedUploadExtension;
  mimeType: string;
  fileSize: number;
}

/** Removes directory components and unsafe characters, producing a storage/header-safe file name. */
export function sanitizeFileName(rawName: string): string {
  const withoutPath = rawName.split(/[\\/]/).pop() ?? '';
  const trimmed = withoutPath.trim().replace(/[\u0000-\u001f\u007f]/g, '');
  const lastDot = trimmed.lastIndexOf('.');
  const rawBase = lastDot > 0 ? trimmed.slice(0, lastDot) : trimmed;
  const rawExt = lastDot > 0 ? trimmed.slice(lastDot + 1) : '';
  const base = rawBase
    .normalize('NFKC')
    .replace(/[^A-Za-z0-9._ -]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/_+/g, '_')
    .replace(/^[._ ]+|[._ ]+$/g, '')
    .slice(0, 100);
  const ext = rawExt.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10);
  const safeBase = base.length > 0 ? base : 'document';
  return ext ? `${safeBase}.${ext}` : safeBase;
}

export function extractExtension(fileName: string): string {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === fileName.length - 1) return '';
  return fileName.slice(lastDot + 1).trim().toLowerCase();
}

export function validateUploadInit(
  input: { fileName: string; fileSize: number; mimeType?: string },
  policy: SubmissionPolicy,
): ValidatedUploadInit {
  const rawName = input.fileName?.trim() ?? '';
  if (
    rawName.length === 0 ||
    rawName.length > 255 ||
    rawName.includes('/') ||
    rawName.includes('\\') ||
    /[\u0000-\u001f\u007f]/.test(rawName)
  ) {
    throw new FileValidationError('INVALID_FILE_NAME', 'File name is required and must not contain path components');
  }

  const extension = extractExtension(rawName);
  if (!extension || !(policy.allowedExtensions as readonly string[]).includes(extension)) {
    throw new FileValidationError(
      'UNSUPPORTED_EXTENSION',
      `Unsupported file type. Allowed extensions: ${policy.allowedExtensions.join(', ')}`,
    );
  }

  const supportedExtension = extension as SupportedUploadExtension;
  const expectedMime = MIME_BY_EXTENSION[supportedExtension];
  if (input.mimeType && input.mimeType.trim().toLowerCase() !== expectedMime) {
    throw new FileValidationError('MIME_MISMATCH', `File MIME type must be ${expectedMime} for .${extension} files`);
  }

  if (!Number.isInteger(input.fileSize) || input.fileSize <= 0) {
    throw new FileValidationError('INVALID_FILE_SIZE', 'File size must be a positive integer');
  }
  if (input.fileSize > policy.maxFileSizeBytes) {
    throw new FileValidationError(
      'FILE_TOO_LARGE',
      `File exceeds the configured maximum upload size of ${policy.maxFileSizeBytes} bytes`,
    );
  }

  const fileName = sanitizeFileName(rawName);
  if (extractExtension(fileName) !== extension) {
    throw new FileValidationError('INVALID_FILE_NAME', 'File name is not valid');
  }

  return { fileName, extension: supportedExtension, mimeType: expectedMime, fileSize: input.fileSize };
}

export async function validateFileContent(
  buffer: Buffer,
  extension: SupportedUploadExtension,
  policy: SubmissionPolicy,
): Promise<void> {
  if (buffer.length === 0) {
    throw new FileValidationError('INVALID_FILE_SIZE', 'Uploaded file is empty');
  }
  if (buffer.length > policy.maxFileSizeBytes) {
    throw new FileValidationError(
      'FILE_TOO_LARGE',
      `File exceeds the configured maximum upload size of ${policy.maxFileSizeBytes} bytes`,
    );
  }

  if (extension === 'pdf') {
    if (buffer.length < 5 || !buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new FileValidationError('CORRUPT_FILE', 'File content is not a valid PDF (missing %PDF- header)');
    }
    return;
  }

  if (extension === 'docx') {
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      throw new FileValidationError('CORRUPT_FILE', 'File content is not a valid ZIP/OOXML archive');
    }
    try {
      const zip = await JSZip.loadAsync(buffer);
      const hasContentTypes = Boolean(zip.file('[Content_Types].xml'));
      const hasDocument = Boolean(zip.file('word/document.xml'));
      if (!hasContentTypes || !hasDocument) {
        throw new FileValidationError(
          'CORRUPT_FILE',
          'File content is not a valid .docx document (missing OOXML entries)',
        );
      }
    } catch (err) {
      if (err instanceof FileValidationError) throw err;
      throw new FileValidationError('CORRUPT_FILE', 'File content is not a readable .docx document');
    }
    return;
  }

  throw new FileValidationError('UNSUPPORTED_EXTENSION', 'Unsupported file extension');
}

export function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}
