// Must come before anything that loads Konva: it makes Konva draw without a browser.
import "konva/skia-backend";

import type { FontId } from "@visora/fonts";
import { getFont } from "@visora/fonts";
import { fontFiles } from "@visora/fonts/files";
import Konva from "konva";
import { type Canvas, FontLibrary, type Image, loadImage } from "skia-canvas";

import { drawDesign, type ImageSource } from "./draw";
import type { DesignBrand } from "./layout";
import type { DesignDoc } from "./schema";

export type PngOptions = {
  brand: Pick<DesignBrand, "palette" | "fonts">;
  /** Reads the file of an image layer: PNG, JPG or WebP. */
  readImage: (source: ImageSource) => Promise<Uint8Array>;
};

/**
 * Draws a design as a PNG with exactly the size of its **Format**. For server processes only: it
 * loads a native module, so never import it from code that Next.js bundles.
 */
export async function renderPng(doc: DesignDoc, { brand, readImage }: PngOptions) {
  const canvas = drawCanvas(doc, { brand, images: await loadImages(doc, readImage) });
  return new Uint8Array(await canvas.toBuffer("png"));
}

type Images = Map<ImageSource, Image>;

export async function loadImages(doc: DesignDoc, readImage: PngOptions["readImage"]) {
  const images: Images = new Map();
  await Promise.all(
    doc.layers.map(async (layer) => {
      if (layer.type !== "image") return;
      images.set(layer.source, await loadImage(Buffer.from(await readImage(layer.source))));
    }),
  );
  return images;
}

export function drawCanvas(
  doc: DesignDoc,
  { brand, images }: Pick<PngOptions, "brand"> & { images: Images },
): Canvas {
  for (const font of [brand.fonts.heading, brand.fonts.body]) useFont(font);

  const stage = new Konva.Stage({ width: doc.width, height: doc.height });
  try {
    const layer = new Konva.Layer({ listening: false });
    // Skia's image does the job of the browser's here, but its type is another one.
    const imageFor = (source: ImageSource) => images.get(source) as unknown as CanvasImageSource;
    layer.add(drawDesign(doc, { brand, imageFor }));
    stage.add(layer);
    return stage.toCanvas({ pixelRatio: 1 }) as unknown as Canvas;
  } finally {
    stage.destroy();
  }
}

function useFont(id: FontId) {
  const { name } = getFont(id);
  if (!FontLibrary.has(name)) {
    FontLibrary.use(
      name,
      fontFiles(id).map(({ path }) => path),
    );
  }
}
