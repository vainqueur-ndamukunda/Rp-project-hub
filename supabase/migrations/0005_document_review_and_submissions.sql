-- 0005: Single-current-document submission engine, review comments, annotations,
-- and storage cleanup queue. No version history table exists.

CREATE TABLE public.staging_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id),
  chapter_id uuid REFERENCES public.project_chapters(id),
  kind public.submission_kind NOT NULL,
  uploaded_by uuid NOT NULL REFERENCES public.profiles(id),
  staging_path text NOT NULL UNIQUE CHECK (length(staging_path) > 0),
  file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size bigint NOT NULL CHECK (file_size > 0),
  status public.staging_status NOT NULL DEFAULT 'PENDING',
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_staging_kind_chapter CHECK ((kind = 'CHAPTER' AND chapter_id IS NOT NULL) OR (kind = 'FINAL_BOOK' AND chapter_id IS NULL))
);
CREATE INDEX idx_staging_uploads_project_id ON public.staging_uploads(project_id);
CREATE INDEX idx_staging_uploads_expires_at ON public.staging_uploads(status, expires_at);

-- One row per chapter (or one FINAL_BOOK per project). ID is regenerated on every replacement.
CREATE TABLE public.project_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id),
  chapter_id uuid REFERENCES public.project_chapters(id),
  kind public.submission_kind NOT NULL,
  submitted_by uuid NOT NULL REFERENCES public.profiles(id),
  original_path text NOT NULL CHECK (length(original_path) > 0),
  review_pdf_path text NOT NULL CHECK (length(review_pdf_path) > 0),
  file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size bigint NOT NULL CHECK (file_size > 0),
  checksum_sha256 text NOT NULL CHECK (length(checksum_sha256) = 64),
  conversion_status public.conversion_status NOT NULL,
  revision_count integer NOT NULL DEFAULT 1 CHECK (revision_count > 0),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_submission_kind_chapter CHECK ((kind = 'CHAPTER' AND chapter_id IS NOT NULL) OR (kind = 'FINAL_BOOK' AND chapter_id IS NULL))
);
CREATE UNIQUE INDEX uq_submission_one_per_chapter
  ON public.project_submissions(chapter_id)
  WHERE chapter_id IS NOT NULL;
CREATE UNIQUE INDEX uq_submission_one_final_book_per_project
  ON public.project_submissions(project_id)
  WHERE kind = 'FINAL_BOOK';
CREATE INDEX idx_project_submissions_project_id ON public.project_submissions(project_id);
CREATE INDEX idx_project_submissions_submitted_by ON public.project_submissions(submitted_by);
CREATE INDEX idx_project_submissions_original_path ON public.project_submissions(original_path);
CREATE INDEX idx_project_submissions_review_pdf_path ON public.project_submissions(review_pdf_path);

CREATE TABLE public.review_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES public.project_submissions(id) ON DELETE CASCADE,
  supervisor_id uuid NOT NULL REFERENCES public.profiles(id),
  comment_text text NOT NULL CHECK (length(trim(comment_text)) > 0),
  correction_requested boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_review_comments_submission_id ON public.review_comments(submission_id);

CREATE TABLE public.annotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES public.project_submissions(id) ON DELETE CASCADE,
  supervisor_id uuid NOT NULL REFERENCES public.profiles(id),
  page_number integer NOT NULL CHECK (page_number > 0),
  selected_text text,
  coordinates jsonb NOT NULL,
  comment_text text NOT NULL CHECK (length(trim(comment_text)) > 0),
  resolution_status public.annotation_resolution NOT NULL DEFAULT 'OPEN',
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX idx_annotations_submission_page ON public.annotations(submission_id, page_number);
CREATE INDEX idx_annotations_supervisor_id ON public.annotations(supervisor_id);

-- Deletion intent commits atomically with the swap. Deletion itself only happens via the Storage API.
CREATE TABLE public.storage_cleanup_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket text NOT NULL CHECK (length(bucket) > 0),
  path text NOT NULL CHECK (length(path) > 0),
  reason public.cleanup_reason NOT NULL,
  status public.cleanup_status NOT NULL DEFAULT 'PENDING',
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 10 CHECK (max_attempts > 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_cleanup_queue_active_path
  ON public.storage_cleanup_queue(bucket, path)
  WHERE status IN ('PENDING', 'PROCESSING');
CREATE INDEX idx_cleanup_queue_claim ON public.storage_cleanup_queue(status, next_attempt_at);
CREATE INDEX idx_cleanup_queue_reclaim ON public.storage_cleanup_queue(status, locked_until);
