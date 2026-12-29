import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider';
import { apiRequest } from './api';
import type {
  AssignmentRow,
  AuthUser,
  ChapterTemplateRow,
  ConversionJob,
  ProjectDetail,
  ProjectListResponse,
  ReferenceData,
  SettingRow,
  SubmissionDetail,
  SupervisorRow,
  TraineeRow,
} from './types';

export function useMe() {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  return useQuery({
    queryKey: ['me', session?.user.id],
    enabled: Boolean(token),
    retry: false,
    queryFn: () => apiRequest<AuthUser>('/auth/me', { token }),
  });
}

export function useReferenceData(enabled: boolean) {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  return useQuery({
    queryKey: ['hod', 'reference', session?.user.id],
    enabled: enabled && Boolean(token),
    queryFn: () => apiRequest<ReferenceData>('/hod/reference', { token }),
  });
}

export function useTrainees(enabled: boolean) {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  return useQuery({
    queryKey: ['hod', 'trainees', session?.user.id],
    enabled: enabled && Boolean(token),
    queryFn: () => apiRequest<TraineeRow[]>('/hod/trainees', { token }),
  });
}

export function useSupervisors(enabled: boolean) {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  return useQuery({
    queryKey: ['hod', 'supervisors', session?.user.id],
    enabled: enabled && Boolean(token),
    queryFn: () => apiRequest<SupervisorRow[]>('/hod/supervisors', { token }),
  });
}

export function useAssignments(enabled: boolean) {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  return useQuery({
    queryKey: ['hod', 'assignments', session?.user.id],
    enabled: enabled && Boolean(token),
    queryFn: () => apiRequest<AssignmentRow[]>('/hod/assignments', { token }),
  });
}

export function useAdminSettings(enabled: boolean) {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  return useQuery({
    queryKey: ['admin', 'settings', session?.user.id],
    enabled: enabled && Boolean(token),
    queryFn: () => apiRequest<SettingRow[]>('/admin/settings', { token }),
  });
}

export function useInvalidateHodData() {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: ['hod'] });
  };
}

export interface ProjectListFilters {
  page?: number;
  limit?: number;
  status?: string;
  departmentId?: string;
  search?: string;
}

export function useProjects(filters: ProjectListFilters, enabled = true) {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.status) params.set('status', filters.status);
  if (filters.departmentId) params.set('departmentId', filters.departmentId);
  if (filters.search && filters.search.trim().length > 0) params.set('search', filters.search.trim());
  const qs = params.toString();
  return useQuery({
    queryKey: ['projects', 'list', session?.user.id, qs],
    enabled: enabled && Boolean(token),
    queryFn: () => apiRequest<ProjectListResponse>(`/projects${qs ? `?${qs}` : ''}`, { token }),
  });
}

export function useProject(projectId: string | null | undefined, enabled = true) {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  return useQuery({
    queryKey: ['projects', 'detail', session?.user.id, projectId],
    enabled: enabled && Boolean(token) && Boolean(projectId),
    retry: false,
    queryFn: () => apiRequest<ProjectDetail>(`/projects/${projectId}`, { token }),
  });
}

export interface ChapterTemplateFilters {
  departmentId?: string;
  academicOfferingId?: string;
  includeInactive?: boolean;
}

export function useChapterTemplates(filters: ChapterTemplateFilters, enabled: boolean) {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  const params = new URLSearchParams();
  if (filters.departmentId) params.set('departmentId', filters.departmentId);
  if (filters.academicOfferingId) params.set('academicOfferingId', filters.academicOfferingId);
  if (filters.includeInactive !== undefined) params.set('includeInactive', String(filters.includeInactive));
  const qs = params.toString();
  return useQuery({
    queryKey: ['chapter-templates', session?.user.id, qs],
    enabled: enabled && Boolean(token),
    queryFn: () => apiRequest<ChapterTemplateRow[]>(`/chapter-templates${qs ? `?${qs}` : ''}`, { token }),
  });
}

export function useConversionJob(jobId: string | null, poll = true) {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  return useQuery({
    queryKey: ['conversion-jobs', session?.user.id, jobId],
    enabled: Boolean(token) && Boolean(jobId),
    queryFn: () => apiRequest<ConversionJob>(`/conversion-jobs/${jobId}`, { token }),
    refetchInterval: (query) => {
      if (!poll) return false;
      const status = query.state.data?.status;
      return status === 'PENDING' || status === 'PROCESSING' ? 2000 : false;
    },
  });
}

export function useSubmissionDetail(submissionId: string | null, enabled: boolean) {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  return useQuery({
    queryKey: ['submissions', session?.user.id, submissionId],
    enabled: enabled && Boolean(token) && Boolean(submissionId),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    queryFn: () => apiRequest<SubmissionDetail>(`/submissions/${submissionId}`, { token }),
  });
}
