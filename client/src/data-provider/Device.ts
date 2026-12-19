import { QueryKeys, dataService } from 'librechat-data-provider';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  TDeviceAuthorizationDecisionResponse,
  TDeviceAuthorizationDecision,
  TDeviceAuthorization,
  TDeviceSession,
} from 'librechat-data-provider';
import { reopenTermsOnRefusal } from '~/utils/terms';

const reopenTerms =
  (queryClient: ReturnType<typeof useQueryClient>) =>
  (error: unknown): void => {
    const data = (error as { response?: { data?: unknown } })?.response?.data;
    reopenTermsOnRefusal(queryClient, data);
  };

export function useDeviceAuthorizationQuery(userCode: string, enabled: boolean) {
  const queryClient = useQueryClient();
  return useQuery<TDeviceAuthorization, unknown>(
    [QueryKeys.deviceAuthorization, userCode],
    () => dataService.getDeviceAuthorization(userCode),
    {
      enabled,
      cacheTime: 0,
      retry: false,
      refetchOnWindowFocus: false,
      onError: reopenTerms(queryClient),
    },
  );
}

export function useDeviceAuthorizationDecisionMutation() {
  const queryClient = useQueryClient();
  return useMutation<TDeviceAuthorizationDecisionResponse, unknown, TDeviceAuthorizationDecision>(
    (payload) => dataService.decideDeviceAuthorization(payload),
    {
      retry: false,
      onSuccess: (_data, { approve }) => {
        queryClient.removeQueries([QueryKeys.deviceAuthorization]);
        if (approve) {
          void queryClient.invalidateQueries([QueryKeys.deviceSessions]);
        }
      },
      onError: reopenTerms(queryClient),
    },
  );
}

export function useDeviceSessionsQuery() {
  return useQuery<TDeviceSession[], unknown>(
    [QueryKeys.deviceSessions],
    () => dataService.getDeviceSessions(),
    { refetchOnWindowFocus: false, refetchOnReconnect: false },
  );
}

export function useRevokeDeviceSessionMutation() {
  const queryClient = useQueryClient();
  return useMutation<void, unknown, string>((id) => dataService.revokeDeviceSession(id), {
    onSuccess: () => queryClient.invalidateQueries([QueryKeys.deviceSessions]),
  });
}
