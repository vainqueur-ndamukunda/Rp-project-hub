-- 0009: Row Level Security on all user-facing tables.
-- Direct client writes are denied everywhere. All mutations go through the NestJS backend.
-- Tables with no permissive policies are default-deny for anon and authenticated.

-- Institutional reference data: read-only for authenticated users
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'campuses', 'departments', 'programmes', 'technologies', 'qualification_levels',
    'academic_years', 'academic_offerings', 'chapter_templates'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS read_authenticated ON public.%I', t);
    EXECUTE format('CREATE POLICY read_authenticated ON public.%I FOR SELECT TO authenticated USING (true)', t);
  END LOOP;
END $$;

-- Profiles: self or administrator
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS profiles_select_self_or_admin ON public.profiles;
CREATE POLICY profiles_select_self_or_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.current_user_role() = 'ADMIN');

-- Department memberships: self or administrator
ALTER TABLE public.department_memberships ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS dept_memberships_select ON public.department_memberships;
CREATE POLICY dept_memberships_select ON public.department_memberships
  FOR SELECT TO authenticated
  USING (profile_id = auth.uid() OR public.current_user_role() = 'ADMIN');

-- Trainees: ADMIN, HOD of department, active supervisor, or the claimed trainee
ALTER TABLE public.trainees ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS trainees_select_scoped ON public.trainees;
CREATE POLICY trainees_select_scoped ON public.trainees
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() = 'ADMIN'
    OR public.is_hod_of_department(department_id)
    OR public.is_active_supervisor_of(id)
    OR claimed_profile_id = auth.uid()
  );

-- Supervisors: ADMIN, HOD of supervisor's department, the supervisor, or their assigned trainee
ALTER TABLE public.supervisors ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS supervisors_select_scoped ON public.supervisors;
CREATE POLICY supervisors_select_scoped ON public.supervisors
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() = 'ADMIN'
    OR public.is_hod_of_department(department_id)
    OR profile_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.supervisor_assignments sa
      JOIN public.trainees tr ON tr.id = sa.trainee_id
      WHERE sa.supervisor_id = supervisors.id
        AND sa.is_active = true
        AND tr.claimed_profile_id = auth.uid()
    )
  );

-- Assignments: ADMIN, HOD of trainee's department, involved supervisor, or the trainee
ALTER TABLE public.supervisor_assignments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS assignments_select_scoped ON public.supervisor_assignments;
CREATE POLICY assignments_select_scoped ON public.supervisor_assignments
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() = 'ADMIN'
    OR EXISTS (
      SELECT 1 FROM public.trainees tr
      WHERE tr.id = supervisor_assignments.trainee_id
        AND (public.is_hod_of_department(tr.department_id) OR tr.claimed_profile_id = auth.uid())
    )
    OR EXISTS (
      SELECT 1 FROM public.supervisors s
      WHERE s.id = supervisor_assignments.supervisor_id AND s.profile_id = auth.uid()
    )
  );

-- Projects: ADMIN, HOD of department, active supervisor, or trainee owner
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS projects_select_scoped ON public.projects;
CREATE POLICY projects_select_scoped ON public.projects
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() = 'ADMIN'
    OR public.is_hod_of_department(department_id)
    OR public.is_active_supervisor_of(trainee_id)
    OR EXISTS (
      SELECT 1 FROM public.trainees tr
      WHERE tr.id = projects.trainee_id AND tr.claimed_profile_id = auth.uid()
    )
  );

ALTER TABLE public.project_chapters ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chapters_select_scoped ON public.project_chapters;
CREATE POLICY chapters_select_scoped ON public.project_chapters
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_chapters.project_id));

-- Submissions: strictly trainee's own project and supervisor with an active assignment.
-- No HOD/ADMIN direct read policy; backend service role handles authorized API access.
ALTER TABLE public.project_submissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS submissions_select_owner_or_supervisor ON public.project_submissions;
CREATE POLICY submissions_select_owner_or_supervisor ON public.project_submissions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.projects p
      JOIN public.trainees tr ON tr.id = p.trainee_id
      WHERE p.id = project_submissions.project_id AND tr.claimed_profile_id = auth.uid()
    )
    OR public.is_active_supervisor_of(
      (SELECT p.trainee_id FROM public.projects p WHERE p.id = project_submissions.project_id)
    )
  );

ALTER TABLE public.review_comments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS review_comments_select_scoped ON public.review_comments;
CREATE POLICY review_comments_select_scoped ON public.review_comments
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.project_submissions ps WHERE ps.id = review_comments.submission_id));

ALTER TABLE public.annotations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS annotations_select_scoped ON public.annotations;
CREATE POLICY annotations_select_scoped ON public.annotations
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.project_submissions ps WHERE ps.id = annotations.submission_id));

-- Private conversations and messages: participants only
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS conversations_select_participant ON public.conversations;
CREATE POLICY conversations_select_participant ON public.conversations
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.conversation_members cm
    WHERE cm.conversation_id = conversations.id AND cm.profile_id = public.current_profile_id()
  ));

ALTER TABLE public.conversation_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS conversation_members_select_participant ON public.conversation_members;
CREATE POLICY conversation_members_select_participant ON public.conversation_members
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.conversation_members cm2
    WHERE cm2.conversation_id = conversation_members.conversation_id
      AND cm2.profile_id = public.current_profile_id()
  ));

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS messages_select_participant ON public.messages;
CREATE POLICY messages_select_participant ON public.messages
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.conversation_members cm
    WHERE cm.conversation_id = messages.conversation_id
      AND cm.profile_id = public.current_profile_id()
  ));

-- Notifications: recipient only
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notifications_select_recipient ON public.notifications;
CREATE POLICY notifications_select_recipient ON public.notifications
  FOR SELECT TO authenticated
  USING (recipient_id = auth.uid());

-- Repository: only PUBLISHED final books; anon access only if the configured policy allows public access
ALTER TABLE public.repository_publications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS publications_select_published ON public.repository_publications;
CREATE POLICY publications_select_published ON public.repository_publications
  FOR SELECT TO anon, authenticated
  USING (
    status = 'PUBLISHED'
    AND (
      auth.role() = 'authenticated'
      OR COALESCE(
        (SELECT (value->>'access') = 'public' FROM public.system_settings WHERE key = 'repository.access'),
        false
      )
    )
  );

-- Default-deny tables: RLS enabled, NO policies for anon or authenticated.
-- Only the backend service role touches these via explicit authorization.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'system_settings', 'staging_uploads', 'storage_cleanup_queue',
    'publication_approvals', 'project_status_history', 'audit_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
