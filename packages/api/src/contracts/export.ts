import { z } from "zod";

/** A ZIP with the approved designs of a **Campaign**. Poll while it is `queued`. */
export const exportSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("queued") }),
  z.object({ status: z.literal("failed") }),
  /** The link downloads the file. It works for at least 30 minutes. */
  z.object({ status: z.literal("ready"), url: z.string() }),
]);
