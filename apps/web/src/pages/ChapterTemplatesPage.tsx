import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAppUser } from './AppShell';
import { useAuth } from '../auth/AuthProvider';
import { apiRequest, errorMessage } from '../lib/api';
import { useChapterTemplates, useReferenceData } from '../lib/hooks';
import type { ChapterTemplateRow, OfferingRef } from '../lib/types';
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

function offeringLabel(offering: OfferingRef): string {
  const track = offering.programme_name ?? offering.technology_name ?? 'General';
  const qualification = offering.qualification_name
    ? `${offering.qualification_name}${offering.qualification_code ? ` (${offering.qualification_code})` : ''}`
    : offering.qualification_code;
  return `${track} — ${qualification}`;
}

function TemplateRow({
  template,
  scopeLabel,
  token,
}: {
  template: ChapterTemplateRow;
  scopeLabel: string;
  token: string;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [position, setPosition] = useState(String(template.position));
  const [title, setTitle] = useState(template.title);
  const [isRequired, setIsRequired] = useState(template.is_required);
  const [isActive, setIsActive] = useState(template.is_active);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) {
      setPosition(String(template.position));
      setTitle(template.title);
      setIsRequired(template.is_required);
      setIsActive(template.is_active);
    }
  }, [template, editing]);

  const updateTemplate = useMutation({
    mutationFn: (payload: { position: number; title: string; isRequired: boolean; isActive: boolean }) =>
      apiRequest<ChapterTemplateRow>(`/chapter-templates/${template.id}`, {
        method: 'PATCH',
        body: payload,
        token,
      }),
    onSuccess: async () => {
      setError(null);
      setEditing(false);
      await queryClient.invalidateQueries({ queryKey: ['chapter-templates'] });
    },
    onError: (err) => setError(errorMessage(err)),
  });

  function handleSave() {
    setError(null);
    const parsedPosition = Number(position);
    if (!Number.isInteger(parsedPosition) || parsedPosition < 1 || parsedPosition > 100) {
      setError('Position must be a whole number between 1 and 100.');
      return;
    }
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0 || trimmedTitle.length > 200) {
      setError('Title is required and must be at most 200 characters.');
      return;
    }
    updateTemplate.mutate({
      position: parsedPosition,
      title: trimmedTitle,
      isRequired,
      isActive,
    });
  }

  return (
    <>
      <tr className="align-top">
        <td className="px-3 py-3">
          {editing ? (
            <TextInput
              type="number"
              min={1}
              max={100}
              value={position}
              onChange={(event) => setPosition(event.target.value)}
              className="w-20"
              aria-label="Position"
              disabled={updateTemplate.isPending}
            />
          ) : (
            <span className="font-mono text-xs text-slate-800">{template.position}</span>
          )}
        </td>
        <td className="px-3 py-3">
          {editing ? (
            <TextInput
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={200}
              aria-label="Title"
              disabled={updateTemplate.isPending}
            />
          ) : (
            <span className="font-medium text-slate-900">{template.title}</span>
          )}
        </td>
        <td className="px-3 py-3 text-slate-700">
          {scopeLabel}
          <p className="text-xs text-slate-500">
            {template.department_name} ({template.department_code})
          </p>
        </td>
        <td className="px-3 py-3">
          {editing ? (
            <label className="inline-flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={isRequired}
                onChange={(event) => setIsRequired(event.target.checked)}
                disabled={updateTemplate.isPending}
              />
              Required
            </label>
          ) : template.is_required ? (
            <Badge tone="indigo">Required</Badge>
          ) : (
            <Badge tone="slate">Optional</Badge>
          )}
        </td>
        <td className="px-3 py-3">
          {editing ? (
            <label className="inline-flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(event) => setIsActive(event.target.checked)}
                disabled={updateTemplate.isPending}
              />
              Active
            </label>
          ) : template.is_active ? (
            <Badge tone="green">Active</Badge>
          ) : (
            <Badge tone="red">Inactive</Badge>
          )}
        </td>
        <td className="whitespace-nowrap px-3 py-3">
          {editing ? (
            <div className="flex flex-wrap gap-2">
              <Button onClick={handleSave} loading={updateTemplate.isPending}>
                Save
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setEditing(false);
                  setError(null);
                }}
                disabled={updateTemplate.isPending}
              >
                Cancel
              </Button>
            </div>
          ) : (
            <Button
              variant="secondary"
              onClick={() => {
                setEditing(true);
                setError(null);
              }}
            >
              Edit
            </Button>
          )}
        </td>
      </tr>
      {error ? (
        <tr>
          <td colSpan={6} className="px-3 pb-3">
            <Alert kind="error">{error}</Alert>
          </td>
        </tr>
      ) : null}
    </>
  );
}

export function ChapterTemplatesPage() {
  const user = useAppUser();
  const { session } = useAuth();
  const token = session?.access_token ?? '';
  const queryClient = useQueryClient();
  const reference = useReferenceData(true);

  const [listDepartmentId, setListDepartmentId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [offeringId, setOfferingId] = useState('');
  const [position, setPosition] = useState('1');
  const [title, setTitle] = useState('');
  const [isRequired, setIsRequired] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createSuccess, setCreateSuccess] = useState<string | null>(null);

  const allDepartments = reference.data?.departments ?? [];
  const departments =
    user.role === 'ADMIN' ? allDepartments : allDepartments.filter((d) => user.departmentIds.includes(d.id));
  const allOfferings = reference.data?.offerings ?? [];
  const createOfferings = allOfferings.filter((offering) => offering.department_id === departmentId);

  useEffect(() => {
    if (departments.length === 0) return;
    if (!departments.some((d) => d.id === departmentId)) {
      setDepartmentId(departments[0]!.id);
    }
  }, [departments, departmentId]);

  useEffect(() => {
    if (offeringId && !createOfferings.some((offering) => offering.id === offeringId)) {
      setOfferingId('');
    }
  }, [createOfferings, offeringId]);

  const templatesQuery = useChapterTemplates(
    { departmentId: listDepartmentId || undefined, includeInactive: true },
    true,
  );

  const createTemplate = useMutation({
    mutationFn: (payload: {
      departmentId: string;
      academicOfferingId: string | null;
      position: number;
      title: string;
      isRequired: boolean;
      isActive: boolean;
    }) =>
      apiRequest<ChapterTemplateRow>('/chapter-templates', {
        method: 'POST',
        body: payload,
        token,
      }),
    onSuccess: async (created) => {
      setCreateError(null);
      setCreateSuccess(`Created template “${created.title}” at position ${created.position}.`);
      setTitle('');
      setPosition(String(created.position + 1));
      await queryClient.invalidateQueries({ queryKey: ['chapter-templates'] });
    },
    onError: (err) => {
      setCreateSuccess(null);
      setCreateError(errorMessage(err));
    },
  });

  function handleCreate() {
    setCreateError(null);
    setCreateSuccess(null);
    if (!departmentId) {
      setCreateError('Choose a department.');
      return;
    }
    const parsedPosition = Number(position);
    if (!Number.isInteger(parsedPosition) || parsedPosition < 1 || parsedPosition > 100) {
      setCreateError('Position must be a whole number between 1 and 100.');
      return;
    }
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0 || trimmedTitle.length > 200) {
      setCreateError('Title is required and must be at most 200 characters.');
      return;
    }
    createTemplate.mutate({
      departmentId,
      academicOfferingId: offeringId || null,
      position: parsedPosition,
      title: trimmedTitle,
      isRequired,
      isActive,
    });
  }

  function scopeLabelFor(template: ChapterTemplateRow): string {
    if (!template.academic_offering_id) return 'Department default (all offerings)';
    const offering = allOfferings.find((item) => item.id === template.academic_offering_id);
    return offering ? `Offering: ${offeringLabel(offering)}` : `Offering: ${template.academic_track ?? 'specific offering'}`;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Chapter templates"
        description="Configure the chapters copied into new projects. Offering-specific templates override department defaults when at least one active offering-specific template exists. Changes never rewrite chapters already copied into existing projects."
      />

      <Card
        title="Add chapter template"
        description={
          user.role === 'ADMIN'
            ? 'As ADMIN you can configure templates for any department or offering.'
            : 'As HOD you can configure templates for your assigned department(s) only.'
        }
      >
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <Field label="Department" htmlFor="template-dept">
            <SelectInput
              id="template-dept"
              value={departmentId}
              onChange={(event) => {
                setDepartmentId(event.target.value);
                setOfferingId('');
              }}
              disabled={departments.length === 0 || createTemplate.isPending}
            >
              {departments.length === 0 ? <option value="">No department in scope</option> : null}
              {departments.map((department) => (
                <option key={department.id} value={department.id}>
                  {department.name} ({department.code})
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field
            label="Scope"
            htmlFor="template-offering"
            hint="Leave as department default unless this chapter applies only to one offering."
          >
            <SelectInput
              id="template-offering"
              value={offeringId}
              onChange={(event) => setOfferingId(event.target.value)}
              disabled={!departmentId || createTemplate.isPending}
            >
              <option value="">Department default (all offerings)</option>
              {createOfferings.map((offering) => (
                <option key={offering.id} value={offering.id}>
                  {offeringLabel(offering)}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Position" htmlFor="template-position" hint="Whole number from 1 to 100; unique within the selected scope.">
            <TextInput
              id="template-position"
              type="number"
              min={1}
              max={100}
              value={position}
              onChange={(event) => setPosition(event.target.value)}
              disabled={createTemplate.isPending}
            />
          </Field>
          <div className="md:col-span-2">
            <Field label="Chapter title" htmlFor="template-title">
              <TextInput
                id="template-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={200}
                placeholder="e.g. Chapter 6: Conclusion and Recommendations"
                disabled={createTemplate.isPending}
              />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-4 md:col-span-3">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={isRequired}
                onChange={(event) => setIsRequired(event.target.checked)}
                disabled={createTemplate.isPending}
              />
              Required for final book
            </label>
            <label className="inline-flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(event) => setIsActive(event.target.checked)}
                disabled={createTemplate.isPending}
              />
              Active (copied into new projects)
            </label>
          </div>
        </div>
        <div className="mt-4 space-y-3">
          {createError ? <Alert kind="error">{createError}</Alert> : null}
          {createSuccess ? <Alert kind="success">{createSuccess}</Alert> : null}
          <Button onClick={handleCreate} loading={createTemplate.isPending} disabled={departments.length === 0}>
            Add template
          </Button>
        </div>
      </Card>

      <Card
        title="Configured templates"
        actions={
          <div className="w-64">
            <SelectInput
              aria-label="Filter by department"
              value={listDepartmentId}
              onChange={(event) => setListDepartmentId(event.target.value)}
            >
              <option value="">All departments in scope</option>
              {departments.map((department) => (
                <option key={department.id} value={department.id}>
                  {department.name} ({department.code})
                </option>
              ))}
            </SelectInput>
          </div>
        }
      >
        {templatesQuery.isPending ? (
          <Spinner label="Loading chapter templates…" />
        ) : templatesQuery.isError ? (
          <div className="space-y-3">
            <Alert kind="error">{errorMessage(templatesQuery.error)}</Alert>
            <Button variant="secondary" onClick={() => void templatesQuery.refetch()}>
              Try again
            </Button>
          </div>
        ) : templatesQuery.data.length === 0 ? (
          <EmptyState>No chapter templates are configured for this scope yet.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2">Position</th>
                  <th className="px-3 py-2">Title</th>
                  <th className="px-3 py-2">Scope</th>
                  <th className="px-3 py-2">Required</th>
                  <th className="px-3 py-2">Active</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {templatesQuery.data.map((template) => (
                  <TemplateRow
                    key={template.id}
                    template={template}
                    scopeLabel={scopeLabelFor(template)}
                    token={token}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
