# RP Gishari — Entity Relationship Diagram (Phase 1 Design)

All primary keys are `uuid`. All tables carry `created_at timestamptz` (and `updated_at timestamptz` where mutable). FKs are `ON DELETE RESTRICT` unless noted. ENUM types are created in migration `0001`.

## Mermaid ERD

```mermaid
erDiagram
  CAMPUSES ||--o{ DEPARTMENTS : contains
  DEPARTMENTS ||--o{ PROGRAMMES : offers
  DEPARTMENTS ||--o{ TECHNOLOGIES : offers
  QUALIFICATION_LEVELS ||--o{ ACADEMIC_OFFERINGS : classifies
  PROGRAMMES ||--o{ ACADEMIC_OFFERINGS : "XOR with technology"
  TECHNOLOGIES ||--o{ ACADEMIC_OFFERINGS : "XOR with programme"
  DEPARTMENTS ||--o{ ACADEMIC_OFFERINGS : owns
  DEPARTMENTS ||--o{ CHAPTER_TEMPLATES : configures
  ACADEMIC_OFFERINGS ||--o{ CHAPTER_TEMPLATES : "optional override"
  ACADEMIC_YEARS ||--o{ TRAINEES : cohorts

  AUTH_USERS ||--o| PROFILES : "auth.users(id)"
  PROFILES ||--o{ DEPARTMENT_MEMBERSHIPS : scoped_to
  DEPARTMENTS ||--o{ DEPARTMENT_MEMBERSHIPS : has
  PROFILES ||--o| TRAINEES : "claimed_profile_id (unique)"
  PROFILES ||--o| SUPERVISORS : "profile_id (unique)"
  DEPARTMENTS ||--o{ TRAINEES : enrolls
  ACADEMIC_OFFERINGS ||--o{ TRAINEES : enrolled_in
  DEPARTMENTS ||--o{ SUPERVISORS : employs

  TRAINEES ||--o{ SUPERVISOR_ASSIGNMENTS : assigned
  SUPERVISORS ||--o{ SUPERVISOR_ASSIGNMENTS : supervises
  PROFILES ||--o{ SUPERVISOR_ASSIGNMENTS : "assigned_by"
  TRAINEES ||--o| PROJECTS : "one active project (assumption)"
  SUPERVISORS ||--o{ PROJECTS : "supervisor snapshot"
  DEPARTMENTS ||--o{ PROJECTS : belongs_to
  ACADEMIC_OFFERINGS ||--o{ PROJECTS : classified_as
  ACADEMIC_YEARS ||--o{ PROJECTS : academic_year
  PROJECTS ||--o{ PROJECT_CHAPTERS : initialized_from
  CHAPTER_TEMPLATES ||--o{ PROJECT_CHAPTERS : template

  PROJECTS ||--o{ STAGING_UPLOADS : stages
  PROJECT_CHAPTERS ||--o{ STAGING_UPLOADS : stages
  PROJECT_CHAPTERS ||--o| PROJECT_SUBMISSIONS : "one current chapter doc (UNIQUE chapter_id)"
  PROJECTS ||--o{ PROJECT_SUBMISSIONS : "one current FINAL_BOOK (partial unique)"
  PROFILES ||--o{ PROJECT_SUBMISSIONS : "submitted_by = project trainee"
  PROJECT_SUBMISSIONS ||--o{ REVIEW_COMMENTS : "general feedback (cascade)"
  PROJECT_SUBMISSIONS ||--o{ ANNOTATIONS : "direct annotations (cascade)"
  PROFILES ||--o{ REVIEW_COMMENTS : author
  PROFILES ||--o{ ANNOTATIONS : author
  PROJECT_SUBMISSIONS ||--o{ STORAGE_CLEANUP_QUEUE : "enqueued paths (no FK, path string)"

  PROJECTS ||--o{ PROJECT_STATUS_HISTORY : transitions
  PROJECT_CHAPTERS ||--o{ PROJECT_STATUS_HISTORY : transitions
  PROFILES ||--o{ AUDIT_LOGS : actor

  PROJECTS ||--o{ CONVERSATIONS : "optional link"
  CONVERSATIONS ||--o{ CONVERSATION_MEMBERS : members
  PROFILES ||--o{ CONVERSATION_MEMBERS : participates
  CONVERSATIONS ||--o{ MESSAGES : contains
  PROFILES ||--o{ MESSAGES : sends
  PROFILES ||--o{ NOTIFICATIONS : receives

  PROJECTS ||--o| REPOSITORY_PUBLICATIONS : "at most one"
  PROJECT_SUBMISSIONS ||--o| REPOSITORY_PUBLICATIONS : "approved final book only"
  REPOSITORY_PUBLICATIONS ||--o{ PUBLICATION_APPROVALS : "configurable steps"

  CAMPUSES {
    uuid id PK
    text name
    text code UK
    boolean is_active
  }
  DEPARTMENTS {
    uuid id PK
    uuid campus_id FK
    text name
    text code UK
    boolean is_active
  }
  PROGRAMMES {
    uuid id PK
    uuid department_id FK
    text name
    text code UK
    boolean is_active
  }
  TECHNOLOGIES {
    uuid id PK
    uuid department_id FK
    text name
    text code UK
    boolean is_active
  }
  QUALIFICATION_LEVELS {
    uuid id PK
    text name
    text code UK
    boolean is_active
  }
  ACADEMIC_OFFERINGS {
    uuid id PK
    uuid department_id FK
    uuid programme_id FK "nullable, XOR technology_id"
    uuid technology_id FK "nullable, XOR programme_id"
    uuid qualification_level_id FK
    boolean is_active
  }
  ACADEMIC_YEARS {
    uuid id PK
    text label UK
    date starts_on
    date ends_on
    boolean is_active
  }
  CHAPTER_TEMPLATES {
    uuid id PK
    uuid department_id FK
    uuid academic_offering_id FK "nullable override"
    int position
    text title
    boolean is_required
    boolean is_active
  }
  PROFILES {
    uuid id PK "references auth.users(id)"
    text full_name
    text email
    user_role role
    boolean is_active
  }
  DEPARTMENT_MEMBERSHIPS {
    uuid id PK
    uuid profile_id FK
    uuid department_id FK
    text role_in_department
    boolean is_active
  }
  TRAINEES {
    uuid id PK
    text registration_number UK
    text full_name
    text institutional_email
    uuid department_id FK
    uuid programme_id FK "nullable"
    uuid technology_id FK "nullable"
    uuid qualification_level_id FK
    uuid academic_offering_id FK
    uuid academic_year_id FK
    uuid claimed_profile_id FK "unique, nullable"
    timestamptz claimed_at
  }
  SUPERVISORS {
    uuid id PK
    uuid profile_id FK "unique, nullable"
    text employee_number UK
    text full_name
    text email
    uuid department_id FK
    uuid programme_id FK "nullable eligibility scope"
    uuid technology_id FK "nullable eligibility scope"
    int max_workload_override "nullable"
    boolean is_active
  }
  SUPERVISOR_ASSIGNMENTS {
    uuid id PK
    uuid trainee_id FK
    uuid supervisor_id FK
    uuid assigned_by FK
    boolean is_active
    timestamptz assigned_at
    timestamptz closed_at
    text close_reason
  }
  PROJECTS {
    uuid id PK
    uuid trainee_id FK "unique per assumption"
    uuid supervisor_id FK "kept in sync with active assignment"
    uuid department_id FK
    uuid academic_offering_id FK
    uuid qualification_level_id FK
    uuid academic_year_id FK
    text title
    text abstract
    text[] keywords
    project_overall_status overall_status
    timestamptz final_supervisor_approved_at
    timestamptz publication_approved_at
  }
  PROJECT_CHAPTERS {
    uuid id PK
    uuid project_id FK
    uuid template_id FK
    int position
    text title
    boolean is_required
    chapter_status status
  }
  STAGING_UPLOADS {
    uuid id PK
    uuid project_id FK
    uuid chapter_id FK "nullable for FINAL_BOOK"
    submission_kind kind
    uuid uploaded_by FK
    text staging_path UK
    text file_name
    text mime_type
    bigint file_size
    staging_status status
    timestamptz expires_at
  }
  PROJECT_SUBMISSIONS {
    uuid id PK "regenerated on replacement"
    uuid project_id FK
    uuid chapter_id FK "unique when not null"
    submission_kind kind
    uuid submitted_by FK
    text original_path
    text review_pdf_path
    text file_name
    text mime_type
    bigint file_size
    text checksum_sha256
    conversion_status conversion_status
    int revision_count
    timestamptz submitted_at
  }
  REVIEW_COMMENTS {
    uuid id PK
    uuid submission_id FK "on delete cascade"
    uuid supervisor_id FK
    text comment_text
    boolean correction_requested
    timestamptz created_at
  }
  ANNOTATIONS {
    uuid id PK
    uuid submission_id FK "on delete cascade"
    uuid supervisor_id FK
    int page_number
    text selected_text
    jsonb coordinates
    text comment_text
    annotation_resolution resolution_status
    timestamptz created_at
    timestamptz resolved_at
  }
  STORAGE_CLEANUP_QUEUE {
    uuid id PK
    text bucket
    text path
    cleanup_reason reason
    cleanup_status status
    int attempts
    int max_attempts
    timestamptz next_attempt_at
    timestamptz locked_until
    text last_error
  }
  PROJECT_STATUS_HISTORY {
    uuid id PK
    uuid project_id FK
    uuid chapter_id FK "nullable"
    text entity_type
    text previous_status
    text new_status
    uuid actor_id FK
    text reason
    timestamptz created_at
  }
  AUDIT_LOGS {
    uuid id PK
    uuid actor_profile_id FK "nullable"
    text action
    text entity_type
    uuid entity_id
    jsonb metadata "no file data or annotation coordinates"
    inet ip_address
    timestamptz created_at
  }
  CONVERSATIONS {
    uuid id PK
    uuid project_id FK "nullable"
    timestamptz created_at
  }
  CONVERSATION_MEMBERS {
    uuid conversation_id FK "PK part"
    uuid profile_id FK "PK part"
  }
  MESSAGES {
    uuid id PK
    uuid conversation_id FK
    uuid sender_id FK
    text body
    timestamptz read_at
    timestamptz created_at
  }
  NOTIFICATIONS {
    uuid id PK
    uuid recipient_id FK
    text type
    text title
    text body
    text link
    jsonb metadata
    timestamptz read_at
    timestamptz created_at
  }
  REPOSITORY_PUBLICATIONS {
    uuid id PK
    uuid project_id FK "unique"
    uuid final_submission_id FK
    uuid published_by FK
    publication_status status
    timestamptz published_at
  }
  PUBLICATION_APPROVALS {
    uuid id PK
    uuid publication_id FK
    text step_name
    uuid approver_id FK
    text decision
    timestamptz decided_at
  }
  SYSTEM_SETTINGS {
    text key PK
    jsonb value
    text description
    uuid updated_by FK
    timestamptz updated_at
  }
```

## Critical Constraints and Indexes

**Constraints**
- `trainees.registration_number` UNIQUE; `trainees.claimed_profile_id` UNIQUE (one claim per account and one account per trainee).
- Partial unique index: `supervisor_assignments(trainee_id) WHERE is_active = TRUE` (one active primary supervisor).
- `supervisor_assignments` reassignment closes old row (`is_active = false`, `closed_at`) and inserts a new row — history preserved, never overwritten.
- `project_chapters`: `UNIQUE(project_id, position)` and `UNIQUE(project_id, template_id)`.
- `project_submissions`: `UNIQUE(chapter_id)` (one current document per chapter); partial unique `UNIQUE(project_id) WHERE kind = 'FINAL_BOOK'`.
- `repository_publications.project_id` UNIQUE (at most one publication per project).
- `academic_offerings`: `CHECK ((programme_id IS NOT NULL) <> (technology_id IS NOT NULL))` plus expression unique index `(department_id, COALESCE(programme_id, '00000000-0000-0000-0000-000000000000'), COALESCE(technology_id, ...), qualification_level_id)`.
- `trainees`: `CHECK ((programme_id IS NOT NULL) <> (technology_id IS NOT NULL))` and FK `(department_id, programme_id, technology_id, qualification_level_id)` validated against `academic_offerings` via trigger or composite FK.
- `project_submissions.submitted_by` must equal `projects.trainee_id` (enforced in swap transaction + DB trigger).
- `storage_cleanup_queue`: partial unique `(bucket, path) WHERE status IN ('PENDING','PROCESSING')`.

**Indexes**
- `trainees(registration_number)`, `trainees(department_id)`, `trainees(programme_id)`, `trainees(technology_id)`, `trainees(qualification_level_id)`, `trainees(academic_year_id)`.
- `projects(title)`, `projects(trainee_id)`, `projects(department_id)`, `projects(overall_status)`, `projects(academic_year_id)` (plus GIN on `keywords` and trigram/`to_tsvector` on `title`/`abstract` for repository search).
- `project_chapters(project_id, status)`, `supervisor_assignments(supervisor_id, is_active)`, `supervisor_assignments(trainee_id, is_active)`.
- `project_submissions(chapter_id)`, `project_submissions(project_id, kind)`, `review_comments(submission_id)`, `annotations(submission_id, page_number)`.
- `storage_cleanup_queue(status, next_attempt_at)`, `storage_cleanup_queue(status, locked_until)`.
- Indexes on all foreign keys.

**No version archive:** there is no submission-history table and no column referencing a replaced file. `project_submissions.id` is regenerated on every replacement; cascade deletion removes `review_comments` and `annotations`.
