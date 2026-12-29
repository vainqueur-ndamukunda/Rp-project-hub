import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest, errorMessage } from '../lib/api';
import type { SettingRow } from '../lib/types';
import { Alert, Badge, Button, Card, Field, SelectInput, Spinner, TextInput } from './ui';
import { formatBytes } from './submissions';

const DEFAULT_MAX_UPLOAD_BYTES = 20_971_520;
const MIN_MAX_UPLOAD_BYTES = 1_048_576;
const MAX_MAX_UPLOAD_BYTES = 104_857_600;

const SUPPORTED_EXTENSIONS = [
  { value: 'pdf', label: 'PDF (.pdf)' },
  { value: 'docx', label: 'Word (.docx)' },
] as const;

interface Feedback {
  kind: 'success' | 'error';
  key: string;
  message: string;
}

export function SubmissionPolicyCard({
  settings,
  loading,
  token,
}: {
  settings: SettingRow[] | undefined;
  loading: boolean;
  token: string | null;
}) {
  const queryClient = useQueryClient();
  const [sizeDraft, setSizeDraft] = useState<string | null>(null);
  const [extensionsDraft, setExtensionsDraft] = useState<string[] | null>(null);
  const [replaceDraft, setReplaceDraft] = useState<boolean | null>(null);
  const [modeDraft, setModeDraft] = useState<'sync' | 'queued' | null>(null);
  const [clientError, setClientError] = useState<Feedback | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const sizeValue = settings?.find((s) => s.key === 'upload.max_file_size_bytes')?.value;
  const currentSizeBytes =
    typeof sizeValue === 'number' && Number.isFinite(sizeValue) ? sizeValue : DEFAULT_MAX_UPLOAD_BYTES;
  const currentSizeMb = Math.round((currentSizeBytes / 1_048_576) * 100) / 100;

  const extensionsValue = settings?.find((s) => s.key === 'upload.allowed_extensions')?.value;
  const currentExtensions = Array.isArray(extensionsValue)
    ? extensionsValue.filter((item): item is string => typeof item === 'string')
    : ['pdf', 'docx'];

  const replaceValue = settings?.find((s) => s.key === 'submission.allow_replace_while_pending')?.value;
  const currentReplace = typeof replaceValue === 'boolean' ? replaceValue : false;

  const modeValue = settings?.find((s) => s.key === 'conversion.mode')?.value;
  const currentMode: 'sync' | 'queued' = modeValue === 'queued' ? 'queued' : 'sync';

  const sizeInput = sizeDraft ?? String(currentSizeMb);
  const selectedExtensions = extensionsDraft ?? currentExtensions;
  const replaceChecked = replaceDraft ?? currentReplace;
  const modeInput = modeDraft ?? currentMode;

  const saveSetting = useMutation({
    mutationFn: (input: { key: string; value: unknown; successMessage: string }) =>
      apiRequest<{ key: string; value: unknown }>(`/admin/settings/${input.key}`, {
        method: 'PUT',
        body: { value: input.value },
        token,
      }),
    onSuccess: async (result, variables) => {
      setClientError(null);
      setFeedback({ kind: 'success', key: result.key, message: variables.successMessage });
      if (result.key === 'upload.max_file_size_bytes') setSizeDraft(null);
      if (result.key === 'upload.allowed_extensions') setExtensionsDraft(null);
      if (result.key === 'submission.allow_replace_while_pending') setReplaceDraft(null);
      if (result.key === 'conversion.mode') setModeDraft(null);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] });
    },
    onError: (err, variables) => {
      setClientError(null);
      setFeedback({ kind: 'error', key: variables.key, message: errorMessage(err) });
    },
  });

  function saveSize() {
    setFeedback(null);
    setClientError(null);
    const raw = sizeInput.trim();
    const mb = Number(raw);
    if (raw.length === 0 || !Number.isFinite(mb)) {
      setClientError({ kind: 'error', key: 'upload.max_file_size_bytes', message: 'Enter a maximum file size in MB.' });
      return;
    }
    const bytes = Math.round(mb * 1_048_576);
    if (bytes < MIN_MAX_UPLOAD_BYTES || bytes > MAX_MAX_UPLOAD_BYTES) {
      setClientError({
        kind: 'error',
        key: 'upload.max_file_size_bytes',
        message: 'The maximum upload size must be between 1 MB and 100 MB.',
      });
      return;
    }
    saveSetting.mutate({
      key: 'upload.max_file_size_bytes',
      value: bytes,
      successMessage: `Maximum upload size saved as ${formatBytes(bytes)} (${bytes.toLocaleString()} bytes).`,
    });
  }

  function toggleExtension(ext: string) {
    setFeedback(null);
    setClientError(null);
    const next = SUPPORTED_EXTENSIONS.map((item) => item.value).filter((value) =>
      value === ext ? !selectedExtensions.includes(value) : selectedExtensions.includes(value),
    );
    setExtensionsDraft(next);
  }

  function saveExtensions() {
    setFeedback(null);
    setClientError(null);
    const normalized = SUPPORTED_EXTENSIONS.map((item) => item.value).filter((ext) =>
      selectedExtensions.includes(ext),
    );
    if (normalized.length === 0) {
      setClientError({
        kind: 'error',
        key: 'upload.allowed_extensions',
        message: 'Select at least one allowed file format.',
      });
      return;
    }
    saveSetting.mutate({
      key: 'upload.allowed_extensions',
      value: normalized,
      successMessage: `Allowed formats saved: ${normalized.map((ext) => `.${ext}`).join(', ')}.`,
    });
  }

  function saveReplace() {
    setFeedback(null);
    setClientError(null);
    saveSetting.mutate({
      key: 'submission.allow_replace_while_pending',
      value: replaceChecked,
      successMessage: replaceChecked
        ? 'Trainees may now replace a chapter submission while it is PENDING review.'
        : 'Replacement while a chapter is PENDING review is now blocked.',
    });
  }

  function saveMode() {
    setFeedback(null);
    setClientError(null);
    saveSetting.mutate({
      key: 'conversion.mode',
      value: modeInput,
      successMessage:
        modeInput === 'queued'
          ? 'Word conversion mode saved: queued (background worker).'
          : 'Word conversion mode saved: synchronous on upload.',
    });
  }

  const renderFeedback = (key: string) => {
    const item = clientError?.key === key ? clientError : feedback?.key === key ? feedback : null;
    if (!item) return null;
    return (
      <div className="mt-2">
        <Alert kind={item.kind}>{item.message}</Alert>
      </div>
    );
  };

  const savingKey = saveSetting.isPending ? saveSetting.variables?.key : null;

  return (
    <Card
      title="Submission and upload policy"
      description="Configurable institutional policy applied to all new uploads. Changes are validated by the API, audited, and take effect immediately; remaining open decisions use these technical defaults until the institution confirms them."
    >
      {loading ? (
        <Spinner label="Loading policy settings…" />
      ) : (
        <div className="space-y-6">
          <div className="rounded-lg border border-slate-200 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Maximum file size</h3>
                <p className="mt-1 text-xs text-slate-600">
                  Current saved value:{' '}
                  <span className="font-medium text-slate-800">{formatBytes(currentSizeBytes)}</span> (
                  {currentSizeBytes.toLocaleString()} bytes)
                </p>
              </div>
              <Badge tone={sizeDraft !== null ? 'amber' : 'slate'}>
                {sizeDraft !== null ? 'Unsaved changes' : 'Saved'}
              </Badge>
            </div>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <div className="w-56">
                <Field label="Maximum size (MB)" htmlFor="policy-max-size" hint="Between 1 and 100 MB. Storage bucket ceiling: 100 MB.">
                  <TextInput
                    id="policy-max-size"
                    type="number"
                    min={1}
                    max={100}
                    step="0.5"
                    value={sizeInput}
                    onChange={(event) => setSizeDraft(event.target.value)}
                    disabled={saveSetting.isPending}
                  />
                </Field>
              </div>
              <Button onClick={saveSize} loading={savingKey === 'upload.max_file_size_bytes'} disabled={saveSetting.isPending}>
                Save maximum size
              </Button>
              {sizeDraft !== null ? (
                <Button variant="ghost" onClick={() => setSizeDraft(null)} disabled={saveSetting.isPending}>
                  Reset
                </Button>
              ) : null}
            </div>
            {renderFeedback('upload.max_file_size_bytes')}
          </div>

          <div className="rounded-lg border border-slate-200 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Allowed file formats</h3>
                <p className="mt-1 text-xs text-slate-600">
                  Current saved value:{' '}
                  <span className="font-medium text-slate-800">
                    {currentExtensions.length > 0 ? currentExtensions.map((ext) => `.${ext}`).join(', ') : 'None'}
                  </span>
                </p>
              </div>
              <Badge tone={extensionsDraft !== null ? 'amber' : 'slate'}>
                {extensionsDraft !== null ? 'Unsaved changes' : 'Saved'}
              </Badge>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-5">
              {SUPPORTED_EXTENSIONS.map((option) => (
                <label key={option.value} className="inline-flex items-center gap-2 text-sm text-slate-800">
                  <input
                    type="checkbox"
                    checked={selectedExtensions.includes(option.value)}
                    onChange={() => toggleExtension(option.value)}
                    disabled={saveSetting.isPending}
                  />
                  {option.label}
                </label>
              ))}
              <Button onClick={saveExtensions} loading={savingKey === 'upload.allowed_extensions'} disabled={saveSetting.isPending}>
                Save formats
              </Button>
              {extensionsDraft !== null ? (
                <Button variant="ghost" onClick={() => setExtensionsDraft(null)} disabled={saveSetting.isPending}>
                  Reset
                </Button>
              ) : null}
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Word files are converted to PDF for supervisor review; the original .docx stays downloadable. At least one
              format must remain enabled.
            </p>
            {renderFeedback('upload.allowed_extensions')}
          </div>

          <div className="rounded-lg border border-slate-200 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Replace a chapter while PENDING review</h3>
                <p className="mt-1 text-xs text-slate-600">
                  Current saved value:{' '}
                  <span className="font-medium text-slate-800">{currentReplace ? 'Allowed' : 'Blocked'}</span>. Chapters
                  in IN_REVIEW or DONE are always blocked.
                </p>
              </div>
              <Badge tone={replaceDraft !== null ? 'amber' : 'slate'}>
                {replaceDraft !== null ? 'Unsaved changes' : 'Saved'}
              </Badge>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-sm text-slate-800">
                <input
                  type="checkbox"
                  checked={replaceChecked}
                  onChange={(event) => {
                    setReplaceDraft(event.target.checked);
                    setFeedback(null);
                    setClientError(null);
                  }}
                  disabled={saveSetting.isPending}
                />
                Allow replacement while the chapter is PENDING
              </label>
              <Button
                onClick={saveReplace}
                loading={savingKey === 'submission.allow_replace_while_pending'}
                disabled={saveSetting.isPending}
              >
                Save replacement rule
              </Button>
              {replaceDraft !== null ? (
                <Button variant="ghost" onClick={() => setReplaceDraft(null)} disabled={saveSetting.isPending}>
                  Reset
                </Button>
              ) : null}
            </div>
            <p className="mt-2 text-xs text-slate-500">
              There is no version history: a permitted replacement removes the previous file and any comments on it,
              creates a new submission ID, and returns the chapter to PENDING.
            </p>
            {renderFeedback('submission.allow_replace_while_pending')}
          </div>

          <div className="rounded-lg border border-slate-200 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Word-to-PDF conversion mode</h3>
                <p className="mt-1 text-xs text-slate-600">
                  Current saved value:{' '}
                  <span className="font-medium text-slate-800">
                    {currentMode === 'queued' ? 'Queued (background worker)' : 'Synchronous on upload'}
                  </span>
                </p>
              </div>
              <Badge tone={modeDraft !== null ? 'amber' : 'slate'}>
                {modeDraft !== null ? 'Unsaved changes' : 'Saved'}
              </Badge>
            </div>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <div className="w-72">
                <Field label="Conversion mode" htmlFor="policy-conversion-mode">
                  <SelectInput
                    id="policy-conversion-mode"
                    value={modeInput}
                    onChange={(event) => {
                      setModeDraft(event.target.value === 'queued' ? 'queued' : 'sync');
                      setFeedback(null);
                      setClientError(null);
                    }}
                    disabled={saveSetting.isPending}
                  >
                    <option value="sync">Synchronous — convert during upload</option>
                    <option value="queued">Queued — convert in background worker</option>
                  </SelectInput>
                </Field>
              </div>
              <Button onClick={saveMode} loading={savingKey === 'conversion.mode'} disabled={saveSetting.isPending}>
                Save conversion mode
              </Button>
              {modeDraft !== null ? (
                <Button variant="ghost" onClick={() => setModeDraft(null)} disabled={saveSetting.isPending}>
                  Reset
                </Button>
              ) : null}
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Synchronous mode returns the finalized submission immediately (or 503 if LibreOffice is unavailable on the
              API host). Queued mode returns HTTP 202 with a conversion job; the chapter changes only when the worker
              completes the conversion.
            </p>
            {renderFeedback('conversion.mode')}
          </div>
        </div>
      )}
    </Card>
  );
}
