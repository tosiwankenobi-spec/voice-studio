import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { loadPronunciationState } from "@/lib/pronunciation-store";
import type { Pronunciation } from "@/lib/pronunciation";

/**
 * The signed-in user's dictionary for client-side estimates. `entries` is
 * already global-switch aware (empty when "Use my dictionary" is off), so
 * estimates computed with it match what the server charges.
 */
export function usePronunciationDictionary(): {
  entries: Pronunciation[];
  allEntries: Pronunciation[];
  globalEnabled: boolean;
} {
  const { user } = useAuth();
  const state = useQuery({
    queryKey: ["pronunciations", user?.id],
    enabled: !!user,
    queryFn: () => loadPronunciationState(user!.id),
  });
  const allEntries = state.data?.rows ?? [];
  const globalEnabled = state.data?.settings?.enabled ?? true;
  return { entries: globalEnabled ? allEntries : [], allEntries, globalEnabled };
}
