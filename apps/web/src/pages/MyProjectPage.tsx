import { useCallback, useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider';
import { apiRequest, errorMessage } from '../lib/api';
import { useProject, useProjects } from '../lib/hooks';
import type {
  FinalizeSubmissionResponse,
  InitiateUploadResponse,
  ProjectChapter,
  ProjectDetail,
} from '../lib/types';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  PageHeader,
  Spinner,
  TextArea,
  TextInput,
} from '../components/ui';
import {
  ConversionJobList,
  StatusBadge,
  SubmissionLinks,
  SubmissionUpload,
  formatBytes,
  formatDateTime,
  statusLabel,
  useTrackedConversionJobs,
} from '../components/submissions';

interface UploadInitPayload {
  fileName: string;
  fileSize: number;
  mimeType: string;
}

function parseKeywords(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function CreateProjectCard({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [abstract, setAbstract] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const createProject = useMutation({
    mutationFn: (payload: { title: string; abstract: string; keywords: string[] }) =>
      apiRequest<ProjectDetail>('/projects', { method: 'POST', body: payload, token }),
    onSuccess: async () => {
      setFormError(null);
      await queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err) => setFormError(errorMessage(err)),
  });

  function handleSubmit() {
    setFormError(null);
    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 3 || trimmedTitle.length > 300) {
      setFormError('The project title must be between 3 and 300 characters.');
      return;
    }
    if (abstract.trim().length > 5000) {
      setFormError('The abstract must be at most 5000 characters.');
      return;
    }
    const keywords = parseKeywords(keywordsText);
    if (keywords.length > 10) {
      setFormError('Enter at most 10 keywords, separated by commas.');
      return;
    }
    if (keywords.some((word) => word.length > 60)) {
      setFormError('Each keyword must be at most 60 characters.');
      return;
    }
    createProject.mutate({ title: trimmedTitle, abstract: abstract.trim(), keywords });
  }

  return (
    <Card
      title="Create your final-year project"
      description="Your department, academic offering, qualification level, academic year and supervisor are copied automatically from your trainee record and active supervisor assignment. Chapters are initialized from the active chapter templates configured by your department."
    >
      <div className="space-y-4">
        <Field label="Project title" htmlFor="project-title" hint="Between 3 and 300 characters.">
          <TextInput
            id="project-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Design and implementation of a solar-powered irrigation controller"
            maxLength={300}
            disabled={createProject.isPending}
          />
        </Field>
        <Field label="Abstract" htmlFor="project-abstract" hint="Optional, up to 5000 characters.">
          <TextArea
            id="project-abstract"
            rows={5}
            value={abstract}
            onChange={(event) => setAbstract(event.target.value)}
            maxLength={5000}
            disabled={createProject.isPending}
            className="font-sans text-sm"
          />
        </Field>
        <Field label="Keywords" htmlFor="project-keywords" hint="Optional, comma-separated (at most 10, each up to 60 characters).">
          <TextInput
            id="project-keywords"
            value={keywordsText}
            onChange={(event) => setKeywordsText(event.target.value)}
            placeholder="solar, irrigation, embedded systems"
            disabled={createProject.isPending}
          />
        </Field>
        {formError ? <Alert kind="error">{formError}</Alert> : null}
        <Button onClick={handleSubmit} loading={createProject.isPending}>
          Create project
        </Button>
      </div>
    </Card>
  );
}

function ProjectMetadataCard({
  project,
  token,
  onSaved,
}: {
  project: ProjectDetail;
  token: string;
  onSaved: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(project.title);
  const [abstract, setAbstract] = useState(project.abstract ?? '');
  const [keywordsText, setKeywordsText] = useState((project.keywords ?? []).join(', '));
  const [formError, setFormError] = useState<string | null>(null);

  const serverKeywordsText = (project.keywords ?? []).join(', ');

  useEffect(() => {
    setTitle(project.title);
    setAbstract(project.abstract ?? '');
    setKeywordsText(serverKeywordsText);
    setFormError(null);
  }, [project.id, project.title, project.abstract, serverKeywordsText]);

  const editable = project.permissions.can_edit_metadata;

  const updateProject = useMutation({
    mutationFn: (payload: { title: string; abstract: string; keywords: string[] }) =>
      apiRequest<ProjectDetail>(`/projects/${project.id}`, { method: 'PATCH', body: payload, token }),
    onSuccess: async () => {
      setFormError(null);
      onSaved('Project details saved.');
      await queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err) => setFormError(errorMessage(err)),
  });

  function handleSave() {
    setFormError(null);
    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 3 || trimmedTitle.length > 300) {
      setFormError('The project title must be between 3 and 300 characters.');
      return;
    }
    if (abstract.trim().length > 5000) {
      setFormError('The abstract must be at most 5000 characters.');
      return;
    }
    const keywords = parseKeywords(keywordsText);
    if (keywords.length > 10) {
      setFormError('Enter at most 10 keywords, separated by commas.');
      return;
    }
    if (keywords.some((word) => word.length > 60)) {
      setFormError('Each keyword must be at most 60 characters.');
      return;
    }
    updateProject.mutate({ title: trimmedTitle, abstract: abstract.trim(), keywords });
  }

  return (
    <Card
      title="Project details"
      description={
        editable
          ? 'Update your title, abstract and keywords. Academic fields and supervisor are managed by the institution.'
          : 'Project details are locked after final approval or publication.'
      }
    >
      <div className="space-y-4">
        <Field label="Project title" htmlFor="edit-project-title">
          <TextInput
            id="edit-project-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={300}
            disabled={!editable || updateProject.isPending}
          />
        </Field>
        <Field label="Abstract" htmlFor="edit-project-abstract">
          <TextArea
            id="edit-project-abstract"
            rows={5}
            value={abstract}
            onChange={(event) => setAbstract(event.target.value)}
            maxLength={5000}
            disabled={!editable || updateProject.isPending}
            className="font-sans text-sm"
          />
        </Field>
        <Field label="Keywords" htmlFor="edit-project-keywords" hint="Comma-separated, at most 10.">
          <TextInput
            id="edit-project-keywords"
            value={keywordsText}
            onChange={(event) => setKeywordsText(event.target.value)}
            disabled={!editable || updateProject.isPending}
          />
        </Field>
        {formError ? <Alert kind="error">{formError}</Alert> : null}
        {editable ? (
          <Button onClick={handleSave} loading={updateProject.isPending}>
            Save project details
          </Button>
        ) : (
          <p className="text-xs text-slate-500">
            Final supervisor approval: {formatDateTime(project.final_supervisor_approved_at)}
            {project.publication_status ? ` · Publication status: ${project.publication_status}` : ''}
          </p>
        )}
      </div>
    </Card>
  );
}

function ChapterItem({
  chapter,
  project,
  token,
  onFinalized,
}: {
  chapter: ProjectChapter;
  project: ProjectDetail;
  token: string;
  onFinalized: (result: FinalizeSubmissionResponse, fileName: string, chapter: ProjectChapter) => void;
}) {
  const policy = project.submission_policy;
  const initiate = (payload: UploadInitPayload) =>
    apiRequest<InitiateUploadResponse>(`/chapters/${chapter.id}/submissions/initiate`, {
      method: 'POST',
      body: payload,
      token,
    });
  const finalize = (uploadId: string) =>
    apiRequest<FinalizeSubmissionResponse>(`/chapters/${chapter.id}/submissions`, {
      method: 'POST',
      body: { uploadId },
      token,
    });

  return (
    <li className="rounded-xl border border-slate-200 p-4">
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
        <div className="mt-3 space-y-2 rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-sm text-slate-800">
            <span className="font-medium">{chapter.submission_file_name}</span>
            <span className="text-slate-500">
              {' '}
              · {formatBytes(chapter.submission_file_size)} · revision {chapter.submission_revision_count ?? 1} ·
              submitted {formatDateTime(chapter.submission_submitted_at)}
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

      <div className="mt-3">
        {chapter.can_submit ? (
          <div className="space-y-2">
            {chapter.submission_id && chapter.status === 'PENDING' && policy.allow_replace_while_pending ? (
              <Alert kind="warning">
                Replacing removes the current submission (and any review comments on it). There is no version
                history; the replacement gets a new submission ID.
              </Alert>
            ) : null}
            <SubmissionUpload
              actionLabel={chapter.submission_id ? 'Replace chapter file' : 'Upload chapter file'}
              policy={policy}
              onInitiate={initiate}
              onFinalize={finalize}
              onFinalized={(result, fileName) => onFinalized(result, fileName, chapter)}
            />
          </div>
        ) : chapter.submit_block_reason ? (
          <p className="text-xs text-slate-500">{chapter.submit_block_reason}</p>
        ) : null}
      </div>
    </li>
  );
}

function ProjectWorkspace({ project, token }: { project: ProjectDetail; token: string }) {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const { jobs, trackJob, dismissJob } = useTrackedConversionJobs(project);

  const invalidateProjects = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['projects'] });
  }, [queryClient]);

  const handleJobTerminal = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
  }, [queryClient]);

  function handleChapterFinalized(result: FinalizeSubmissionResponse, fileName: string, chapter: ProjectChapter) {
    const target = `${chapter.position}. ${chapter.title}`;
    if (result.queued) {
      trackJob(result.job, target);
      setNotice(
        `“${fileName}” was uploaded for ${target} and queued for Word-to-PDF conversion. The chapter stays ${statusLabel(chapter.status)} until conversion finishes.`,
      );
    } else {
      setNotice(
        result.previous_submission_id
          ? `“${fileName}” replaced the previous submission for ${target}. The chapter is pending supervisor review.`
          : `“${fileName}” was submitted for ${target}. The chapter is now pending supervisor review.`,
      );
    }
    void invalidateProjects();
  }

  const initiateFinalBook = (payload: UploadInitPayload) =>
    apiRequest<InitiateUploadResponse>(`/projects/${project.id}/final-book/submissions/initiate`, {
      method: 'POST',
      body: payload,
      token,
    });
  const finalizeFinalBook = (uploadId: string) =>
    apiRequest<FinalizeSubmissionResponse>(`/projects/${project.id}/final-book/submissions`, {
      method: 'POST',
      body: { uploadId },
      token,
    });

  function handleFinalBookFinalized(result: FinalizeSubmissionResponse, fileName: string) {
    if (result.queued) {
      trackJob(result.job, 'Final book');
      setNotice(
        `“${fileName}” was uploaded and queued for Word-to-PDF conversion. The final book becomes current once conversion finishes.`,
      );
    } else {
      setNotice(
        `“${fileName}” was submitted as the final book. The project is now pending approval.`,
      );
    }
    void invalidateProjects();
  }

  const policy = project.submission_policy;
  const finalBook = project.final_book_submission;
  const titleByChapterId = new Map(project.chapters.map((c) => [c.id, `${c.position}. ${c.title}`]));

  return (
    <div className="space-y-6">
      <PageHeader
        title="My final-year project"
        description="Create and manage your project, upload chapter files and submit the final book. Replaced files are removed; only the current document is kept."
      />

      {notice ? <Alert kind="success">{notice}</Alert> : null}

      <Card
        title={project.title}
        actions={<StatusBadge status={project.overall_status} />}
        description={`Overall status: ${statusLabel(project.overall_status)}`}
      >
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
        {!project.has_active_assignment ? (
          <div className="mt-4">
            <Alert kind="warning">
              You do not currently have an active supervisor assignment. Submissions are blocked until the institution
              assigns a supervisor.
            </Alert>
          </div>
        ) : null}
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
          <p className="font-medium text-slate-700">Current submission policy</p>
          <p className="mt-1">
            Allowed formats: {policy.allowed_extensions.map((ext) => ext.toUpperCase()).join(', ')} · Maximum size:{' '}
            {formatBytes(policy.max_file_size_bytes)} · Replace while pending:{' '}
            {policy.allow_replace_while_pending ? 'allowed' : 'blocked'} · Word conversion:{' '}
            {policy.conversion_mode === 'queued' ? 'queued (background worker)' : 'synchronous on upload'}
          </p>
          <p className="mt-1">
            Each upload is checked against the policy in force at the time of upload; limits can be changed by the
            institution administrator.
          </p>
        </div>
      </Card>

      <ConversionJobList jobs={jobs} onTerminal={handleJobTerminal} onDismiss={dismissJob} />

      <ProjectMetadataCard
        project={project}
        token={token}
        onSaved={(message) => setNotice(message)}
      />

      <Card
        title="Chapters"
        description="Upload one file per chapter. Submitting a chapter moves it to PENDING for supervisor review. Replaced submissions lose the previous file and any comments on it."
      >
        {project.chapters.length === 0 ? (
          <EmptyState>No chapters are attached to this project.</EmptyState>
        ) : (
          <ul className="space-y-4">
            {project.chapters.map((chapter) => (
              <ChapterItem
                key={chapter.id}
                chapter={chapter}
                project={project}
                token={token}
                onFinalized={handleChapterFinalized}
              />
            ))}
          </ul>
        )}
      </Card>

      <Card
        title="Final book"
        description="The compiled final book can be submitted once every required chapter is DONE. Submitting it moves the project to PENDING_APPROVAL."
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

        <div className="mt-4">
          {project.permissions.can_submit_final_book ? (
            <div className="space-y-2">
              {finalBook ? (
                <Alert kind="warning">
                  Replacing the final book removes the current file and its submission ID. If the final book was
                  already approved or the project entered publication, replacement is blocked.
                </Alert>
              ) : null}
              <SubmissionUpload
                actionLabel={finalBook ? 'Replace final book' : 'Upload final book'}
                policy={policy}
                onInitiate={initiateFinalBook}
                onFinalize={finalizeFinalBook}
                onFinalized={handleFinalBookFinalized}
              />
            </div>
          ) : project.permissions.final_book_block_reason ? (
            <Alert kind="info">{project.permissions.final_book_block_reason}</Alert>
          ) : null}
        </div>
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

export function MyProjectPage() {
  const { session } = useAuth();
  const token = session?.access_token ?? '';
  const projectsQuery = useProjects({ page: 1, limit: 1 });
  const projectId = projectsQuery.data?.data[0]?.id ?? null;
  const projectQuery = useProject(projectId, Boolean(projectId));

  if (projectsQuery.isPending) {
    return <Spinner label="Loading your project…" />;
  }

  if (projectsQuery.isError) {
    return (
      <div className="space-y-4">
        <PageHeader title="My final-year project" />
        <Alert kind="error">{errorMessage(projectsQuery.error)}</Alert>
        <Button variant="secondary" onClick={() => void projectsQuery.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  if (!projectId) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="My final-year project"
          description="You have not created your final-year project yet. Create it to receive your department's configured chapters."
        />
        <CreateProjectCard token={token} />
      </div>
    );
  }

  if (projectQuery.isPending) {
    return <Spinner label="Loading your project…" />;
  }

  if (projectQuery.isError) {
    return (
      <div className="space-y-4">
        <PageHeader title="My final-year project" />
        <Alert kind="error">{errorMessage(projectQuery.error)}</Alert>
        <Button variant="secondary" onClick={() => void projectQuery.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  return <ProjectWorkspace project={projectQuery.data} token={token} />;
}
