-- 0004: Supervisor assignments (with history), projects, configurable project chapters

CREATE TABLE public.supervisor_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trainee_id uuid NOT NULL REFERENCES public.trainees(id),
  supervisor_id uuid NOT NULL REFERENCES public.supervisors(id),
  assigned_by uuid NOT NULL REFERENCES public.profiles(id),
  is_active boolean NOT NULL DEFAULT true,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  close_reason text,
  CONSTRAINT chk_assignment_closed_consistency CHECK (is_active = (closed_at IS NULL))
);
-- One active primary supervisor per trainee. Reassignment closes the old row and inserts a new one.
CREATE UNIQUE INDEX uq_supervisor_assignment_active_trainee
  ON public.supervisor_assignments(trainee_id)
  WHERE is_active = true;
CREATE INDEX idx_supervisor_assignments_supervisor_active ON public.supervisor_assignments(supervisor_id, is_active);
CREATE INDEX idx_supervisor_assignments_assigned_by ON public.supervisor_assignments(assigned_by);

CREATE TABLE public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trainee_id uuid NOT NULL UNIQUE REFERENCES public.trainees(id),
  supervisor_id uuid NOT NULL REFERENCES public.supervisors(id),
  department_id uuid NOT NULL REFERENCES public.departments(id),
  academic_offering_id uuid NOT NULL REFERENCES public.academic_offerings(id),
  qualification_level_id uuid NOT NULL REFERENCES public.qualification_levels(id),
  academic_year_id uuid NOT NULL REFERENCES public.academic_years(id),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  abstract text NOT NULL DEFAULT '',
  keywords text[] NOT NULL DEFAULT '{}',
  overall_status public.project_overall_status NOT NULL DEFAULT 'NOT_STARTED',
  final_supervisor_approved_at timestamptz,
  final_supervisor_approved_by uuid REFERENCES public.profiles(id),
  publication_approved_at timestamptz,
  publication_approved_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_projects_title_trgm ON public.projects USING gin (title gin_trgm_ops);
CREATE INDEX idx_projects_abstract_trgm ON public.projects USING gin (abstract gin_trgm_ops);
CREATE INDEX idx_projects_keywords ON public.projects USING gin (keywords);
CREATE INDEX idx_projects_department_id ON public.projects(department_id);
CREATE INDEX idx_projects_supervisor_id ON public.projects(supervisor_id);
CREATE INDEX idx_projects_overall_status ON public.projects(overall_status);
CREATE INDEX idx_projects_academic_year_id ON public.projects(academic_year_id);
CREATE INDEX idx_projects_qualification_id ON public.projects(qualification_level_id);

CREATE TABLE public.project_chapters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  template_id uuid NOT NULL REFERENCES public.chapter_templates(id),
  position integer NOT NULL CHECK (position > 0),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  is_required boolean NOT NULL DEFAULT true,
  status public.chapter_status NOT NULL DEFAULT 'NOT_STARTED',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, position),
  UNIQUE (project_id, template_id)
);
CREATE INDEX idx_project_chapters_status ON public.project_chapters(project_id, status);
