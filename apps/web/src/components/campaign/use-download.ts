import { useMutation } from "@tanstack/react-query";

import { client, orpc } from "@/utils/orpc";

import { useReloadCampaign } from "./use-reload-campaign";

const POLL_MS = 700;
const MAX_WAIT_MS = 2 * 60 * 1000;

/** The storage server tells the browser to save the file, so the page stays where it is. */
function save({ url }: { url: string }) {
  const link = document.createElement("a");
  link.href = url;
  link.click();
}

/** Saves one approved design as a PNG. */
export function usePngDownload() {
  return useMutation(orpc.export.png.mutationOptions({ ...useReloadOnError(), onSuccess: save }));
}

/** Has the worker build a ZIP with every approved design, waits for it and saves it. */
export function useZipDownload() {
  return useMutation({
    mutationFn: async (campaignId: string) => {
      const input = await client.export.zip({ campaignId });
      const until = Date.now() + MAX_WAIT_MS;
      while (Date.now() < until) {
        const made = await client.export.get(input);
        if (made.status === "ready") return made;
        if (made.status === "failed") break;
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
      throw new Error("The ZIP was not made");
    },
    ...useReloadOnError(),
    onSuccess: save,
  });
}

/** An error can mean that a design is no longer approved. */
function useReloadOnError() {
  const { onError } = useReloadCampaign();
  return { onError };
}
