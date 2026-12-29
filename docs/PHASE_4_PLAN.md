# Phase 4 Plan — Project and Chapter Management + Submission Engine

**Prerequisite:** Phases 1–3 verified locally (migrations `0001`–`0013`; 30 unit tests; 16 integration tests against real local Supabase/Postgres/Storage/Mailpit; browser-verified Phase 3 UI).

## Scope

1. **Project lifecycle**
   - A claimed `TRAINEE` with an active supervisor assignment creates exactly one final-year project (`POST /api/v1/projects`) with title, abstract and keywords.
   - Academic fields (department, offering, qualification level, academic year) are copied from the trainee record; the supervisor is copied from the active assignment. The client cannot choose them.
   - Project chapters are initialized in the same transaction from **active** `chapter_templates`: offering-specific active templates override the department default when any exist; otherwise the department defaults are copied. No chapter titles are hardcoded in the API or frontend.
   - Project overall status is recomputed from chapters, final book and approvals. Migration `0014` corrects `compute_project_overall_status` so all chapters `DONE` without a final book is `IN_PROGRESS`, not `NOT_STARTED`.
   - Trainee owner edits title/abstract/keywords until the final book is supervisor-approved/publication-approved/published.
   - List/detail endpoints are scoped by role: ADMIN institution-wide, HOD own departments, SUPERVISOR only actively assigned trainees, TRAINEE own project.

2. **Configurable chapter templates**
   - `GET/POST/PATCH /api/v1/chapter-templates` for HOD (own department only) and ADMIN.
   - Templates are copies into a project at creation time; later template edits never rewrite existing projects.

3. **Submission engine (single current document, no version history)**
   - Applies to chapter submissions (`kind = CHAPTER`) and the compiled final book (`kind = FINAL_BOOK`).
   - **Initiate** (`POST /api/v1/chapters/:chapterId/submissions/initiate`, `POST /api/v1/projects/:projectId/final-book/submissions/initiate`):
     - JWT + TRAINEE owner + active assignment + allowed chapter state.
     - Chapter allowed from `NOT_STARTED` or `IN_PROGRESS`; `PENDING` only when `submission.allow_replace_while_pending = true`; `IN_REVIEW` and `DONE` always blocked (`409`). Final book allowed only when every required chapter is `DONE` and the project is not approved/published.
     - Validates extension (from `upload.allowed_extensions`), size (from `upload.max_file_size_bytes`) and optional client MIME against the canonical type.
     - Creates a `staging_uploads` row and a unique path `tmp/{upload_id}/{sanitized_name}`; returns a 2-hour Supabase signed upload URL/token. The client PUTs directly to the private bucket; no storage path is accepted from the client.
   - **Finalize** (`POST /api/v1/chapters/:chapterId/submissions`, `POST /api/v1/projects/:projectId/final-book/submissions` with `{ uploadId }`):
     - Verifies staging ownership/expiry; downloads staged object through Storage API; verifies actual byte length, magic bytes (`%PDF-`; OOXML ZIP with `[Content_Types].xml` + `word/document.xml` for `.docx`), computes SHA-256.
     - Word files are converted to `review.pdf` before any database swap. `conversion.mode = "sync"` (technical default, user-selected configurable default) waits for conversion and swaps immediately; `conversion.mode = "queued"` stores a `submission_conversion_jobs` row and returns `202`; an in-process worker converts and performs the same swap only when the PDF is ready.
     - New object paths use a fresh submission UUID: `{project_id}/{chapter_id|FINAL}/{submission_id}/{name}` plus `review.pdf` for Word.
     - **Transactional swap** locks the staging row and chapter row (`FOR UPDATE`), re-verifies ownership/assignment/state, captures the old current submission, deletes it (cascading review comments/annotations), inserts the new submission with `revision_count = old + 1` (or 1), sets chapter `PENDING`, writes `project_status_history`/`audit_logs`/supervisor notification, enqueues old paths (`REPLACED`) and staging path (`STAGING_EXPIRED`) in `storage_cleanup_queue`, and recomputes project overall status.
     - Failure matrix: validation/conversion errors leave the old document current; new permanent objects are never left unreferenced (queued as `ORPHAN_UPLOAD` if the swap transaction fails); conversion failure marks the staging row `FAILED` and queues staged cleanup. Replaced submission IDs return `404`; there is no version-history table.
   - **Current document metadata/access**:
     - `GET /api/v1/chapters/:chapterId/submission`, `GET /api/v1/projects/:projectId/final-book/submission`, `GET /api/v1/submissions/:id`.
     - `GET /submissions/:id` returns metadata plus short-lived signed URLs (`SIGNED_URL_TTL_SECONDS`, 60–300 s) for the review PDF and original download; authorization is owner trainee, current active supervisor, HOD of the project department, or ADMIN.
     - Conversion job status: `GET /api/v1/conversion-jobs/:id` for the same scopes.

4. **Cleanup worker (single `@nestjs/schedule` mechanism, in-process)**
   - Enabled via `CLEANUP_ENABLED`; interval `CLEANUP_INTERVAL_MS` (default 45 s), batch size, lock minutes, retry cap and backoff from environment/settings.
   - Claims queue rows with `FOR UPDATE SKIP LOCKED`, checks the live-reference guard before deleting, calls Storage `remove()` outside any DB transaction, then marks `DONE` or reschedules with exponential backoff / `DEAD`. A live reference cancels the deletion intent with an alert log.
   - Expires `PENDING` staging uploads past `expires_at` (`EXPIRED` + queue `STAGING_EXPIRED`), reclaims expired queued conversion jobs, and purges old `DONE` queue rows by retention days.

5. **Configurable policy (ADMIN)**
   - `PUT /api/v1/admin/settings/:key` whitelists and validates:
     - `upload.max_file_size_bytes` (1 MB–100 MB; bucket ceiling raised to 100 MB in migration `0014`; default 20 MB),
     - `upload.allowed_extensions` (non-empty subset of `pdf`, `docx`; default both),
     - `submission.allow_replace_while_pending` (boolean; default `false`),
     - `conversion.mode` (`sync` | `queued`; default `sync`).
   - Each update writes an audit log. The Settings page exposes these four policy controls.

6. **Web UI**
   - Trainee **My project**: create project, edit metadata, view chapters/statuses, upload/replace chapter files with progress and finalize feedback, upload final book once chapters are `DONE`, open signed review PDF links, see conversion status.
   - Staff **Projects**: scoped project list and read-only detail for ADMIN/HOD/SUPERVISOR (with submission links where authorised); HOD/ADMIN **Chapter templates** management.
   - Dashboard quick links and navigation updated for the new routes.

## Data changes (migration `0014_phase4_submission_engine.sql`)
- Enum `conversion_job_status` (`PENDING`, `PROCESSING`, `READY`, `FAILED`, `CANCELLED`).
- Table `submission_conversion_jobs` (project/chapter/kind/submission UUID/paths/checksum/status/attempts/locked_until/last_error/timestamps) with one in-flight job per chapter/final book, indexes, `set_updated_at` trigger, RLS enabled with no anon/authenticated policies (backend-only).
- Replace `compute_project_overall_status` to handle all-required-chapters-DONE-without-final-book as `IN_PROGRESS`.
- Raise private `submissions` bucket ceiling to 100 MB while the API enforces the configured policy size.
- Ownership/RLS and status-history function fixes required by the submission engine.

## Explicit non-goals / deferred
- Review workflow actions (open review, comments, annotations, request corrections, approve) are Phase 5.
- `soffice` (LibreOffice) is not installed on this host: Word conversion is implemented as a real `soffice` invocation with isolated profile/temp directory, timeout and clear `503` when unavailable. PDF flows are fully integration-tested; Word conversion integration tests run when `soffice` is present, and failure/queued paths are verified with controlled converter stubs. Phase 5 remains responsible for real Word→PDF conversion verification on a host with LibreOffice.
- Conversations/notifications UI/repository/publication are Phase 6.
- The storage **janitor sweep** (scanning the bucket for unreferenced objects) is **not implemented** in Phase 4; `cleanup.janitor_*` settings remain in the database from Phase 2 for a later phase. Bucket hygiene currently relies on explicit cleanup-queue rows produced by the submission engine and the staging-expiry pass. No janitor environment keys are required.
- A dedicated UI for the submission conversion-job history is not built; the UI shows pending jobs for a project and tracks queued jobs it started until they reach a terminal state. Terminal job rows remain in the database/API for audit.

## Open Decisions status for Phase 4
- **#4** resolved: keep configurable; active default `conversion.mode = "sync"` (implemented queued path also available).
- **#1** remains OPEN: technical defaults 20 MB, `pdf` + `docx` (`.doc` not enabled; `.docx` only Word format supported).
- **#2** remains OPEN (Phase 5 feedback/audit policy).
- **#3** remains OPEN: technical default `submission.allow_replace_while_pending = false` (blocked `PENDING`/`IN_REVIEW`/`DONE`).

## Definition of Done (Phase 4)
- [x] Migration `0014` applies cleanly via `npx supabase db reset`; RLS/storage suite still passes; new table default-deny.
- [x] Project creation/update/list/detail, template initialization and role scoping tested against real Postgres.
- [x] Chapter template CRUD with department scoping tested.
- [x] Submission engine integration tests against real local Supabase Storage/Postgres cover: signed upload URL flow; PDF upload; chapter `PENDING` transition; replacement with new ID, old 404, cascade removal and cleanup worker deletion; `PENDING` replacement policy; concurrent/duplicate finalize protection; invalid extension/MIME/size/magic bytes; expired staging; missing upload; conversion failure leaving old current; queued conversion worker swap; final book gating and `PENDING_APPROVAL`.
- [x] Cleanup worker verified deleting replaced/staged objects, cancelling live-referenced paths, expiring stale staging uploads and retrying failures.
- [x] Unit tests for file validation, conversion argument/error handling, and settings/policy validation pass.
- [x] Web UI for trainee project/submissions, staff projects, chapter templates and policy settings builds and is browser-verified against the real local stack.
- [x] `npm run typecheck`, `npm run build`, `npm test`, `npm run test:integration --workspace=@rp-gishari/api` all pass.
- [x] `PROGRESS.md`, `README.md`, `docs/OPEN_DECISIONS.md` updated only after tests pass.

## Verification evidence (2026-12-30)
- Migration `0014_phase4_submission_engine.sql` applied through `npx supabase db reset`.
- Unit tests: **53 passed** (11 files); integration tests: **27 passed** (3 files: 11 Phase 4, 10 Phase 3, 6 Phase 2 RLS/storage, including `submission_conversion_jobs` default-deny checks and numeric file-size serialization assertions).
- `npm run typecheck` and `npm run build` pass.
- Browser verification against the running local stack: trainee project creation from templates, metadata edit, client-side format rejection, PDF chapter upload with progress/finalize, signed review/download links (HTTP 200), policy-blocked replacement, policy-allowed replacement with revision increment, queued Word upload returning `202` + job polling → `FAILED` with explicit LibreOffice error and dismissal, sync Word upload returning `503` with explicit message; supervisor/HOD/ADMIN project list filters and detail views; HOD template create/conflict/inline edit/deactivate; ADMIN policy controls (size validation/save, formats, replacement rule, conversion mode) and final book upload to `PENDING_APPROVAL` with signed links.
- Not verified on this host: real Word→PDF conversion (LibreOffice/`soffice` is not installed), hosted Supabase, real institutional email delivery, and any browser automation script (UI verified manually in the in-app browser).
