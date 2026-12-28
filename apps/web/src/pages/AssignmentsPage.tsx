import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider';
import { apiReport, apiRequest, errorMessage } from '../lib/api';
import { useAssignments, useInvalidateHodData, useReferenceData, useSupervisors, useTrainees } from '../lib/hooks';
import type {
  AssignmentResult,
  BulkAssignmentReportItem,
  BulkAssignmentResponse,
  SupervisorRow,
  TraineeRow,
} from '../lib/types';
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
  TextInput,
} from '../components/ui';

const assignSchema = z.object({
  traineeId: z.string().min(1, 'Choose a trainee'),
  supervisorId: z.string().min(1, 'Choose a supervisor'),
  reason: z.string().max(500, 'At most 500 characters'),
});

type AssignFormValues = z.infer<typeof assignSchema>;

function isEligible(supervisor: SupervisorRow, trainee: TraineeRow): boolean {
  if (supervisor.department_id !== trainee.department_id) return false;
  if (supervisor.programme_id && supervisor.programme_id !== trainee.programme_id) return false;
  if (supervisor.technology_id && supervisor.technology_id !== trainee.technology_id) return false;
  return true;
}

function supervisorCap(supervisor: SupervisorRow, defaultMax: number | null): string {
  const cap = Math.min(supervisor.max_workload_override ?? Number.POSITIVE_INFINITY, defaultMax ?? Number.POSITIVE_INFINITY);
  return Number.isFinite(cap) ? String(cap) : '—';
}

export function AssignmentsPage() {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  const invalidateHod = useInvalidateHodData();
  const reference = useReferenceData(true);
  const trainees = useTrainees(true);
  const supervisors = useSupervisors(true);
  const assignments = useAssignments(true);

  const traineeList = trainees.data ?? [];
  const supervisorList = supervisors.data ?? [];
  const activeAssignments = (assignments.data ?? []).filter((a) => a.is_active);
  const activeSupervisorByTrainee = new Map(activeAssignments.map((a) => [a.trainee_id, a.supervisor_id]));
  const defaultMaxWorkload = reference.data?.maxWorkload ?? null;

  // ---------- Single assignment ----------
  const [singleError, setSingleError] = useState<string | null>(null);
  const [singleResult, setSingleResult] = useState<AssignmentResult | null>(null);
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<AssignFormValues>({
    resolver: zodResolver(assignSchema),
    defaultValues: { traineeId: '', supervisorId: '', reason: '' },
  });
  const selectedTraineeId = useWatch({ control, name: 'traineeId' });
  const selectedTrainee = traineeList.find((t) => t.id === selectedTraineeId) ?? null;
  const eligibleSupervisors = selectedTrainee ? supervisorList.filter((sup) => isEligible(sup, selectedTrainee)) : supervisorList;

  const assignMutation = useMutation({
    mutationFn: (values: AssignFormValues) => {
      const payload: { traineeId: string; supervisorId: string; reason?: string } = {
        traineeId: values.traineeId,
        supervisorId: values.supervisorId,
      };
      if (values.reason.trim()) payload.reason = values.reason.trim();
      return apiRequest<AssignmentResult>('/hod/assignments', { method: 'POST', body: payload, token });
    },
    onSuccess: async (result) => {
      setSingleError(null);
      setSingleResult(result);
      reset({ traineeId: '', supervisorId: '', reason: '' });
      await invalidateHod();
    },
    onError: (err) => {
      setSingleResult(null);
      setSingleError(errorMessage(err));
    },
  });

  const onSubmitSingle = handleSubmit(async (values) => {
    setSingleResult(null);
    await assignMutation.mutateAsync(values).catch(() => undefined);
  });

  // ---------- Bulk assignment ----------
  const [bulkSupervisorId, setBulkSupervisorId] = useState('');
  const [bulkSelected, setBulkSelected] = useState<string[]>([]);
  const [bulkReason, setBulkReason] = useState('');
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkSuccess, setBulkSuccess] = useState<string | null>(null);
  const [bulkResults, setBulkResults] = useState<BulkAssignmentReportItem[] | null>(null);

  const bulkSupervisor = supervisorList.find((sup) => sup.id === bulkSupervisorId) ?? null;
  const bulkEligibleTrainees = useMemo(() => {
    if (!bulkSupervisor) return [];
    return traineeList.filter(
      (trainee) => isEligible(bulkSupervisor, trainee) && activeSupervisorByTrainee.get(trainee.id) !== bulkSupervisor.id,
    );
  }, [bulkSupervisor, traineeList, activeSupervisorByTrainee]);

  const bulkMutation = useMutation({
    mutationFn: (items: { traineeId: string; supervisorId: string; reason?: string }[]) =>
      apiRequest<BulkAssignmentResponse>('/hod/assignments/bulk', { method: 'POST', body: { items }, token }),
    onSuccess: async (response) => {
      setBulkError(null);
      setBulkSuccess(`Committed ${response.results.length} assignment(s) in one transaction.`);
      setBulkResults(response.results);
      setBulkSelected([]);
      setBulkReason('');
      await invalidateHod();
    },
    onError: (err) => {
      setBulkSuccess(null);
      setBulkError(errorMessage(err));
      const report = apiReport<BulkAssignmentReportItem[]>(err);
      setBulkResults(report);
    },
  });

  function submitBulk() {
    setBulkSuccess(null);
    setBulkError(null);
    setBulkResults(null);
    if (!bulkSupervisorId) {
      setBulkError('Choose a supervisor for the bulk assignment.');
      return;
    }
    if (bulkSelected.length === 0) {
      setBulkError('Select at least one eligible trainee.');
      return;
    }
    const trimmedReason = bulkReason.trim();
    const items = bulkSelected.map((traineeId) => ({
      traineeId,
      supervisorId: bulkSupervisorId,
      ...(trimmedReason ? { reason: trimmedReason } : {}),
    }));
    bulkMutation.mutate(items);
  }

  function toggleBulkTrainee(id: string) {
    setBulkSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  const anyLoading = trainees.isPending || supervisors.isPending || assignments.isPending || reference.isPending;
  const anyError = trainees.error ?? supervisors.error ?? assignments.error ?? reference.error;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Supervisor assignments"
        description="Assign a supervisor to a trainee or reassign an existing one. Workload caps, eligibility rules and all-or-nothing bulk commits are enforced by the backend and database."
      />

      {anyLoading ? <Spinner label="Loading trainees, supervisors and assignments…" /> : null}
      {anyError ? <Alert kind="error">{errorMessage(anyError)}</Alert> : null}

      {!anyLoading && !anyError ? (
        <>
          <div className="grid gap-6 xl:grid-cols-2">
            <Card title="Assign one trainee" description="Reassigning closes the current active assignment and records the reason.">
              <form className="space-y-4" onSubmit={onSubmitSingle} noValidate>
                <Field label="Trainee" htmlFor="assign-trainee" error={errors.traineeId?.message}>
                  <SelectInput id="assign-trainee" {...register('traineeId')}>
                    <option value="">Select trainee…</option>
                    {traineeList.map((trainee) => {
                      const currentSupervisorId = activeSupervisorByTrainee.get(trainee.id);
                      const currentSupervisor = supervisorList.find((sup) => sup.id === currentSupervisorId);
                      return (
                        <option key={trainee.id} value={trainee.id}>
                          {trainee.registration_number} — {trainee.full_name}
                          {currentSupervisor ? ` (current: ${currentSupervisor.full_name})` : ' (unassigned)'}
                        </option>
                      );
                    })}
                  </SelectInput>
                </Field>
                <Field
                  label="Supervisor"
                  htmlFor="assign-supervisor"
                  error={errors.supervisorId?.message}
                  hint={
                    selectedTrainee && eligibleSupervisors.length === 0
                      ? 'No supervisor matches this trainee\'s department and programme/technology scope.'
                      : undefined
                  }
                >
                  <SelectInput id="assign-supervisor" disabled={!selectedTrainee} {...register('supervisorId')}>
                    <option value="">{selectedTrainee ? 'Select eligible supervisor…' : 'Select a trainee first'}</option>
                    {eligibleSupervisors.map((supervisor) => (
                      <option key={supervisor.id} value={supervisor.id}>
                        {supervisor.full_name} — load {supervisor.active_workload}/
                        {supervisorCap(supervisor, defaultMaxWorkload)}
                        {supervisor.academic_track ? ` — ${supervisor.academic_track}` : ''}
                      </option>
                    ))}
                  </SelectInput>
                </Field>
                <Field label="Reason (optional)" htmlFor="assign-reason" error={errors.reason?.message}>
                  <TextInput id="assign-reason" placeholder="e.g. Workload balancing" {...register('reason')} />
                </Field>
                {singleError ? <Alert kind="error">{singleError}</Alert> : null}
                {singleResult ? (
                  <Alert kind="success" title="Assignment saved">
                    Assignment <span className="font-mono">{singleResult.assignmentId}</span> created.
                    {singleResult.previousAssignmentId ? (
                      <>
                        {' '}
                        Previous assignment <span className="font-mono">{singleResult.previousAssignmentId}</span> was closed.
                      </>
                    ) : null}
                  </Alert>
                ) : null}
                <Button type="submit" loading={assignMutation.isPending} disabled={traineeList.length === 0 || supervisorList.length === 0}>
                  Save assignment
                </Button>
                {traineeList.length === 0 || supervisorList.length === 0 ? (
                  <p className="text-xs text-slate-500">Register at least one trainee and one supervisor first.</p>
                ) : null}
              </form>
            </Card>

            <Card
              title="Bulk assign one supervisor"
              description="Every selected trainee is assigned in a single transaction. If any item fails (eligibility or workload cap), nothing is committed."
            >
              <div className="space-y-4">
                <Field label="Supervisor" htmlFor="bulk-supervisor">
                  <SelectInput
                    id="bulk-supervisor"
                    value={bulkSupervisorId}
                    onChange={(event) => {
                      setBulkSupervisorId(event.target.value);
                      setBulkSelected([]);
                      setBulkError(null);
                      setBulkSuccess(null);
                      setBulkResults(null);
                    }}
                  >
                    <option value="">Select supervisor…</option>
                    {supervisorList.map((supervisor) => (
                      <option key={supervisor.id} value={supervisor.id}>
                        {supervisor.full_name} — load {supervisor.active_workload}/
                        {supervisorCap(supervisor, defaultMaxWorkload)}
                        {supervisor.academic_track ? ` — ${supervisor.academic_track}` : ''}
                      </option>
                    ))}
                  </SelectInput>
                </Field>

                {bulkSupervisor ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium text-slate-800">
                        Eligible trainees ({bulkEligibleTrainees.length})
                      </p>
                      <div className="flex gap-1">
                        <Button
                          variant="ghost"
                          className="px-2 py-1 text-xs"
                          onClick={() => setBulkSelected(bulkEligibleTrainees.map((trainee) => trainee.id))}
                          disabled={bulkEligibleTrainees.length === 0}
                        >
                          Select all
                        </Button>
                        <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setBulkSelected([])} disabled={bulkSelected.length === 0}>
                          Clear
                        </Button>
                      </div>
                    </div>
                    {bulkEligibleTrainees.length === 0 ? (
                      <EmptyState>No eligible trainees are available for this supervisor.</EmptyState>
                    ) : (
                      <ul className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
                        {bulkEligibleTrainees.map((trainee) => (
                          <li key={trainee.id}>
                            <label className="flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 text-sm hover:bg-white">
                              <input
                                type="checkbox"
                                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600"
                                checked={bulkSelected.includes(trainee.id)}
                                onChange={() => toggleBulkTrainee(trainee.id)}
                              />
                              <span>
                                <span className="font-medium text-slate-900">{trainee.registration_number}</span> —{' '}
                                {trainee.full_name}
                                <span className="block text-xs text-slate-500">
                                  {trainee.department_name} · {trainee.academic_track ?? '—'}
                                </span>
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">Choose a supervisor to see eligible trainees.</p>
                )}

                <Field label="Reason (optional)" htmlFor="bulk-reason">
                  <TextInput
                    id="bulk-reason"
                    value={bulkReason}
                    onChange={(event) => setBulkReason(event.target.value)}
                    placeholder="Applied to every item in this batch"
                  />
                </Field>

                {bulkError ? <Alert kind="error">{bulkError}</Alert> : null}
                {bulkSuccess ? <Alert kind="success">{bulkSuccess}</Alert> : null}
                {bulkResults ? (
                  <ul className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                    {bulkResults.map((item) => (
                      <li key={item.index} className="flex items-start justify-between gap-2">
                        <span className="font-medium text-slate-700">Item {item.index + 1}</span>
                        {item.ok ? (
                          <span className="text-emerald-700">
                            OK {item.result ? `(assignment ${item.result.assignmentId})` : ''}
                          </span>
                        ) : (
                          <span className="text-red-700">{item.error ?? 'Failed'}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : null}

                <Button onClick={submitBulk} loading={bulkMutation.isPending} disabled={!bulkSupervisorId || bulkSelected.length === 0}>
                  Commit bulk assignment ({bulkSelected.length})
                </Button>
              </div>
            </Card>
          </div>

          <Card title="Active assignments" description="Current active supervisor per trainee, newest first.">
            {activeAssignments.length === 0 ? (
              <EmptyState>No active supervisor assignments yet.</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-3 py-2">Trainee</th>
                      <th className="px-3 py-2">Supervisor</th>
                      <th className="px-3 py-2">Department</th>
                      <th className="px-3 py-2">Assigned</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeAssignments.map((assignment) => (
                      <tr key={assignment.id} className="align-top">
                        <td className="px-3 py-2">
                          <span className="font-medium text-slate-900">{assignment.registration_number}</span>
                          <span className="block text-slate-700">{assignment.trainee_name}</span>
                        </td>
                        <td className="px-3 py-2 text-slate-800">{assignment.supervisor_name}</td>
                        <td className="px-3 py-2 text-slate-700">{assignment.department_name}</td>
                        <td className="px-3 py-2 text-slate-600">{new Date(assignment.assigned_at).toLocaleString()}</td>
                        <td className="px-3 py-2">
                          <Badge tone="green">Active</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      ) : null}
    </div>
  );
}
