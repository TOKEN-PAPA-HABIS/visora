import type { BrandTone, PaletteInput } from "@visora/api/contracts/brand";
import { type BrandKit, missingParts } from "@visora/api/contracts/brand-kit";
import { useFormatter, useTranslations } from "next-intl";

/** A **Brand kit** on the screen. A part is null while nobody has filled it in. */
export type KitDraft = Pick<BrandKit, "logoOnDark" | "logoOnLight" | "fonts"> & {
  palette: PaletteInput | null;
  tone: BrandTone | null;
};

/** The parts that changed. */
export type KitChange = { [Part in keyof KitDraft]?: NonNullable<KitDraft[Part]> };

/** Saves a change. Rejects when it could not be saved. */
export type ChangeKit = (change: KitChange) => Promise<unknown>;

export const emptyDraft: KitDraft = {
  logoOnDark: null,
  logoOnLight: null,
  palette: null,
  fonts: { heading: null, body: null },
  tone: null,
};

/** Names everything that is still missing, or null when the kit is complete. */
export function useMissingText(draft: KitDraft) {
  const t = useTranslations("brandKit.missing");
  const format = useFormatter();

  const parts = new Set<Parameters<typeof t>[0]>(missingParts(draft));
  if (!draft.palette) parts.add("palette");
  if (!draft.tone) parts.add("tone");
  if (parts.has("logoOnDark") && parts.has("logoOnLight")) {
    parts.delete("logoOnDark");
    parts.delete("logoOnLight");
    parts.add("logo");
  }
  if (parts.size === 0) return null;
  return t("all", { parts: format.list([...parts].map((part) => t(part))) });
}
