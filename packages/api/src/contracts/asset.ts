import { MAX_PLAN_ITEMS, revisionReasonSchema } from "@visora/db/values/campaign";
import { z } from "zod";

import { changeNoteSchema } from "./approval";

/** The design the user sees. When a newer version exists by now, their decision is refused. */
const seenDesignSchema = z.object({ assetId: z.uuid(), versionId: z.uuid() });

export const approveDesignsSchema = z.object({
  campaignId: z.uuid(),
  designs: z.array(seenDesignSchema).min(1).max(MAX_PLAN_ITEMS),
});

/** What the agent should change: a note, one of the quick reasons, or both. */
export const revisionRequestSchema = z
  .object({
    note: changeNoteSchema.nullable(),
    reasons: z.array(revisionReasonSchema).max(revisionReasonSchema.options.length),
  })
  .refine(({ note, reasons }) => note !== null || reasons.length > 0, {
    message: "A revision needs a note or a reason",
  });

export const reviseDesignSchema = seenDesignSchema.extend({
  campaignId: z.uuid(),
  request: revisionRequestSchema,
});

export const assetInputSchema = z.object({ campaignId: z.uuid(), assetId: z.uuid() });
