import { ORPCError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MIN_PAST_POSTS } from "@visora/api/contracts/media";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { orpc } from "@/utils/orpc";

import { useReloadKit } from "./use-save-kit";

/** Lets the agent read the files the brand has now. */
export function useStartReading({ onStarted }: { onStarted?: () => void } = {}) {
  const t = useTranslations("onboarding");
  const queryClient = useQueryClient();
  const reload = useReloadKit();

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
        else
          toast.error(
            code === "FILES_MISSING"
              ? t("filesMissing", { count: MIN_PAST_POSTS })
              : t("actionFailed"),
          );
      },
    }),
  );
}
