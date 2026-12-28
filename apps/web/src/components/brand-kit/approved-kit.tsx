"use client";

import type { BrandKitState } from "@visora/api/contracts/brand-kit";
import { cn } from "@visora/ui/lib/utils";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";

import { ColorSection } from "./color-section";
import { FontSection } from "./font-section";
import { KIT_WIDTH, KitColumns } from "./kit-columns";
import type { ChangeKit } from "./kit-draft";
import { KitPreview } from "./kit-preview";
import { LogoSection } from "./logo-section";
import { FrameTitle } from "./onboarding-frame";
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
    if (version !== brandKit.version) toast.success(t("approved.saved", { version }));
  };

  return (
    <main className={cn("mx-auto w-full flex-1 px-4 py-8", KIT_WIDTH)}>
      <KitColumns
        header={
          <FrameTitle title={t("title")} className="text-lg">
            {brandKit.approvedAt &&
              t("approved.version", {
                version: brandKit.version,
                date: format.dateTime(brandKit.approvedAt, { dateStyle: "long" }),
              })}{" "}
            {t("approved.description")}
          </FrameTitle>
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
