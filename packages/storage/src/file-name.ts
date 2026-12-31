type Named = {
  brand: { name: string };
  /** Null before there is a **Plan**. */
  campaign: { name: string | null };
  /** Left out for a file with several designs. */
  asset?: { formatKey: string; title: string };
};

/** The name of an **Export**, or of one design inside it. */
export const exportName = ({ brand, campaign, asset }: Named, extension: string, copy = 1) =>
  toFileName(
    [
      brand.name,
      campaign.name ?? "",
      ...(asset ? [asset.formatKey, asset.title] : []),
      ...(copy > 1 ? [`${copy}`] : []),
    ],
    extension,
  );

/**
 * The name of a file the user downloads, from what is inside it: "kopi-senja_promo-12-12_story.png".
 * Only plain letters and digits, so every system and app accepts it.
 */
export function toFileName(parts: string[], extension: string) {
  const words = parts.map((part) =>
    part
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 40)
      .replace(/^-|-$/g, ""),
  );
  return `${words.filter(Boolean).join("_") || "visora"}.${extension}`;
}
