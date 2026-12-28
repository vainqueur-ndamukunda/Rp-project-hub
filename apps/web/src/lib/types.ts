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
