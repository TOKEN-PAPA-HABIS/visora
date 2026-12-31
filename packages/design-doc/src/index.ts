import type { FormatKey } from "./formats";
import { formats } from "./formats";
import { createLayoutKit, type DesignBrand, type Layout } from "./layout";
import { bannerPhoto } from "./layouts/banner-photo";
import { bannerText } from "./layouts/banner-text";
import { feedPhoto } from "./layouts/feed-photo";
import { feedText } from "./layouts/feed-text";
import { listingPhoto } from "./layouts/listing-photo";
import { listingText } from "./layouts/listing-text";
import { storyPhoto } from "./layouts/story-photo";
import { storyText } from "./layouts/story-text";
import type { DesignContent, DesignDoc, Size } from "./schema";

export * from "./formats";
export type { DesignBrand, Layout, LayoutKit } from "./layout";
export * from "./schema";

/** Every **Layout**. A key that was ever released must stay, because **Assets** store it. */
export const layouts: readonly Layout[] = [
  feedPhoto,
  feedText,
  storyPhoto,
  storyText,
  listingPhoto,
  listingText,
  bannerPhoto,
  bannerText,
];

export function getLayout(key: string): Layout {
  const layout = layouts.find((candidate) => candidate.key === key);
  if (!layout) throw new Error(`Unknown layout "${key}"`);
  return layout;
}

/** The **Layouts** an **Asset** can use: a photo **Layout** without a photo would have a hole. */
export function layoutsFor(format: FormatKey, { photo }: { photo: boolean }): Layout[] {
  return layouts.filter((layout) => layout.format === format && (photo || !layout.photo));
}

const sizeOf = ({ width, height }: Size): Size => ({ width, height });

/** What a design needs from a **Brand kit** row with its logos. Throws when the kit is not complete. */
export function toDesignBrand(kit: {
  palette: DesignBrand["palette"];
  fonts: { [Font in keyof DesignBrand["fonts"]]: DesignBrand["fonts"][Font] | null };
  logoOnDark: Size | null;
  logoOnLight: Size | null;
}): DesignBrand {
  const { palette, logoOnDark, logoOnLight } = kit;
  const { heading, body } = kit.fonts;
  if (!heading || !body || !logoOnDark || !logoOnLight) {
    throw new Error("The brand kit is not complete");
  }
  const logos = { onDark: sizeOf(logoOnDark), onLight: sizeOf(logoOnLight) };
  return { palette, fonts: { heading, body }, logos };
}

type DesignInput = { layoutKey: string; content: DesignContent; brand: DesignBrand };

/**
 * Makes the design of an **Asset**. To change a text, the photo or the **Layout** later, call it
 * again with `{ ...doc.content, … }`. The same input always gives the same design.
 */
export function createDesign({ layoutKey, content, brand }: DesignInput): DesignDoc {
  const layout = getLayout(layoutKey);
  const { width, height } = formats[layout.format];
  const layers = layout.arrange(createLayoutKit(layout.format, content, brand));
  return { version: 1, width, height, layoutKey, content, layers };
}
