import { useCallback } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAppUser } from './AppShell';
import { errorMessage } from '../lib/api';
import { useProject } from '../lib/hooks';
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Spinner } from '../components/ui';
import {
  ConversionJobList,
  StatusBadge,
  SubmissionLinks,
  formatBytes,
  formatDateTime,
  statusLabel,
  useTrackedConversionJobs,
} from '../components/submissions';

export function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const user = useAppUser();
  const queryClient = useQueryClient();
  const projectQuery = useProject(projectId);

  const { jobs, dismissJob } = useTrackedConversionJobs(projectQuery.data);
  const handleJobTerminal = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
  }, [queryClient]);

  const backTo = user.role === 'TRAINEE' ? '/app/project' : '/app/projects';
  const backLabel = user.role === 'TRAINEE' ? 'Back to my project' : 'Back to projects';

  if (projectQuery.isPending) {
    return <Spinner label="Loading project…" />;
  }

  if (projectQuery.isError) {
    return (
      <div className="space-y-4">
        <Link to={backTo} className="text-sm font-medium text-indigo-700 hover:underline">
          ← {backLabel}
        </Link>
        <Alert kind="error">{errorMessage(projectQuery.error)}</Alert>
        <Button variant="secondary" onClick={() => void projectQuery.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const project = projectQuery.data;
  const finalBook = project.final_book_submission;
  const titleByChapterId = new Map(project.chapters.map((c) => [c.id, `${c.position}. ${c.title}`]));

  return (
    <div className="space-y-6">
      <div>
        <Link to={backTo} className="text-sm font-medium text-indigo-700 hover:underline">
          ← {backLabel}
        </Link>
      </div>

      <PageHeader
        title={project.title}
        description={`${project.trainee_name} (${project.trainee_registration_number}) · Supervisor: ${project.supervisor_name}`}
        actions={
          project.permissions.is_owner ? (
            <Link
              to="/app/project"
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              Open my project workspace
            </Link>
          ) : undefined
        }
      />

      <Card title="Project overview" actions={<StatusBadge status={project.overall_status} />}>
        <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="text-slate-500">Trainee</dt>
            <dd className="font-medium text-slate-900">
              {project.trainee_name} ({project.trainee_registration_number})
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Supervisor</dt>
            <dd className="font-medium text-slate-900">
              {project.supervisor_name}
              <span className="block text-xs font-normal text-slate-500">{project.supervisor_email}</span>
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Department</dt>
            <dd className="font-medium text-slate-900">
              {project.department_name ?? '—'}
              {project.department_code ? ` (${project.department_code})` : ''}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Academic track</dt>
            <dd className="font-medium text-slate-900">{project.academic_track ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Qualification level</dt>
            <dd className="font-medium text-slate-900">{project.qualification_name ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Academic year</dt>
            <dd className="font-medium text-slate-900">{project.academic_year_label ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Supervisor assignment</dt>
            <dd>
              {project.has_active_assignment ? (
                <Badge tone="green">Active</Badge>
              ) : (
                <Badge tone="red">No active assignment</Badge>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Created</dt>
            <dd className="font-medium text-slate-900">{formatDateTime(project.created_at)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Last updated</dt>
            <dd className="font-medium text-slate-900">{formatDateTime(project.updated_at)}</dd>
          </div>
          {project.final_supervisor_approved_at ? (
            <div>
              <dt className="text-slate-500">Final supervisor approval</dt>
              <dd className="font-medium text-slate-900">{formatDateTime(project.final_supervisor_approved_at)}</dd>
            </div>
          ) : null}
          {project.publication_status ? (
            <div>
              <dt className="text-slate-500">Publication status</dt>
              <dd className="font-medium text-slate-900">{project.publication_status}</dd>
            </div>
          ) : null}
        </dl>
        {project.abstract ? (
          <div className="mt-4">
            <h3 className="text-sm font-medium text-slate-700">Abstract</h3>
            <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{project.abstract}</p>
          </div>
        ) : null}
        {project.keywords.length > 0 ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="text-sm text-slate-500">Keywords:</span>
            {project.keywords.map((keyword) => (
              <Badge key={keyword} tone="slate">
                {keyword}
              </Badge>
            ))}
          </div>
        ) : null}
      </Card>

      <ConversionJobList jobs={jobs} onTerminal={handleJobTerminal} onDismiss={dismissJob} />

      <Card
        title="Chapters"
        description="Current submission per chapter. Signed review and download links expire shortly after they are generated."
      >
        {project.chapters.length === 0 ? (
          <EmptyState>No chapters are attached to this project.</EmptyState>
        ) : (
          <ul className="space-y-4">
            {project.chapters.map((chapter) => (
              <li key={chapter.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {chapter.position}. {chapter.title}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <Badge tone={chapter.is_required ? 'indigo' : 'slate'}>
                        {chapter.is_required ? 'Required' : 'Optional'}
                      </Badge>
                      <StatusBadge status={chapter.status} />
                    </div>
                  </div>
                </div>
                {chapter.submission_id ? (
                  <div className="mt-3 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="text-sm text-slate-800">
                      <span className="font-medium">{chapter.submission_file_name}</span>
                      <span className="text-slate-500">
                        {' '}
                        · {formatBytes(chapter.submission_file_size)} · revision{' '}
                        {chapter.submission_revision_count ?? 1} · submitted{' '}
                        {formatDateTime(chapter.submission_submitted_at)}
                      </span>
                    </p>
                    <p className="text-xs text-slate-600">
                      Conversion:{' '}
                      <StatusBadge status={chapter.submission_conversion_status ?? 'NOT_REQUIRED'} />
                    </p>
                    <SubmissionLinks submissionId={chapter.submission_id} />
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-slate-500">No file has been submitted for this chapter yet.</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        title="Final book"
        description="Only the current final book is kept. Replacing it removes the previous file and submission ID."
      >
        {finalBook ? (
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm text-slate-800">
              <span className="font-medium">{finalBook.file_name}</span>
              <span className="text-slate-500">
                {' '}
                · {formatBytes(finalBook.file_size)} · revision {finalBook.revision_count} · submitted{' '}
                {formatDateTime(finalBook.submitted_at)}
              </span>
            </p>
            <p className="text-xs text-slate-600">
              Conversion: <StatusBadge status={finalBook.conversion_status} />
            </p>
            <SubmissionLinks submissionId={finalBook.id} />
          </div>
        ) : (
          <EmptyState>No final book has been submitted yet.</EmptyState>
        )}
        {project.permissions.is_owner && !project.permissions.can_submit_final_book ? (
          <div className="mt-3">
            <Alert kind="info">
              {project.permissions.final_book_block_reason ?? 'Final book submission is not available yet.'}
            </Alert>
          </div>
        ) : null}
      </Card>

      <Card title="Status history" description="Audit trail of project and chapter status changes (latest 100).">
        {project.status_history.length === 0 ? (
          <EmptyState>No status changes recorded yet.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2">When</th>
                  <th className="px-3 py-2">Entity</th>
                  <th className="px-3 py-2">Change</th>
                  <th className="px-3 py-2">By</th>
                  <th className="px-3 py-2">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {project.status_history.map((entry) => (
                  <tr key={entry.id} className="align-top">
                    <td className="whitespace-nowrap px-3 py-2 text-slate-600">{formatDateTime(entry.created_at)}</td>
                    <td className="px-3 py-2 text-slate-800">
                      {entry.entity_type === 'PROJECT'
                        ? 'Project'
                        : titleByChapterId.get(entry.chapter_id ?? '') ?? 'Chapter'}
                    </td>
                    <td className="px-3 py-2 text-slate-800">
                      {statusLabel(entry.previous_status)} → {statusLabel(entry.new_status)}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{entry.actor_name}</td>
                    <td className="px-3 py-2 text-slate-600">{entry.reason ?? '—'}</td>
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
