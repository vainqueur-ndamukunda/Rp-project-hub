# Implementation Progress Report

Legend: `NOT STARTED` · `IN PROGRESS` · `DONE (tested)` — a phase is `DONE` only when its Definition of Done and automated tests pass.

| Phase | Status | Notes |
|---|---|---|
| 1. Inspection and Architecture | **DONE (design)** | Workspace inspected (empty). Architecture, ERD, migration plan, open decisions, Phase 2 plan written. No application code in this phase. |
| 2. Database and Infrastructure | **DONE (tested)** | Migrations `0001`–`0011` apply cleanly on local Supabase via `npx supabase db reset`; RLS, private storage, cleanup queue foundation, API/web scaffolding, Swagger/health. Verified by 6 RLS/storage integration tests and unit tests for DB/cleanup helpers. `soffice` is still absent (required for Phase 5 conversion tests). |
| 3. Authentication and Academic Administration | **DONE (tested)** | Migrations `0012`–`0013`; global Supabase JWT guard (HS256 + JWKS ES256/RS256), RBAC, HOD department scoping; institutional email OTP claim for trainees and supervisors (Mailpit locally); HOD/ADMIN trainee registration, CSV preview/commit with rollback report, supervisor registration, individual + bulk assignment with rollback/reassignment/audit; ADMIN institutional email-domain settings; Phase 3 web UI (login, claim flows, dashboard, trainees/CSV, supervisors, assignments, settings). Unit 30 tests (6 files), integration 16 tests (10 Phase 3 + 6 Phase 2 RLS/storage), browser-verified end-to-end against the real local API/Supabase/Mailpit. |
| 4. Project and Chapter Management + Submission Engine | NOT STARTED | Includes all Section 10.10 engine tests. |
| 5. Supervision and Review | NOT STARTED | Requires `soffice` on host for Word conversion tests. |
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

## Verified Environment (Phase 3)
- Node `v26.13.0` (`.nvmrc`), npm workspaces, TypeScript strict.
- Supabase CLI `3.8.0`, local Postgres 17 with migrations `0001`–`0013`.
- Local `apps/api/.env` and `apps/web/.env` use the legacy local anon/service keys printed by this CLI version; web env contains only the anon key.
- LibreOffice `soffice` not on PATH (needed in Phase 5).
- Root `.env` contains a hosted Supabase project and credentials; **rotate them before any hosted use** — local development does not use that project.

## Test Status (2026-12-28)
- `npm run typecheck` — passes (api + web).
- `npm test` — **30 passed** (6 files): database service, cleanup queue, settings, CSV utility, roles guard, Supabase JWT guard.
- `npm run build` — passes (NestJS + Vite production build).
- `npm run test:integration --workspace=@rp-gishari/api` — **16 passed** (2 files): 10 Phase 3 integration tests against real local Supabase Auth/Postgres/Mailpit + 6 Phase 2 RLS/storage tests.
- Browser verification on `http://127.0.0.1:5173` against live local API/Supabase/Mailpit: ADMIN login/settings, HOD login/department scope, trainee registration + CSV preview/commit, supervisor registration, single + bulk assignment, role gate (`HOD` denied ADMIN settings), trainee and supervisor OTP claim (OTP read from Mailpit), and TRAINEE/SUPERVISOR dashboards.
- Not yet verified: hosted Supabase deployment, Phase 4–7 functionality, LibreOffice conversion, any real institutional email delivery (local uses Mailpit).

## Open Decisions
- **#8 CONFIRMED:** institutional email OTP activation for trainees and supervisors; registration/employee number alone never claims an account.
- Remaining open: #1–#7, #9–#10 — see `docs/OPEN_DECISIONS.md`. Defaults stay configurable; no RP email domain is seeded (`auth.institutional_email_domains = []`, claim endpoints return `503` until an ADMIN configures real domain(s)).

## Next
- Phase 4: Project and Chapter Management + Submission Engine (see `docs/ARCHITECTURE.md`; ask Open Decisions #1–#4 one at a time as they become relevant).
