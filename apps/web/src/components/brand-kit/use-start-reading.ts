import { ORPCError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { orpc } from "@/utils/orpc";

/** Lets the agent read the files. Also tries again after a failed run. */
export function useStartReading({ onStarted }: { onStarted?: () => void } = {}) {
  const t = useTranslations("onboarding");
  const queryClient = useQueryClient();
  const reload = () => queryClient.invalidateQueries({ queryKey: orpc.brandKit.current.key() });

  return useMutation(
    orpc.brandKit.startReading.mutationOptions({
      onSuccess: async () => {
        await reload();
        onStarted?.();
      },
      onError: (error) => {
        // Another tab may have gone further; the fresh state then shows where the brand is.
        void reload();
        void queryClient.invalidateQueries({ queryKey: orpc.media.list.key() });
        const code = error instanceof ORPCError && error.defined ? error.code : null;
        if (code === "READ_ACTIVE" || code === "BRAND_KIT_APPROVED") onStarted?.();
        else toast.error(t(code === "FILES_MISSING" ? "filesMissing" : "actionFailed"));
      },
    }),
  );
}
