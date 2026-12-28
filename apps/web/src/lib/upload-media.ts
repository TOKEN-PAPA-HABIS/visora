import { ORPCError } from "@orpc/client";
import {
  MAX_UPLOAD_BYTES,
  type MediaFile,
  type UploadKind,
  uploadTypes,
} from "@visora/api/contracts/media";

import { client } from "@/utils/orpc";

type UploadTarget = Awaited<ReturnType<typeof client.media.requestUpload>>;

/** For the `accept` of a file input. */
export const acceptFor = (kind: UploadKind) => uploadTypes[kind].join(",");

export const MAX_UPLOAD_MB = MAX_UPLOAD_BYTES / 1024 / 1024;

/** What the server would refuse anyway, found before the upload starts. */
export function findFileProblem(kind: UploadKind, file: File) {
  if (!uploadTypes[kind].includes(file.type) || file.size === 0) return "UNSUPPORTED_FILE";
  if (file.size > MAX_UPLOAD_BYTES) return "FILE_TOO_BIG";
  return null;
}

/** `fetch` cannot tell how much of a file is sent. */
function send(
  target: UploadTarget,
  file: File,
  onProgress?: (share: number) => void,
  signal?: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(target.method, target.url);
    for (const [name, value] of Object.entries(target.headers)) {
      request.setRequestHeader(name, value);
    }
    request.upload.onprogress = ({ loaded, total }) => onProgress?.(loaded / total);
    request.onload = () =>
      request.status >= 200 && request.status < 300
        ? resolve()
        : reject(new Error(`Upload failed (${request.status})`));
    request.onerror = () => reject(new Error("Upload failed"));
    request.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(file);
  });
}

/** Uploads a file to **Media**, in the three steps of docs/architecture.md, "Files". */
export async function uploadMedia(
  kind: UploadKind,
  file: File,
  {
    onProgress,
    signal,
  }: {
    /** Gets the share that is sent, from 0 to 1. */
    onProgress?: (share: number) => void;
    signal?: AbortSignal;
  } = {},
): Promise<MediaFile> {
  const target = await client.media.requestUpload(
    { kind, mime: file.type, sizeBytes: file.size },
    { signal },
  );
  signal?.throwIfAborted();
  await send(target, file, onProgress, signal);
  signal?.throwIfAborted();
  return client.media.completeUpload({ uploadId: target.uploadId });
}

/** Why an upload failed, as a key under `uploadErrors`. */
export type UploadProblem =
  | "HEIC"
  | "FILE_TOO_BIG"
  | "UNSUPPORTED_FILE"
  | "UNSUPPORTED_LOGO"
  | "TOO_MANY_PAST_POSTS"
  | "unknown";

/** Uploads a file. A failed upload gives a problem to show instead of an error. */
export async function tryUpload(
  kind: UploadKind,
  file: File,
  options?: Parameters<typeof uploadMedia>[2],
): Promise<{ media: MediaFile } | { problem: UploadProblem }> {
  const problem = findFileProblem(kind, file);
  // An iPhone makes these, and they are not a mistake of the user.
  if (problem === "UNSUPPORTED_FILE" && /\.hei[cf]$/i.test(file.name)) return { problem: "HEIC" };
  if (problem) return { problem: forKind(kind, problem) };
  try {
    return { media: await uploadMedia(kind, file, options) };
  } catch (error) {
    return { problem: forKind(kind, toUploadProblem(error)) };
  }
}

/** A logo may also be an SVG, so its message names other file types. */
const forKind = (kind: UploadKind, problem: UploadProblem) =>
  problem === "UNSUPPORTED_FILE" && uploadTypes[kind].includes("image/svg+xml")
    ? "UNSUPPORTED_LOGO"
    : problem;

function toUploadProblem(error: unknown): UploadProblem {
  if (!(error instanceof ORPCError && error.defined)) return "unknown";
  switch (error.code) {
    case "FILE_TOO_BIG":
    case "UNSUPPORTED_FILE":
    case "TOO_MANY_PAST_POSTS":
      return error.code;
    default:
      return "unknown";
  }
}
