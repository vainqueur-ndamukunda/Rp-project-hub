# Phase 3 Plan — Authentication and Academic Administration

**Prerequisite:** Phase 2 local baseline verified (`supabase db reset` applies 0001–0011 cleanly; 11 unit tests + 6 RLS/storage integration tests pass; API health/Swagger and web scaffold run on Node 26).

## Scope (first real feature slice)
1. **Auth/JWT foundation**
   - Supabase Auth is the identity provider. The browser holds the Supabase access token and sends `Authorization: Bearer <JWT>` to NestJS.
   - `SupabaseJwtGuard` verifies signature with `SUPABASE_JWT_SECRET`, checks `sub`/`role = authenticated`, calls `supabase.auth.getUser(token)` to ensure the user is still valid, then loads the active `public.profiles` row keyed to `auth.users.id`.
   - `@CurrentUser()` and `@Roles('ADMIN' | 'HOD' | 'SUPERVISOR' | 'TRAINEE')` decorators/guards; HOD department scoping derived from `department_memberships` (never from client input).
   - `GET /api/v1/auth/me` returns the authenticated profile, role, memberships, and linked trainee/supervisor record (no secrets).
   - Strict `@Throttle` on auth, lookup, and claim endpoints.

2. **Trainee activation by institutional email OTP (Open Decision #8 — CONFIRMED)**
   - Registration number alone **never** claims an account.
   - Flow:
     1. `POST /api/v1/auth/claim/start` `{ registrationNumber }` — rate-limited; verifies an unclaimed trainee exists, checks configured institutional email domain(s), then calls `supabase.auth.signInWithOtp({ email: trainee.institutional_email })` so Supabase Auth sends the OTP to the HOD-pre-registered institutional address (local dev uses Mailpit; production uses institutional SMTP).
     2. Browser calls Supabase Auth `verifyOtp({ email, token, type: 'email' })` directly; the session stays client-side and the backend never sees the OTP.
     3. `POST /api/v1/auth/claim/complete` `{ registrationNumber }` with Bearer JWT — backend verifies `auth.getUser(token)` has a confirmed email matching `trainees.institutional_email`, then in **one transaction** creates `profiles` (role `TRAINEE`), sets `trainees.claimed_profile_id`/`claimed_at`, writes `audit_logs` (`TRAINEE_CLAIMED`). If a profile already exists for that auth user or the trainee is already claimed → 409.
   - `GET /api/v1/trainees/lookup/:registrationNumber` returns a non-sensitive hint (department/programme/technology labels + masked institutional email) only for unclaimed records.
   - Configurable: `auth.institutional_email_domains` in `system_settings` (JSON array). **No RP email domain is invented.** If no domain list is configured, claim is disabled with an explicit 503 so an unconfigured deployment cannot activate accounts. OTP length/expiry/rate limits are Supabase Auth config (`supabase/config.jsonc`), not hardcoded in application logic.

3. **HOD academic administration (own department only; ADMIN global)**
   - `POST /api/v1/hod/trainees` — register a trainee (validates academic offering consistency, unique registration number, institutional email format/domain when configured, HOD's department scope; writes `audit_logs`).
   - `POST /api/v1/hod/trainees/import` — CSV/Excel upload with validation, duplicate detection (against DB and within file), **preview mode** (`dryRun=true` returning valid rows + per-row errors), and commit mode with an error report; no fabricated rows.
   - `GET /api/v1/hod/trainees` — paginated, department-scoped list.
   - `POST /api/v1/hod/supervisors` — register a supervisor (department/programme/technology scope, optional workload override); `GET /api/v1/hod/supervisors`.
   - `POST /api/v1/auth/claim/supervisor/start` + `/complete` — same institutional email OTP activation for supervisors (`employee_number` + verified email links `supervisors.profile_id` and creates a `SUPERVISOR` profile). Supervisors cannot be activated by registration number alone.

4. **Supervisor assignment (individual + bulk)**
   - `POST /api/v1/hod/assignments` `{ traineeId, supervisorId, reason? }` — single transaction: lock supervisor row (`SELECT ... FOR UPDATE`), check active workload against `min(max_workload_override, assignment.max_workload)`, close existing active assignment (`closed_at`, `close_reason`), insert new active assignment, update `projects.supervisor_id` if a project exists, write `audit_logs` + `notifications`. DB trigger `enforce_assignment_eligibility` remains the final guard (active supervisor, same department, matching programme/technology scope).
   - `POST /api/v1/hod/assignments/bulk` `{ items: [...] }` — validates every item within **one transaction**; on any failure rolls back all and returns a structured per-item success/failure report (no partial assignments); on success commits all and returns the report.

5. **Backend authorization posture**
   - All mutations go through NestJS using the service-role DB connection with explicit SQL scoping by role/department/ownership.
   - RLS remains enabled on every user-facing table with default-deny writes as defense-in-depth (no RLS policies are loosened in Phase 3).
   - Every mutation writes an `audit_logs` row with actor, action, entity, and metadata (no secrets or file bytes).

## Configuration (no invented institutional policy)
| Setting | Location | Default | Notes |
|---|---|---|---|
| `auth.institutional_email_domains` | `system_settings` (ADMIN-managed) | `[]` (claim disabled until configured) | Focused question pending; no domain guessed |
| `assignment.max_workload` | `system_settings` | `15` | Technical default, overridable per supervisor |
| `auth.email.otp_length`, `otp_expiry`, `rate_limit.email_sent` | `supabase/config.jsonc` | `6`, `3600`, `30` | Local dev rate limit raised to 30 for realistic claim testing |

## Definition of Done (Phase 3)
- [x] `SupabaseJwtGuard` + RBAC/HOD scoping unit-tested; `GET /auth/me` returns real profile for a valid Supabase JWT and 401 for invalid/expired/absent tokens.
- [x] Trainee + supervisor email-OTP claim flows tested end-to-end against real local Supabase Auth + Mailpit (including wrong OTP, cross-email mismatch, already-claimed 409, and no-domain 503).
- [x] HOD supervisor registration, trainee registration, CSV import (preview + commit + duplicate/error report) tested against real DB. (CSV, not XLSX: Phase 3 accepts CSV as documented in `csv.util.ts` / DTO.)
- [x] Supervisor registration and individual/bulk assignment tested, including eligibility, workload cap, transactional rollback, reassignment, and audit rows.
- [x] RLS integration suite still passes; no direct client writes enabled; `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:integration` all pass.
- [x] `docs/OPEN_DECISIONS.md` and `PROGRESS.md` updated only after tests pass.

## Delivered notes
- Implementation verification (2026-12-28): 30 unit tests (6 files), 16 integration tests (10 Phase 3 + 6 Phase 2 RLS/storage), typecheck and production build pass; browser-verified UI flows on `http://127.0.0.1:5173` against local API/Supabase/Mailpit.
- Additional endpoints delivered for the web UI: `GET /api/v1/hod/reference` (active departments/offerings/programmes/technologies/academic years scoped to the caller) and `GET /api/v1/hod/assignments` (assignment history/current state scoped by department).
- JWT verification supports HS256 (`SUPABASE_JWT_SECRET`) and JWKS-based ES256/RS256 derived from `SUPABASE_URL`; claim-completion routes use `@AllowUnprofiled()` with a verified identity before a `public.profiles` row exists.
- Migration `0013` adds the missing `supervisor_assignments.updated_at` column required by the existing `set_updated_at` trigger.

## Out of scope (later phases)
Project/chapter creation, submission engine (Phase 4), review/annotations/conversion (Phase 5), conversations/notifications UI/repository (Phase 6), hosted deployment (Phase 7).
