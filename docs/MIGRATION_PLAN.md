# Migration Plan (Phase 1 Design)

Migrations live in `supabase/migrations/` as numbered `.sql` files and are applied with `supabase db reset` (local) / `supabase db push` (remote). Application code never creates tables at runtime. Infrastructure and policy defaults are seeded via migrations/seed scripts only for **institutional reference data** — never fake trainees, projects, submissions, or dashboard statistics.

| # | File | Contents | Key verification |
|---|---|---|---|
| 0001 | `0001_extensions_and_enums.sql` | `pgcrypto` (gen_random_uuid), `pg_trgm` (repository search); ENUMs: `user_role`, `chapter_status`, `project_overall_status`, `submission_kind`, `conversion_status`, `cleanup_reason`, `cleanup_status`, `staging_status`, `annotation_resolution`, `publication_status` | Applies on clean DB; enum values match TypeScript unions |
| 0002 | `0002_institutional_structure.sql` | `campuses`, `departments`, `programmes`, `technologies`, `qualification_levels`, `academic_years`, `academic_offerings`, `chapter_templates`; unique constraints, XOR checks, expression unique index, FKs, indexes | Valid offering combinations enforced; multiple programmes/technologies per department supported |
| 0003 | `0003_users_and_academic_records.sql` | `profiles` (FK to `auth.users`), `department_memberships`, `trainees`, `supervisors`, `system_settings`; unique registration numbers and claimed profile; academic FK validation | Duplicate registration numbers rejected; trainee academic info consistent with offering |
| 0004 | `0004_assignments_and_projects.sql` | `supervisor_assignments` (+ partial unique active index), `projects`, `project_chapters`; status defaults; FK sync triggers where needed | Reassignment keeps history; active assignment unique; project/chapter uniqueness enforced |
| 0005 | `0005_document_review_and_submissions.sql` | `staging_uploads`, `project_submissions`, `review_comments`, `annotations`, `storage_cleanup_queue`; one-current-document constraints; cascades; queue indexes | Exactly one current submission per chapter and one FINAL_BOOK per project; cascade removes comments/annotations |
| 0006 | `0006_communication_and_notifications.sql` | `conversations`, `conversation_members`, `messages`, `notifications`; participant-only constraints | No conversation accessible to non-members |
| 0007 | `0007_repository_and_audit.sql` | `repository_publications`, `publication_approvals`, `project_status_history`, `audit_logs` | At most one publication per project; status/audit records persisted |
| 0008 | `0008_functions_and_triggers.sql` | `set_updated_at`, `compute_project_overall_status`, `enforce_submission_owner`, `enforce_active_assignment_unique` helpers, DB-level status transition guards | Status calculation deterministic; invalid transitions rejected |
| 0009 | `0009_rls_policies.sql` | `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` on **all** user-facing tables; default-deny writes for `anon`/`authenticated`; relationship-scoped reads; `storage_cleanup_queue`, `staging_uploads`, `audit_logs` have **no policies** for `anon`/`authenticated`; conversation/message participant policies; repository publication read policy governed by `system_settings` | RLS tested with anon, authenticated (multiple roles), and service-role tokens |
| 0010 | `0010_storage_bucket_and_policies.sql` | Insert private bucket `submissions` (`public = false`, file size limit from settings); `storage.objects` RLS policies denying direct anon/authenticated reads/writes; service role performs all signed URL creation and removals | Bucket is private; `getPublicUrl` never used; direct client object access denied |
| 0011 | `0011_seed_gishari_institutional_data.sql` | Supplied campus, 4 departments, programmes, technologies, qualification levels, BTech pathway offerings, academic years, default department chapter templates (configurable, clearly marked as initial reference data) | Only institutional structure seeded; zero fake users/projects/statistics |

### Policy configuration via `system_settings`
All Section 21 decisions are represented as key/value JSON settings, updated by ADMIN through an audited endpoint (Phase 3+). Safe technical defaults are used until the institution confirms policy:

| Setting key | Technical default | Open Decision |
|---|---|---|
| `upload.max_file_size_bytes` | `20971520` (20 MB) | #1 |
| `upload.allowed_extensions` | `["pdf", "docx"]` | #1 |
| `audit.keep_replaced_feedback_text_summary` | `false` | #2 |
| `submission.allow_replace_while_pending` | `false` | #3 |
| `conversion.mode` | `"sync"` | #4 |
| `cleanup.max_attempts`, `cleanup.backoff_cap_seconds`, `cleanup.done_retention_days` | `10`, `3600`, `7` | #5 |
| `cleanup.janitor_grace_hours`, `cleanup.janitor_safety_cap_percent` | `24`, `20` | #5 |
| `repository.access` | `"authenticated"` | #6 |
| `repository.approval_steps` | `["SUPERVISOR", "HOD"]` (configurable sequence; final sequence pending confirmation) | #6, #10 |
| `conversations.hod_admin_read_access` | `false` | #7 |
| `auth.trainee_identity_method` | `"institutional_email_otp"` (**confirmed**) | #8 |

These defaults are **not** claimed as RP institutional policy. They are conservative technical defaults that will be changed when the institution answers `docs/OPEN_DECISIONS.md`.

### Rollback / safety
- Local: `supabase db reset` recreates the database from scratch.
- Remote: forward-only migrations; no destructive `DROP TABLE` in later migrations without an explicit migration review and backup.
- RLS verification script (`supabase/tests/rls.spec.sql` or API integration tests using anon/authenticated/service-role tokens) must pass before Phase 2 is declared complete.
