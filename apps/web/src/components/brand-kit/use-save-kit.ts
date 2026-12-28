import { ORPCError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { client, orpc } from "@/utils/orpc";

import type { KitChange } from "./kit-draft";

/** Saves changes to the current **Brand kit**. On an approved one that makes the next version. */
export function useSaveKit() {
  const queryClient = useQueryClient();
  const { queryKey } = orpc.brandKit.current.queryOptions();

  return useMutation({
    // One at a time: on an approved kit every change gives a new id, which the next change needs.
    scope: { id: "brand-kit" },
    mutationFn: ({ logoOnDark, logoOnLight, ...parts }: KitChange) => {
      const current = queryClient.getQueryData(queryKey);
      if (!current || !("brandKit" in current)) throw new Error("There is no brand kit to change");
      return client.brandKit.save({
        ...parts,
        brandKitId: current.brandKit.id,
        logoOnDarkMediaId: logoOnDark?.id,
        logoOnLightMediaId: logoOnLight?.id,
      });
    },
    onSuccess: (brandKit) =>
      queryClient.setQueryData(queryKey, (current) =>
        current && "brandKit" in current ? { ...current, brandKit } : current,
      ),
    onError: () => void queryClient.invalidateQueries({ queryKey }),
  });
}

/** What to tell the user when a change was not saved. */
export function useSaveErrorText() {
  const t = useTranslations("brandKit.errors");
  return (error: unknown) =>
    t(error instanceof ORPCError && error.defined ? "changed" : "notSaved");
}
