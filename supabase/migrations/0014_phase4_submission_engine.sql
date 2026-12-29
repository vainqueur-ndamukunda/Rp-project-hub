-- 0014: Phase 4 submission engine support
-- 1) Durable queued Word-to-PDF conversion jobs (backend-only; no client policies).
-- 2) Corrected overall project status when all required chapters are DONE but no final book exists.
-- 3) Raise storage bucket ceiling so the configurable application upload limit (up to 100 MB) is enforceable.

DO $$ BEGIN
  CREATE TYPE public.conversion_job_status AS ENUM ('PENDING', 'PROCESSING', 'READY', 'FAILED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE public.submission_conversion_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  chapter_id uuid REFERENCES public.project_chapters(id) ON DELETE CASCADE,
  kind public.submission_kind NOT NULL,
  submission_id uuid NOT NULL UNIQUE,
  submitted_by uuid NOT NULL REFERENCES public.profiles(id),
  original_path text NOT NULL CHECK (length(original_path) > 0),
  review_pdf_path text NOT NULL CHECK (length(review_pdf_path) > 0),
  file_name text NOT NULL CHECK (length(trim(file_name)) > 0),
  mime_type text NOT NULL CHECK (length(trim(mime_type)) > 0),
  file_size bigint NOT NULL CHECK (file_size > 0),
  checksum_sha256 text NOT NULL CHECK (length(checksum_sha256) = 64),
  status public.conversion_job_status NOT NULL DEFAULT 'PENDING',
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  locked_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_conversion_job_kind_chapter CHECK (
    (kind = 'CHAPTER' AND chapter_id IS NOT NULL) OR (kind = 'FINAL_BOOK' AND chapter_id IS NULL)
  )
);
-- At most one in-flight conversion per chapter or final book.
CREATE UNIQUE INDEX uq_conversion_job_inflight
  ON public.submission_conversion_jobs (project_id, COALESCE(chapter_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE status IN ('PENDING', 'PROCESSING');
CREATE INDEX idx_conversion_jobs_claim ON public.submission_conversion_jobs(status, created_at);
CREATE INDEX idx_conversion_jobs_project ON public.submission_conversion_jobs(project_id);
CREATE INDEX idx_conversion_jobs_chapter ON public.submission_conversion_jobs(chapter_id);

CREATE TRIGGER trg_submission_conversion_jobs_updated_at
  BEFORE UPDATE ON public.submission_conversion_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Backend-only table: RLS enabled, no policies for anon/authenticated.
ALTER TABLE public.submission_conversion_jobs ENABLE ROW LEVEL SECURITY;

-- Fix submission ownership trigger from 0008: submitted_by is a profile id, while
-- projects.trainee_id references trainees.id, so compare against the trainee's claimed profile.
CREATE OR REPLACE FUNCTION public.enforce_submission_owner()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  owner_profile uuid;
BEGIN
  SELECT t.claimed_profile_id INTO owner_profile
  FROM public.projects p
  JOIN public.trainees t ON t.id = p.trainee_id
  WHERE p.id = NEW.project_id;
  IF owner_profile IS NULL OR owner_profile <> NEW.submitted_by THEN
    RAISE EXCEPTION 'Submission must be created by the project trainee' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

-- Fix overall status: chapters completed but final book not yet submitted is IN_PROGRESS, not NOT_STARTED.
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
  v_has_chapter_work boolean;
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

  SELECT EXISTS (
    SELECT 1 FROM public.project_chapters
    WHERE project_id = p_project_id AND status <> 'NOT_STARTED'
  ) OR EXISTS (
    SELECT 1 FROM public.project_chapters
    WHERE project_id = p_project_id AND is_required = true
  ) AND v_pending_chapters = 0
  INTO v_has_chapter_work;

  IF v_has_chapter_work THEN
    RETURN 'IN_PROGRESS';
  END IF;
  RETURN 'NOT_STARTED';
END;
$$;

-- Application finalize enforces upload.max_file_size_bytes (validated 1..100 MB).
UPDATE storage.buckets SET file_size_limit = 104857600 WHERE id = 'submissions';
