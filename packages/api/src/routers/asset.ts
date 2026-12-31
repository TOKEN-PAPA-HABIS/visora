import type { Session } from "@visora/auth";
import { agentRun, approval } from "@visora/db/schema/agent";
import { asset, campaign } from "@visora/db/schema/campaign";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import type { Context } from "../context";
import { approveDesignsSchema, assetInputSchema, reviseDesignSchema } from "../contracts/asset";
import { MAX_REVISIONS } from "../contracts/campaign";
import { pickErrors } from "../contracts/errors";
import { protectedProcedure } from "../index";
import { type Transaction, isWorking, lockCampaign } from "./campaign";

const reviewing = protectedProcedure.errors(
  pickErrors("CAMPAIGN_NOT_FOUND", "ASSET_NOT_FOUND", "ASSET_CHANGED"),
);
type Errors = Parameters<Parameters<typeof reviewing.handler>[0]>[0]["errors"];
type Asset = typeof asset.$inferSelect;

/**
 * Runs `change` with the assets locked, so neither the agent nor a second click changes them in the
 * meantime. Nothing can be decided while the agent works on a **Revision**, also in the moment
 * between its last check and the end of its run.
 */
async function changeAssets(
  { db, session }: Context & { session: Session },
  errors: Errors,
  campaignId: string,
  assetIds: string[],
  change: (tx: Transaction, assets: Asset[], brandId: string) => Promise<void>,
) {
  await db.transaction(async (tx) => {
    const current = await lockCampaign(tx, session, campaignId);
    if (!current) throw errors.CAMPAIGN_NOT_FOUND();
    const ids = [...new Set(assetIds)];
    const assets = await tx
      .select()
      .from(asset)
      .where(and(eq(asset.campaignId, campaignId), inArray(asset.id, ids)))
      .orderBy(asset.id)
      .for("update");
    if (assets.length < ids.length) throw errors.ASSET_NOT_FOUND();
    for (const id of ids) {
      const run = await latestRevision(tx, id);
      if (run && isWorking(run)) throw errors.ASSET_CHANGED();
    }
    await change(tx, assets, current.brandId);
    await tx.update(campaign).set({ updatedAt: new Date() }).where(eq(campaign.id, campaignId));
  });
}

async function startRevision(
  { jobs }: Pick<Context, "jobs">,
  tx: Transaction,
  { id: assetId, campaignId }: Asset,
  brandId: string,
  createdAt: Date,
) {
  const [run] = await tx
    .insert(agentRun)
    .values({ brandId, campaignId, assetId, kind: "revision", createdAt })
    .returning({ id: agentRun.id });
  await jobs.enqueueRun(tx, run!.id);
}

const latestRevision = (tx: Transaction, assetId: string) =>
  tx.query.agentRun.findFirst({
    where: { assetId, kind: "revision" },
    orderBy: { createdAt: "desc", id: "desc" },
    columns: { status: true },
  });

/** With what the user decided about it. */
const findVersion = (tx: Transaction, id: string) =>
  tx.query.assetVersion.findFirst({
    where: { id },
    with: { approvals: { where: { decision: "rejected" }, columns: { id: true } } },
  });

/** What the user decides about a finished design. `campaign.get` shows the outcome. */
export const assetRouter = {
  /** Records an **Approval** for each design. All of them or none. */
  approve: reviewing
    .errors(pickErrors("BRAND_CHECK_FAILED"))
    .input(approveDesignsSchema)
    .output(z.void())
    .handler(async ({ input: { campaignId, designs }, context, errors }) => {
      const seen = new Map(designs.map(({ assetId, versionId }) => [assetId, versionId]));
      await changeAssets(context, errors, campaignId, [...seen.keys()], async (tx, assets) => {
        for (const { id, status, currentVersionId } of assets) {
          if (currentVersionId !== seen.get(id)) throw errors.ASSET_CHANGED();
          if (status === "qc_failed") throw errors.BRAND_CHECK_FAILED();
          if (status !== "ready") throw errors.ASSET_CHANGED();
        }
        await tx.insert(approval).values(
          assets.map(({ currentVersionId }) => ({
            kind: "asset" as const,
            assetVersionId: currentVersionId,
            decision: "approved" as const,
            decidedBy: context.session.user.id,
            decidedAt: new Date(),
          })),
        );
        const ids = assets.map(({ id }) => id);
        await tx.update(asset).set({ status: "approved" }).where(inArray(asset.id, ids));
      });
    }),

  /** Rejects a design with a note and queues the **Agent run** that makes its **Revision**. */
  revise: reviewing
    .errors(pickErrors("REVISION_LIMIT"))
    .input(reviseDesignSchema)
    .output(z.void())
    .handler(async ({ input, context, errors }) => {
      const { campaignId, assetId, versionId, request } = input;
      await changeAssets(context, errors, campaignId, [assetId], async (tx, [row], brandId) => {
        const { status, currentVersionId, revisionCount } = row!;
        const open = status === "ready" || status === "qc_failed";
        if (!open || currentVersionId !== versionId) throw errors.ASSET_CHANGED();
        if (revisionCount >= MAX_REVISIONS) throw errors.REVISION_LIMIT();

        const decidedAt = new Date();
        await tx.insert(approval).values({
          kind: "asset",
          assetVersionId: versionId,
          decision: "rejected",
          note: request.note,
          quickReasons: request.reasons,
          decidedBy: context.session.user.id,
          decidedAt,
        });
        await tx
          .update(asset)
          .set({ status: "rejected", revisionCount: sql`${asset.revisionCount} + 1` })
          .where(eq(asset.id, assetId));
        // The same moment, so the run is never older than the request it belongs to.
        await startRevision(context, tx, row!, brandId, decidedAt);
      });
    }),

  /** Lets the agent try a failed **Revision** again. It does not count as another one. */
  retryRevision: reviewing
    .input(assetInputSchema)
    .output(z.void())
    .handler(async ({ input: { campaignId, assetId }, context, errors }) => {
      await changeAssets(context, errors, campaignId, [assetId], async (tx, [row], brandId) => {
        const run = await latestRevision(tx, assetId);
        // A paused one goes on with `agentRun.resume`.
        if (row!.status !== "rejected" || run?.status === "paused") throw errors.ASSET_CHANGED();
        await startRevision(context, tx, row!, brandId, new Date());
      });
    }),

  /**
   * Leaves a design out of the campaign. When its **Revision** stopped before there was a new
   * version, that request does not count: `reopen` brings back the design as it was before.
   */
  discard: reviewing
    .input(assetInputSchema)
    .output(z.void())
    .handler(async ({ input: { campaignId, assetId }, context, errors }) => {
      await changeAssets(context, errors, campaignId, [assetId], async (tx, [row]) => {
        const { status, currentVersionId, revisionCount } = row!;
        if (status !== "ready" && status !== "qc_failed" && status !== "rejected") {
          throw errors.ASSET_CHANGED();
        }
        const version = status === "rejected" && (await findVersion(tx, currentVersionId!));
        const unanswered = version && version.approvals.length > 0;
        await tx
          .update(asset)
          .set({
            status: "discarded",
            revisionCount: unanswered ? revisionCount - 1 : revisionCount,
          })
          .where(eq(asset.id, assetId));
      });
    }),

  /** Takes back an **Approval**, or brings back a discarded design. */
  reopen: reviewing
    .input(assetInputSchema)
    .output(z.void())
    .handler(async ({ input: { campaignId, assetId }, context, errors }) => {
      await changeAssets(context, errors, campaignId, [assetId], async (tx, [row]) => {
        const { status, currentVersionId } = row!;
        if (status !== "approved" && status !== "discarded") throw errors.ASSET_CHANGED();
        const version = await tx.query.assetVersion.findFirst({ where: { id: currentVersionId! } });
        await tx
          .update(asset)
          .set({ status: reopened(version!) })
          .where(eq(asset.id, assetId));
      });
    }),
};

/** The status a design had before the user's decision. */
function reopened({ qcPassed, reason }: { qcPassed: boolean | null; reason: string }) {
  if (qcPassed !== null) return qcPassed ? "ready" : "qc_failed";
  // A design from before there was a check; or a revision that stopped before its check.
  return reason === "initial" ? "ready" : "rejected";
}
