# Open Institutional Decisions (Section 21)

**Rule:** Do not invent institutional policy. Every item not explicitly confirmed below remains OPEN. Technical defaults in `system_settings` are conservative implementation placeholders and must not be presented as confirmed RP policy. Ask **one focused question** at a time as the relevant phase begins; record the answer here and update the setting/configuration.

**Current state (2026-12-28):** #4 is now configurable default `sync`; #8 is CONFIRMED; #1–#3, #5–#7 and #9–#10 remain OPEN and configurable. No institutional email domain is seeded: `auth.institutional_email_domains` defaults to `[]`, so claim activation stays disabled with an explicit `503` until an ADMIN saves real domain(s) in Institution settings.

| # | Decision | Why it matters | Configurable default (technical only) | Status |
|---|---|---|---|---|
| 1 | Maximum file size and allowed Word formats (`.docx` only or also `.doc`) | Drives upload limits, magic-byte validation, conversion support | 20 MB; `.pdf`, `.docx` | OPEN |
| 2 | Keep a text-only audit summary of replaced supervisor feedback? | Privacy/audit policy; must never contain file data or coordinates | `false` (metadata only) | OPEN |
| 3 | May a trainee replace a file while chapter is `PENDING`? | Affects submission state machine and concurrent-upload rules | `false` (block `PENDING`, `IN_REVIEW`, `DONE`) | OPEN |
| 4 | Synchronous or queued Word-to-PDF conversion? | Affects swap timing and user feedback | `sync` isolated job inside finalize; swap only when `READY`; `queued` selectable at `conversion.mode` | **ANSWERED (2026-12-28): Keep configurable, default `sync`.** Both `sync` and `queued` paths implemented in Phase 4; `conversion.mode` defaults to `"sync"`. |
| 5 | Cleanup retry cap, backoff ceiling, DONE retention, janitor grace period & safety cap, worker host | Queue reliability and storage cost | 10 attempts, 1 h backoff cap, 7 d DONE retention, 24 h janitor grace, 20 % cap; **in-process `@nestjs/schedule`** (chosen technical mechanism) | OPEN (policy values) / PROPOSED (worker host) |
| 6 | Publication approval steps and repository visibility (public vs authenticated-only) | Determines who can search/download and which approvals gate publication | `authenticated` only; configurable approval steps | OPEN |
| 7 | Do HODs or Administrators ever read private conversations? | Privacy boundary for messages | `false` (participants only) | OPEN |
| 8 | Trainee/supervisor activation identity verification: institutional email verification or HOD-issued invitation? | Required to complete claim flow (Section 9.1); registration/employee number alone must never claim an account | `institutional_email_otp`; allowed domains `[]` until ADMIN configures real domain(s) | **CONFIRMED: Institutional email OTP** (2026-12-26). HOD pre-registers institutional email; trainee/supervisor verifies OTP sent to that address before linking the Supabase Auth account. Institutional email domain, OTP expiry/length/rate limits remain configurable; no RP domain is hardcoded or seeded. |
| 9 | Official qualification labels and uncertain programme/technology relationships (including BTech pathway department affiliation and Diploma vs BTech mapping) | Needed to finalise `academic_offerings` and supervisor eligibility | Seeded with supplied names, relationships left configurable | OPEN |
| 10 | Final approval sequence: supervisor only, HOD only, or supervisor → HOD | Gates final book acceptance and repository publication | Configurable sequence, default `["SUPERVISOR","HOD"]` pending confirmation | OPEN |

### Additional assumptions to confirm (not institutional policy, but product scope)
- One active final-year project per trainee (see `docs/ARCHITECTURE.md` §3).
- Supervisor compatibility: department match, plus programme/technology match when the supervisor has recorded such a scope.
- Supervisor workload limit default (configurable).

### Focused questions resolved
**#4 — Conversion mode (2026-12-28):** Answer: "Keep configurable, default sync". Both modes are implemented; `conversion.mode` is editable by ADMIN in Institution settings and defaults to `"sync"`. No institutional policy beyond the configurable default is implied.

**#8 — Institutional email OTP confirmed and implemented.** Phase 3 enforces OTP verification sent to the HOD-pre-registered institutional email for both trainees and supervisors; registration/employee number alone never activates or claims an account, and no HOD invitation activation path is offered. An ADMIN must configure `auth.institutional_email_domains` (empty by default, claim returns `503` until configured). Remaining decisions will be asked one at a time as their phases begin.
