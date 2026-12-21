import { useQuery } from "@tanstack/react-query";
import { fetchEnabledFeatureIds } from "@/lib/featureGateApi";
import { getStoredSession, isPrivilegedSession } from "@/lib/session";

export function useFeatureAvailability() {
  const query = useQuery({
    queryKey: ["enabled-feature-ids"],
    queryFn: fetchEnabledFeatureIds,
    staleTime: 5_000,
    refetchInterval: 15_000,
    retry: 1,
  });
  const session = getStoredSession();
  const isAdmin = session !== null && isPrivilegedSession(session);

  return {
    enabledFeatureIds: query.data ?? [],
    isLoading: query.isLoading,
    hasError: query.isError,
    isEnabled: (featureId: string) => isAdmin || query.data?.includes(featureId) === true,
  };
}
