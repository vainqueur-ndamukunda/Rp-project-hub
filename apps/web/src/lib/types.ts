export type UserRole = 'ADMIN' | 'HOD' | 'SUPERVISOR' | 'TRAINEE';

export interface DepartmentMembership {
  departmentId: string;
  roleInDepartment: string;
  isActive: boolean;
}

export interface AuthUser {
  id: string;
  email: string;
  emailConfirmed: boolean;
  role: UserRole;
  fullName: string;
  isActive: boolean;
  departmentIds: string[];
  memberships: DepartmentMembership[];
  traineeId: string | null;
  supervisorId: string | null;
}

export interface DepartmentRef {
  id: string;
  code: string;
  name: string;
}

export interface AcademicYearRef {
  id: string;
  label: string;
  starts_on: string;
  ends_on: string;
  is_active: boolean;
}

export interface OfferingRef {
  id: string;
  department_id: string;
  department_name: string;
  department_code: string;
  programme_id: string | null;
  programme_name: string | null;
  technology_id: string | null;
  technology_name: string | null;
  qualification_level_id: string;
  qualification_name: string;
  qualification_code: string;
}

export interface ProgrammeRef {
  id: string;
  department_id: string;
  code: string;
  name: string;
}

export interface TechnologyRef {
  id: string;
  department_id: string;
  code: string;
  name: string;
}

export interface ReferenceData {
  departments: DepartmentRef[];
  academicYears: AcademicYearRef[];
  offerings: OfferingRef[];
  programmes: ProgrammeRef[];
  technologies: TechnologyRef[];
  maxWorkload: number;
}

export interface TraineeRow {
  id: string;
  registration_number: string;
  full_name: string;
  institutional_email: string;
  claimed_at: string | null;
  department_id: string;
  programme_id: string | null;
  technology_id: string | null;
  department_name: string;
  academic_track: string | null;
  qualification_level: string;
  academic_year: string;
}

export interface SupervisorRow {
  id: string;
  employee_number: string | null;
  full_name: string;
  email: string;
  department_id: string;
  programme_id: string | null;
  technology_id: string | null;
  max_workload_override: number | null;
  is_active: boolean;
  profile_id: string | null;
  department_name: string;
  academic_track: string | null;
  active_workload: number;
}

export interface AssignmentRow {
  id: string;
  trainee_id: string;
  registration_number: string;
  trainee_name: string;
  department_id: string;
  department_name: string;
  supervisor_id: string;
  supervisor_name: string;
  is_active: boolean;
  assigned_at: string;
  closed_at: string | null;
  close_reason: string | null;
}

export interface SettingRow {
  key: string;
  value: unknown;
  description: string | null;
  updated_at: string | null;
}

export interface TraineeLookup {
  registrationNumber: string;
  fullName: string;
  maskedInstitutionalEmail: string;
  department: string;
  programme: string | null;
  technology: string | null;
  qualificationLevel: string;
  academicYear: string;
}

export interface SupervisorLookup {
  employeeNumber: string;
  fullName: string;
  maskedInstitutionalEmail: string;
  department: string;
}

export interface ImportRowError {
  row: number;
  message: string;
}

export interface ImportPreviewRow {
  row: number;
  registrationNumber: string;
  fullName: string;
  institutionalEmail: string;
  department: string;
}

export interface ImportReport {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  errors: ImportRowError[];
  preview: ImportPreviewRow[];
  createdIds?: string[];
}

export interface AssignmentResult {
  assignmentId: string;
  traineeId: string;
  supervisorId: string;
  previousAssignmentId: string | null;
}

export interface BulkAssignmentReportItem {
  index: number;
  ok: boolean;
  error?: string;
  result?: AssignmentResult;
}

export interface BulkAssignmentResponse {
  total: number;
  committed: boolean;
  results: BulkAssignmentReportItem[];
}

// ---- Phase 4: projects, chapter templates, submissions ----

export type ProjectOverallStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'PENDING_APPROVAL' | 'APPROVED' | 'PUBLISHED';
export type ChapterStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'PENDING' | 'IN_REVIEW' | 'DONE';
export type SubmissionKind = 'CHAPTER' | 'FINAL_BOOK';
export type SubmissionConversionStatus = 'NOT_REQUIRED' | 'PROCESSING' | 'READY' | 'FAILED';
export type ConversionJobStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED' | 'CANCELLED';

export interface SubmissionPolicyDto {
  max_file_size_bytes: number;
  allowed_extensions: string[];
  allow_replace_while_pending: boolean;
  conversion_mode: 'sync' | 'queued';
}

export interface ProjectChapter {
  id: string;
  project_id: string;
  template_id: string;
  position: number;
  title: string;
  is_required: boolean;
  status: ChapterStatus;
  created_at: string;
  updated_at: string;
  submission_id: string | null;
  submission_file_name: string | null;
  submission_mime_type: string | null;
  submission_file_size: number | null;
  submission_conversion_status: SubmissionConversionStatus | null;
  submission_revision_count: number | null;
  submission_submitted_at: string | null;
  can_submit: boolean;
  submit_block_reason: string | null;
}

export interface FinalBookSummary {
  id: string;
  project_id: string;
  kind: SubmissionKind;
  file_name: string;
  mime_type: string;
  file_size: number;
  conversion_status: SubmissionConversionStatus;
  revision_count: number;
  submitted_at: string;
}

export interface ConversionJob {
  id: string;
  project_id: string;
  chapter_id: string | null;
  kind: SubmissionKind;
  submission_id: string;
  file_name: string;
  status: ConversionJobStatus;
  attempts: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface StatusHistoryEntry {
  id: string;
  chapter_id: string | null;
  entity_type: 'PROJECT' | 'CHAPTER';
  previous_status: string;
  new_status: string;
  actor_id: string;
  actor_name: string;
  reason: string | null;
  created_at: string;
}

export interface ProjectDetail {
  id: string;
  trainee_id: string;
  supervisor_id: string;
  department_id: string;
  academic_offering_id: string;
  qualification_level_id: string;
  academic_year_id: string;
  title: string;
  abstract: string;
  keywords: string[];
  overall_status: ProjectOverallStatus;
  final_supervisor_approved_at: string | null;
  publication_approved_at: string | null;
  publication_status: string | null;
  created_at: string;
  updated_at: string;
  trainee_name: string;
  trainee_registration_number: string;
  supervisor_name: string;
  supervisor_email: string;
  has_active_assignment: boolean;
  department_name: string | null;
  department_code: string | null;
  qualification_name: string | null;
  academic_year_label: string | null;
  academic_track: string | null;
  submission_policy: SubmissionPolicyDto;
  permissions: {
    is_owner: boolean;
    can_edit_metadata: boolean;
    can_submit_final_book: boolean;
    final_book_block_reason: string | null;
  };
  chapters: ProjectChapter[];
  final_book_submission: FinalBookSummary | null;
  pending_conversion_jobs: ConversionJob[];
  status_history: StatusHistoryEntry[];
}

export interface ProjectListItem {
  id: string;
  title: string;
  overall_status: ProjectOverallStatus;
  updated_at: string;
  created_at: string;
  trainee_id: string;
  registration_number: string;
  trainee_name: string;
  supervisor_id: string;
  supervisor_name: string;
  department_id: string;
  department_name: string;
  department_code: string;
  academic_year_id: string;
  academic_year_label: string;
  academic_track: string | null;
  chapter_count: number;
  chapters_done: number;
  has_final_book: boolean;
}

export interface ProjectListResponse {
  data: ProjectListItem[];
  meta: { page: number; limit: number; total: number };
}

export interface ChapterTemplateRow {
  id: string;
  department_id: string;
  academic_offering_id: string | null;
  position: number;
  title: string;
  is_required: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  department_name: string;
  department_code: string;
  academic_track: string | null;
}

export interface SubmissionDto {
  id: string;
  project_id: string;
  chapter_id: string | null;
  kind: SubmissionKind;
  submitted_by: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  checksum_sha256: string;
  conversion_status: SubmissionConversionStatus;
  revision_count: number;
  submitted_at: string;
}

export interface SubmissionDetail {
  submission: SubmissionDto & {
    project_title: string;
    chapter_title: string | null;
    trainee_name: string;
  };
  reviewPdfUrl: string;
  originalDownloadUrl: string;
  expiresInSeconds: number;
}

export interface InitiateUploadResponse {
  uploadId: string;
  bucket: string;
  path: string;
  token: string;
  signedUrl: string;
  expiresAt: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

export interface SynchronousFinalizeResponse {
  queued: false;
  submission: SubmissionDto;
  chapter: { id: string; status: ChapterStatus } | null;
  project_overall_status: ProjectOverallStatus;
  previous_submission_id: string | null;
  revision_count: number;
}

export interface QueuedFinalizeResponse {
  queued: true;
  job: ConversionJob;
}

export type FinalizeSubmissionResponse = SynchronousFinalizeResponse | QueuedFinalizeResponse;
