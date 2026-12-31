import { campaignExport, exportItem } from "@visora/db/schema/output";
import { exportName } from "@visora/storage/file-name";
import { z } from "zod";

import { assetInputSchema } from "../contracts/asset";
import { pickErrors } from "../contracts/errors";
import { exportSchema } from "../contracts/export";
import { protectedProcedure } from "../index";
import { lockCampaign, pendingEdit } from "./campaign";

const exportInput = z.object({ exportId: z.uuid() });

/**
 * Files the user downloads. Only approved designs, and always the version that was approved. A design
 * whose edit is being checked is about to lose its **Approval**, so it does not count.
 */
export const exportRouter = {
  /** One design. Its PNG is already there, so the link comes right away. */
  png: protectedProcedure
    .errors(pickErrors("ASSET_NOT_FOUND", "ASSET_NOT_APPROVED"))
    .input(assetInputSchema)
    .output(z.object({ url: z.string() }))
    .handler(async ({ input: { campaignId, assetId }, context, errors }) => {
      const { db, session, storage } = context;
      const found = await db.query.asset.findFirst({
        where: {
          id: assetId,
          campaign: { id: campaignId, brand: { ownerUserId: session.user.id } },
        },
        with: {
          campaign: { with: { brand: true } },
          currentVersion: { with: { render: true } },
          versions: { where: pendingEdit, columns: { id: true } },
        },
      });
      if (!found) throw errors.ASSET_NOT_FOUND();
      const { status, campaign, currentVersion, versions } = found;
      if (status !== "approved" || !currentVersion?.render || versions.length > 0) {
        throw errors.ASSET_NOT_APPROVED();
      }

      await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(campaignExport)
          .values({ campaignId, format: "png", status: "ready" })
          .returning({ id: campaignExport.id });
        await tx
          .insert(exportItem)
          .values({ exportId: created!.id, assetVersionId: currentVersion.id });
      });
      const name = exportName({ brand: campaign.brand, campaign, asset: found }, "png");
      return { url: await storage.signDownload(currentVersion.render.storageKey, name) };
    }),

  /** Queues a ZIP with every design that is approved now. `export.get` says when it is ready. */
  zip: protectedProcedure
    .errors(pickErrors("CAMPAIGN_NOT_FOUND", "ASSET_NOT_APPROVED"))
    .input(z.object({ campaignId: z.uuid() }))
    .output(exportInput)
    .handler(async ({ input: { campaignId }, context, errors }) => {
      const { db, session, jobs } = context;
      return db.transaction(async (tx) => {
        const current = await lockCampaign(tx, session, campaignId);
        if (!current) throw errors.CAMPAIGN_NOT_FOUND();
        const approved = await tx.query.asset.findMany({
          where: {
            campaignId,
            status: "approved",
            currentVersionId: { isNotNull: true },
            NOT: { versions: pendingEdit },
          },
          columns: { currentVersionId: true },
        });
        if (approved.length === 0) throw errors.ASSET_NOT_APPROVED();

        const [created] = await tx
          .insert(campaignExport)
          .values({ campaignId, format: "zip" })
          .returning({ id: campaignExport.id });
        const exportId = created!.id;
        await tx.insert(exportItem).values(
          approved.map(({ currentVersionId }) => ({
            exportId,
            assetVersionId: currentVersionId!,
          })),
        );
        await jobs.enqueueExport(tx, exportId);
        return { exportId };
      });
    }),

  get: protectedProcedure
    .errors(pickErrors("EXPORT_NOT_FOUND"))
    .input(exportInput)
    .output(exportSchema)
    .handler(async ({ input: { exportId }, context, errors }) => {
      const { db, session, storage } = context;
      const found = await db.query.campaignExport.findFirst({
        where: {
          id: exportId,
          format: "zip",
          campaign: { brand: { ownerUserId: session.user.id } },
        },
        with: { campaign: { with: { brand: true } } },
      });
      if (!found) throw errors.EXPORT_NOT_FOUND();
      const { status, storageKey, campaign } = found;
      if (status !== "ready") return { status };
      const name = exportName({ brand: campaign.brand, campaign }, "zip");
      return { status, url: await storage.signDownload(storageKey!, name) };
    }),
};
