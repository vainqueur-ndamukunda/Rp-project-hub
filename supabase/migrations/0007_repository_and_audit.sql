-- 0007: Approved-book repository, configurable publication approvals,
-- status history and audit logs

CREATE TABLE public.repository_publications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL UNIQUE REFERENCES public.projects(id),
  final_submission_id uuid NOT NULL REFERENCES public.project_submissions(id),
  published_by uuid NOT NULL REFERENCES public.profiles(id),
  status public.publication_status NOT NULL DEFAULT 'PENDING',
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_published_timestamp CHECK ((status = 'PUBLISHED') = (published_at IS NOT NULL))
);
CREATE INDEX idx_repository_publications_status ON public.repository_publications(status);

CREATE TABLE public.publication_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publication_id uuid NOT NULL REFERENCES public.repository_publications(id) ON DELETE CASCADE,
  step_order integer NOT NULL CHECK (step_order > 0),
  step_name text NOT NULL CHECK (length(trim(step_name)) > 0),
  approver_id uuid NOT NULL REFERENCES public.profiles(id),
  decision text NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
  comment text,
  decided_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (publication_id, step_order)
);
CREATE INDEX idx_publication_approvals_publication_id ON public.publication_approvals(publication_id);

CREATE TABLE public.project_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id),
  chapter_id uuid REFERENCES public.project_chapters(id),
  entity_type text NOT NULL CHECK (entity_type IN ('PROJECT', 'CHAPTER')),
  previous_status text NOT NULL,
  new_status text NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.profiles(id),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_status_history_project_created ON public.project_status_history(project_id, created_at DESC);
CREATE INDEX idx_status_history_chapter_id ON public.project_status_history(chapter_id);

CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_profile_id uuid REFERENCES public.profiles(id),
  action text NOT NULL CHECK (length(trim(action)) > 0),
  entity_type text NOT NULL,
  entity_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address inet,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_logs_actor_created ON public.audit_logs(actor_profile_id, created_at DESC);
CREATE INDEX idx_audit_logs_entity ON public.audit_logs(entity_type, entity_id);
CREATE INDEX idx_audit_logs_action ON public.audit_logs(action, created_at DESC);
