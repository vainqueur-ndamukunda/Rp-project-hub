import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DOCUMENT_CONVERTER = 'DOCUMENT_CONVERTER';

export interface DocumentConverter {
  toPdf(docxBuffer: Buffer, originalFileName: string): Promise<Buffer>;
}

export class ConversionUnavailableError extends Error {
  constructor(message = 'Word-to-PDF conversion is unavailable: LibreOffice (soffice) is not installed or SOFFICE_BINARY_PATH is not configured.') {
    super(message);
    this.name = 'ConversionUnavailableError';
  }
}

export class ConversionFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConversionFailedError';
  }
}

/**
 * Real LibreOffice headless conversion via an isolated child process, per-job temporary
 * directory and dedicated user profile. Never fakes success: a missing binary raises
 * ConversionUnavailableError and any non-PDF output raises ConversionFailedError.
 */
@Injectable()
export class SofficeDocumentConverter implements DocumentConverter {
  constructor(private readonly config: ConfigService) {}

  async toPdf(docxBuffer: Buffer, _originalFileName: string): Promise<Buffer> {
    const binary = (this.config.get<string>('SOFFICE_BINARY_PATH') ?? '').trim() || 'soffice';
    const timeoutMs = Number(this.config.get<string>('CONVERSION_TIMEOUT_MS') ?? 60000);
    const workDir = await mkdtemp(join(tmpdir(), 'rp-fyp-convert-'));
    try {
      const profileDir = join(workDir, 'profile');
      const outDir = join(workDir, 'out');
      const inputPath = join(workDir, 'document.docx');
      const outputPath = join(outDir, 'document.pdf');

      await mkdir(profileDir, { recursive: true });
      await mkdir(outDir, { recursive: true });
      await writeFile(inputPath, docxBuffer);

      const args = [
        '--headless',
        '--nologo',
        '--nodefault',
        '--nofirststartwizard',
        '--nolockcheck',
        `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
        '--convert-to',
        'pdf',
        '--outdir',
        outDir,
        inputPath,
      ];

      try {
        await execFileAsync(binary, args, {
          timeout: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 60000,
          maxBuffer: 10 * 1024 * 1024,
          windowsHide: true,
        });
      } catch (err) {
        const error = err as NodeJS.ErrnoException & { killed?: boolean; signal?: string; stderr?: string };
        if (error.code === 'ENOENT') {
          throw new ConversionUnavailableError();
        }
        if (error.killed || error.signal === 'SIGTERM' || error.code === 'ETIMEDOUT') {
          throw new ConversionFailedError('Word-to-PDF conversion timed out');
        }
        const stderr = typeof error.stderr === 'string' ? error.stderr.trim().slice(0, 500) : '';
        throw new ConversionFailedError(
          `Word-to-PDF conversion failed${stderr ? `: ${stderr}` : error.message ? `: ${error.message}` : ''}`,
        );
      }

      let pdf: Buffer;
      try {
        pdf = await readFile(outputPath);
      } catch {
        throw new ConversionFailedError('Word-to-PDF conversion produced no PDF output');
      }
      if (pdf.length < 5 || !pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
        throw new ConversionFailedError('Word-to-PDF conversion produced an invalid PDF');
      }
      return pdf;
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

@Injectable()
export class ConversionService {
  constructor(@Inject(DOCUMENT_CONVERTER) private readonly converter: DocumentConverter) {}

  async convertDocxToPdf(docxBuffer: Buffer, originalFileName: string): Promise<Buffer> {
    return this.converter.toPdf(docxBuffer, originalFileName);
  }
}
