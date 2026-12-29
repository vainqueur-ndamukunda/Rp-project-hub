export class UploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadError';
  }
}

interface UploadWithProgressInput {
  signedUrl: string;
  file: File;
  mimeType: string;
  onProgress?: (percent: number) => void;
}

/**
 * Uploads a file directly to Supabase Storage using the short-lived signed upload URL
 * issued by the API. Uses XHR (instead of fetch) so upload progress can be reported.
 */
export function uploadWithProgress(input: UploadWithProgressInput): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', input.signedUrl, true);
    xhr.setRequestHeader('content-type', input.mimeType);
    xhr.setRequestHeader('cache-control', 'max-age=3600');
    xhr.setRequestHeader('x-upsert', 'false');

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        input.onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        input.onProgress?.(100);
        resolve();
        return;
      }
      let message = `Upload failed with status ${xhr.status}`;
      try {
        const parsed = JSON.parse(xhr.responseText) as { message?: unknown; error?: unknown };
        if (typeof parsed.message === 'string' && parsed.message.length > 0) message = parsed.message;
        else if (typeof parsed.error === 'string' && parsed.error.length > 0) message = parsed.error;
      } catch {
        // non-JSON error body; keep generic message
      }
      reject(new UploadError(message));
    };

    xhr.onerror = () => reject(new UploadError('Upload failed: network error while sending the file to storage.'));
    xhr.onabort = () => reject(new UploadError('Upload was cancelled.'));
    xhr.send(input.file);
  });
}
