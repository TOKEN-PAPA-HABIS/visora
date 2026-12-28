"use client";

import { createDesign } from "@visora/design-doc";
import type { ImageSource } from "@visora/design-doc/draw";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@visora/ui/components/tabs";
import { ImageIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { DesignCanvas } from "@/components/design-canvas";

import type { KitDraft } from "./kit-draft";

const formats = ["feed", "story"] as const;
type PreviewFormat = (typeof formats)[number];

const HEIGHT = 440;

/** An example design in the colours, fonts and logo of the kit. */
export function KitPreview({
  draft,
  empty,
}: {
  draft: KitDraft;
  /** What shows until there is enough to draw. */
  empty?: React.ReactNode;
}) {
  const t = useTranslations("brandKit.preview");

  return (
    <Tabs defaultValue="feed" className="gap-3">
      <div className="flex h-6 items-center justify-between">
        <h2 className="text-sm font-semibold">{t("title")}</h2>
        <TabsList className="rounded-md bg-muted p-0.5">
          {formats.map((format) => (
            <TabsTrigger key={format} value={format} className="h-5 data-active:bg-card">
              {t(format)}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {formats.map((format) => (
        <TabsContent
          key={format}
          value={format}
          className="flex min-h-80 items-center justify-center rounded-lg border bg-card p-4.75 sm:min-h-120"
        >
          {draft.palette && draft.logoOnDark ? (
            <Example format={format} draft={draft} />
          ) : (
            (empty ?? (
              <p className="flex flex-col items-center gap-2 text-center text-muted-foreground">
                <ImageIcon className="size-3.5" aria-hidden />
                {t("empty")}
              </p>
            ))
          )}
        </TabsContent>
      ))}
      <p className="text-pretty text-muted-foreground">{t("note")}</p>
    </Tabs>
  );
}

function Example({ format, draft }: { format: PreviewFormat; draft: KitDraft }) {
  const t = useTranslations("brandKit.preview");
  const { palette, logoOnDark, logoOnLight } = draft;
  // A font that is not chosen yet borrows the other one.
  const heading = draft.fonts.heading ?? draft.fonts.body ?? "plus-jakarta-sans";
  const body = draft.fonts.body ?? "plus-jakarta-sans";
  const dark = logoOnDark!;
  const light = logoOnLight ?? dark;
  const headline = t("sample.headline");
  const subline = t("sample.subline");
  const cta = t("sample.cta");

  // The canvas draws again whenever one of these is a new object.
  const design = useMemo(() => {
    const brand = {
      palette: palette!,
      fonts: { heading, body },
      logos: {
        onDark: { width: dark.width, height: dark.height },
        onLight: { width: light.width, height: light.height },
      },
    };
    return {
      brand,
      doc: createDesign({
        layoutKey: `${format}-text`,
        content: { copy: { headline, subline, cta }, background: null, photo: null },
        brand,
      }),
    };
  }, [
    palette,
    heading,
    body,
    dark.width,
    dark.height,
    light.width,
    light.height,
    format,
    headline,
    subline,
    cta,
  ]);
  const imageUrl = useMemo(
    () => (source: ImageSource) =>
      source.kind === "logo" && source.on === "light" ? light.url : dark.url,
    [dark.url, light.url],
  );

  const [available, setAvailable] = useState<number | null>(null);
  const { doc, brand } = design;
  const width = available && Math.min(available, Math.round((HEIGHT * doc.width) / doc.height));

  return (
    <div
      className="flex w-full justify-center"
      ref={(element) => {
        if (!element) return;
        const observer = new ResizeObserver(() => setAvailable(element.clientWidth));
        observer.observe(element);
        return () => observer.disconnect();
      }}
    >
      {width && (
        <DesignCanvas
          doc={doc}
          brand={brand}
          imageUrl={imageUrl}
          width={width}
          label={t("label", { format: t(format) })}
        />
      )}
    </div>
  );
}
