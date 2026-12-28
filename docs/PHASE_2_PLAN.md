# Phase 2 Plan — Database and Infrastructure

**Prerequisite:** Phase 1 architecture, ERD, migration plan and open-decision register reviewed. No application code was written in Phase 1.

## Objectives
1. Bootstrap the monorepo scaffolding (`npm workspaces`, `apps/api`, `apps/web`, TypeScript strict configs) with **no feature code** yet.
2. Create `supabase/migrations/0001`–`0011` and apply cleanly on a fresh local Supabase database (`supabase db reset`).
3. Configure Supabase Auth (email provider), private `submissions` storage bucket, and RLS policies on all user-facing tables.
4. Implement the backend database access layer (`pg` pool, transaction helper, migration-aware typed query layer, `SupabaseModule` for service-role Auth Admin & Storage) and the `storage_cleanup_queue` foundation (schema + claim/reclaim/retry helpers, worker wired in Phase 4).
5. Document `.env.example` files with no secrets and verify local infrastructure requirements.

## Steps
1. **Environment check:** verify Docker daemon, install/enable Supabase CLI, decide Node 22 LTS (or pin Node-20-compatible SDK versions), verify `soffice` availability plan for Phase 5.
2. **Workspace bootstrap:** root `package.json` with workspaces, `apps/api` (NestJS 12, `@nestjs/config`, `@nestjs/swagger`, `@nestjs/throttler`, `@nestjs/schedule`, `pg`, `@supabase/supabase-js`, `class-validator`, `class-transformer`), `apps/web` (React 18+, Vite, TypeScript strict, Tailwind, React Router v6+, TanStack Query, RHF, Zod, Lucide React, `@supabase/supabase-js`), shared tsconfig strict settings. Verify every package version and Node engine before installing.
3. **Migrations 0001–0007:** extensions/enums, institutional structure, users/academic records, assignments/projects, submissions/review/queue, communication/notifications, repository/audit.
4. **Migrations 0008–0010:** functions/triggers, RLS enablement & policies, private storage bucket + storage RLS.
5. **Migration 0011:** seed supplied RP Gishari institutional structure only (campus, 4 departments, programmes, technologies, qualification levels, BTech pathways, academic years, configurable chapter templates). No fake users, projects, or dashboard figures.
6. **Backend DB layer:** `SupabaseModule` (service-role client for Auth/Storage), `DatabaseModule` (`pg.Pool`, `withTransaction<T>()` with `SELECT ... FOR UPDATE` support), `ConfigModule` with validated env schema, global exception filter and response shape.
7. **Cleanup queue foundation:** SQL helpers for claim (`FOR UPDATE SKIP LOCKED`), reclaim expired `locked_until`, backoff calculation, live-reference guard; unit tests for these helpers with an isolated test DB. Queue worker scheduling is enabled in Phase 4 (single `@nestjs/schedule` mechanism).
8. **RLS and storage tests:** automated test suite executing queries as `anon`, `authenticated` (trainee/supervisor/HOD/admin tokens), and `service_role`; verify default-deny writes, participant-only conversation reads, no policies on `storage_cleanup_queue`, private bucket with no public URL.
9. **Docs:** `.env.example` (root, api, web) with placeholders only; update `PROGRESS.md` only after tests pass.

## Definition of Done (Phase 2) — verified
- [x] `supabase db reset` applies all migrations cleanly on a fresh database with no manual table creation.
- [x] Supplied institutional seed data present; zero fabricated academic/user/project data.
- [x] RLS enabled on all user-facing tables; anon/authenticated/service-role policy tests pass.
- [x] `submissions` bucket exists and is private; no public URL policies; signed URL APIs verified against a test object.
- [x] `storage_cleanup_queue` schema + claim/reclaim/live-reference guard tested.
- [x] `.env.example` files documented with no secrets.
- [x] `npm run build` (api + web) and `npm test` pass.

Re-verified during Phase 3 (2026-12-28): migrations `0001`–`0013` apply cleanly via `npx supabase db reset`; Phase 2 RLS/storage integration suite passes 6/6 via `npm run test:integration --workspace=@rp-gishari/api`; cleanup-queue helper unit tests pass.

## Phase 3 Preview (after Phase 2 DoD)
Auth/JWT guard, trainee claim flow (pending Open Decision #8), HOD trainee registration + CSV/Excel import with validation/duplicate detection/preview/error report, supervisor management, individual and bulk supervisor assignment (single transaction, success/failure report), first end-to-end claim + assignment tests.
