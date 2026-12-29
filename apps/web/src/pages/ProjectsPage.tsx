import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAppUser } from './AppShell';
import { errorMessage } from '../lib/api';
import { useProjects, useReferenceData } from '../lib/hooks';
import { Alert, Badge, Button, Card, EmptyState, Field, PageHeader, SelectInput, Spinner, TextInput } from '../components/ui';
import { StatusBadge, formatDateTime } from '../components/submissions';

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'NOT_STARTED', label: 'Not started' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'PENDING_APPROVAL', label: 'Pending approval' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'PUBLISHED', label: 'Published' },
];

const PAGE_SIZE = 20;

export function ProjectsPage() {
  const user = useAppUser();
  const reference = useReferenceData(true);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [page, setPage] = useState(1);

  const projectsQuery = useProjects({
    page,
    limit: PAGE_SIZE,
    search: search || undefined,
    status: status || undefined,
    departmentId: departmentId || undefined,
  });

  const allDepartments = reference.data?.departments ?? [];
  const departmentOptions =
    user.role === 'ADMIN' ? allDepartments : allDepartments.filter((d) => user.departmentIds.includes(d.id));

  const data = projectsQuery.data;
  const total = data?.meta.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasFilters = Boolean(search || status || departmentId);

  function resetFilters() {
    setSearchInput('');
    setSearch('');
    setStatus('');
    setDepartmentId('');
    setPage(1);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        description={
          user.role === 'ADMIN'
            ? 'All final-year projects across the institution.'
            : user.role === 'HOD'
              ? 'Final-year projects in your department.'
              : 'Projects of trainees currently assigned to you as supervisor.'
        }
      />

      <Card title="Filters">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(searchInput.trim());
            setPage(1);
          }}
        >
          <div className="min-w-56 flex-1">
            <Field label="Search" htmlFor="projects-search" hint="Title, abstract, trainee name or registration number.">
              <TextInput
                id="projects-search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search projects…"
                maxLength={100}
              />
            </Field>
          </div>
          <div className="w-48">
            <Field label="Status" htmlFor="projects-status">
              <SelectInput
                id="projects-status"
                value={status}
                onChange={(event) => {
                  setStatus(event.target.value);
                  setPage(1);
                }}
              >
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SelectInput>
            </Field>
          </div>
          <div className="w-64">
            <Field label="Department" htmlFor="projects-department">
              <SelectInput
                id="projects-department"
                value={departmentId}
                onChange={(event) => {
                  setDepartmentId(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">All departments in scope</option>
                {departmentOptions.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name} ({department.code})
                  </option>
                ))}
              </SelectInput>
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit">Search</Button>
            {hasFilters ? (
              <Button type="button" variant="secondary" onClick={resetFilters}>
                Clear filters
              </Button>
            ) : null}
          </div>
        </form>
      </Card>

      <Card
        title="Project list"
        description={data ? `${total} project(s) in scope.` : undefined}
      >
        {projectsQuery.isPending ? (
          <Spinner label="Loading projects…" />
        ) : projectsQuery.isError ? (
          <div className="space-y-3">
            <Alert kind="error">{errorMessage(projectsQuery.error)}</Alert>
            <Button variant="secondary" onClick={() => void projectsQuery.refetch()}>
              Try again
            </Button>
          </div>
        ) : !data || data.data.length === 0 ? (
          <EmptyState>
            {hasFilters
              ? 'No projects match the selected filters.'
              : 'No projects exist in your scope yet. Trainees create their own project after activating their account.'}
          </EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2">Project</th>
                    <th className="px-3 py-2">Trainee</th>
                    <th className="px-3 py-2">Supervisor</th>
                    <th className="px-3 py-2">Department</th>
                    <th className="px-3 py-2">Chapters</th>
                    <th className="px-3 py-2">Final book</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.data.map((project) => (
                    <tr key={project.id} className="align-top">
                      <td className="px-3 py-3">
                        <Link
                          to={`/app/projects/${project.id}`}
                          className="font-medium text-indigo-700 hover:underline"
                        >
                          {project.title}
                        </Link>
                        <p className="text-xs text-slate-500">{project.academic_track ?? '—'}</p>
                      </td>
                      <td className="px-3 py-3 text-slate-800">
                        {project.trainee_name}
                        <p className="text-xs text-slate-500">{project.registration_number}</p>
                      </td>
                      <td className="px-3 py-3 text-slate-700">{project.supervisor_name}</td>
                      <td className="px-3 py-3 text-slate-700">
                        {project.department_code}
                        <p className="text-xs text-slate-500">{project.academic_year_label}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-slate-700">
                        {project.chapters_done}/{project.chapter_count} done
                      </td>
                      <td className="px-3 py-3">
                        {project.has_final_book ? <Badge tone="green">Submitted</Badge> : <Badge tone="slate">None</Badge>}
                      </td>
                      <td className="px-3 py-3">
                        <StatusBadge status={project.overall_status} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600">
                        {formatDateTime(project.updated_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
              <span>
                Page {data.meta.page} of {totalPages} · {total} project(s)
              </span>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  disabled={page <= 1 || projectsQuery.isFetching}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  disabled={page >= totalPages || projectsQuery.isFetching}
                  onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
