export type UserRole = 'ADMIN' | 'HOD' | 'SUPERVISOR' | 'TRAINEE';

export interface DepartmentMembership {
  departmentId: string;
  roleInDepartment: string;
  isActive: boolean;
}

/** Verified Supabase Auth identity before a public.profiles row exists (claim completion). */
export interface AuthIdentity {
  id: string;
  email: string;
  emailConfirmed: boolean;
}

export interface AuthUser {
  /** Supabase auth.users.id / public.profiles.id */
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
  accessToken: string;
}
