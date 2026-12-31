import { brandFontsSchema, paletteSchema } from "@visora/db/values/brand";
import { MAX_PLAN_ITEMS, revisionReasonSchema } from "@visora/db/values/campaign";
import {
  assetCopySchema,
  designContentSchema,
  designDocSchema,
  sizeSchema,
} from "@visora/design-doc/schema";
import { z } from "zod";

import { changeNoteSchema } from "./approval";
import { designCheckSchema } from "./campaign";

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

/** Everything the browser needs to draw a design and to draw it again after a change. */
export const editableDesignSchema = z.object({
  versionId: z.uuid(),
  doc: designDocSchema,
  /** From the version of the **Brand kit** the **Campaign** uses. */
  brand: z.object({
    palette: paletteSchema,
    fonts: z.object({
      heading: brandFontsSchema.shape.heading.unwrap(),
      body: brandFontsSchema.shape.body.unwrap(),
    }),
    logos: z.object({ onDark: sizeSchema, onLight: sizeSchema }),
  }),
  /** Short-lived, like every file link. */
  images: z.object({
    background: z.string().nullable(),
    photo: z.string().nullable(),
    logoOnDark: z.string(),
    logoOnLight: z.string(),
  }),
});
export type EditableDesign = z.infer<typeof editableDesignSchema>;

/** The texts as they should be: one that is left out is taken out of the design. */
export const editDesignSchema = seenDesignSchema.extend({
  campaignId: z.uuid(),
  copy: assetCopySchema,
  colors: designContentSchema.shape.colors.unwrap(),
});

/** How the **Brand check** of an edit is going. Poll while it is `checking`. */
export const designEditSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("checking") }),
  /** The check could not run, so the design is what it was before the edit. */
  z.object({ status: z.literal("failed") }),
  z.object({ status: z.literal("saved"), check: designCheckSchema }),
]);
