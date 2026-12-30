# RP Gishari — Final-Year Project Supervision and Digital Repository System

A web-based academic management platform for Rwanda Polytechnic – Gishari Campus: trainee registration, supervisor allocation, configurable chapter-based project supervision, single-current-document submission and replacement, remote PDF review with annotations, corrections, approval, messaging, and a searchable repository of approved final books.

> **Status: Phases 1–4 are DONE (tested) locally against the real local Supabase stack; Phase 5 has not started.** Do not treat Phase 5–7 features (supervisor review/annotations/approval workflow, conversations, repository/publication) as implemented. Word-to-PDF conversion is implemented and tested with controlled converter stubs, but real LibreOffice conversion has not been runtime-verified on this host because `soffice` is absent. Hosted deployment has not been verified. See [PROGRESS.md](PROGRESS.md) for exact test evidence.

## Documentation
- [Architecture](docs/ARCHITECTURE.md) — system design, trust boundaries, submission engine, status machines, assumptions
- [ERD](docs/ERD.md) — full entity relationship diagram, constraints, indexes
- [Migration Plan](docs/MIGRATION_PLAN.md) — ordered SQL migrations, configurable policy settings
- [Open Decisions](docs/OPEN_DECISIONS.md) — institutional decisions (#8 confirmed; others open and configurable)
- [Phase 2 Plan](docs/PHASE_2_PLAN.md) — database/infrastructure scope and DoD
- [Phase 3 Plan](docs/PHASE_3_PLAN.md) — authentication, OTP claim and academic administration scope and DoD
- [Phase 4 Plan](docs/PHASE_4_PLAN.md) — projects, chapter templates, submission engine, conversion/cleanup worker, policy and DoD
- [Implementation Progress](PROGRESS.md) — phase-by-phase delivery status and test counts

## Implemented Stack
- **Frontend (`apps/web`):** React 19, TypeScript (strict), Vite, Tailwind CSS v4, React Router, TanStack Query, React Hook Form + Zod, `@supabase/supabase-js` (anon key only).
- **Backend (`apps/api`):** NestJS 12 modular REST API, TypeScript (strict), `class-validator`, Supabase JWT verification (HS256 secret or JWKS), RBAC guard, Swagger at `/api/docs`, `@nestjs/throttler`, `@nestjs/schedule` (single in-process cleanup mechanism), `pg` with explicit transactions, Supabase Auth Admin + private Storage.
- **Data & Infra:** local Supabase (Postgres 17, Auth, Storage, Realtime) with SQL migrations `0001`–`0014`, RLS default-deny, private `submissions` bucket (100 MB ceiling; API enforces the configured policy limit).
- **Documents:** PDF upload/review copy flow and Word-to-PDF conversion service (`soffice` headless invocation with isolated profile/timeout) in Phase 4; PDF.js review viewer and annotation tools are Phase 5.

## What Works Today (Phases 1–4)
- Staff sign-in with Supabase email/password (ADMIN, HOD, SUPERVISOR) and `/api/v1/auth/me` profile loading from the database.
- Institutional email OTP activation for pre-registered trainees and supervisors:
  1. Public lookup by registration/employee number (non-sensitive hint + masked institutional email).
  2. Backend sends a 6-digit OTP via Supabase Auth to the registered institutional email (local dev delivers to Mailpit at `http://127.0.0.1:54324`).
  3. Browser verifies the OTP with Supabase Auth, then `POST /api/v1/auth/claim/complete` (or `/claim/supervisor/complete`) creates the `TRAINEE`/`SUPERVISOR` profile, links the record, and writes an audit log. Registration/employee number alone never claims an account.
  4. If no institutional email domain is configured by an ADMIN, lookup/start return `503` by design.
- ADMIN institution settings: view configurable `system_settings` and update `auth.institutional_email_domains`.
- HOD (own department scope) / ADMIN (institution-wide): register trainees individually or import from CSV (preview dry-run + all-or-nothing commit + per-row error report), register supervisors, assign/reassign supervisors individually or in bulk (single transaction, workload cap, eligibility checks, rollback report, audit rows), and view scoped reference data/trainees/supervisors/assignments.
- Role-appropriate dashboards for ADMIN, HOD, SUPERVISOR and TRAINEE.
- **Projects and chapter templates (Phase 4):**
  - A claimed TRAINEE with an active supervisor assignment creates their final-year project (title, abstract, keywords). Academic fields and supervisor come from the trainee record/active assignment; chapters are copied in the same transaction from active `chapter_templates` (an active offering-specific set overrides department defaults). No chapter titles are hardcoded in the API or frontend.
  - HOD (own department) and ADMIN manage chapter templates (create, inline edit, activate/deactivate, offering-or-department scope) without rewriting existing projects.
  - Role-scoped project list/detail: ADMIN institution-wide, HOD own departments, SUPERVISOR actively assigned trainees, TRAINEE own project.
- **Submission engine (Phase 4):**
  - Chapter and final-book uploads use an initiate → direct-to-private-storage signed upload with progress → finalize flow. The server validates extension, size, magic bytes/OOXML structure, computes SHA-256, and stores one current document per chapter/final book with a fresh submission ID.
  - Replacement is transactional: the old file and review data are removed (no version history), the new document becomes current, the chapter returns to `PENDING`, and old paths are queued for storage cleanup. Replacement while `PENDING` is policy-controlled (default blocked); `IN_REVIEW`/`DONE` are always blocked.
  - Final book upload is gated on all required chapters being `DONE`; submitting it moves the project to `PENDING_APPROVAL`.
  - Word (`.docx`) uploads convert to a review PDF in `sync` mode (default) or via queued jobs (`202` + `GET /api/v1/conversion-jobs/:id`). If LibreOffice is unavailable the API fails explicitly (`503` sync / `FAILED` job with error message) and the previous current document is preserved. There is no PDF.js review viewer/annotation interface yet (Phase 5).
  - Signed review-PDF and original-download links are issued on demand by `GET /api/v1/submissions/:id` (short TTL, scoped to owner trainee, current active supervisor, HOD of the project department, or ADMIN).
  - In-process `@nestjs/schedule` worker processes queued conversions and storage cleanup (stale staging expiry, queue drain with live-reference guard, retry/backoff → `DEAD`, purge old `DONE` rows). The storage janitor sweep is not implemented; its Phase 2 settings remain unused.
  - ADMIN Institution settings expose validated, audit-logged policy controls: maximum upload size (1–100 MB), allowed formats (`pdf`/`docx`), replacement while `PENDING`, and conversion mode (`sync`/`queued`).

Open Decisions #1–#3, #5–#7 and #9–#10 remain configurable placeholders in `system_settings`; no RP policy values or email domains are hardcoded. Open Decision #4 is answered (keep conversion configurable, default `sync`). Open Decision #8 is confirmed (institutional email OTP). No document version history is implemented: replacement deletes the previous file.

## Environment Requirements
- **Node** >= 22.12 (`.nvmrc` pins the locally verified `26.13.0`).
- **Docker Desktop** and the local **Supabase CLI** (`supabase@3.8.0` is a root devDependency).
- **LibreOffice (`soffice`)** on the API host/container for Word-to-PDF conversion — required for real Word conversion (Phase 4 engine); not currently installed on this machine, so Word uploads fail explicitly until it is installed/configured (`SOFFICE_BINARY_PATH`).
- Supabase project credentials for deployment; **service-role key and database URL stay on the backend only** and never go in `apps/web/.env`. For hosted Postgres over TLS, set `DATABASE_SSL=true` and `DATABASE_SSL_CA_PATH` to `certs/supabase-prod-ca-2021.crt` (included under `apps/api/certs/`) or an absolute path to the downloaded Supabase CA certificate.
- Local stack ports: API `http://127.0.0.1:54321`, Postgres `127.0.0.1:54322`, Studio `http://127.0.0.1:54323`, Mailpit `http://127.0.0.1:54324`, NestJS API `http://localhost:3000`, web dev server `http://127.0.0.1:5173`.

## Setup (Local)

1. **Runtime:** Node >= 22.12 (`.nvmrc`), Docker Desktop running, and Supabase CLI available.
2. **Install:** `npm install`
3. **Start local Supabase:** `npx supabase start` (or `npm run db:start`). The local Auth config includes a custom magic-link template (`supabase/templates/magic_link.html`) that renders the 6-digit `{{ .Token }}` OTP; emails are captured by Mailpit.
4. **Apply migrations and institutional seed:** `npx supabase db reset` (or `npm run db:reset`). Applies `supabase/migrations/0001`–`0014`; seeds only supplied institutional reference data/settings (including 20 chapter templates and the configurable policy defaults) and zero fabricated users, trainees, supervisors or projects.
5. **Configure environment:** copy `.env.example` → `.env`, `apps/api/.env.example` → `apps/api/.env`, and `apps/web/.env.example` → `apps/web/.env`. Local stack values come from `npx supabase status -o env` (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `DATABASE_URL`). Never commit `.env` files. For hosted usage use the hosted project URL/keys, the **session pooler** connection string (IPv4) and the Supabase CA file (see below). Keep local test credentials in `apps/api/.env.local` (ignored by git) so integration tests do not touch hosted data.
6. **Build, typecheck and unit tests:** `npm run build`, `npm run typecheck`, `npm test`.
7. **Integration tests (real local Supabase + Mailpit):** `npm run test:integration --workspace=@rp-gishari/api` (starts the Nest app in-process, connects to local Postgres/Auth/Storage/Mailpit; skips cleanly if env is missing). Tests load `apps/api/.env.local` when present (override with `INTEGRATION_ENV_PATH`), fall back to `apps/api/.env`, and skip non-local Supabase URLs unless `ALLOW_HOSTED_INTEGRATION_TESTS=true` is explicitly set. Stop any running local API server first: its in-process conversion/cleanup worker would otherwise consume test jobs. Tests expect the pristine seed (20 chapter templates) and clean up their own records; reset the local DB with `npx supabase db reset` if local demo data added templates.
8. **Start API and web:**
   - API: `npm run start:dev --workspace=@rp-gishari/api` → `http://localhost:3000/api/v1/health`, Swagger `http://localhost:3000/api/docs`
   - Web: `npm run dev --workspace=@rp-gishari/web` → `http://127.0.0.1:5173`
9. **Create the first staff account(s)** (real Supabase Auth user + profile; HOD additionally gets an EEE/etc. department membership):
   ```powershell
   npm run bootstrap:staff --workspace=@rp-gishari/api -- --email admin@example.rw --password '<strong-password>' --full-name 'System Admin' --role ADMIN
   npm run bootstrap:staff --workspace=@rp-gishari/api -- --email hod.eee@example.rw --password '<strong-password>' --full-name 'EEE HOD' --role HOD --department-code EEE
   ```
10. **Configure institutional email domain(s):** sign in as ADMIN → **Institution settings** → add real institutional domain(s) (e.g. `institution.ac.rw`), or `PUT /api/v1/admin/settings/institutional-email-domains` with `{ "domains": ["institution.ac.rw"] }`. Until then, claim lookup/start return `503`.
11. **Activate trainees/supervisors:** as HOD/ADMIN register a trainee/supervisor with an institutional email under a configured domain, then use **Activate trainee account** / **Activate supervisor account** on the login page and read the 6-digit OTP from Mailpit (`http://127.0.0.1:54324`) locally.
12. **Use Phase 4 features:** assign a supervisor to the trainee, sign in as the trainee → **My project** to create the project from active chapter templates, upload chapter files (PDF works without LibreOffice) and submit the final book once required chapters are `DONE`. As HOD/ADMIN use **Chapter templates** to configure what new projects receive; as ADMIN use **Institution settings** to change upload/replacement/conversion policy. Staff with project scope use **Projects** to review scoped project lists and open short-lived signed review/download links.

### Connecting to a hosted Supabase project
The ignored local env files in this workspace point the app at the hosted project (`rxdclwuevbtdeduhvfuw`), with migrations `0001`–`0014` applied through the IPv4 session pooler (`aws-0-eu-west-1.pooler.supabase.com:5432`). The direct `db.<ref>.supabase.co` host is IPv6-only on some networks, so use the session pooler connection string from the Supabase dashboard for `DATABASE_URL`. Set `DATABASE_SSL=true` and `DATABASE_SSL_CA_PATH=certs/supabase-prod-ca-2021.crt` so TLS is verified with Supabase's CA (`apps/api/certs/supabase-prod-ca-2021.crt`); `apps/api/.env.example` documents all variables. Push future migrations with:

```powershell
npx supabase db push --remote "postgresql://postgres.<ref>:<db-password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require"
```

The hosted project starts with **no users**: create the first ADMIN/HOD with `npm run bootstrap:staff ...`, then configure real institutional email domain(s) and SMTP in Supabase Auth for OTP delivery. `apps/web/.env` must contain only `VITE_SUPABASE_URL` and the anon/publishable key — never the service-role key or database URL. Rotate the hosted database password and API keys before production use and update the ignored env files afterwards.

### Word-to-PDF conversion
Install LibreOffice (`soffice`) on the API host and set `SOFFICE_BINARY_PATH` if it is not on PATH. Without LibreOffice, PDF uploads work normally, while `.docx` uploads fail explicitly (`503` in `sync` mode; `FAILED` conversion job with a clear `last_error` in `queued` mode) and never replace the current document. `CONVERSION_MODE` env in `apps/api/.env.example` is the process default; the `conversion.mode` institutional setting (`sync` default or `queued`) controls runtime behavior. Real Word conversion remains unverified on this host.

## Core Document Rule (implemented in Phase 4)
Each chapter and each project's final compiled book has **exactly one** current stored document. A corrected submission replaces and deletes the previous file. **No version history, no version archive, no retrieval of replaced files.** A revision counter and metadata-only audit events are allowed.
