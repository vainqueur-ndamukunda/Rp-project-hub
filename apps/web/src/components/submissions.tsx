import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '../lib/api';
import { useConversionJob, useSubmissionDetail } from '../lib/hooks';
import type {
  ConversionJob,
  FinalizeSubmissionResponse,
  InitiateUploadResponse,
  ProjectDetail,
  SubmissionPolicyDto,
} from '../lib/types';
import { uploadWithProgress } from '../lib/upload';
import { Alert, Badge, Button, Card, Field, Spinner } from './ui';

type BadgeTone = 'slate' | 'green' | 'amber' | 'red' | 'indigo';

const STATUS_LABELS: Record<string, string> = {
  NOT_STARTED: 'Not started',
  IN_PROGRESS: 'In progress',
  PENDING: 'Pending review',
  IN_REVIEW: 'In review',
  DONE: 'Done',
  PENDING_APPROVAL: 'Pending approval',
  APPROVED: 'Approved',
  PUBLISHED: 'Published',
  NOT_REQUIRED: 'Not required',
  PROCESSING: 'Processing',
  READY: 'Ready',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

const STATUS_TONES: Record<string, BadgeTone> = {
  NOT_STARTED: 'slate',
  IN_PROGRESS: 'indigo',
  PENDING: 'amber',
  IN_REVIEW: 'amber',
  DONE: 'green',
  PENDING_APPROVAL: 'amber',
  APPROVED: 'green',
  PUBLISHED: 'green',
  NOT_REQUIRED: 'slate',
  PROCESSING: 'amber',
  READY: 'green',
  FAILED: 'red',
  CANCELLED: 'slate',
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status.replaceAll('_', ' ').toLowerCase();
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONES[status] ?? 'slate'}>{statusLabel(status)}</Badge>;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

export function mimeTypeForFileName(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  return 'application/octet-stream';
}

/** Loads fresh short-lived signed links on demand (never stores permanent URLs). */
export function SubmissionLinks({
  submissionId,
  description,
}: {
  submissionId: string;
  description?: string;
}) {
  const [requested, setRequested] = useState(false);
  const detailQuery = useSubmissionDetail(submissionId, requested);

  if (!requested) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => setRequested(true)}>
          Open review PDF &amp; download links
        </Button>
        {description ? <span className="text-xs text-slate-500">{description}</span> : null}
      </div>
    );
  }

  if (detailQuery.isPending) {
    return <Spinner label="Generating short-lived secure links…" />;
  }

  if (detailQuery.isError) {
    return (
      <div className="space-y-2">
        <Alert kind="error">{errorMessage(detailQuery.error)}</Alert>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => void detailQuery.refetch()} loading={detailQuery.isFetching}>
            Try again
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setRequested(false);
            }}
          >
            Hide
          </Button>
        </div>
      </div>
    );
  }

  const detail = detailQuery.data;
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={detail.reviewPdfUrl}
          target="_blank"
          rel="noreferrer"
          className="rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-700"
        >
          Open review PDF
        </a>
        <a
          href={detail.originalDownloadUrl}
          className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 shadow-sm transition hover:bg-slate-50"
        >
          Download original ({detail.submission.file_name})
        </a>
        <Button
          variant="ghost"
          onClick={() => void detailQuery.refetch()}
          loading={detailQuery.isFetching}
        >
          Refresh links
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setRequested(false);
          }}
        >
          Hide
        </Button>
      </div>
      <p className="text-xs text-slate-500">
        Links are signed for {detail.expiresInSeconds} seconds from generation. Refresh if a link has expired.
      </p>
    </div>
  );
}

export interface SubmissionUploadProps {
  actionLabel: string;
  policy: SubmissionPolicyDto;
  onInitiate: (payload: { fileName: string; fileSize: number; mimeType: string }) => Promise<InitiateUploadResponse>;
  onFinalize: (uploadId: string) => Promise<FinalizeSubmissionResponse>;
  onFinalized: (result: FinalizeSubmissionResponse, fileName: string) => void;
}

type UploadPhase = 'idle' | 'uploading' | 'finalizing';

export function SubmissionUpload({
  actionLabel,
  policy,
  onInitiate,
  onFinalize,
  onFinalized,
}: SubmissionUploadProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<UploadPhase>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const allowedLabel = policy.allowed_extensions.map((ext) => `.${ext.toUpperCase().replace(/^\./, '')}`).join(', ');
  const maxMb = policy.max_file_size_bytes / (1024 * 1024);

  async function handleUpload() {
    if (!file) {
      setError('Choose a file first.');
      return;
    }
    setError(null);

    const lowerName = file.name.trim();
    if (lowerName.length === 0 || lowerName.length > 255) {
      setError('The file name must be between 1 and 255 characters.');
      return;
    }
    const dotIndex = lowerName.lastIndexOf('.');
    const extension = dotIndex > 0 ? lowerName.slice(dotIndex + 1).toLowerCase() : '';
    if (!policy.allowed_extensions.includes(extension)) {
      setError(`Unsupported file type. Allowed formats: ${allowedLabel}.`);
      return;
    }
    if (file.size <= 0) {
      setError('The selected file is empty.');
      return;
    }
    if (file.size > policy.max_file_size_bytes) {
      setError(
        `The selected file is ${formatBytes(file.size)}, which exceeds the ${formatBytes(policy.max_file_size_bytes)} limit.`,
      );
      return;
    }

    const mimeType = mimeTypeForFileName(lowerName);
    setPhase('uploading');
    setProgress(0);
    try {
      const init = await onInitiate({ fileName: lowerName, fileSize: file.size, mimeType });
      await uploadWithProgress({
        signedUrl: init.signedUrl,
        file,
        mimeType: init.mimeType,
        onProgress: setProgress,
      });
      setPhase('finalizing');
      const result = await onFinalize(init.uploadId);
      onFinalized(result, lowerName);
      setFile(null);
      if (inputRef.current) inputRef.current.value = '';
      setProgress(0);
      setPhase('idle');
    } catch (err) {
      setPhase('idle');
      setError(errorMessage(err));
    }
  }

  const busy = phase !== 'idle';

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <Field
        label={actionLabel}
        htmlFor={inputId}
        hint={`Allowed formats: ${allowedLabel} · Maximum size: ${maxMb % 1 === 0 ? maxMb.toFixed(0) : maxMb.toFixed(1)} MB.`}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={policy.allowed_extensions.map((ext) => `.${ext}`).join(',')}
          disabled={busy}
          onChange={(event) => {
            const selected = event.target.files?.[0] ?? null;
            setFile(selected);
            setError(null);
          }}
          className="block w-full cursor-pointer rounded-lg border border-slate-300 bg-white text-sm text-slate-700 file:mr-3 file:cursor-pointer file:rounded-l-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-800 hover:file:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-60"
        />
      </Field>
      {file ? (
        <p className="text-xs text-slate-600">
          Selected: <span className="font-medium text-slate-800">{file.name}</span> ({formatBytes(file.size)})
        </p>
      ) : null}
      {phase === 'uploading' ? (
        <div className="space-y-1" role="status" aria-live="polite">
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span>Uploading file to private storage…</span>
            <span className="font-medium text-slate-800">{progress}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
            <div
              className="h-full rounded-full bg-indigo-600 transition-all"
              style={{ width: `${Math.max(2, progress)}%` }}
            />
          </div>
        </div>
      ) : null}
      {phase === 'finalizing' ? (
        <Spinner label="Validating file and finalizing submission…" />
      ) : null}
      {error ? <Alert kind="error">{error}</Alert> : null}
      <Button onClick={() => void handleUpload()} loading={busy} disabled={!file}>
        {phase === 'uploading' ? 'Uploading…' : phase === 'finalizing' ? 'Finalizing…' : actionLabel}
      </Button>
    </div>
  );
}

interface ConversionJobRowProps {
  jobId: string;
  label: string;
  onTerminal: () => void;
  onDismiss?: () => void;
}

function ConversionJobRow({ jobId, label, onTerminal, onDismiss }: ConversionJobRowProps) {
  const jobQuery = useConversionJob(jobId, true);
  const job = jobQuery.data;
  const terminal = job ? ['READY', 'FAILED', 'CANCELLED'].includes(job.status) : false;
  const notifiedRef = useRef<string | null>(null);

  useEffect(() => {
    if (terminal && job && notifiedRef.current !== job.status) {
      notifiedRef.current = job.status;
      onTerminal();
    }
  }, [terminal, job, onTerminal]);

  return (
    <li className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
      <div className="min-w-0 space-y-1">
        <p className="font-medium text-slate-800">{label}</p>
        <p className="text-xs text-slate-500">
          {job ? `Job ${job.id} · attempts: ${job.attempts}` : `Job ${jobId}`}
        </p>
        {jobQuery.isError ? (
          <p className="text-xs text-red-700">{errorMessage(jobQuery.error)}</p>
        ) : null}
        {job?.status === 'FAILED' && job.last_error ? (
          <p className="text-xs text-red-700">{job.last_error}</p>
        ) : null}
        {job?.status === 'READY' ? (
          <p className="text-xs text-emerald-700">Conversion finished — the submission is now current.</p>
        ) : null}
        {job?.status === 'CANCELLED' ? (
          <p className="text-xs text-slate-600">This conversion job was superseded and cancelled.</p>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        {job ? (
          <StatusBadge status={job.status} />
        ) : jobQuery.isError ? (
          <Badge tone="red">Unavailable</Badge>
        ) : (
          <Spinner label="Checking job…" />
        )}
        {terminal && onDismiss ? (
          <Button variant="ghost" onClick={onDismiss}>
            Dismiss
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export interface TrackedConversionJob {
  id: string;
  label: string;
}

export function ConversionJobList({
  jobs,
  onTerminal,
  onDismiss,
}: {
  jobs: TrackedConversionJob[];
  onTerminal: () => void;
  onDismiss?: (id: string) => void;
}) {
  if (jobs.length === 0) return null;
  return (
    <Card
      title="Word-to-PDF conversion"
      description="Uploaded Word documents are converted in the background. The submission becomes current (and the chapter becomes PENDING) only once conversion succeeds."
    >
      <ul className="space-y-2">
        {jobs.map((job) => (
          <ConversionJobRow
            key={job.id}
            jobId={job.id}
            label={job.label}
            onTerminal={onTerminal}
            onDismiss={onDismiss ? () => onDismiss(job.id) : undefined}
          />
        ))}
      </ul>
    </Card>
  );
}

/** Tracks in-flight queued conversion jobs for a project and keeps terminal results visible until dismissed. */
export function useTrackedConversionJobs(project: ProjectDetail | undefined) {
  const [tracked, setTracked] = useState<TrackedConversionJob[]>([]);

  useEffect(() => {
    if (!project) return;
    const chapterTitles = new Map(project.chapters.map((c) => [c.id, `${c.position}. ${c.title}`]));
    const pending = project.pending_conversion_jobs ?? [];
    setTracked((prev) => {
      const known = new Set(prev.map((j) => j.id));
      const additions = pending
        .filter((j) => !known.has(j.id))
        .map((j) => ({
          id: j.id,
          label: `${j.kind === 'FINAL_BOOK' ? 'Final book' : chapterTitles.get(j.chapter_id ?? '') ?? 'Chapter'} — ${j.file_name}`,
        }));
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
  }, [project]);

  const trackJob = useCallback((job: ConversionJob, targetLabel: string) => {
    setTracked((prev) =>
      prev.some((j) => j.id === job.id) ? prev : [...prev, { id: job.id, label: `${targetLabel} — ${job.file_name}` }],
    );
  }, []);

  const dismissJob = useCallback((id: string) => {
    setTracked((prev) => prev.filter((j) => j.id !== id));
  }, []);

  return { jobs: tracked, trackJob, dismissJob };
}
