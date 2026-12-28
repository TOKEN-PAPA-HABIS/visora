import { ORPCError } from "@orpc/client";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { client, orpc } from "@/utils/orpc";

import type { KitChange } from "./kit-draft";

const CHANGE = ["change-brand-kit"];
/** The `mutationKey` for a logo that is uploaded and then saved in the kit. */
export const LOGO_CHANGE = [...CHANGE, "logo"];

/** What is still on its way. Approving has to wait, or the change would come too late. */
export function useKitChanges() {
  return {
    changing: useIsMutating({ mutationKey: CHANGE }) > 0,
    uploading: useIsMutating({ mutationKey: LOGO_CHANGE }) > 0,
  };
}

/** Asks the server again where the brand is. */
export function useReloadKit() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: orpc.brandKit.current.key() });
}

/** Saves changes to the current **Brand kit**. On an approved one that makes the next version. */
export function useSaveKit() {
  const queryClient = useQueryClient();
  const { queryKey } = orpc.brandKit.current.queryOptions();

  return useMutation({
    mutationKey: CHANGE,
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
