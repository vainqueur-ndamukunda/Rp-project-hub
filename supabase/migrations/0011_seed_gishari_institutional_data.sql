-- 0011: Initial institutional reference data for RP Gishari Campus.
-- ONLY supplied academic names are seeded. No fake trainees, supervisors, projects,
-- submissions, messages, or dashboard statistics are inserted.
-- Provisional offering/chapter-template mappings are configurable and flagged in docs/OPEN_DECISIONS.md (#9).

INSERT INTO public.campuses (id, name, code) VALUES
  ('10000000-0000-0000-0000-000000000001', 'Rwanda Polytechnic – Gishari Campus', 'RP-GSH')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.departments (id, campus_id, name, code) VALUES
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Electrical and Electronics Engineering', 'EEE'),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Building Construction', 'BC'),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 'Automobile Mechanical Engineering', 'AMECH'),
  ('20000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', 'Agri-Mechanical Engineering', 'AME')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.technologies (id, department_id, name, code) VALUES
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Electrical Technology', 'ELT'),
  ('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', 'Electronics and Telecommunication Technology', 'ETT'),
  ('30000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002', 'Building Construction', 'BC'),
  ('30000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003', 'Automobile Mechanical Engineering', 'AMECH'),
  ('30000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000004', 'Agricultural Mechanical Technology', 'AMT'),
  ('30000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000004', 'Irrigation and Drainage Technology', 'IDT')
ON CONFLICT (id) DO NOTHING;

-- Only the qualification level explicitly named in the supplied BTech pathways is seeded.
INSERT INTO public.qualification_levels (id, name, code) VALUES
  ('40000000-0000-0000-0000-000000000001', 'Bachelor of Technology', 'BTECH')
ON CONFLICT (id) DO NOTHING;

-- Provisional configurable offering links (Open Decision #9: confirm official qualification labels
-- and programme/technology relationships with RP Gishari before production use).
INSERT INTO public.academic_offerings
  (id, department_id, programme_id, technology_id, qualification_level_id)
VALUES
  ('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', NULL, '30000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', NULL, '30000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002', NULL, '30000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003', NULL, '30000000-0000-0000-0000-000000000004', '40000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000004', NULL, '30000000-0000-0000-0000-000000000005', '40000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000004', NULL, '30000000-0000-0000-0000-000000000006', '40000000-0000-0000-0000-000000000001')
ON CONFLICT (id) DO NOTHING;

-- Current academic year computed from date (provisional local/dev default; ADMIN manages academic years).
DO $$
DECLARE
  v_start_year integer := CASE WHEN extract(month from now()) >= 9 THEN extract(year from now())::integer
                              ELSE extract(year from now())::integer - 1 END;
  v_label text := v_start_year::text || '/' || (v_start_year + 1)::text;
BEGIN
  INSERT INTO public.academic_years (id, label, starts_on, ends_on)
  VALUES (
    '60000000-0000-0000-0000-000000000001',
    v_label,
    make_date(v_start_year, 9, 1),
    make_date(v_start_year + 1, 8, 31)
  )
  ON CONFLICT (id) DO NOTHING;
END $$;

-- Configurable default chapter templates per department (not hardcoded in the frontend).
INSERT INTO public.chapter_templates (id, department_id, academic_offering_id, position, title, is_required)
SELECT
  ('70000000-0000-0000-0000-' || lpad((d.row_num * 100 + c.position)::text, 12, '0'))::uuid,
  d.id::uuid,
  NULL::uuid,
  c.position,
  c.title,
  true
FROM (VALUES
  ('20000000-0000-0000-0000-000000000001'::uuid, 1),
  ('20000000-0000-0000-0000-000000000002'::uuid, 2),
  ('20000000-0000-0000-0000-000000000003'::uuid, 3),
  ('20000000-0000-0000-0000-000000000004'::uuid, 4)
) AS d(id, row_num)
CROSS JOIN (VALUES
  (1, 'Chapter One: Introduction'),
  (2, 'Chapter Two: Literature Review'),
  (3, 'Chapter Three: Methodology'),
  (4, 'Chapter Four: Results and Discussion'),
  (5, 'Chapter Five: Conclusion and Recommendations')
) AS c(position, title)
ON CONFLICT (id) DO NOTHING;

-- Configurable policy defaults (technical defaults only; see docs/OPEN_DECISIONS.md)
INSERT INTO public.system_settings (key, value, description) VALUES
  ('upload.max_file_size_bytes', '20971520'::jsonb, 'Maximum upload size in bytes (Open Decision #1)'),
  ('upload.allowed_extensions', '["pdf","docx"]'::jsonb, 'Allowed file extensions (Open Decision #1)'),
  ('audit.keep_replaced_feedback_text_summary', 'false'::jsonb, 'Keep text-only audit summary of replaced feedback (Open Decision #2)'),
  ('submission.allow_replace_while_pending', 'false'::jsonb, 'Allow trainee replacement while chapter is PENDING (Open Decision #3)'),
  ('conversion.mode', '"sync"'::jsonb, 'Word-to-PDF conversion mode: sync or queued (Open Decision #4)'),
  ('cleanup.max_attempts', '10'::jsonb, 'Cleanup worker max attempts before DEAD (Open Decision #5)'),
  ('cleanup.backoff_cap_seconds', '3600'::jsonb, 'Cleanup backoff ceiling in seconds (Open Decision #5)'),
  ('cleanup.done_retention_days', '7'::jsonb, 'Retention days for DONE cleanup rows (Open Decision #5)'),
  ('cleanup.janitor_grace_hours', '24'::jsonb, 'Janitor minimum object age in hours (Open Decision #5)'),
  ('cleanup.janitor_safety_cap_percent', '20'::jsonb, 'Janitor maximum share of bucket to enqueue per run (Open Decision #5)'),
  ('repository.access', '"authenticated"'::jsonb, 'Repository access: public or authenticated (Open Decision #6)'),
  ('repository.approval_steps', '["SUPERVISOR","HOD"]'::jsonb, 'Configurable final publication approval sequence (Open Decisions #6, #10)'),
  ('conversations.hod_admin_read_access', 'false'::jsonb, 'Allow HOD/ADMIN to read private conversations (Open Decision #7)'),
  ('auth.trainee_identity_method', '"institutional_email_otp"'::jsonb, 'Confirmed trainee activation method (Open Decision #8)'),
  ('assignment.max_workload', '15'::jsonb, 'Default maximum active trainees per supervisor')
ON CONFLICT (key) DO NOTHING;
