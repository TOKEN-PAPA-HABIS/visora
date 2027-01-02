import { formatKeySchema } from "@visora/db/values/campaign";
import { z } from "zod";

/** A calendar month in `YYYY-MM` format (Jakarta time). */
export const calendarMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const calendarEntrySchema = z.object({
  assetId: z.uuid(),
  campaignId: z.uuid(),
  campaignName: z.string(),
  title: z.string(),
  format: formatKeySchema,
  publishAt: z.date(),
  /** Short-lived PNG link for the approved design. */
  imageUrl: z.string(),
});
export type CalendarEntry = z.infer<typeof calendarEntrySchema>;

export const calendarListSchema = z.object({
  month: calendarMonthSchema,
  entries: z.array(calendarEntrySchema),
});
export type CalendarList = z.infer<typeof calendarListSchema>;
