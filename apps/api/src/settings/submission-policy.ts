export const DEFAULT_MAX_UPLOAD_BYTES = 20_971_520; // 20 MB technical default (Open Decision #1)
export const MIN_MAX_UPLOAD_BYTES = 1_048_576; // 1 MB
export const MAX_MAX_UPLOAD_BYTES = 104_857_600; // 100 MB (also the storage bucket ceiling)
export const SUPPORTED_UPLOAD_EXTENSIONS = ['pdf', 'docx'] as const;
export type SupportedUploadExtension = (typeof SUPPORTED_UPLOAD_EXTENSIONS)[number];
export type ConversionMode = 'sync' | 'queued';

export interface SubmissionPolicy {
  maxFileSizeBytes: number;
  allowedExtensions: SupportedUploadExtension[];
  allowReplaceWhilePending: boolean;
  conversionMode: ConversionMode;
}

export const PHASE4_POLICY_KEYS = [
  'upload.max_file_size_bytes',
  'upload.allowed_extensions',
  'submission.allow_replace_while_pending',
  'conversion.mode',
] as const;

export type Phase4PolicyKey = (typeof PHASE4_POLICY_KEYS)[number];

/** Validates and normalizes a Phase 4 policy setting value. Throws a plain Error with a safe message. */
export function normalizePolicySetting(key: string, value: unknown): unknown {
  if (key === 'upload.max_file_size_bytes') {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      throw new Error('upload.max_file_size_bytes must be an integer number of bytes');
    }
    if (value < MIN_MAX_UPLOAD_BYTES || value > MAX_MAX_UPLOAD_BYTES) {
      throw new Error(
        `upload.max_file_size_bytes must be between ${MIN_MAX_UPLOAD_BYTES} and ${MAX_MAX_UPLOAD_BYTES} bytes (1–100 MB)`,
      );
    }
    return value;
  }

  if (key === 'upload.allowed_extensions') {
    if (!Array.isArray(value) || value.length === 0) {
      throw new Error('upload.allowed_extensions must be a non-empty array of extensions');
    }
    const normalized: SupportedUploadExtension[] = [];
    for (const item of value) {
      if (typeof item !== 'string') throw new Error('upload.allowed_extensions entries must be strings');
      const ext = item.trim().toLowerCase().replace(/^\./, '');
      if (!(SUPPORTED_UPLOAD_EXTENSIONS as readonly string[]).includes(ext)) {
        throw new Error(`Unsupported upload extension: ${item}. Supported: ${SUPPORTED_UPLOAD_EXTENSIONS.join(', ')}`);
      }
      if (!normalized.includes(ext as SupportedUploadExtension)) normalized.push(ext as SupportedUploadExtension);
    }
    if (normalized.length === 0) throw new Error('upload.allowed_extensions must contain at least one extension');
    return normalized;
  }

  if (key === 'submission.allow_replace_while_pending') {
    if (typeof value !== 'boolean') throw new Error('submission.allow_replace_while_pending must be a boolean');
    return value;
  }

  if (key === 'conversion.mode') {
    if (value !== 'sync' && value !== 'queued') {
      throw new Error('conversion.mode must be "sync" or "queued"');
    }
    return value;
  }

  throw new Error(`Setting is not editable through this endpoint: ${key}`);
}

/** Converts raw system_settings rows into a safe, typed submission policy with conservative fallbacks. */
export function normalizeSubmissionPolicy(raw: {
  maxFileSizeBytes?: unknown;
  allowedExtensions?: unknown;
  allowReplaceWhilePending?: unknown;
  conversionMode?: unknown;
}): SubmissionPolicy {
  const maxFileSizeBytes =
    typeof raw.maxFileSizeBytes === 'number' &&
    Number.isInteger(raw.maxFileSizeBytes) &&
    raw.maxFileSizeBytes >= MIN_MAX_UPLOAD_BYTES &&
    raw.maxFileSizeBytes <= MAX_MAX_UPLOAD_BYTES
      ? raw.maxFileSizeBytes
      : DEFAULT_MAX_UPLOAD_BYTES;

  const allowedExtensions = Array.isArray(raw.allowedExtensions)
    ? raw.allowedExtensions
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim().toLowerCase().replace(/^\./, ''))
        .filter((item): item is SupportedUploadExtension =>
          (SUPPORTED_UPLOAD_EXTENSIONS as readonly string[]).includes(item),
        )
    : [];
  const uniqueExtensions = [...new Set(allowedExtensions)];

  return {
    maxFileSizeBytes,
    allowedExtensions: uniqueExtensions.length > 0 ? uniqueExtensions : [...SUPPORTED_UPLOAD_EXTENSIONS],
    allowReplaceWhilePending: typeof raw.allowReplaceWhilePending === 'boolean' ? raw.allowReplaceWhilePending : false,
    conversionMode: raw.conversionMode === 'queued' ? 'queued' : 'sync',
  };
}
