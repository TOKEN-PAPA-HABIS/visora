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
