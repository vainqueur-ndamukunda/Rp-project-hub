-- 0013: supervisor_assignments needs updated_at because 0008 attaches set_updated_at()
-- to it; without the column every reassignment UPDATE fails with
-- 'record "new" has no field "updated_at"'.
ALTER TABLE public.supervisor_assignments
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
