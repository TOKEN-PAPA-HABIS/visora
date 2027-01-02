import { z } from "zod";

import { calendarListSchema, calendarMonthSchema } from "../contracts/calendar";
import { formatKeySchema } from "../contracts/campaign";
import { protectedProcedure } from "../index";
import { pendingEdit } from "./campaign";

/** Start (inclusive) and end (exclusive) of `YYYY-MM` in Jakarta time (UTC+7). */
function monthBoundsWib(month: string) {
  const [year, m] = month.split("-").map(Number) as [number, number];
  return {
    start: new Date(Date.UTC(year, m - 1, 1, -7, 0, 0)),
    end: new Date(Date.UTC(year, m, 1, -7, 0, 0)),
  };
}

export const calendarRouter = {
  /**
   * Approved **Assets** with a `publish_at` in `month` (Jakarta time), across all **Campaigns**
   * of the signed-in user's brand. Excludes designs with an unchecked user **Edit**.
   */
  list: protectedProcedure
    .input(z.object({ month: calendarMonthSchema }))
    .output(calendarListSchema)
    .handler(async ({ input: { month }, context }) => {
      const { db, session, storage } = context;
      const { start, end } = monthBoundsWib(month);
      const rows = await db.query.asset.findMany({
        where: {
          status: "approved",
          currentVersionId: { isNotNull: true },
          publishAt: { gte: start, lt: end },
          campaign: { brand: { ownerUserId: session.user.id } },
          NOT: { versions: pendingEdit },
        },
        orderBy: { publishAt: "asc", id: "asc" },
        with: {
          campaign: { columns: { id: true, name: true, goal: true } },
          currentVersion: { with: { render: true } },
        },
      });

      const ready = rows.filter(
        (
          row,
        ): row is typeof row & {
          publishAt: Date;
          currentVersion: { render: { storageKey: string } };
        } => row.publishAt !== null && row.currentVersion?.render != null,
      );

      const entries = await Promise.all(
        ready.map(async (row) => ({
          assetId: row.id,
          campaignId: row.campaign.id,
          campaignName: row.campaign.name ?? row.campaign.goal,
          title: row.title,
          format: formatKeySchema.parse(row.formatKey),
          publishAt: row.publishAt,
          imageUrl: await storage.signDownload(row.currentVersion.render.storageKey),
        })),
      );

      return { month, entries };
    }),
};
