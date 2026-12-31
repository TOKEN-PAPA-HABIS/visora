import { useMutation } from "@tanstack/react-query";

import { poll } from "@/lib/poll";
import { client, orpc } from "@/utils/orpc";

import { useReloadCampaign } from "./use-reload-campaign";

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
      const made = await poll(async () => {
        const answer = await client.export.get(input);
        return answer.status === "queued" ? null : answer;
      });
      if (made?.status !== "ready") throw new Error("The ZIP was not made");
      return made;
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
