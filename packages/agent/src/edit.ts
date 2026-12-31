import type { Database } from "@visora/db";
import { media } from "@visora/db/schema/brand";
import { asset, assetVersion } from "@visora/db/schema/campaign";
import { textSlots } from "@visora/design-doc";
import { renderPng } from "@visora/design-doc/png";
import type { Storage } from "@visora/storage";
import { and, eq, isNull } from "drizzle-orm";

import type { BrandCheck } from "./brand-check";
import { brandOf, findCampaign, knownAmounts, newRender, openImages } from "./designs";
import { describeError } from "./provider-error";

type EditDeps = {
  db: Database;
  storage: Storage;
  checkBrand: BrandCheck;
  log?: Pick<Console, "error">;
};

/**
 * Finishes the edits a user makes to a design. An edit is a new **Asset version** without a PNG,
 * which only becomes the design of its **Asset** once the **Brand check** has a result. An edit that
 * cannot be checked is taken away again, so the design and its **Approval** stay as they were.
 */
export function createEdits({ db, storage, checkBrand, log = console }: EditDeps) {
  const unchecked = (versionId: string) =>
    and(
      eq(assetVersion.id, versionId),
      eq(assetVersion.reason, "edit"),
      isNull(assetVersion.qcPassed),
    );

  async function finish(versionId: string, signal: AbortSignal) {
    const edit = await db.query.assetVersion.findFirst({
      where: { id: versionId, reason: "edit", qcPassed: { isNull: true } },
      with: { asset: true },
    });
    if (!edit) return;
    const { designDoc: doc, assetId } = edit;
    const current = await findCampaign(db, edit.asset.campaignId);
    const item = current?.assets.find(({ id }) => id === assetId);
    if (!current || !item) throw new Error("The plan of this design is not approved");

    const { design: brand, logoFiles } = brandOf(current);
    const readImage = await openImages({ db, storage }, doc, logoFiles);
    const png = await renderPng(doc, { brand, readImage });
    const { report, passed, score } = await checkBrand({
      doc,
      brand,
      readImage,
      names: [current.brand.name, ...(item.product ? [item.product.name] : [])],
      amounts: knownAmounts(current, item),
      signal,
    });
    signal.throwIfAborted();

    // The user approves their own texts by writing them, so no longer the ones of the plan.
    const before = item.versions.find(({ id }) => id === item.currentVersionId);
    const { copy } = doc.content;
    const approved = { ...item.copy };
    for (const slot of textSlots) {
      if (copy[slot] === before?.designDoc.content.copy[slot]) continue;
      if (copy[slot]) approved[slot] = copy[slot];
      else delete approved[slot];
    }

    const render = newRender(current.brand.id, png, doc);
    await storage.write(render.storageKey, png, render.mime);
    try {
      await db.transaction(async (tx) => {
        await tx.insert(media).values(render);
        const [checked] = await tx
          .update(assetVersion)
          .set({ renderMediaId: render.id, qcReport: report, qcScore: score, qcPassed: passed })
          .where(unchecked(versionId))
          .returning({ id: assetVersion.id });
        if (!checked) throw new Error("This edit was given up in the meantime");
        const status = passed ? "ready" : "qc_failed";
        await tx
          .update(asset)
          .set({ copy: approved, currentVersionId: versionId, status })
          .where(eq(asset.id, assetId));
      });
    } catch (error) {
      await storage
        .delete(render.storageKey)
        .catch((problem: unknown) =>
          log.error(`[edit] a file was left in storage: ${describeError(problem)}`),
        );
      throw error;
    }
  }

  return {
    /** It throws when the edit could not be drawn or checked. The queue then tries again. */
    async check(versionId: string, signal: AbortSignal) {
      try {
        await finish(versionId, signal);
      } catch (error) {
        log.error(`[edit] ${versionId} was not checked: ${describeError(error)}`);
        throw error;
      }
    },

    async giveUp(versionId: string) {
      await db.delete(assetVersion).where(unchecked(versionId));
    },
  };
}
