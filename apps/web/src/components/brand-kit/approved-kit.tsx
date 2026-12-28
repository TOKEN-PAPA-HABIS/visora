"use client";

import type { BrandKitState } from "@visora/api/contracts/brand-kit";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";

import { ColorSection } from "./color-section";
import { FontSection } from "./font-section";
import { KitColumns } from "./kit-columns";
import type { ChangeKit } from "./kit-draft";
import { KitPreview } from "./kit-preview";
import { LogoSection } from "./logo-section";
import { FRAME_TITLE } from "./onboarding-frame";
import { ToneSection } from "./tone-section";
import { useSaveKit } from "./use-save-kit";

/** The approved **Brand kit**. Every change makes the next version. */
export function ApprovedKit({
  state: { brandKit },
}: {
  state: Extract<BrandKitState, { state: "approved" }>;
}) {
  const t = useTranslations("brandKit");
  const format = useFormatter();
  const save = useSaveKit();

  const change: ChangeKit = async (parts) => {
    const { version } = await save.mutateAsync(parts);
    toast.success(t("approved.saved", { version }));
  };

  return (
    <main className="mx-auto w-full max-w-270 flex-1 px-4 py-8 sm:py-10">
      <KitColumns
        header={
          <div className="flex flex-col gap-1.5">
            <h1 id={FRAME_TITLE} tabIndex={-1} className="text-lg font-semibold outline-none">
              {t("title")}
            </h1>
            <p className="text-sm text-pretty text-muted-foreground">
              {brandKit.approvedAt &&
                t("approved.version", {
                  version: brandKit.version,
                  date: format.dateTime(brandKit.approvedAt, { dateStyle: "long" }),
                })}{" "}
              {t("approved.description")}
            </p>
          </div>
        }
        preview={<KitPreview draft={brandKit} />}
      >
        <LogoSection draft={brandKit} onChange={change} />
        <ColorSection palette={brandKit.palette} onChange={change} />
        <FontSection fonts={brandKit.fonts} onChange={change} warn />
        <ToneSection tone={brandKit.tone} onChange={change} />
      </KitColumns>
    </main>
  );
}
