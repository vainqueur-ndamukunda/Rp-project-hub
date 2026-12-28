import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider';
import { apiReport, apiRequest, errorMessage } from '../lib/api';
import { useInvalidateHodData, useReferenceData, useTrainees } from '../lib/hooks';
import type { ImportReport } from '../lib/types';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  PageHeader,
  SelectInput,
  Spinner,
  TextArea,
  TextInput,
} from '../components/ui';

const traineeSchema = z.object({
  registrationNumber: z
    .string()
    .trim()
    .min(3, 'At least 3 characters')
    .max(64, 'At most 64 characters')
    .regex(/^[A-Za-z0-9/-]+$/, 'Use letters, digits, / or - only'),
  fullName: z.string().trim().min(2, 'Enter the full name').max(200, 'At most 200 characters'),
  institutionalEmail: z.email('Enter a valid institutional email address'),
  academicOfferingId: z.string().min(1, 'Choose an academic offering'),
  academicYearId: z.string().min(1, 'Choose an academic year'),
});

type TraineeFormValues = z.infer<typeof traineeSchema>;

export function TraineesPage() {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  const invalidateHod = useInvalidateHodData();
  const reference = useReferenceData(true);
  const trainees = useTrainees(true);

  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const [csv, setCsv] = useState('');
  const [previewReport, setPreviewReport] = useState<ImportReport | null>(null);
  const [commitReport, setCommitReport] = useState<ImportReport | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<TraineeFormValues>({
    resolver: zodResolver(traineeSchema),
    defaultValues: { registrationNumber: '', fullName: '', institutionalEmail: '', academicOfferingId: '', academicYearId: '' },
  });

  const createTrainee = useMutation({
    mutationFn: (values: TraineeFormValues) =>
      apiRequest<{ id: string; registrationNumber: string; departmentId: string }>('/hod/trainees', {
        method: 'POST',
        body: values,
        token,
      }),
    onSuccess: async (created) => {
      setFormError(null);
      setFormSuccess(`Registered trainee ${created.registrationNumber}.`);
      reset();
      await invalidateHod();
    },
    onError: (err) => {
      setFormSuccess(null);
      setFormError(errorMessage(err));
    },
  });

  const importMutation = useMutation({
    mutationFn: (input: { csv: string; dryRun: boolean }) =>
      apiRequest<ImportReport>('/hod/trainees/import', {
        method: 'POST',
        body: input,
        token,
      }),
    onSuccess: async (report, input) => {
      setImportError(null);
      if (input.dryRun) {
        setPreviewReport(report);
        setCommitReport(null);
        setImportSuccess(null);
      } else {
        setCommitReport(report);
        setPreviewReport(report);
        setImportSuccess(`Imported ${report.createdIds?.length ?? 0} trainee(s).`);
        await invalidateHod();
      }
    },
    onError: (err, input) => {
      setImportSuccess(null);
      setImportError(errorMessage(err));
      const report = apiReport<ImportReport>(err);
      if (report) setPreviewReport(report);
      if (!input.dryRun) setCommitReport(null);
    },
  });

  const onSubmitTrainee = handleSubmit(async (values) => {
    setFormSuccess(null);
    await createTrainee.mutateAsync(values).catch(() => undefined);
  });

  async function handleFileChange(file: File | undefined) {
    if (!file) return;
    const text = await file.text();
    setCsv(text);
    setPreviewReport(null);
    setCommitReport(null);
    setImportError(null);
    setImportSuccess(null);
  }

  const defaultAcademicYearId =
    reference.data?.academicYears.find((year) => year.is_active)?.id ?? '';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Trainees & CSV import"
        description="Pre-register trainees in your department scope. Pre-registration never activates an account: trainees must verify the institutional email registered here with a one-time code."
      />

      <Card title="Register a trainee" description="The academic offering fixes the department, programme/technology and qualification level.">
        <form className="grid gap-4 md:grid-cols-2" onSubmit={onSubmitTrainee} noValidate>
          <Field label="Registration number" htmlFor="trainee-reg" error={errors.registrationNumber?.message}>
            <TextInput id="trainee-reg" placeholder="REG/EEE/2026/001" {...register('registrationNumber')} />
          </Field>
          <Field label="Full name" htmlFor="trainee-name" error={errors.fullName?.message}>
            <TextInput id="trainee-name" placeholder="Trainee full name" {...register('fullName')} />
          </Field>
          <Field
            label="Institutional email"
            htmlFor="trainee-email"
            error={errors.institutionalEmail?.message}
            hint="Must use a domain configured by the ADMIN for claim activation."
          >
            <TextInput id="trainee-email" type="email" placeholder="name@institution.ac.rw" {...register('institutionalEmail')} />
          </Field>
          <Field label="Academic year" htmlFor="trainee-year" error={errors.academicYearId?.message}>
            <SelectInput id="trainee-year" {...register('academicYearId')}>
              <option value="">Select academic year…</option>
              {reference.data?.academicYears.map((year) => (
                <option key={year.id} value={year.id}>
                  {year.label}
                  {year.is_active ? ' (active)' : ''}
                </option>
              ))}
            </SelectInput>
          </Field>
          <div className="md:col-span-2">
            <Field label="Academic offering" htmlFor="trainee-offering" error={errors.academicOfferingId?.message}>
              <SelectInput id="trainee-offering" {...register('academicOfferingId')}>
                <option value="">Select academic offering…</option>
                {reference.data?.offerings.map((offering) => (
                  <option key={offering.id} value={offering.id}>
                    {offering.department_code} · {offering.programme_name ?? offering.technology_name ?? 'Unspecified track'} ·{' '}
                    {offering.qualification_code}
                  </option>
                ))}
              </SelectInput>
            </Field>
            {reference.isPending ? (
              <div className="mt-2">
                <Spinner label="Loading reference data…" />
              </div>
            ) : null}
            {reference.isError ? (
              <div className="mt-2">
                <Alert kind="error">{errorMessage(reference.error)}</Alert>
              </div>
            ) : null}
          </div>
          {formError ? (
            <div className="md:col-span-2">
              <Alert kind="error">{formError}</Alert>
            </div>
          ) : null}
          {formSuccess ? (
            <div className="md:col-span-2">
              <Alert kind="success">{formSuccess}</Alert>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2 md:col-span-2">
            <Button type="submit" loading={createTrainee.isPending}>
              Register trainee
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                reset({ registrationNumber: '', fullName: '', institutionalEmail: '', academicOfferingId: '', academicYearId: defaultAcademicYearId });
                setFormError(null);
                setFormSuccess(null);
              }}
            >
              Clear form
            </Button>
          </div>
        </form>
      </Card>

      <Card
        title="Import trainees from CSV"
        description="Required columns: registration_number, full_name, institutional_email, academic_year_label, plus technology_code or programme_code or academic_offering_id. Nothing is written during preview or when any row fails validation."
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv,text/plain"
              className="text-sm text-slate-700 file:mr-3 file:rounded-lg file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-slate-800 hover:file:bg-slate-50"
              onChange={(event) => {
                void handleFileChange(event.target.files?.[0]);
                if (fileInputRef.current) fileInputRef.current.value = '';
              }}
            />
            <span className="text-xs text-slate-500">Choose a .csv file or paste CSV text below.</span>
          </div>
          <Field label="CSV content" htmlFor="trainee-csv">
            <TextArea
              id="trainee-csv"
              rows={8}
              value={csv}
              onChange={(event) => {
                setCsv(event.target.value);
                setPreviewReport(null);
                setCommitReport(null);
                setImportError(null);
                setImportSuccess(null);
              }}
              placeholder={'registration_number,full_name,institutional_email,academic_year_label,technology_code,qualification_level_code\nREG/EEE/2026/010,Example Trainee,example@institution.ac.rw,2026/2027,ELT,BTECH'}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              loading={importMutation.isPending && importMutation.variables?.dryRun === true}
              disabled={!csv.trim() || importMutation.isPending}
              onClick={() => importMutation.mutate({ csv, dryRun: true })}
            >
              Preview (dry run)
            </Button>
            <Button
              loading={importMutation.isPending && importMutation.variables?.dryRun === false}
              disabled={!csv.trim() || importMutation.isPending}
              onClick={() => importMutation.mutate({ csv, dryRun: false })}
            >
              Commit import
            </Button>
            <Button
              variant="ghost"
              disabled={importMutation.isPending || (!csv && !previewReport)}
              onClick={() => {
                setCsv('');
                setPreviewReport(null);
                setCommitReport(null);
                setImportError(null);
                setImportSuccess(null);
              }}
            >
              Clear
            </Button>
          </div>
          {importError ? <Alert kind="error">{importError}</Alert> : null}
          {importSuccess ? <Alert kind="success">{importSuccess}</Alert> : null}
          {previewReport ? <ImportReportView report={previewReport} committed={Boolean(commitReport)} /> : null}
        </div>
      </Card>

      <Card title="Department trainees" description="Newest first, limited to 200 records and scoped to your role.">
        {trainees.isPending ? (
          <Spinner label="Loading trainees…" />
        ) : trainees.isError ? (
          <Alert kind="error">{errorMessage(trainees.error)}</Alert>
        ) : trainees.data.length === 0 ? (
          <EmptyState>No trainees registered yet.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2">Registration</th>
                  <th className="px-3 py-2">Full name</th>
                  <th className="px-3 py-2">Institutional email</th>
                  <th className="px-3 py-2">Department / track</th>
                  <th className="px-3 py-2">Level / year</th>
                  <th className="px-3 py-2">Activation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {trainees.data.map((trainee) => (
                  <tr key={trainee.id} className="align-top">
                    <td className="px-3 py-2 font-medium text-slate-900">{trainee.registration_number}</td>
                    <td className="px-3 py-2 text-slate-800">{trainee.full_name}</td>
                    <td className="px-3 py-2 text-slate-600">{trainee.institutional_email}</td>
                    <td className="px-3 py-2 text-slate-700">
                      {trainee.department_name}
                      <span className="block text-xs text-slate-500">{trainee.academic_track ?? '—'}</span>
                    </td>
                    <td className="px-3 py-2 text-slate-700">
                      {trainee.qualification_level}
                      <span className="block text-xs text-slate-500">{trainee.academic_year}</span>
                    </td>
                    <td className="px-3 py-2">
                      {trainee.claimed_at ? <Badge tone="green">Claimed</Badge> : <Badge tone="amber">Unclaimed</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function ImportReportView({ report, committed }: { report: ImportReport; committed: boolean }) {
  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap gap-2 text-sm">
        <Badge tone="slate">Total rows: {report.totalRows}</Badge>
        <Badge tone={report.validRows > 0 ? 'green' : 'slate'}>Valid: {report.validRows}</Badge>
        <Badge tone={report.invalidRows > 0 ? 'red' : 'slate'}>Invalid: {report.invalidRows}</Badge>
        {committed && report.createdIds ? <Badge tone="indigo">Created: {report.createdIds.length}</Badge> : null}
      </div>
      {report.errors.length > 0 ? (
        <div>
          <p className="text-sm font-semibold text-red-700">Row errors</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-red-700">
            {report.errors.map((error) => (
              <li key={`${error.row}-${error.message}`}>
                Row {error.row}: {error.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {report.preview.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead>
              <tr className="text-left uppercase tracking-wide text-slate-500">
                <th className="px-2 py-1">Row</th>
                <th className="px-2 py-1">Registration</th>
                <th className="px-2 py-1">Full name</th>
                <th className="px-2 py-1">Institutional email</th>
                <th className="px-2 py-1">Department</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {report.preview.map((row) => (
                <tr key={`${row.row}-${row.registrationNumber}`}>
                  <td className="px-2 py-1 text-slate-500">{row.row}</td>
                  <td className="px-2 py-1 font-medium text-slate-800">{row.registrationNumber}</td>
                  <td className="px-2 py-1 text-slate-700">{row.fullName}</td>
                  <td className="px-2 py-1 text-slate-600">{row.institutionalEmail}</td>
                  <td className="px-2 py-1 text-slate-700">{row.department}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
