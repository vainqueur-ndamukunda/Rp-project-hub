# RP Gishari — Final-Year Project Supervision and Digital Repository System

A web-based academic management platform for Rwanda Polytechnic – Gishari Campus: trainee registration, supervisor allocation, configurable chapter-based project supervision, single-current-document submission and replacement, remote PDF review with annotations, corrections, approval, messaging, and a searchable repository of approved final books.

> **Status: Phases 1–3 are DONE (tested) locally against the real local Supabase stack; Phase 4 has not started.** Do not treat Phase 4–7 features (projects/chapters, submissions, review/annotations, conversion, conversations, repository) as implemented. Hosted deployment has not been verified. See [PROGRESS.md](PROGRESS.md) for exact test evidence.

## Documentation
- [Architecture](docs/ARCHITECTURE.md) — system design, trust boundaries, submission engine, status machines, assumptions
- [ERD](docs/ERD.md) — full entity relationship diagram, constraints, indexes
- [Migration Plan](docs/MIGRATION_PLAN.md) — ordered SQL migrations, configurable policy settings
- [Open Decisions](docs/OPEN_DECISIONS.md) — institutional decisions (#8 confirmed; others open and configurable)
- [Phase 2 Plan](docs/PHASE_2_PLAN.md) — database/infrastructure scope and DoD
- [Phase 3 Plan](docs/PHASE_3_PLAN.md) — authentication, OTP claim and academic administration scope and DoD
- [Implementation Progress](PROGRESS.md) — phase-by-phase delivery status and test counts

## Implemented Stack
- **Frontend (`apps/web`):** React 19, TypeScript (strict), Vite, Tailwind CSS v4, React Router, TanStack Query, React Hook Form + Zod, `@supabase/supabase-js` (anon key only).
- **Backend (`apps/api`):** NestJS 12 modular REST API, TypeScript (strict), `class-validator`, Supabase JWT verification (HS256 secret or JWKS), RBAC guard, Swagger at `/api/docs`, `@nestjs/throttler`, `@nestjs/schedule` (single in-process cleanup mechanism), `pg` with explicit transactions, Supabase Auth Admin + private Storage.
- **Data & Infra:** local Supabase (Postgres 17, Auth, Storage, Realtime) with SQL migrations `0001`–`0013`, RLS default-deny, private `submissions` bucket.
- **Documents (later phases):** PDF.js viewer, LibreOffice headless (`soffice`) Word-to-PDF conversion via `libreoffice-convert`.

## What Works Today (Phase 3)
- Staff sign-in with Supabase email/password (ADMIN, HOD, SUPERVISOR) and `/api/v1/auth/me` profile loading from the database.
- Institutional email OTP activation for pre-registered trainees and supervisors:
  1. Public lookup by registration/employee number (non-sensitive hint + masked institutional email).
  2. Backend sends a 6-digit OTP via Supabase Auth to the registered institutional email (local dev delivers to Mailpit at `http://127.0.0.1:54324`).
  3. Browser verifies the OTP with Supabase Auth, then `POST /api/v1/auth/claim/complete` (or `/claim/supervisor/complete`) creates the `TRAINEE`/`SUPERVISOR` profile, links the record, and writes an audit log. Registration/employee number alone never claims an account.
  4. If no institutional email domain is configured by an ADMIN, lookup/start return `503` by design.
- ADMIN institution settings: view configurable `system_settings` and update `auth.institutional_email_domains`.
- HOD (own department scope) / ADMIN (institution-wide): register trainees individually or import from CSV (preview dry-run + all-or-nothing commit + per-row error report), register supervisors, assign/reassign supervisors individually or in bulk (single transaction, workload cap, eligibility checks, rollback report, audit rows), and view scoped reference data/trainees/supervisors/assignments.
- Role-appropriate dashboards for ADMIN, HOD, SUPERVISOR and TRAINEE.

Open Decisions #1–#7 and #9–#10 remain configurable placeholders in `system_settings`; no RP policy values or email domains are hardcoded. No document version history will be implemented (replacement deletes the old file) in later phases.

## Environment Requirements
- **Node** >= 22.12 (`.nvmrc` pins the locally verified `26.13.0`).
- **Docker Desktop** and the local **Supabase CLI** (`supabase@3.8.0` is a root devDependency).
- **LibreOffice (`soffice`)** on the API host/container for Word-to-PDF conversion — required for Phase 5, not currently installed on this machine.
- Supabase project credentials for deployment; **service-role key and database URL stay on the backend only** and never go in `apps/web/.env`.
- Local stack ports: API `http://127.0.0.1:54321`, Postgres `127.0.0.1:54322`, Studio `http://127.0.0.1:54323`, Mailpit `http://127.0.0.1:54324`, NestJS API `http://localhost:3000`, web dev server `http://127.0.0.1:5173`.

## Setup (Local)

1. **Runtime:** Node >= 22.12 (`.nvmrc`), Docker Desktop running, and Supabase CLI available.
2. **Install:** `npm install`
3. **Start local Supabase:** `npx supabase start` (or `npm run db:start`). The local Auth config includes a custom magic-link template (`supabase/templates/magic_link.html`) that renders the 6-digit `{{ .Token }}` OTP; emails are captured by Mailpit.
4. **Apply migrations and institutional seed:** `npx supabase db reset` (or `npm run db:reset`). Applies `supabase/migrations/0001`–`0013`; seeds only supplied institutional reference data/settings and zero fabricated users, trainees, supervisors or projects.
5. **Configure environment:** copy `.env.example` → `.env`, `apps/api/.env.example` → `apps/api/.env`, and `apps/web/.env.example` → `apps/web/.env`. Fill in the local keys printed by `npx supabase status -o env` (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `DATABASE_URL`). Never commit `.env` files. The root `.env` in this workspace points at a hosted Supabase project from earlier setup — rotate those credentials before any hosted use; local development uses `apps/api/.env` and `apps/web/.env`.
6. **Build, typecheck and unit tests:** `npm run build`, `npm run typecheck`, `npm test`.
7. **Integration tests (real local Supabase + Mailpit):** `npm run test:integration --workspace=@rp-gishari/api` (starts the Nest app in-process, connects to local Postgres/Auth/Storage/Mailpit; skips cleanly if env is missing).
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

### Word-to-PDF conversion (Phase 5)
Install LibreOffice (`soffice`) on the API host and set `SOFFICE_BINARY_PATH` if it is not on PATH. Conversion tests in Phase 5 require `soffice`.

## Core Document Rule (applies to later phases)
Each chapter and each project's final compiled book has **exactly one** current stored document. A corrected submission replaces and deletes the previous file. **No version history, no version archive, no retrieval of replaced files.** A revision counter and metadata-only audit events are allowed.
