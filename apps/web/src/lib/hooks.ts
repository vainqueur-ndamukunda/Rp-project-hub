import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider';
import { apiRequest } from './api';
import type {
  AssignmentRow,
  AuthUser,
  ReferenceData,
  SettingRow,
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
