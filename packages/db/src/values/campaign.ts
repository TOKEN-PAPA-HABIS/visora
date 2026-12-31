import { type FormatKey, formats } from "@visora/design-doc/formats";
import { assetCopySchema, paletteRoleSchema, textSlotSchema } from "@visora/design-doc/schema";
import { z } from "zod";

// Shapes of the values stored by schema/campaign.ts; the rules in values/brand.ts apply here too.

export { type AssetCopy, assetCopySchema } from "@visora/design-doc/schema";

export const contentLanguages = ["id", "en"] as const;
export const contentLanguageSchema = z.enum(contentLanguages);

/** The preset **Formats**, the only ones the agent plans with. */
export const formatKeySchema = z.enum(Object.keys(formats) as [FormatKey, ...FormatKey[]]);

export const MAX_PLAN_ITEMS = 6;

/** What a **Plan item** says and in which **Format**. */
export const planItemContentSchema = z.object({
  title: z.string().trim().min(1).max(80),
  format: formatKeySchema,
  /** The text inside the image. */
  copy: assetCopySchema,
  /** The text posted beside the image. */
  caption: z.string().trim().max(2200).nullable(),
});

/** The part of a **Plan** that is about the whole **Campaign**. */
export const planSummarySchema = z.object({
  audience: z.string().trim().min(1).max(200),
  keyMessage: z.string().trim().min(1).max(300),
  cta: z.string().trim().min(1).max(100),
  tone: z.string().trim().min(1).max(200),
  /** The discount the **Goal** names, or null. */
  discountPercent: z.int().min(1).max(100).nullable(),
  /** What the **Goal** left open and the agent filled in, for the user to correct. */
  assumptions: z.array(z.string().trim().min(1).max(300)).max(6),
});
export type PlanSummary = z.infer<typeof planSummarySchema>;

/** How often a user can send one design back for a **Revision**. */
export const MAX_REVISIONS = 2;

/** What a user can pick instead of writing a note, or beside it. */
export const revisionReasons = [
  "too_dark",
  "too_much_text",
  "product_unclear",
  "wrong_price",
] as const;
export const revisionReasonSchema = z.enum(revisionReasons);

/** How often the agent corrects one design that failed its **Brand check**. */
export const MAX_AUTO_FIXES = 2;

const onText = <Type extends string>(type: Type) =>
  z.object({ type: z.literal(type), slot: textSlotSchema });

/** Something the **Brand check** found. One problem is enough to fail a design. */
export const brandProblemSchema = z.discriminatedUnion("type", [
  onText("contrast").extend({
    contrast: z.number(),
    /** The brand colour that reads best there. Null when none is readable. */
    better: paletteRoleSchema.nullable(),
  }),
  onText("too_long"),
  onText("spelling").extend({ wrong: z.string(), correct: z.string() }),
  /** An amount in rupiah that is not the product's price, with or without the discount. */
  onText("price").extend({ amountIdr: z.int() }),
  z.object({ type: z.literal("off_palette") }),
  z.object({ type: z.literal("logo") }),
  /** `text` is what can be read in the background, or a description of it. */
  z.object({ type: z.literal("stray_text"), text: z.string() }),
]);
export type BrandProblem = z.infer<typeof brandProblemSchema>;

/** The result of a **Brand check**, stored on the **Asset version**. */
export const brandReportSchema = z.object({
  problems: z.array(brandProblemSchema),
  measured: z.object({
    /** The lowest contrast of a text with what is behind it. */
    contrast: z.number(),
    /** The smallest text, in pixels. */
    textSize: z.number(),
    /** The percentage of the picture in colours that do not belong to the brand. */
    offPalette: z.number(),
    logoContrast: z.number(),
  }),
});
export type BrandReport = z.infer<typeof brandReportSchema>;
