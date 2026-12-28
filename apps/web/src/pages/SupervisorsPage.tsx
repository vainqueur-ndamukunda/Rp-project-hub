import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider';
import { apiRequest, errorMessage } from '../lib/api';
import { useInvalidateHodData, useReferenceData, useSupervisors } from '../lib/hooks';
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

const supervisorSchema = z.object({
  employeeNumber: z
    .string()
    .trim()
    .regex(/^$|^[A-Za-z0-9/-]{3,64}$/, 'Use 3–64 letters, digits, / or - (or leave blank)'),
  fullName: z.string().trim().min(2, 'Enter the full name').max(200, 'At most 200 characters'),
  email: z.email('Enter a valid institutional email address'),
  departmentId: z.string().min(1, 'Choose a department'),
  technologyId: z.string(),
  programmeId: z.string(),
  maxWorkloadOverride: z
    .string()
    .regex(/^\d*$/, 'Use a whole number or leave blank')
    .refine((value) => value === '' || Number(value) >= 1, 'Must be at least 1'),
});

type SupervisorFormValues = z.infer<typeof supervisorSchema>;

interface RegisterSupervisorPayload {
  employeeNumber?: string;
  fullName: string;
  email: string;
  departmentId: string;
  technologyId?: string;
  programmeId?: string;
  maxWorkloadOverride?: number;
}

export function SupervisorsPage() {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  const invalidateHod = useInvalidateHodData();
  const reference = useReferenceData(true);
  const supervisors = useSupervisors(true);

  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    reset,
    setValue,
    getValues,
    formState: { errors },
  } = useForm<SupervisorFormValues>({
    resolver: zodResolver(supervisorSchema),
    defaultValues: {
      employeeNumber: '',
      fullName: '',
      email: '',
      departmentId: '',
      technologyId: '',
      programmeId: '',
      maxWorkloadOverride: '',
    },
  });

  const selectedDepartmentId = useWatch({ control, name: 'departmentId' });
  const departmentTechnologies = (reference.data?.technologies ?? []).filter((tech) => tech.department_id === selectedDepartmentId);
  const departmentProgrammes = (reference.data?.programmes ?? []).filter((prog) => prog.department_id === selectedDepartmentId);

  // HOD accounts are scoped to one department; preselect it when unambiguous.
  const scopedDepartments = reference.data?.departments ?? [];
  const defaultDepartmentId =
    scopedDepartments.length === 1 ? scopedDepartments[0]?.id ?? '' : '';

  useEffect(() => {
    if (defaultDepartmentId && !getValues('departmentId')) {
      setValue('departmentId', defaultDepartmentId);
    }
  }, [defaultDepartmentId, getValues, setValue]);

  useEffect(() => {
    setValue('technologyId', '');
    setValue('programmeId', '');
  }, [selectedDepartmentId, setValue]);

  const createSupervisor = useMutation({
    mutationFn: (payload: RegisterSupervisorPayload) =>
      apiRequest<{ id: string; fullName: string }>('/hod/supervisors', {
        method: 'POST',
        body: payload,
        token,
      }),
    onSuccess: async (created) => {
      setFormError(null);
      setFormSuccess(`Registered supervisor ${created.fullName}.`);
      reset({
        employeeNumber: '',
        fullName: '',
        email: '',
        departmentId: defaultDepartmentId,
        technologyId: '',
        programmeId: '',
        maxWorkloadOverride: '',
      });
      await invalidateHod();
    },
    onError: (err) => {
      setFormSuccess(null);
      setFormError(errorMessage(err));
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormSuccess(null);
    const payload: RegisterSupervisorPayload = {
      employeeNumber: values.employeeNumber.trim() === '' ? undefined : values.employeeNumber.trim(),
      fullName: values.fullName.trim(),
      email: values.email.trim().toLowerCase(),
      departmentId: values.departmentId,
      technologyId: values.technologyId === '' ? undefined : values.technologyId,
      programmeId: values.programmeId === '' ? undefined : values.programmeId,
      maxWorkloadOverride: values.maxWorkloadOverride === '' ? undefined : Number(values.maxWorkloadOverride),
    };
    await createSupervisor.mutateAsync(payload).catch(() => undefined);
  });

  const maxWorkload = reference.data?.maxWorkload ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Supervisors"
        description="Register supervisors within your department scope and monitor active supervision workload. Supervisors activate their own account only via the institutional email code sent to the address registered here."
      />

      <Card title="Register a supervisor" description="An optional technology or programme restricts which trainees the supervisor can be assigned.">
        <form className="grid gap-4 md:grid-cols-2" onSubmit={onSubmit} noValidate>
          <Field label="Employee number (optional)" htmlFor="sup-emp" error={errors.employeeNumber?.message}>
            <TextInput id="sup-emp" placeholder="EMP-001" {...register('employeeNumber')} />
          </Field>
          <Field label="Full name" htmlFor="sup-name" error={errors.fullName?.message}>
            <TextInput id="sup-name" placeholder="Supervisor full name" {...register('fullName')} />
          </Field>
          <Field label="Institutional email" htmlFor="sup-email" error={errors.email?.message}>
            <TextInput id="sup-email" type="email" placeholder="name@institution.ac.rw" {...register('email')} />
          </Field>
          <Field label="Department" htmlFor="sup-dept" error={errors.departmentId?.message}>
            <SelectInput id="sup-dept" {...register('departmentId')}>
              <option value="">Select department…</option>
              {scopedDepartments.map((department) => (
                <option key={department.id} value={department.id}>
                  {department.name} ({department.code})
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Technology scope (optional)" htmlFor="sup-tech" error={errors.technologyId?.message}>
            <SelectInput id="sup-tech" disabled={!selectedDepartmentId} {...register('technologyId')}>
              <option value="">Any technology in department</option>
              {departmentTechnologies.map((tech) => (
                <option key={tech.id} value={tech.id}>
                  {tech.name} ({tech.code})
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Programme scope (optional)" htmlFor="sup-prog" error={errors.programmeId?.message}>
            <SelectInput id="sup-prog" disabled={!selectedDepartmentId} {...register('programmeId')}>
              <option value="">Any programme in department</option>
              {departmentProgrammes.map((programme) => (
                <option key={programme.id} value={programme.id}>
                  {programme.name} ({programme.code})
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field
            label="Workload cap override (optional)"
            htmlFor="sup-cap"
            error={errors.maxWorkloadOverride?.message}
            hint={maxWorkload !== null ? `Default institutional cap is ${maxWorkload}; the stricter of the two applies.` : undefined}
          >
            <TextInput id="sup-cap" inputMode="numeric" placeholder="Leave blank for default" {...register('maxWorkloadOverride')} />
          </Field>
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
            <Button type="submit" loading={createSupervisor.isPending}>
              Register supervisor
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                reset({
                  employeeNumber: '',
                  fullName: '',
                  email: '',
                  departmentId: defaultDepartmentId,
                  technologyId: '',
                  programmeId: '',
                  maxWorkloadOverride: '',
                });
                setFormError(null);
                setFormSuccess(null);
              }}
            >
              Clear form
            </Button>
          </div>
        </form>
      </Card>

      <Card title="Department supervisors" description="Active supervision load counts only active assignments across all academic work.">
        {supervisors.isPending ? (
          <Spinner label="Loading supervisors…" />
        ) : supervisors.isError ? (
          <Alert kind="error">{errorMessage(supervisors.error)}</Alert>
        ) : supervisors.data.length === 0 ? (
          <EmptyState>No supervisors registered yet.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2">Employee no.</th>
                  <th className="px-3 py-2">Full name</th>
                  <th className="px-3 py-2">Institutional email</th>
                  <th className="px-3 py-2">Department / scope</th>
                  <th className="px-3 py-2">Active workload</th>
                  <th className="px-3 py-2">Activation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {supervisors.data.map((supervisor) => {
                  const effectiveCap = Math.min(
                    supervisor.max_workload_override ?? Number.POSITIVE_INFINITY,
                    maxWorkload ?? Number.POSITIVE_INFINITY,
                  );
                  const capLabel = Number.isFinite(effectiveCap) ? String(effectiveCap) : '—';
                  return (
                    <tr key={supervisor.id} className="align-top">
                      <td className="px-3 py-2 font-medium text-slate-900">{supervisor.employee_number ?? '—'}</td>
                      <td className="px-3 py-2 text-slate-800">{supervisor.full_name}</td>
                      <td className="px-3 py-2 text-slate-600">{supervisor.email}</td>
                      <td className="px-3 py-2 text-slate-700">
                        {supervisor.department_name}
                        <span className="block text-xs text-slate-500">{supervisor.academic_track ?? 'All tracks in department'}</span>
                      </td>
                      <td className="px-3 py-2 text-slate-700">
                        <span className="font-medium">
                          {supervisor.active_workload} / {capLabel}
                        </span>
                        <span className="block text-xs text-slate-500">
                          Override: {supervisor.max_workload_override ?? 'none'}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {!supervisor.is_active ? <Badge tone="red">Inactive</Badge> : null}
                          {supervisor.profile_id ? <Badge tone="green">Claimed</Badge> : <Badge tone="amber">Unclaimed</Badge>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
