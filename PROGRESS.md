# Implementation Progress Report

Legend: `NOT STARTED` · `IN PROGRESS` · `DONE (tested)` — a phase is `DONE` only when its Definition of Done and automated tests pass.

| Phase | Status | Notes |
|---|---|---|
| 1. Inspection and Architecture | **DONE (design)** | Workspace inspected (empty). Architecture, ERD, migration plan, open decisions, Phase 2 plan written. No application code in this phase. |
| 2. Database and Infrastructure | **DONE (tested)** | Migrations `0001`–`0011` apply cleanly on local Supabase via `npx supabase db reset`; RLS, private storage, cleanup queue foundation, API/web scaffolding, Swagger/health. Verified by 6 RLS/storage integration tests and unit tests for DB/cleanup helpers. `soffice` is still absent (required for Phase 5 conversion tests). |
| 3. Authentication and Academic Administration | **DONE (tested)** | Migrations `0012`–`0013`; global Supabase JWT guard (HS256 + JWKS ES256/RS256), RBAC, HOD department scoping; institutional email OTP claim for trainees and supervisors (Mailpit locally); HOD/ADMIN trainee registration, CSV preview/commit with rollback report, supervisor registration, individual + bulk assignment with rollback/reassignment/audit; ADMIN institutional email-domain settings; Phase 3 web UI (login, claim flows, dashboard, trainees/CSV, supervisors, assignments, settings). Unit 30 tests (6 files), integration 16 tests (10 Phase 3 + 6 Phase 2 RLS/storage), browser-verified end-to-end against the real local API/Supabase/Mailpit. |
| 4. Project and Chapter Management + Submission Engine | **DONE (tested)** | Migration `0014_phase4_submission_engine.sql`; projects (create/list/detail/update with template-initialized chapters and role scoping), configurable chapter templates (HOD/ADMIN), submission engine (signed upload → finalize → single current document with transactional replacement, SHA-256, magic-byte validation, PDF and optional Word→PDF conversion in `sync`/`queued` modes, final book gating, signed review/download links, conversion jobs), storage cleanup worker and configurable upload/replacement/conversion policy. Phase 4 web UI (trainee My project, staff Projects list/detail, Chapter templates, admin policy controls) browser-verified against local stack. Unit 53 tests (11 files), integration 27 tests (3 files: 11 Phase 4 + 10 Phase 3 + 6 Phase 2 RLS/storage). Real Word→PDF conversion not runtime-verified on this host (`soffice` absent); explicit `503`/failure paths tested. |
| 5. Supervision and Review | NOT STARTED | Requires `soffice` on host for runtime Word conversion verification. |
| 6. Communication and Repository | NOT STARTED | Publication policy (Open Decision #6, #10) configurable until confirmed. |
| 7. Testing, Security Review, Deployment | NOT STARTED | Security checklist (Section 15) verification pending. |

## Phase 1 Deliverables
- `docs/ARCHITECTURE.md`
- `docs/ERD.md`
- `docs/MIGRATION_PLAN.md`
- `docs/OPEN_DECISIONS.md`
- `docs/PHASE_2_PLAN.md`
- `README.md`

## Phase 2 & 3 Deliverables
- **Migrations:** `supabase/migrations/0001`–`0013` (institutional structure/seed, users/records, assignments/projects, submissions/review/queue, communication, repository/audit, functions/triggers, RLS, private storage bucket, configurable settings, `supervisor_assignments.updated_at` fix).
- **Backend (`apps/api`):** NestJS modules for database, Supabase (Auth Admin/Storage), settings, audit, auth (JWT guard, roles guard, claim service/controller), HOD academic administration (trainees, CSV import, supervisors, assignments, reference data), ADMIN settings; bootstrap-staff CLI; Swagger at `/api/docs`.
- **Frontend (`apps/web`):** React + Vite + Tailwind + TanStack Query + React Hook Form + Zod + React Router. Pages: staff login, public trainee/supervisor claim (lookup → OTP send → verify/complete), authenticated dashboard, trainees + CSV import preview/commit, supervisors, assignments (individual + bulk), ADMIN institution settings.
- **Local verification:** Supabase stack on fixed ports (`54321` API, `54322` DB, `54323` Studio, `54324` Mailpit); custom `magic_link` email template renders the 6-digit `{{ .Token }}` OTP. Local browser verification created local-only staff/trainee/supervisor/assignment records and set the email domain to a local test domain; these are not seed data and are removed by `npx supabase db reset`.

## Phase 4 Deliverables
- **Migration:** `supabase/migrations/0014_phase4_submission_engine.sql` — `conversion_job_status` enum (`PENDING`, `PROCESSING`, `READY`, `FAILED`, `CANCELLED`), `submission_conversion_jobs` table with one in-flight job per chapter/final book and default-deny RLS, corrected `compute_project_overall_status` (all chapters `DONE` without final book = `IN_PROGRESS`), ownership/status-history fixes, private `submissions` bucket ceiling raised to 100 MB.
- **Backend (`apps/api`):**
  - Projects module: `POST/GET /api/v1/projects`, `GET/PATCH /api/v1/projects/:projectId` (academic fields/supervisor copied from trainee record + active assignment; chapters copied from active offering-specific or department-default `chapter_templates`; owner metadata editing locked after approval/publication).
  - Chapter templates module (HOD own departments / ADMIN): `GET/POST /api/v1/chapter-templates`, `PATCH /api/v1/chapter-templates/:templateId` (never rewrites existing project chapters).
  - Submissions module: initiate signed upload (staging row + 2-hour signed upload URL, server-chosen path) → finalize (byte-size/extension/magic-byte/OOXML validation, SHA-256, permanent path with new submission UUID, transactional single-current-document swap, cascade deletion of replaced review data, status history/audit/notification, cleanup queue entries). Endpoints: chapter initiate/finalize, final-book initiate/finalize, current chapter/final-book submission, `GET /api/v1/submissions/:id` (short-lived signed review PDF + original download URLs, scoped to owner/active supervisor/HOD/ADMIN), `GET /api/v1/conversion-jobs/:id`.
  - Conversion: `DOCUMENT_CONVERTER` token with real `SofficeDocumentConverter` (`soffice` isolated profile, timeout, clear `503` when unavailable) and `conversion.mode` `sync`/`queued`; queued jobs processed by the in-process worker with claim/lock, retry-safe failure isolation, old document kept current on failure, orphan cleanup.
  - Policy: `PUT /api/v1/admin/settings/:key` validates/audits `upload.max_file_size_bytes` (1–100 MB), `upload.allowed_extensions` (`pdf`/`docx` non-empty subset), `submission.allow_replace_while_pending`, `conversion.mode` (`sync`/`queued`).
  - Worker (`@nestjs/schedule` single in-process `Phase4WorkerService`): queued conversion poll plus storage cleanup pass (stale staging expiry, queue claim, live-reference guard with cancel+alert, Storage `remove()`, retry/backoff → `DEAD`, purge old `DONE` rows). `CLEANUP_ENABLED=false` disables the worker. Storage janitor sweep is deferred (not implemented).
- **Frontend (`apps/web`):** `MyProjectPage` (`/app/project`: create project form, metadata edit, chapter list with upload/replace + progress + policy validation, final book gated on permissions, secure review/download links, queued job tracking/polling, status history), `ProjectsPage` (`/app/projects`: role-scoped list with search/status/department filters/pagination), `ProjectDetailPage` (`/app/projects/:projectId`), `ChapterTemplatesPage` (`/app/chapter-templates`: create/conflict messages/inline edit/deactivate, HOD department scope), `SubmissionPolicyCard` on `SettingsPage` (ADMIN four-control policy editor with validation and audit-backed save), updated navigation, routes and dashboard quick links for all roles.
- **Docs:** `docs/PHASE_4_PLAN.md` updated with actual migration name, janitor deferral and verification evidence; `docs/OPEN_DECISIONS.md` records #4 answer (`sync` default, configurable).

## Verified Environment (Phase 4)
- Node `v26.13.0` (`.nvmrc`), npm workspaces, TypeScript strict.
- Supabase CLI `3.8.0`, local Postgres 17 with migrations `0001`–`0014` (all applied cleanly via `npx supabase db reset`).
- Local `apps/api/.env` and `apps/web/.env` use the legacy local anon/service keys printed by this CLI version; web env contains only the anon key.
- LibreOffice `soffice` not on PATH: sync Word uploads return explicit `503`, queued conversion jobs fail explicitly with the converter error, and real Word→PDF conversion remains unverified on this host. PDF flows and stubbed converter paths are tested.
- Root `.env` contains a hosted Supabase project and credentials; **rotate them before any hosted use** — local development does not use that project.

## Test Status (2026-12-30)
- `npm run typecheck` — passes (api + web).
- `npm test` (unit) — **53 passed** (11 files): database service, cleanup queue, settings + submission policy, CSV utility, roles guard, Supabase JWT guard, file validation, submission state, conversion service, Phase 4 worker.
- `npm run build` — passes (NestJS + Vite production build).
- `npm run test:integration --workspace=@rp-gishari/api` — **27 passed** (3 files): 11 Phase 4 integration tests (templates/projects/scoping/audit, policy validation, upload→finalize, replacement + cascade + cleanup, corrupt/expired/concurrent finalize, sync Word conversion stubbed success/503/422, queued conversion worker, final-book gating/approval lock, cleanup worker retry/backoff/live-reference guard) + 10 Phase 3 integration tests against real local Supabase Auth/Postgres/Mailpit + 6 Phase 2 RLS/storage tests (including `submission_conversion_jobs` default-deny checks). *Run integration tests with the dev API server stopped so its in-process worker does not consume test jobs.*
- Browser verification on `http://127.0.0.1:5173` against the live local API/Supabase stack (no E2E automation script): Phase 3 flows (ADMIN settings, HOD scope, trainee/CSV, supervisors, assignments, OTP claims, role gating) and Phase 4 flows (trainee project creation from templates, metadata edit, format validation, PDF upload → PENDING, signed review/download links HTTP 200, blocked/allowed replacement with revision increment, queued Word upload `202` → job polled to `FAILED` with explicit LibreOffice error, sync Word upload `503`, final-book upload → `PENDING_APPROVAL`; supervisor/HOD/ADMIN project list filters + detail + signed links; HOD template create/conflict/edit/deactivate; ADMIN policy controls for size/formats/replacement/conversion mode).
- Not yet verified: hosted Supabase deployment, real Word→PDF conversion (`soffice` absent), any real institutional email delivery (local uses Mailpit), browser E2E automation, and Phase 5–7 functionality.
- Local-only demo data used for browser verification is not seed data; `npx supabase db reset` restores a clean database with 20 seeded chapter templates.

## Open Decisions
- **#8 CONFIRMED:** institutional email OTP activation for trainees and supervisors; registration/employee number alone never claims an account.
- **#4 ANSWERED (2026-12-28):** keep conversion configurable, default `sync`; both `sync` and `queued` implemented.
- Remaining open: #1–#3, #5–#7, #9–#10 — see `docs/OPEN_DECISIONS.md`. Defaults stay configurable; no RP email domain is seeded (`auth.institutional_email_domains = []`, claim endpoints return `503` until an ADMIN configures real domain(s)).

## Next
- Phase 5: Supervision and Review (see `docs/ARCHITECTURE.md` and `docs/PHASE_4_PLAN.md`; install LibreOffice/`soffice` on the API host for runtime Word conversion verification; ask remaining Open Decisions one at a time as they become relevant).
