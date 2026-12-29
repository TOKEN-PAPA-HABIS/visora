// Must come first, as in png.ts: it makes Konva draw without a browser.
import "konva/skia-backend";

import { textWidth } from "@visora/fonts/text-width";
import { converter, wcagLuminance } from "culori";
import { Canvas } from "skia-canvas";

import type { DesignBrand } from "./layout";
import { type PngOptions, drawCanvas, loadImages } from "./png";
import {
  type Box,
  type DesignDoc,
  type ImageLayer,
  type Layer,
  type PaletteRole,
  type TextLayer,
  type TextSlot,
  paletteRoles,
} from "./schema";

export type Measurement = {
  /** The contrast of each text with what is behind it, in every colour of the palette. */
  texts: { slot: TextSlot; contrasts: Record<PaletteRole, number> }[];
  /** The contrast of the logo's clearest part with what is behind it. */
  logoContrast: number;
  /** The part of the picture whose colours do not belong to the brand, from 0 to 1. */
  offPalette: number;
  /** What a viewer sees of the background: a JPEG without the product, the logo and the texts. */
  backdrop: Uint8Array;
};

/** Every third pixel in both directions is enough to judge an area. */
const STEP = 3;
/** A few pixels, such as the edge of a shape, decide nothing. */
const IGNORED = 0.05;
/** The width at which the colours of the whole picture are compared. */
const PALETTE_PX = 96;
/** Colours this close together (in OKLab, without the lightness) look like the same colour. */
const SAME_COLOR = 0.05;
/** A strongly lit brand colour is a little more vivid than the colour itself. */
const VIVID = 1.25;

/** Looks at a design the way a person does: at the drawn pixels. For server processes only. */
export async function measureDesign(doc: DesignDoc, options: PngOptions): Promise<Measurement> {
  const { brand } = options;
  const images = await loadImages(doc, options.readImage);
  const draw = (shows: (layer: Layer) => boolean) =>
    drawCanvas({ ...doc, layers: doc.layers.filter(shows) }, { brand, images });

  const withoutTexts = draw((layer) => layer.type !== "text");
  const backdrop = draw((layer) =>
    layer.type === "image" ? layer.source.kind === "background" : isShade(layer),
  );
  const logo = doc.layers.find(
    (layer): layer is ImageLayer => layer.type === "image" && layer.source.kind === "logo",
  );

  return {
    texts: doc.layers.flatMap((layer) =>
      layer.type === "text"
        ? [{ slot: layer.slot, contrasts: contrastsOf(layer, withoutTexts, brand) }]
        : [],
    ),
    logoContrast: logo ? logoContrast(logo, withoutTexts, backdrop) : 1,
    offPalette: offPalette(backdrop, brand.palette),
    backdrop: new Uint8Array(await backdrop.toBuffer("jpeg")),
  };
}

const isShade = (layer: Layer) => layer.type === "shape" && layer.purpose === "fill";

/** The contrast that all but a few pixels behind the text reach. */
function contrastsOf(layer: TextLayer, canvas: Canvas, brand: PngOptions["brand"]) {
  const behind = linesOf(layer, brand.fonts).flatMap((line) => luminances(canvas, line));
  return Object.fromEntries(
    paletteRoles.map((role) => {
      const color = wcagLuminance(brand.palette[role].hex);
      const contrasts = behind.map((other) => contrast(color, other)).sort((a, b) => a - b);
      return [role, contrasts[Math.floor(contrasts.length * IGNORED)] ?? 1];
    }),
  ) as Record<PaletteRole, number>;
}

/** The box around the words of each line. The layer itself is often much wider. */
function linesOf(layer: TextLayer, fonts: DesignBrand["fonts"]): Box[] {
  const { lines, size, lineHeight, align, weight } = layer;
  return lines.map((line, index) => {
    const width = textWidth(fonts[layer.font], weight, line) * size;
    const left = { left: 0, center: 0.5, right: 1 }[align] * (layer.width - width);
    const height = size * lineHeight;
    return { x: layer.x + left, y: layer.y + index * height, width, height };
  });
}

function logoContrast(box: Box, shown: Canvas, behind: Canvas) {
  const before = luminances(behind, box);
  const contrasts = luminances(shown, box)
    .map((value, index) => contrast(value, before[index]!))
    .sort((a, b) => b - a);
  return contrasts[Math.floor(contrasts.length * IGNORED)] ?? 1;
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** The WCAG luminance of every third pixel inside the box. */
function luminances(canvas: Canvas, box: Box) {
  const left = Math.max(0, Math.floor(box.x));
  const top = Math.max(0, Math.floor(box.y));
  const width = Math.min(canvas.width, Math.ceil(box.x + box.width)) - left;
  const height = Math.min(canvas.height, Math.ceil(box.y + box.height)) - top;
  if (width <= 0 || height <= 0) return [];
  const { data } = canvas.getContext("2d").getImageData(left, top, width, height);
  const values: number[] = [];
  for (let y = 0; y < height; y += STEP) {
    for (let x = 0; x < width; x += STEP) values.push(wcagLuminance(pixel(data, y * width + x)));
  }
  return values;
}

const pixel = (data: ArrayLike<number>, index: number) => ({
  mode: "rgb" as const,
  r: data[index * 4]! / 255,
  g: data[index * 4 + 1]! / 255,
  b: data[index * 4 + 2]! / 255,
});

type Tint = { a: number; b: number };
const toOklab = converter("oklab");

/**
 * Light, shadow and blends of two brand colours belong to the brand too. So this compares only the
 * tint: it has to lie between grey and the palette.
 */
function offPalette(canvas: Canvas, palette: DesignBrand["palette"]) {
  const tints = paletteRoles.map((role): Tint => {
    const { a, b } = toOklab(palette[role].hex)!;
    return { a: a * VIVID, b: b * VIVID };
  });
  const width = PALETTE_PX;
  const height = Math.round((canvas.height / canvas.width) * width);
  const context = new Canvas(width, height).getContext("2d");
  context.drawImage(canvas, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  let off = 0;
  for (let index = 0; index < width * height; index++) {
    const tint = toOklab(pixel(data, index));
    const belongs = tints.some((first, i) =>
      tints.slice(i).some((second) => distance(tint, first, second) < SAME_COLOR),
    );
    if (!belongs) off++;
  }
  return off / (width * height);
}

const GREY: Tint = { a: 0, b: 0 };

/** How far a tint is from the triangle between grey and two others; 0 inside it. */
function distance(tint: Tint, first: Tint, second: Tint) {
  const corners = [GREY, first, second] as const;
  const edges = corners.map((from, index) => [from, corners[(index + 1) % 3]!] as const);
  const sides = edges.map(([from, to]) => cross(from, to, tint));
  const inside =
    cross(GREY, first, second) !== 0 &&
    (sides.every((side) => side >= 0) || sides.every((side) => side <= 0));
  return inside ? 0 : Math.min(...edges.map(([from, to]) => distanceToEdge(tint, from, to)));
}

const cross = (from: Tint, to: Tint, point: Tint) =>
  (to.a - from.a) * (point.b - from.b) - (to.b - from.b) * (point.a - from.a);

function distanceToEdge(point: Tint, from: Tint, to: Tint) {
  const edge = { a: to.a - from.a, b: to.b - from.b };
  const length = edge.a ** 2 + edge.b ** 2;
  const along = ((point.a - from.a) * edge.a + (point.b - from.b) * edge.b) / (length || 1);
  const nearest = Math.min(1, Math.max(0, along));
  return Math.hypot(point.a - from.a - nearest * edge.a, point.b - from.b - nearest * edge.b);
}
