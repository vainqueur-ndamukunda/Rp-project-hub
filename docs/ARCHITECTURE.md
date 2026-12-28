# RP Gishari — Final-Year Project Supervision and Digital Repository System
## Architecture Document (Phase 1)

Status: **Proposed — not yet implemented or tested**
Scope: Rwanda Polytechnic, Gishari Campus first. Campuses/departments/programmes/technologies/qualification levels are modelled for future expansion; no multi-campus administration UI or permissions are built now.

---

## 1. Inspection Findings

| Item | Finding |
|---|---|
| Existing codebase | `C:\Users\ndamu\OneDrive\Documents\Default Project` is empty (no hidden files, no git repo). Nothing to preserve or migrate. |
| Local runtime | Node `v20.20.2`, npm `10.8.2`, git `2.55.0`, Docker Desktop binary present. |
| Missing host dependency | `soffice` (LibreOffice) is **not** installed on this host. Required for Word-to-PDF conversion; must be installed on the API host/container before Phase 5 can be verified. |
| Database tooling | `psql` / Supabase CLI not detected yet. Local Supabase stack feasibility (Docker daemon running) must be verified at the start of Phase 2. |
| Reference platform | `https://logbook.rp.ac.rw/` is used only for the documented operational principles. Its authenticated internals were not inspected; no exact feature-copy claim is made. |

### Verified package/API facts (checked against official docs and npm registry)

| Package / API | Verified fact | Architectural consequence |
|---|---|---|
| `@nestjs/core` 12.7.6 | `engines.node >= 20`; peer deps Nest common 12 | Works on local Node 20.20.2. |
| `@nestjs/throttler` 6.8.0 | `engines.node ^20.19 \|\| ^22.12 \|\| >=24`; `ThrottlerModule.forRoot({ throttlers: [...] })`, `@Throttle({ default: { limit, ttl } })` (ttl in ms) | Rate-limit auth, claim, lookup, initiate, finalize. |
| `@nestjs/schedule` 12.0.5 | `engines.node >= 20.19`; peer Nest 11/12 | Chosen background worker mechanism (in-process). |
| `@supabase/supabase-js` 2.121.0 | `engines.node >= 22` | Target **Node 22 LTS** for dev/prod, or pin `2.49.x` for Node 20. Decision documented in README. |
| `pdfjs-dist` 6.5.438 | `engines.node >= 22.13 \|\| >= 24` | Same Node 22 LTS target (or pin 4.x for Node 20). |
| `libreoffice-convert` 1.9.1 | `convertAsync(document, format, filter, options)`; options include `fileName`, `execOptions`, `sofficeBinaryPaths`, `profileTemplate`; requires `soffice` installed; sets `convertAsync = util.promisify(convert)` | Use isolated per-job temp dir + dedicated LibreOffice user profile + timeout; verify conversion exit and output PDF before swap. |
| Supabase `storage.from(bucket).createSignedUploadUrl(path)` | Valid for **2 hours**; returns signed upload URL + token; browser uses `uploadToSignedUrl(path, token, file)` | Unique staging path per upload; never upsert; token returned only to authorized owner. |
| Supabase `storage.from(bucket).createSignedUrl(path, expiresIn)` | `expiresIn` in seconds (60–300 used here); supports `download` option | Short-lived view/download links only; never `getPublicUrl`. |
| Supabase `storage.from(bucket).remove(paths)` | Returns array of deleted `FileObject` entries; deprecated fields may be absent | Compare returned `name`/`path` values against requested paths; handle partial batches per path. |

Note: Additional packages (e.g. CSV/Excel parsing, PDF annotation overlay, zip inspection) will be verified against npm/official docs **before** they are added in their respective phases.

---

## 2. Proposed Architecture

### 2.1 Monorepo layout (npm workspaces)

```
/
├── apps/
│   ├── api/                     # NestJS 12 REST API + in-process scheduler/worker
│   │   ├── src/
│   │   │   ├── modules/         # auth, users, campuses, departments, programmes,
│   │   │   │                    # technologies, qualification-levels, academic-years,
│   │   │   │                    # trainees, supervisors, assignments, projects,
│   │   │   │                    # chapters, submissions, reviews, repository,
│   │   │   │                    # conversations, messages, notifications,
│   │   │   │                    # audit-logs, storage-cleanup, supabase, common
│   │   │   ├── common/          # guards, decorators, filters, interceptors, pagination
│   │   │   └── worker/          # cleanup worker, janitor, conversion runner
│   │   └── test/                # unit co-located (*.spec.ts), integration/, e2e/
│   └── web/                     # React + TypeScript (strict) + Vite + Tailwind
│       └── src/
│           ├── app/, router/, providers/, layouts/
│           ├── components/      # ui, forms, tables, dialogs, charts, document-viewer
│           ├── features/        # one folder per domain
│           ├── hooks/, lib/, utils/, types/, styles/
├── supabase/
│   ├── migrations/              # numbered SQL migrations (single source of truth)
│   ├── seed/                    # institutional reference data only
│   └── config.toml              # local Supabase stack config
├── docs/                        # this architecture, ERD, migration plan, decisions, phase plans
├── .env.example                 # root documentation of variables (no secrets)
├── README.md
└── PROGRESS.md
```

No `packages/shared` initially: shared enums/contracts are generated/documented from the API Swagger schema and mirrored in `apps/web/src/types`, avoiding an extra build step. If duplication becomes material, introduce a shared package in a later phase.

### 2.2 Trust boundaries

```
Browser (Supabase Auth session JWT)
   │  Authorization: Bearer <Supabase access token>
   ▼
NestJS API (verifies JWT, loads profile, enforces RBAC + department/ownership guards)
   ├── PostgreSQL (service-role DB connection; RLS bypassed for backend, enabled for
   │               anon/authenticated as defense-in-depth; explicit SQL scoping everywhere)
   ├── Supabase Storage API (service role only: download staged object, upload permanent
   │                         object, create short-lived signed view URLs, remove queued paths)
   └── Supabase Auth Admin API (service role only: create/invite users, link claims)
   ▲
   │  Signed upload URL (2h, unique staging path, no upsert)
Browser ── direct PUT to private bucket `submissions` staging path
```

Key decisions:
1. **Identity** is Supabase Auth. The browser signs in with Supabase Auth and sends the access token to NestJS. NestJS verifies the token (JWT signature via `SUPABASE_JWT_SECRET`, plus `auth.getUser(token)` where needed) and resolves the `profiles` row keyed to `auth.users.id`.
2. **All business data access goes through NestJS.** The browser never calls PostgREST directly. RLS is still enabled on every user-facing table with default-deny writes and relationship-scoped read policies, so a leaked anon/authenticated token cannot bypass authorization.
3. **Service-role key and `DATABASE_URL` live only in the API environment.** `.env.example` contains placeholders only.
4. **Storage is private.** No `getPublicUrl`, no public bucket. Client receives a short-lived signed URL only from `GET /submissions/:id` (60–300 s) after authorization. No endpoint accepts a storage path from the client; all paths are derived from database rows.
5. **Supabase Realtime** is used only for authenticated notifications/messages scoped to the recipient's `profile_id` via RLS (never on public repository pages or department monitoring screens).

### 2.3 Background work — one mechanism

**Chosen mechanism: `@nestjs/schedule` in-process scheduled jobs inside the API process.** No separate worker container and no second scheduler.

- Cleanup worker: every 45 s (configurable `CLEANUP_INTERVAL_MS`), claims queue rows with `FOR UPDATE SKIP LOCKED`, releases the transaction, calls Storage `remove()` outside any transaction, then marks `DONE` or reschedules in a short second transaction. Multiple API replicas are safe because claiming is row-locked.
- Reconciliation janitor: daily (`CLEANUP_JANITOR_CRON`), lists bucket objects via Storage API, skips objects younger than grace period, compares against `project_submissions` + `staging_uploads`, enqueues unreferenced objects as `ORPHAN_UPLOAD` (never deletes directly), honours a safety-cap percentage and alerts if exceeded.
- Word-to-PDF conversion: runs inside the finalize flow as an isolated child process with per-job temp directory, dedicated LibreOffice profile, timeout, and memory limit. `CONVERSION_MODE` is configurable (`sync` default for deterministic vertical-slice verification; `queued` path applies the DB swap only when `conversion_status = READY`). Pending institutional confirmation (Open Decision #4).

### 2.4 Submission engine (critical)

**Principle:** each chapter and each project's final compiled book has exactly **one** current stored document. Replacement deletes the previous file. No version archive, no version-history UI, no retrieval of replaced files. A `revision_count` counter and metadata-only audit event are permitted.

Storage layout (private bucket `submissions`):
- Staging: `tmp/{upload_id}/{sanitized_name}` (tracked in `staging_uploads`, expired by janitor; signed upload URL valid 2 h).
- Permanent chapter submission: `{project_id}/{chapter_id}/{submission_uuid}/{sanitized_name}`; if Word, also `{project_id}/{chapter_id}/{submission_uuid}/review.pdf`.
- Permanent final book: `{project_id}/FINAL/{submission_uuid}/{sanitized_name}` (+ `review.pdf` if Word).

Flow:
1. **Initiate** `POST /chapters/:id/submissions/initiate` — JWT, TRAINEE, project ownership, active assignment, chapter status in `NOT_STARTED | IN_PROGRESS` (configurable policy for `PENDING`, default blocked), validate extension/MIME/size against `system_settings`, create `staging_uploads` row and unique staging path, return `upload_id`, signed upload URL, token, expiry.
2. **Upload** — browser PUTs directly to staging path with progress.
3. **Finalize** `POST /chapters/:id/submissions` with `upload_id` — verify staging row ownership/expiry, download staged object via Storage API, verify size, magic bytes (`%PDF-` for PDF; ZIP/OOXML signature + required entries for `.docx`; `.doc` OLE2 only if enabled by policy), compute SHA-256, upload to new unique permanent path; convert Word to `review.pdf` **before** the swap (on failure: delete staged + new permanent files, return 422, old document untouched).
4. **Transactional swap** — one PostgreSQL transaction (service role):
   ```sql
   BEGIN;
   SELECT ... FROM project_chapters WHERE id = $1 FOR UPDATE; -- serializes concurrent submits
   -- re-verify ownership, active assignment, allowed status
   -- capture old project_submissions row (original_path, review_pdf_path)
   DELETE FROM project_submissions WHERE id = $old_id; -- cascades review_comments + annotations
   INSERT INTO project_submissions (new UUID, revision_count = old + 1, ...);
   UPDATE project_chapters SET status = 'PENDING';
   INSERT INTO project_status_history (...);
   INSERT INTO audit_logs (SUBMISSION_REPLACED, metadata only — no file bytes/coordinates);
   INSERT INTO storage_cleanup_queue (old paths + staging path, reason REPLACED/CONVERSION_TEMP);
   INSERT INTO notifications (supervisor: new submission / corrected submission);
   -- recompute projects.overall_status; record transition if changed
   COMMIT;
   ```
   New submission UUID guarantees old annotations cannot attach to the replacement. Cleanup intent commits atomically with the swap.
5. **Post-commit** — worker deletes queued objects via Storage API only (never SQL `DELETE` on `storage` schema). If the transaction fails after the new object was written, enqueue the new path as `ORPHAN_UPLOAD` (best-effort separate insert) so the old document remains current and no orphan remains.
6. **Access** — `GET /chapters/:id/submission` (current metadata) and `GET /submissions/:id` (metadata + short-lived signed URL of `review_pdf_path` for PDF.js; download of original where permitted). A replaced submission ID returns **404**.

Failure matrix (all leave old document readable):
| Failure | Outcome | Recovery |
|---|---|---|
| Staging upload fails | Old unchanged | Client retries; staging TTL purge |
| Validation / magic-byte fails | Old unchanged | Delete staged object, 422 |
| Conversion fails / times out | Old unchanged | Delete staged + temp files, 422 |
| DB transaction fails | Old unchanged | Enqueue new file as `ORPHAN_UPLOAD` |
| Old-file deletion fails after commit | New is current | Queue retry/backoff → DEAD + alert |
| Process crash mid-flow | Consistent via transaction | Janitor reconciles |

Cleanup queue retry: `FOR UPDATE SKIP LOCKED` claim (short txn: `PROCESSING`, `locked_until = now() + 5 min`, `attempts + 1`), `remove()` outside txn, short finalize txn (`DONE` or `next_attempt_at` with exponential backoff + jitter capped at 1 h; after `max_attempts` (10) → `DEAD` + alert). Reclaim `PROCESSING` rows whose `locked_until` has passed. Live-reference guard: before each deletion check `project_submissions` for `original_path` or `review_pdf_path`; if matched → `CANCELLED` + alert (defect). Idempotency: "object not found" is success; compare per-path results from `remove()`. Admin-only `GET /admin/cleanup/dead` and `POST /admin/cleanup/:id/retry` write audit logs; queue contents are never exposed to other roles.

### 2.5 Status machines

Chapter statuses: `NOT_STARTED`, `PENDING`, `IN_PROGRESS`, `IN_REVIEW`, `DONE`.

| Event | From | To |
|---|---|---|
| First upload | NOT_STARTED | PENDING |
| Supervisor opens review | PENDING | IN_REVIEW |
| Supervisor requests corrections | IN_REVIEW | IN_PROGRESS |
| Corrected upload | IN_PROGRESS | PENDING |
| Supervisor approves | IN_REVIEW | DONE |

Every transition writes `project_status_history` (previous, new, actor, timestamp, reason) and an audit event where applicable. Overall project status is computed from chapter statuses + final-approval data via a single server-side function; completion requires all required chapters `DONE`, submitted final compiled book, final supervisor approval, and any configured additional publication approval (not invented — configurable, Open Decisions #6 and #10).

### 2.6 RBAC summary (enforced in NestJS guards, SQL scoping, RLS, storage policies)

| Role | Scope |
|---|---|
| ADMIN | Institutional administration, settings, users/HODs, audit logs, DEAD queue retry. No private conversation reads unless policy allows (configurable, default deny). |
| HOD | Own department only: trainee registration/import, supervisor registration, individual/bulk assignment, workloads, progress monitoring, chapter templates. No private conversation reads unless policy allows (default deny). |
| SUPERVISOR | Only trainees with an active assignment to them: review, feedback, annotations, correction requests, chapter/final approval, messaging. |
| TRAINEE | Own account activation, own project/chapters/submissions, read own feedback, message active supervisor, repository search. Cannot change assignments or approve own work. |

Frontend role checks are usability-only.

### 2.7 Standard API conventions

- Global prefix `/api/v1`; Swagger at `/api/docs`.
- Error shape: `{ statusCode, message, error, timestamp, path }`.
- Success shape: single objects returned directly; lists as `{ data: T[], meta: { page, limit, total, sort, filter } }` (documented in Swagger).
- Error codes for submissions: 400 invalid input · 403 forbidden · 409 chapter state / concurrent swap · 413 too large · 415 unsupported type · 422 corrupt file or conversion failed.
- All list endpoints support `page`, `limit`, `sort`, filters; DTO validation via `class-validator`/`class-transformer`; Zod for frontend forms; centralized exception filter with safe messages.
- Rate limiting (`@nestjs/throttler`): strict limits on auth, claim, `/trainees/lookup/:registrationNumber`, initiate, finalize.

### 2.8 Institutional data model alignment

Represented as separate, related entities: `campuses` → `departments` → (`programmes` XOR `technologies`) × `qualification_levels` through `academic_offerings`, plus `academic_years`. Supplied initial structure (seed data only, no invented policy):

- **EEE**: Electrical Technology; Electronics and Telecommunication Technology
- **Building Construction**: Building Construction
- **Automobile Mechanical Engineering**: Automobile Mechanical Engineering
- **AME**: Agricultural Mechanical Technology (AMT); Irrigation and Drainage Technology (IDT)
- **Bachelor of Technology pathways**: BTech in EEE (Electronics), BTech in AMT, BTech in IDT

Where an official qualification label or relationship is unclear (e.g., whether the named technologies are Diploma or BTech offerings, and the exact department affiliation of the BTech pathways), the mapping is stored in `academic_offerings` and `system_settings` as **configurable seed data** and flagged in `docs/OPEN_DECISIONS.md` (#9) for confirmation. No classification is invented.

---

## 3. Explicit Assumptions (technical, not institutional policy)

1. **One active final-year project per trainee** (`UNIQUE(trainee_id)` on `projects`, initially). If a trainee may retake with a new project, relax to a partial unique index + configurable flag.
2. **Workload limit** is a configurable integer in `system_settings` (default `MAX_SUPERVISOR_WORKLOAD`), overridable per supervisor.
3. **Assignment compatibility** means the supervisor's department matches the trainee's department; programme/technology compatibility is checked when a supervisor has recorded programme/technology scopes (otherwise department-level eligibility applies). Exact compatibility rules are configurable and need institutional confirmation.
4. **Final-book review** uses the same submission engine with `kind = FINAL_BOOK` and one current row per project.
5. **Node 22 LTS** is the target runtime so current `@supabase/supabase-js` and `pdfjs-dist` work; if Node 20 must be kept, pin `@supabase/supabase-js@2.49.x` and `pdfjs-dist@4.x` (to be verified at install time).
6. **Frontend PDF annotation layer** will be built on `pdfjs-dist` with a custom canvas/DOM overlay storing normalized page coordinates, selected text, and comments; a third-party annotation package will only be adopted after API verification.

## 4. Missing / Unresolved Requirements

All 10 items in Section 21 of the master prompt remain **OPEN** and are tracked in `docs/OPEN_DECISIONS.md`. Every one is represented by a configurable setting; no institutional policy is hardcoded. The most immediate blocker for Phase 3 is **trainee identity verification method** (email OTP vs HOD invitation).

## 5. Phase Gates

Each phase is declared complete only after its documented DoD and automated tests pass. No UI button is shown as functional until wired to a real endpoint; no dashboard number is hardcoded.
