import { expect, test } from "bun:test";
import { Canvas, loadImage } from "skia-canvas";

import { type DesignDoc, type Layer, createDesign } from "../src/index";
import { measureDesign } from "../src/measure";
import { sampleBrand, sampleCopies, samplePhoto } from "../src/samples";

async function plain(color: string) {
  const canvas = new Canvas(100, 100);
  const context = canvas.getContext("2d");
  context.fillStyle = color;
  context.fillRect(0, 0, 100, 100);
  return canvas.toBuffer("png");
}

/** Measures a design on a plain picture. `change` can spoil it first. */
async function measure({
  picture = sampleBrand.palette.mainBackground.hex,
  logo = "#FFFFFF",
  change = (layer: Layer): Layer[] => [layer],
} = {}) {
  const made = createDesign({
    layoutKey: "feed-photo",
    content: {
      copy: sampleCopies.short,
      background: { mediaId: samplePhoto.mediaId },
      photo: samplePhoto,
    },
    brand: sampleBrand,
  });
  const doc: DesignDoc = { ...made, layers: made.layers.flatMap(change) };
  return measureDesign(doc, {
    brand: sampleBrand,
    readImage: ({ kind }) => plain({ background: picture, photo: "#00FF00", logo }[kind]),
  });
}

test("a good design has readable texts, a visible logo and only the brand's colours", async () => {
  const { texts, logoContrast, offPalette, backdrop } = await measure();

  expect(texts.map(({ slot }) => slot).toSorted()).toEqual(["cta", "headline", "subline"]);
  const headline = texts.find(({ slot }) => slot === "headline")!;
  // The heading colour on the main background, as the brand kit has them.
  expect(headline.contrasts.headingOnDark).toBeCloseTo(13.3, 0);
  expect(headline.contrasts.mainBackground).toBeCloseTo(1, 1);
  expect(logoContrast).toBeGreaterThan(10);
  // The product keeps its own colours, so it does not count.
  expect(offPalette).toBe(0);

  const image = await loadImage(Buffer.from(backdrop));
  const context = new Canvas(image.width, image.height).getContext("2d");
  context.drawImage(image, 0, 0);
  const [r, g] = context.getImageData(image.width - 200, image.height - 300, 1, 1).data;
  expect(g!, "no green product in the backdrop").toBeLessThanOrEqual(r!);
});

test("without its shade, a text on a bright picture is hard to read", async () => {
  const { texts } = await measure({
    picture: "#F5E6CC",
    change: (layer) => (layer.type === "shape" && layer.purpose === "fill" ? [] : [layer]),
  });
  const { contrasts } = texts.find(({ slot }) => slot === "headline")!;
  expect(contrasts.headingOnDark).toBeLessThan(1.1);
  expect(contrasts.mainBackground).toBeGreaterThan(4.5);
});

test("a logo in the colour of the background cannot be seen", async () => {
  const { logoContrast } = await measure({ logo: sampleBrand.palette.mainBackground.hex });
  expect(logoContrast).toBeLessThan(1.2);
});

test.each([
  ["a shade of the brand's orange", "#A85A20", 0],
  ["a pale brand colour", "#FFFFFF", 0],
  ["blue", "#2050E0", 0.4],
  ["green", "#20A040", 0.4],
])("%s behind the design", async (_, picture, least) => {
  const { offPalette } = await measure({ picture });
  if (least === 0) expect(offPalette).toBe(0);
  else expect(offPalette).toBeGreaterThan(least);
});
