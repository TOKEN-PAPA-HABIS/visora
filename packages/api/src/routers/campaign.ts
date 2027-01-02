import type { Session } from "@visora/auth";
import type { Database } from "@visora/db";
import { agentRun } from "@visora/db/schema/agent";
import { product } from "@visora/db/schema/brand";
import { asset, campaign } from "@visora/db/schema/campaign";
import { formats } from "@visora/design-doc/formats";
import { textSlots } from "@visora/design-doc/schema";
import { and, count, eq, max, sql } from "drizzle-orm";
import { z } from "zod";

import type { Context } from "../context";
import {
  type PlanStep,
  type PlanStepResult,
  brandCheckedSchema,
  brandKitReadSchema,
  planSavedSchema,
  productsReadSchema,
  revisedSchema,
} from "../contracts/agent-run";
import {
  type Campaign,
  type DesignCheck,
  MAX_CAMPAIGNS,
  MAX_PLAN_CHANGES,
  MAX_PLAN_ITEMS,
  MAX_REVISIONS,
  type Plan,
  type PlanItem,
  type QuotaPeriod,
  type ReviewSummary,
  type Revision,
  campaignListSchema,
  campaignSchema,
  formatKeySchema,
  goalSchema,
  planItemInputSchema,
  planItemSchema,
  revisionReasonSchema,
  startCampaignSchema,
} from "../contracts/campaign";
import { pickErrors } from "../contracts/errors";
import { protectedProcedure } from "../index";
import * as placeholder from "../placeholder-campaign";
import { findBrand } from "./brand";

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type SignedIn = Context & { session: Session };

/** An edit by the user that still waits for its **Brand check**. */
export const pendingEdit = { reason: "edit", qcPassed: { isNull: true } } as const;

/** The newest run and the open **Approval** decide the state; a campaign always has a run. */
const withProgress = {
  agentRuns: {
    where: { kind: "campaign" },
    orderBy: { createdAt: "desc", id: "desc" },
    limit: 1,
    columns: { messages: false },
    with: { steps: { orderBy: { seq: "asc" } } },
  },
  planApprovals: { orderBy: { createdAt: "asc" } },
  assets: {
    columns: { id: true, status: true },
    with: {
      revisionRuns: {
        orderBy: { createdAt: "desc", id: "desc" },
        limit: 1,
        columns: { status: true },
      },
      versions: {
        where: pendingEdit,
        columns: { reason: true, qcPassed: true },
      },
    },
  },
} as const;

function findCampaign({ db, session }: { db: Database; session: Session }, id: string) {
  return db.query.campaign.findFirst({
    where: { id, brand: { ownerUserId: session.user.id } },
    with: {
      ...withProgress,
      // Every run, for the steps of the earlier ones.
      agentRuns: { ...withProgress.agentRuns, limit: undefined },
      assets: {
        orderBy: { position: "asc", id: "asc" },
        with: {
          product: { with: { photo: true } },
          currentVersion: { with: { render: true } },
          versions: {
            columns: { id: true, reason: true, qcPassed: true },
            with: { approvals: { where: { decision: "rejected" } } },
          },
          revisionRuns: {
            orderBy: { createdAt: "desc", id: "desc" },
            columns: { messages: false },
            with: { steps: { orderBy: { seq: "asc" } } },
          },
        },
      },
    },
  });
}
type Row = NonNullable<Awaited<ReturnType<typeof findCampaign>>>;

type Progress = Pick<Row, "agentRuns" | "planApprovals"> & {
  assets: Pick<Row["assets"][number], "status">[];
};

/** Before that, the agent may still correct the design, so nobody sees it. */
const isFinished = ({ status }: Progress["assets"][number]) =>
  status !== "planned" && status !== "generating";

function stateOf({ agentRuns, planApprovals, assets }: Progress) {
  const run = agentRuns[0]!;
  const latest = planApprovals.at(-1);
  const approved = latest?.decision === "approved";
  if (approved && assets.every(isFinished)) {
    return { state: "designs_ready" as const, run };
  }
  switch (run.status) {
    case "paused":
    case "failed":
      return { state: run.status, run };
    case "waiting_approval":
      if (latest?.decision === "pending") {
        return { state: "plan_review" as const, run, approvalId: latest.id };
      }
      break;
    // Before the agent made designs, a run ended at the approval. A new one makes them.
    case "done":
      return { state: "failed" as const, run };
  }
  return { state: approved ? ("plan_approved" as const) : ("planning" as const), run };
}

export const isWorking = ({ status }: Pick<typeof agentRun.$inferSelect, "status">) =>
  status === "queued" || status === "running";

type Reviewed = Pick<Row["assets"][number], "status"> & {
  /** The newest first. */
  revisionRuns: Parameters<typeof isWorking>[0][];
  versions: Pick<Row["assets"][number]["versions"][number], "reason" | "qcPassed">[];
};

/** Until its run ends, also when the new design has already passed: only then is there an answer. */
const isBeingRevised = ({ revisionRuns: [run] }: Reviewed) => !!run && isWorking(run);

/** The user's edit becomes the design once its **Brand check** has a result. */
const isBeingChecked = ({ versions }: Pick<Reviewed, "versions">) =>
  versions.some(({ reason, qcPassed }) => reason === "edit" && qcPassed === null);

const isBusy = (asset: Reviewed) => isBeingRevised(asset) || isBeingChecked(asset);

function toReviewSummary(assets: Reviewed[]): ReviewSummary {
  const used = assets.filter(({ status }) => status !== "discarded");
  const revising = used.filter(isBeingRevised);
  const total = (wanted: Reviewed["status"]) =>
    used.filter((asset) => asset.status === wanted && !isBusy(asset)).length;
  return {
    total: used.length,
    approved: total("approved"),
    failedChecks: total("qc_failed"),
    revising: revising.length,
    checking: used.filter(isBeingChecked).length,
    stoppedRevisions: total("rejected"),
  };
}

function toReview(asset: Reviewed): PlanItem["review"] {
  if (isBeingRevised(asset)) return "revising";
  if (isBeingChecked(asset)) return "checking";
  const { status } = asset;
  switch (status) {
    case "planned":
    case "generating":
      return null;
    case "ready":
    case "qc_failed":
      return "open";
    case "rejected":
      return "revising";
    case "approved":
    case "discarded":
      return status;
  }
}

/** Null when the **Brand check** has not run on this version. */
export const toCheck = ({
  qcPassed: passed,
  qcScore: score,
  qcReport,
}: Pick<
  NonNullable<Row["assets"][number]["currentVersion"]>,
  "qcPassed" | "qcScore" | "qcReport"
>): DesignCheck | null =>
  passed === null || score === null ? null : { passed, score, problems: qcReport?.problems ?? [] };

async function toDesign(
  { storage }: Context,
  { currentVersion, copy }: Row["assets"][number],
  review: PlanItem["review"],
): Promise<PlanItem["design"]> {
  if (!currentVersion?.render || !review || review === "revising" || review === "checking") {
    return null;
  }
  const { id: versionId, render, designDoc } = currentVersion;
  return {
    versionId,
    imageUrl: await storage.signDownload(render.storageKey),
    check: toCheck(currentVersion),
    corrections: textSlots.flatMap((slot) => {
      const [from, to] = [copy[slot], designDoc.content.copy[slot]];
      return from && to && from !== to ? [{ slot, from, to }] : [];
    }),
  };
}

async function toItem(context: Context, row: Row["assets"][number]): Promise<PlanItem> {
  const { id, title, formatKey, copy, caption, publishAt } = row;
  const review = toReview(row);
  return {
    id,
    title,
    format: formatKeySchema.parse(formatKey),
    copy,
    caption,
    publishAt,
    product: row.product && {
      id: row.product.id,
      name: row.product.name,
      priceIdr: row.product.priceIdr,
      photoUrl: await context.storage.signDownload(row.product.photo.storageKey),
    },
    design: await toDesign(context, row, review),
    review,
    revisionsLeft: Math.max(0, MAX_REVISIONS - row.revisionCount),
  };
}

const toPeriod = ({ periodStart: start, periodEnd: end }: Pick<Row, "periodStart" | "periodEnd">) =>
  start && end ? { start, end } : null;

async function toPlan(context: Context, row: Row): Promise<Plan | null> {
  if (!row.name || !row.plan) return null;
  return {
    name: row.name,
    period: toPeriod(row),
    summary: row.plan,
    items: await Promise.all(row.assets.map((item) => toItem(context, item))),
  };
}

type StepRow = Row["agentRuns"][number]["steps"][number];

function resultOf({ tool, status, output }: StepRow): PlanStepResult | null {
  if (status !== "ok") return null;
  switch (tool) {
    case "get_brand_kit": {
      const { data } = brandKitReadSchema.safeParse(output);
      return data ? { type: "brand_kit", version: data.version } : null;
    }
    case "get_products": {
      const { data } = productsReadSchema.safeParse(output);
      return data ? { type: "products", count: data.products.length } : null;
    }
    case "plan_campaign": {
      const { data } = planSavedSchema.safeParse(output);
      return data ? { type: "plan", itemCount: data.itemCount, reply: data.reply } : null;
    }
    case "render_template": {
      const { data } = revisedSchema.safeParse(output);
      return data ? { type: "revision", reply: data.reply } : null;
    }
    case "run_brand_qc": {
      const { data } = brandCheckedSchema.safeParse(output);
      return data ? { type: "brand_check", passed: data.passed } : null;
    }
  }
  return null;
}

function toSteps([newest, ...earlier]: Row["agentRuns"]): PlanStep[] {
  const seen = earlier.reverse().flatMap(({ steps }) => {
    const shown = steps.findLastIndex(
      ({ tool, status }) => tool === "request_approval" && status === "ok",
    );
    return steps.slice(0, shown + 1);
  });
  return [...seen, ...newest!.steps].map(withResult);
}

const withResult = (step: StepRow): PlanStep => ({ ...step, result: resultOf(step) });

/** Each time the user sent this item back. A run belongs to the last request before it. */
function toRevisions({ id: itemId, versions, revisionRuns }: Row["assets"][number]): Revision[] {
  const requests = versions
    .flatMap(({ approvals }) => approvals)
    .toSorted((a, b) => a.decidedAt!.getTime() - b.decidedAt!.getTime());
  return requests.flatMap(({ id, note, quickReasons, decidedAt }, index) => {
    const until = requests[index + 1]?.decidedAt;
    const runs = revisionRuns.filter(
      ({ createdAt }) => createdAt >= decidedAt! && (!until || createdAt < until),
    );
    const [run] = runs;
    if (!run) return [];
    return {
      id,
      itemId,
      note,
      reasons: z.array(revisionReasonSchema).parse(quickReasons),
      createdAt: decidedAt!,
      run,
      steps: runs.toReversed().flatMap(({ steps }) => steps.map(withResult)),
    };
  });
}

async function toCampaign(context: Context, row: Row): Promise<Campaign> {
  const { id, goal, contentLanguage, createdAt } = row;
  const plan = await toPlan(context, row);
  const current = stateOf(row);
  const changeRequests = row.planApprovals
    .filter((request) => request.decision === "rejected")
    .map(({ note, decidedAt }) => ({ note: note ?? "", createdAt: decidedAt! }));
  const base = {
    id,
    goal,
    contentLanguage,
    createdAt,
    changeRequests,
    run: current.run,
    steps: toSteps(row.agentRuns),
    planApprovedAt:
      row.planApprovals.find(({ decision }) => decision === "approved")?.decidedAt ?? null,
    changesLeft: Math.max(0, MAX_PLAN_CHANGES - row.replanCount),
    review: toReviewSummary(row.assets),
    revisions: row.assets
      .flatMap(toRevisions)
      .toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
    plan,
  };

  switch (current.state) {
    case "plan_review":
    case "plan_approved":
    case "designs_ready":
      if (!plan) throw new Error(`Campaign ${id} has an approval but no plan`);
      return current.state === "plan_review"
        ? { ...base, state: current.state, approvalId: current.approvalId, plan }
        : { ...base, state: current.state, plan };
  }
  return { ...base, state: current.state };
}

/** Many people share the demo account, so it gets new campaigns every day. */
function quotaPeriodOf({ session, demoAccountEmail }: SignedIn): QuotaPeriod {
  return session.user.email === demoAccountEmail?.toLowerCase() ? "day" : "month";
}

/**
 * The campaigns that count in the current period (Jakarta): those with a **Plan**, and those whose
 * first one is still being made. A campaign that never got a plan costs the user nothing.
 */
async function countCampaigns(db: Database | Transaction, brandId: string, period: QuotaPeriod) {
  const [counted] = await db
    .select({ used: count() })
    .from(campaign)
    .where(
      and(
        eq(campaign.brandId, brandId),
        sql`date_trunc(${period}, ${campaign.createdAt} at time zone 'Asia/Jakarta') = date_trunc(${period}, now() at time zone 'Asia/Jakarta')`,
        sql`(${campaign.plan} is not null or exists (select 1 from ${agentRun} where ${agentRun.campaignId} = ${campaign.id} and ${agentRun.status} <> 'failed'))`,
      ),
    );
  return counted!.used;
}

async function startRun(
  { jobs }: Pick<Context, "jobs">,
  tx: Transaction,
  values: { brandId: string; campaignId: string },
) {
  const [run] = await tx
    .insert(agentRun)
    .values({ ...values, kind: "campaign" })
    .returning({ id: agentRun.id });
  await jobs.enqueueRun(tx, run!.id);
}

/**
 * Locks the campaign, so its plan cannot be approved or handed back to the agent while an item
 * changes. Null when it is not the user's.
 */
export async function lockCampaign(tx: Transaction, session: Session, id: string) {
  const [locked] = await tx
    .select({ id: campaign.id })
    .from(campaign)
    .where(
      and(
        eq(campaign.id, id),
        sql`${campaign.brandId} in (select id from brand where owner_user_id = ${session.user.id})`,
      ),
    )
    .for("update");
  if (!locked) return null;
  return tx.query.campaign.findFirst({ where: { id }, with: withProgress });
}

const itemErrors = pickErrors(
  "CAMPAIGN_NOT_FOUND",
  "PLAN_NOT_IN_REVIEW",
  "PRODUCT_NOT_FOUND",
  "PUBLISH_TIME_PAST",
);

const reviewing = protectedProcedure.errors(itemErrors);
type ItemErrors = Parameters<Parameters<typeof reviewing.handler>[0]>[0]["errors"];

/** Runs `change` while the plan waits for its **Approval**, and returns what it changed. */
async function changeItem(
  context: SignedIn,
  errors: ItemErrors,
  campaignId: string,
  input: { productId?: string | null; publishAt?: Date | null },
  change: (tx: Transaction) => Promise<string>,
) {
  if (input.publishAt && input.publishAt < new Date()) throw errors.PUBLISH_TIME_PAST();
  const itemId = await context.db.transaction(async (tx) => {
    const current = await lockCampaign(tx, context.session, campaignId);
    if (!current) throw errors.CAMPAIGN_NOT_FOUND();
    if (stateOf(current).state !== "plan_review") throw errors.PLAN_NOT_IN_REVIEW();
    if (input.productId) {
      const [found] = await tx
        .select({ id: product.id })
        .from(product)
        .where(and(eq(product.id, input.productId), eq(product.brandId, current.brandId)));
      if (!found) throw errors.PRODUCT_NOT_FOUND();
    }
    const changed = await change(tx);
    await tx.update(campaign).set({ updatedAt: new Date() }).where(eq(campaign.id, campaignId));
    return changed;
  });
  const row = await findCampaign(context, campaignId);
  const item = row?.assets.find(({ id }) => id === itemId);
  return item ? toItem(context, item) : null;
}

const formatColumns = (format: PlanItem["format"]) => ({
  formatKey: format,
  width: formats[format].width,
  height: formats[format].height,
});

const campaignInput = z.object({ campaignId: z.uuid() });
const itemInput = campaignInput.extend({ itemId: z.uuid() });

/** Real, unless a developer chose a placeholder state; that part goes with src/placeholder*.ts. */
export const campaignRouter = {
  /** Creates a **Campaign** and queues the **Agent run** that proposes its **Plan**. */
  start: protectedProcedure
    .errors(pickErrors("BRAND_KIT_REQUIRED", "CAMPAIGN_LIMIT"))
    .input(startCampaignSchema)
    .output(campaignInput)
    .handler(async ({ input, context, errors }) => {
      if (placeholder.isCampaignState(context.placeholder)) {
        return { campaignId: placeholder.CAMPAIGN_ID };
      }
      const owner = await findBrand(context);
      if (!owner) throw errors.BRAND_KIT_REQUIRED();
      return context.db.transaction(async (tx) => {
        // Campaigns of one brand start one by one, so the limit below holds.
        await tx.execute(sql`select 1 from brand where id = ${owner.id} for update`);
        const kit = await tx.query.brandKit.findFirst({
          where: { brandId: owner.id, status: "approved" },
          orderBy: { version: "desc" },
          columns: { id: true },
        });
        if (!kit) throw errors.BRAND_KIT_REQUIRED();
        const period = quotaPeriodOf(context);
        if ((await countCampaigns(tx, owner.id, period)) >= MAX_CAMPAIGNS) {
          throw errors.CAMPAIGN_LIMIT({ data: { period } });
        }
        const [created] = await tx
          .insert(campaign)
          .values({
            brandId: owner.id,
            brandKitId: kit.id,
            goal: input.goal,
            contentLanguage: input.contentLanguage ?? context.session.user.contentLanguage,
          })
          .returning({ id: campaign.id });
        await startRun(context, tx, { brandId: owner.id, campaignId: created!.id });
        return { campaignId: created!.id };
      });
    }),

  /** What the campaign page shows. Poll it while `state` is "planning" or "plan_approved". */
  get: protectedProcedure
    .errors(pickErrors("CAMPAIGN_NOT_FOUND"))
    .input(campaignInput)
    .output(campaignSchema)
    .handler(async ({ input, context, errors }) => {
      if (placeholder.isCampaignState(context.placeholder)) {
        return placeholder.campaign(context.placeholder);
      }
      const row = await findCampaign(context, input.campaignId);
      if (!row) throw errors.CAMPAIGN_NOT_FOUND();
      return toCampaign(context, row);
    }),

  list: protectedProcedure.output(campaignListSchema).handler(async ({ context }) => {
    const period = quotaPeriodOf(context);
    const owner = await findBrand(context);
    if (!owner) return { campaigns: [], quota: { used: 0, limit: MAX_CAMPAIGNS, period } };
    const [rows, used] = await Promise.all([
      context.db.query.campaign.findMany({
        where: { brandId: owner.id },
        orderBy: { updatedAt: "desc", id: "desc" },
        with: withProgress,
      }),
      countCampaigns(context.db, owner.id, period),
    ]);
    return {
      campaigns: rows.map((row) => ({
        id: row.id,
        goal: row.goal,
        name: row.name,
        state: stateOf(row).state,
        error: row.agentRuns[0]!.error,
        itemCount: row.assets.length,
        review: toReviewSummary(row.assets),
        period: toPeriod(row),
        updatedAt: row.updatedAt,
      })),
      quota: { used, limit: MAX_CAMPAIGNS, period },
    };
  }),

  /**
   * Lets the agent try again after a failure, for the plan or for the missing designs. It takes
   * another **Goal** as long as there is no plan.
   */
  retry: protectedProcedure
    .errors(pickErrors("CAMPAIGN_NOT_FOUND", "CAMPAIGN_NOT_FAILED", "CAMPAIGN_LIMIT"))
    .input(campaignInput.extend({ goal: goalSchema.optional() }))
    .output(campaignInput)
    .handler(async ({ input: { campaignId, goal }, context, errors }) => {
      if (placeholder.isCampaignState(context.placeholder)) return { campaignId };
      await context.db.transaction(async (tx) => {
        const current = await lockCampaign(tx, context.session, campaignId);
        if (!current) throw errors.CAMPAIGN_NOT_FOUND();
        if (stateOf(current).state !== "failed") throw errors.CAMPAIGN_NOT_FAILED();
        const { brandId, plan } = current;
        const period = quotaPeriodOf(context);
        if (!plan && (await countCampaigns(tx, brandId, period)) >= MAX_CAMPAIGNS) {
          throw errors.CAMPAIGN_LIMIT({ data: { period } });
        }
        if (goal && !plan)
          await tx.update(campaign).set({ goal }).where(eq(campaign.id, campaignId));
        await startRun(context, tx, { brandId, campaignId });
      });
      return { campaignId };
    }),

  addItem: reviewing
    .errors(pickErrors("PLAN_FULL"))
    .input(campaignInput.extend({ item: planItemInputSchema }))
    .output(planItemSchema)
    .handler(async ({ input: { campaignId, item }, context, errors }) => {
      if (placeholder.isCampaignState(context.placeholder)) return placeholder.savedItem(item);
      const added = await changeItem(context, errors, campaignId, item, async (tx) => {
        const [existing] = await tx
          .select({ total: count(), last: max(asset.position) })
          .from(asset)
          .where(eq(asset.campaignId, campaignId));
        if (existing!.total >= MAX_PLAN_ITEMS) throw errors.PLAN_FULL();
        const { format, ...values } = item;
        const [created] = await tx
          .insert(asset)
          .values({
            ...values,
            ...formatColumns(format),
            campaignId,
            position: (existing!.last ?? 0) + 1,
            changedByUser: true,
          })
          .returning({ id: asset.id });
        return created!.id;
      });
      return added!;
    }),

  /** Only the parts that changed; each part replaces the saved one. */
  saveItem: reviewing
    .errors(pickErrors("PLAN_ITEM_NOT_FOUND"))
    .input(itemInput.extend({ changes: planItemInputSchema.partial() }))
    .output(planItemSchema)
    .handler(async ({ input: { campaignId, itemId, changes }, context, errors }) => {
      if (placeholder.isCampaignState(context.placeholder)) {
        return placeholder.savedItem(changes, itemId);
      }
      const saved = await changeItem(context, errors, campaignId, changes, async (tx) => {
        const { format, ...values } = changes;
        const [changed] = await tx
          .update(asset)
          .set({ ...values, ...(format && formatColumns(format)), changedByUser: true })
          .where(and(eq(asset.id, itemId), eq(asset.campaignId, campaignId)))
          .returning({ id: asset.id });
        if (!changed) throw errors.PLAN_ITEM_NOT_FOUND();
        return changed.id;
      });
      return saved!;
    }),

  removeItem: reviewing
    .errors(pickErrors("PLAN_ITEM_NOT_FOUND"))
    .input(itemInput)
    .output(z.void())
    .handler(async ({ input: { campaignId, itemId }, context, errors }) => {
      if (placeholder.isCampaignState(context.placeholder)) return;
      await changeItem(context, errors, campaignId, {}, async (tx) => {
        const [removed] = await tx
          .delete(asset)
          .where(and(eq(asset.id, itemId), eq(asset.campaignId, campaignId)))
          .returning({ id: asset.id });
        if (!removed) throw errors.PLAN_ITEM_NOT_FOUND();
        return removed.id;
      });
    }),
};
