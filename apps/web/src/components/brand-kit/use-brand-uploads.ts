import { useQueryClient } from "@tanstack/react-query";
import { MAX_PAST_POSTS } from "@visora/api/contracts/media";
import { useRef, useState } from "react";

import { type UploadProblem, tryUpload } from "@/lib/upload-media";
import { orpc } from "@/utils/orpc";

import { useReloadKit } from "./use-save-kit";

type BrandFileKind = "logo" | "past_post";

/** A file that is not in **Media** yet: on its way, or refused. */
export type PendingUpload = {
  key: number;
  kind: BrandFileKind;
  file: File;
  /** The share that is sent, from 0 to 1. */
  share: number;
  problem: UploadProblem | null;
};

export const fileListOptions = (kind: BrandFileKind) =>
  orpc.media.list.queryOptions({ input: { kind } });

/**
 * The files the user is adding to the brand. Lives above the steps, so an upload goes on while the
 * user looks at another step.
 */
export function useBrandUploads() {
  const queryClient = useQueryClient();
  const reloadKit = useReloadKit();
  const [pending, setPending] = useState<PendingUpload[]>([]);
  /** The server does not keep file names; these are the ones added since the page opened. */
  const [names, setNames] = useState<Record<string, string>>({});
  /** How many files the last choice had too many. */
  const [refused, setRefused] = useState(0);
  const nextKey = useRef(0);
  const controllers = useRef(new Map<number, AbortController>());

  const change = (key: number, values: Partial<PendingUpload>) =>
    setPending((all) => all.map((one) => (one.key === key ? { ...one, ...values } : one)));

  function drop(key: number) {
    controllers.current.get(key)?.abort();
    setPending((all) => all.filter((one) => one.key !== key));
  }

  async function run({ key, kind, file }: PendingUpload) {
    const controller = new AbortController();
    controllers.current.set(key, controller);
    const result = await tryUpload(kind, file, {
      signal: controller.signal,
      onProgress: (share) => change(key, { share }),
    });
    controllers.current.delete(key);

    const { queryKey } = fileListOptions(kind);
    if (!controller.signal.aborted) {
      if ("problem" in result) {
        change(key, { problem: result.problem });
        return;
      }
      const { media } = result;
      setNames((all) => ({ ...all, [media.id]: file.name }));
      queryClient.setQueryData(queryKey, (files = []) =>
        kind === "logo" ? [media] : [...files, media],
      );
      drop(key);
    }
    // Also after cancelling: the file may have arrived just before.
    void queryClient.invalidateQueries({ queryKey });
    void reloadKit();
  }

  function start(kind: BrandFileKind, files: File[]) {
    const added = files.map((file) => ({
      key: nextKey.current++,
      kind,
      file,
      share: 0,
      problem: null,
    }));
    setPending((all) => [...all, ...added]);
    for (const upload of added) void run(upload);
  }

  return {
    pending,
    names,
    refused,

    /** A brand has one logo, so a new one takes the place of the last. */
    addLogo(file: File) {
      for (const { key, kind } of pending) if (kind === "logo") drop(key);
      start("logo", [file]);
    },

    /** Leaves out the files that no longer fit; `refused` tells how many. */
    addPastPosts(files: File[]) {
      const saved = queryClient.getQueryData(fileListOptions("past_post").queryKey) ?? [];
      const coming = pending.filter(({ kind, problem }) => kind === "past_post" && !problem);
      const room = Math.max(0, MAX_PAST_POSTS - saved.length - coming.length);
      setRefused(Math.max(0, files.length - room));
      start("past_post", files.slice(0, room));
    },

    /** Uploads again in the same place, with another file or with the same one. */
    retry(upload: PendingUpload, file = upload.file) {
      const again = { ...upload, file, share: 0, problem: null };
      change(upload.key, again);
      void run(again);
    },

    cancel: drop,
  };
}

export type BrandUploads = ReturnType<typeof useBrandUploads>;
