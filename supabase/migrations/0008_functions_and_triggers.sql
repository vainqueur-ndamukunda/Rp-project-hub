-- 0008: Shared helpers, status calculation, DB-level integrity guards

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'campuses', 'departments', 'programmes', 'technologies', 'qualification_levels',
    'academic_years', 'academic_offerings', 'chapter_templates', 'profiles',
    'department_memberships', 'trainees', 'supervisors', 'supervisor_assignments',
    'projects', 'project_chapters', 'staging_uploads', 'storage_cleanup_queue',
    'repository_publications', 'system_settings'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()', t, t);
  END LOOP;
END $$;

-- RLS helper functions (SECURITY DEFINER to avoid recursive RLS evaluation on profiles)
CREATE OR REPLACE FUNCTION public.current_profile_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.profiles WHERE id = auth.uid() AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION public.is_hod_of_department(p_department_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    JOIN public.department_memberships dm ON dm.profile_id = p.id
    WHERE p.id = auth.uid()
      AND p.is_active = true
      AND p.role = 'HOD'
      AND dm.is_active = true
      AND dm.department_id = p_department_id
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_supervisor_of(p_trainee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.supervisor_assignments sa
    JOIN public.supervisors s ON s.id = sa.supervisor_id AND s.is_active = true
    JOIN public.profiles p ON p.id = s.profile_id AND p.is_active = true
    WHERE sa.is_active = true
      AND sa.trainee_id = p_trainee_id
      AND p.id = auth.uid()
  );
$$;

-- Live-reference guard used by the cleanup worker before deleting any storage object
CREATE OR REPLACE FUNCTION public.is_referenced_submission_path(p_path text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.project_submissions
    WHERE original_path = p_path OR review_pdf_path = p_path
  );
$$;

-- Trainee academic info must match its academic offering
CREATE OR REPLACE FUNCTION public.enforce_trainee_academic_consistency()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  o public.academic_offerings%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.academic_offerings WHERE id = NEW.academic_offering_id;
  IF NOT FOUND OR NOT o.is_active THEN
    RAISE EXCEPTION 'Invalid academic_offering_id' USING ERRCODE = '23514';
  END IF;
  IF o.department_id <> NEW.department_id
     OR o.programme_id IS DISTINCT FROM NEW.programme_id
     OR o.technology_id IS DISTINCT FROM NEW.technology_id
     OR o.qualification_level_id <> NEW.qualification_level_id THEN
    RAISE EXCEPTION 'Trainee academic record does not match academic offering' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_trainees_academic_consistency
  BEFORE INSERT OR UPDATE ON public.trainees
  FOR EACH ROW EXECUTE FUNCTION public.enforce_trainee_academic_consistency();

-- Assignment eligibility: active supervisor, same department, matching scoped programme/technology
CREATE OR REPLACE FUNCTION public.enforce_assignment_eligibility()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  tr public.trainees%ROWTYPE;
  sup public.supervisors%ROWTYPE;
BEGIN
  SELECT * INTO tr FROM public.trainees WHERE id = NEW.trainee_id;
  SELECT * INTO sup FROM public.supervisors WHERE id = NEW.supervisor_id;
  IF NOT FOUND OR tr.id IS NULL THEN
    RAISE EXCEPTION 'Unknown trainee or supervisor' USING ERRCODE = '23503';
  END IF;
  IF NOT sup.is_active THEN
    RAISE EXCEPTION 'Supervisor is inactive' USING ERRCODE = '23514';
  END IF;
  IF sup.department_id <> tr.department_id THEN
    RAISE EXCEPTION 'Supervisor department does not match trainee department' USING ERRCODE = '23514';
  END IF;
  IF sup.programme_id IS NOT NULL AND sup.programme_id <> tr.programme_id THEN
    RAISE EXCEPTION 'Supervisor programme scope does not match trainee programme' USING ERRCODE = '23514';
  END IF;
  IF sup.technology_id IS NOT NULL AND sup.technology_id <> tr.technology_id THEN
    RAISE EXCEPTION 'Supervisor technology scope does not match trainee technology' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_supervisor_assignments_eligibility
  BEFORE INSERT OR UPDATE ON public.supervisor_assignments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_assignment_eligibility();

-- Project must match an active assignment and academic offering
CREATE OR REPLACE FUNCTION public.enforce_project_consistency()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  o public.academic_offerings%ROWTYPE;
  active_sup uuid;
BEGIN
  SELECT * INTO o FROM public.academic_offerings WHERE id = NEW.academic_offering_id;
  IF NOT FOUND OR o.department_id <> NEW.department_id OR o.qualification_level_id <> NEW.qualification_level_id THEN
    RAISE EXCEPTION 'Project academic record does not match academic offering' USING ERRCODE = '23514';
  END IF;
  SELECT sa.supervisor_id INTO active_sup
  FROM public.supervisor_assignments sa
  WHERE sa.trainee_id = NEW.trainee_id AND sa.is_active = true;
  IF active_sup IS NULL OR active_sup <> NEW.supervisor_id THEN
    RAISE EXCEPTION 'Project supervisor must match the active assignment' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_projects_consistency
  BEFORE INSERT OR UPDATE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.enforce_project_consistency();

-- Submission ownership: submitted_by must equal project trainee
CREATE OR REPLACE FUNCTION public.enforce_submission_owner()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  owner uuid;
BEGIN
  SELECT trainee_id INTO owner FROM public.projects WHERE id = NEW.project_id;
  IF owner IS NULL OR owner <> NEW.submitted_by THEN
    RAISE EXCEPTION 'Submission must be created by the project trainee' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_project_submissions_owner
  BEFORE INSERT OR UPDATE ON public.project_submissions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_submission_owner();

-- Chapter status machine enforced in the database
CREATE OR REPLACE FUNCTION public.enforce_chapter_status_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'NOT_STARTED' AND NEW.status = 'PENDING' THEN RETURN NEW; END IF;
  IF OLD.status = 'PENDING' AND NEW.status = 'IN_REVIEW' THEN RETURN NEW; END IF;
  IF OLD.status = 'IN_REVIEW' AND NEW.status IN ('IN_PROGRESS', 'DONE') THEN RETURN NEW; END IF;
  IF OLD.status = 'IN_PROGRESS' AND NEW.status = 'PENDING' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Invalid chapter status transition: % -> %', OLD.status, NEW.status USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER trg_project_chapters_status_transition
  BEFORE UPDATE OF status ON public.project_chapters
  FOR EACH ROW EXECUTE FUNCTION public.enforce_chapter_status_transition();

-- Overall project status derived from chapter statuses and final approval data
CREATE OR REPLACE FUNCTION public.compute_project_overall_status(p_project_id uuid)
RETURNS public.project_overall_status
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_pending_chapters integer;
  v_has_final_book boolean;
  v_final_approved boolean;
  v_pub_approved boolean;
  v_pub_status public.publication_status;
BEGIN
  SELECT count(*) INTO v_pending_chapters
  FROM public.project_chapters
  WHERE project_id = p_project_id AND is_required = true AND status <> 'DONE';

  SELECT EXISTS (
    SELECT 1 FROM public.project_submissions WHERE project_id = p_project_id AND kind = 'FINAL_BOOK'
  ) INTO v_has_final_book;

  SELECT (final_supervisor_approved_at IS NOT NULL), (publication_approved_at IS NOT NULL)
  INTO v_final_approved, v_pub_approved
  FROM public.projects WHERE id = p_project_id;

  SELECT status INTO v_pub_status FROM public.repository_publications WHERE project_id = p_project_id;

  IF v_pub_status = 'PUBLISHED' THEN
    RETURN 'PUBLISHED';
  END IF;
  IF v_pending_chapters = 0 AND v_has_final_book AND v_final_approved AND v_pub_approved THEN
    RETURN 'APPROVED';
  END IF;
  IF v_has_final_book OR v_final_approved OR v_pub_approved THEN
    RETURN 'PENDING_APPROVAL';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.project_chapters
    WHERE project_id = p_project_id AND status IN ('PENDING', 'IN_REVIEW', 'IN_PROGRESS')
  ) THEN
    RETURN 'IN_PROGRESS';
  END IF;
  RETURN 'NOT_STARTED';
END;
$$;
