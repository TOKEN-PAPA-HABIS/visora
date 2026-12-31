"use client";

import type { DesignBrand, DesignDoc } from "@visora/design-doc";
import type { ImageSource } from "@visora/design-doc/draw";
import "@visora/fonts/fonts.css";
import { cn } from "@visora/ui/lib/utils";
import { useEffect, useRef } from "react";

type DesignCanvasProps = {
  doc: DesignDoc;
  brand: Pick<DesignBrand, "palette" | "fonts">;
  imageUrl: (source: ImageSource) => string;
  /** The width on the page, in pixels. */
  width: number;
  /** What the image shows, for people who cannot see it. */
  label: string;
  className?: string;
};

type Stage = InstanceType<(typeof import("@visora/design-doc/draw"))["Konva"]["Stage"]>;

const isReadable = (image: HTMLImageElement) =>
  image.decode().then(
    () => true,
    () => false,
  );

/** Shows a design exactly as its PNG will look, and draws it again whenever `doc` changes. */
export function DesignCanvas({ doc, brand, imageUrl, width, label, className }: DesignCanvasProps) {
  const container = useRef<HTMLDivElement>(null);
  const scale = width / doc.width;
  const height = Math.round(doc.height * scale);
  // Both stay while the design changes, so that an editor can draw every keystroke without a flash.
  const stage = useRef<Stage | undefined>(undefined);
  const loaded = useRef(new Map<string, HTMLImageElement>());

  useEffect(
    () => () => {
      stage.current?.destroy();
      stage.current = undefined;
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;

    async function show() {
      // Konva needs a browser, so the server must not load it.
      const { cssFont, drawDesign, Konva } = await import("@visora/design-doc/draw");
      const images = new Map<ImageSource, HTMLImageElement>();
      await Promise.all(
        doc.layers.map(async (layer) => {
          if (layer.type === "text") {
            // A canvas does not wait for fonts, and the browser loads only the ones in use.
            const font = cssFont(layer, brand.fonts[layer.font]);
            await document.fonts.load(font, layer.lines.join(""));
          }
          if (layer.type === "image") {
            const url = imageUrl(layer.source);
            let image = loaded.current.get(url);
            if (!image) {
              image = new Image();
              image.src = url;
              // A picture that does not load leaves a gap; the rest is still worth showing.
              if (!(await isReadable(image))) return;
              loaded.current.set(url, image);
            }
            images.set(layer.source, image);
          }
        }),
      );
      if (cancelled || !container.current) return;

      stage.current ??= new Konva.Stage({ container: container.current, width, height });
      const layer = new Konva.Layer({ listening: false, scale: { x: scale, y: scale } });
      layer.add(drawDesign(doc, { brand, imageFor: (source) => images.get(source) }));
      stage.current.size({ width, height });
      stage.current.destroyChildren();
      stage.current.add(layer);
    }

    void show();
    return () => {
      cancelled = true;
    };
  }, [doc, brand, imageUrl, width, height, scale]);

  return (
    <div
      ref={container}
      role="img"
      aria-label={label}
      className={cn("overflow-hidden bg-muted", className)}
      style={{ width, height }}
    />
  );
}
