import type { Database } from "@visora/db";
import { campaignExport } from "@visora/db/schema/output";
import { type Storage, TEMPORARY_PREFIX } from "@visora/storage";
import { toFileName } from "@visora/storage/file-name";
import { and, eq } from "drizzle-orm";
import { zipSync } from "fflate";

import { describeError } from "./provider-error";
import { readFile } from "./read-file";

type ExportDeps = {
  db: Database;
  storage: Storage;
  log?: Pick<Console, "error">;
};

/** Builds the ZIP files with the approved designs of a **Campaign**. */
export function createExports({ db, storage, log = console }: ExportDeps) {
  /** Only while it is queued: one that has ended stays as it is. */
  const finish = (id: string, result: Partial<typeof campaignExport.$inferInsert>) =>
    db
      .update(campaignExport)
      .set(result)
      .where(and(eq(campaignExport.id, id), eq(campaignExport.status, "queued")));

  return {
    /** It throws when the file could not be made. The queue then tries again. */
    async build(exportId: string) {
      const queued = await db.query.campaignExport.findFirst({
        where: { id: exportId, status: "queued" },
        with: {
          campaign: { with: { brand: true } },
          assetVersions: { with: { asset: true, render: true } },
        },
      });
      if (!queued) return;
      const { campaign, assetVersions } = queued;
      const files: Record<string, Uint8Array> = {};
      try {
        for (const { asset, render } of assetVersions.toSorted(
          (a, b) => a.asset.position - b.asset.position,
        )) {
          const parts = [campaign.brand.name, campaign.name ?? "", asset.formatKey, asset.title];
          let name = toFileName(parts, "png");
          // Two designs can have the same format and title.
          for (let copy = 2; name in files; copy++) name = toFileName([...parts, `${copy}`], "png");
          files[name] = await readFile(storage, render!.storageKey);
        }
        const storageKey = `${TEMPORARY_PREFIX}exports/${exportId}.zip`;
        // A PNG is already compressed.
        await storage.write(storageKey, zipSync(files, { level: 0 }), "application/zip");
        await finish(exportId, { status: "ready", storageKey });
      } catch (error) {
        log.error(`[export] ${exportId} was not made: ${describeError(error)}`);
        throw error;
      }
    },

    async giveUp(exportId: string) {
      await finish(exportId, { status: "failed" });
    },
  };
}
