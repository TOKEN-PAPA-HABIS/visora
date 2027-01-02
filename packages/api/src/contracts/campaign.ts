import {
  MAX_REVISIONS,
  brandProblemSchema,
  contentLanguageSchema,
  planItemContentSchema,
  planSummarySchema,
  revisionReasonSchema,
} from "@visora/db/values/campaign";
import { textSlotSchema } from "@visora/design-doc/schema";
import { z } from "zod";

import { agentRunErrorSchema, agentRunProgressSchema, planStepSchema } from "./agent-run";

export * from "@visora/db/values/campaign";

/** How many campaigns an account can make in one **Quota** period. */
export const MAX_CAMPAIGNS = 5;
/** A month, or a day for the demo account that the judges share. Both in Jakarta time. */
export const quotaPeriodSchema = z.enum(["month", "day"]);
export type QuotaPeriod = z.infer<typeof quotaPeriodSchema>;
/** How often a user can send a **Plan** back with a note. */
export const MAX_PLAN_CHANGES = 2;

export const goalSchema = z.string().trim().min(3).max(500);

export const startCampaignSchema = z.object({
  goal: goalSchema,
  /** The language of the texts and captions; the user's own setting when left out. */
  contentLanguage: contentLanguageSchema.optional(),
});

export const planItemInputSchema = planItemContentSchema.extend({
  /** Null for an item that is not tied to a moment. It then has no place in the calendar. */
  publishAt: z.date().nullable(),
  productId: z.uuid().nullable(),
});
export type PlanItemInput = z.infer<typeof planItemInputSchema>;

/** The result of the **Brand check** of a design. */
export const designCheckSchema = z.object({
  passed: z.boolean(),
  /** 0 to 100, for information: only the problems decide. */
  score: z.int().min(0).max(100),
  /** What is still wrong. Empty when it passed. */
  problems: z.array(brandProblemSchema),
});
export type DesignCheck = z.infer<typeof designCheckSchema>;

export const planItemSchema = planItemInputSchema.omit({ productId: true }).extend({
  id: z.uuid(),
  product: z
    .object({
      id: z.uuid(),
      name: z.string(),
      priceIdr: z.int().nonnegative().nullable(),
      /** Short-lived, like every file link. */
      photoUrl: z.string(),
    })
    .nullable(),
  /** The finished design, or null while it is still being made, checked, corrected or revised. */
  design: z
    .object({
      versionId: z.uuid(),
      /** A PNG in the size of the **Format**. Short-lived, like every file link. */
      imageUrl: z.string(),
      /** The **Brand check**. Null for a design from before there was one. */
      check: designCheckSchema.nullable(),
      /** The texts the agent had to correct after the user approved them. */
      corrections: z.array(z.object({ slot: textSlotSchema, from: z.string(), to: z.string() })),
    })
    .nullable(),
  /**
   * What the user decided about the finished design. Null until there is one. While it is `revising`,
   * the last entry of `revisions` for this item says how that goes. While it is `checking`, the
   * **Brand check** looks at what the user edited.
   */
  review: z.enum(["open", "approved", "revising", "checking", "discarded"]).nullable(),
  revisionsLeft: z.int().min(0).max(MAX_REVISIONS),
});
export type PlanItem = z.infer<typeof planItemSchema>;

export const planSchema = z.object({
  name: z.string(),
  /** Null when the **Goal** gives no dates. Both days are included. */
  period: z.object({ start: z.iso.date(), end: z.iso.date() }).nullable(),
  summary: planSummarySchema,
  items: z.array(planItemSchema),
});
export type Plan = z.infer<typeof planSchema>;

/** Where the user stands with the designs. Discarded ones do not count. */
export const reviewSummarySchema = z.object({
  total: z.int().nonnegative(),
  approved: z.int().nonnegative(),
  /** Did not pass their **Brand check**, so the user has to do something. */
  failedChecks: z.int().nonnegative(),
  /** The agent makes a new version of these now. */
  revising: z.int().nonnegative(),
  /** The user edited these, and their **Brand check** runs now. */
  checking: z.int().nonnegative(),
  /** Their **Revision** is paused or failed, so the user has to continue it or leave them out. */
  stoppedRevisions: z.int().nonnegative(),
});
export type ReviewSummary = z.infer<typeof reviewSummarySchema>;

/** One time the user sent a design back, with what the agent did for it. */
export const revisionSchema = z.object({
  id: z.uuid(),
  itemId: z.uuid(),
  note: z.string().nullable(),
  reasons: z.array(revisionReasonSchema),
  createdAt: z.date(),
  /** Continue a paused one with `agentRun.resume`, and a failed one with `asset.retryRevision`. */
  run: agentRunProgressSchema.pick({ id: true, status: true, error: true }),
  steps: z.array(planStepSchema),
});
export type Revision = z.infer<typeof revisionSchema>;

const base = z.object({
  id: z.uuid(),
  goal: goalSchema,
  contentLanguage: contentLanguageSchema,
  createdAt: z.date(),
  /** The notes the user sent the **Plan** back with, oldest first. */
  changeRequests: z.array(z.object({ note: z.string(), createdAt: z.date() })),
  /** The newest **Agent run**. */
  run: agentRunProgressSchema,
  /**
   * What the agent did, oldest first: every step of the newest run, and those of earlier runs up to
   * the last **Plan** the user saw. What came after it failed and was done again.
   */
  steps: z.array(planStepSchema),
  /** Set once the user has approved the plan. From then on the agent makes the designs. */
  planApprovedAt: z.date().nullable(),
  changesLeft: z.int().min(0).max(MAX_PLAN_CHANGES),
  review: reviewSummarySchema,
  /** Oldest first. Poll while the run of one is queued or running. */
  revisions: z.array(revisionSchema),
  /** Null until the agent has made one. It stays visible while the agent makes the next one. */
  plan: planSchema.nullable(),
});

/** The server derives `state` from what exists, so the page keeps no progress of its own. */
export const campaignSchema = z.discriminatedUnion("state", [
  /** The agent makes a plan, or a new one after a note. Poll while in this state. */
  base.extend({ state: z.literal("planning") }),
  /** Before the plan was ready or, with `planApprovedAt`, a design. Continue with `agentRun.resume`. */
  base.extend({ state: z.literal("paused") }),
  /**
   * Continue with `campaign.retry`, which keeps the plan and the designs there are. When `run.error`
   * is `goal_declined`, ask for another goal and send it along.
   */
  base.extend({ state: z.literal("failed") }),
  /** The plan waits for its **Approval**, and its items can be changed. */
  base.extend({
    state: z.literal("plan_review"),
    plan: planSchema,
    approvalId: z.uuid(),
  }),
  /** The agent makes the designs. Poll while in this state. */
  base.extend({ state: z.literal("plan_approved"), plan: planSchema }),
  /**
   * Every item has its design. One that failed its **Brand check** for good has too. Poll while
   * `review` counts one that is revising or checking.
   */
  base.extend({ state: z.literal("designs_ready"), plan: planSchema }),
]);
export type Campaign = z.infer<typeof campaignSchema>;

export const campaignListSchema = z.object({
  /** The last changed first. */
  campaigns: z.array(
    z.object({
      id: z.uuid(),
      goal: goalSchema,
      /** Null until there is a plan. */
      name: z.string().nullable(),
      state: z.enum(campaignSchema.options.map((option) => option.shape.state.value)),
      /** Why the newest run is paused or failed. */
      error: agentRunErrorSchema.nullable(),
      itemCount: z.int().nonnegative(),
      review: reviewSummarySchema,
      period: planSchema.shape.period,
      updatedAt: z.date(),
    }),
  ),
  quota: z.object({
    used: z.int().nonnegative(),
    limit: z.int().positive(),
    period: quotaPeriodSchema,
  }),
});
