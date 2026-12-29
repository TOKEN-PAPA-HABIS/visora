import { useQueryClient } from "@tanstack/react-query";

import { orpc } from "@/utils/orpc";

/**
 * Loads the campaign again after a change, and also after an error: the campaign may no longer be
 * what this page shows, or the change was saved and only the answer got lost.
 */
export function useReloadCampaign() {
  const queryClient = useQueryClient();
  const reload = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.campaign.get.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.campaign.list.key() }),
    ]);
  // Without a connection the reload would keep the user waiting for the error.
  return { onSuccess: reload, onError: () => void reload() };
}
