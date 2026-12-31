import { Button } from "@visora/ui/components/button";
import { DownloadIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import type { useZipDownload } from "./use-download";

/** Downloads every approved design. The caller shows what went wrong. */
export function ZipButton({
  campaignId,
  count,
  download,
  variant,
}: {
  campaignId: string;
  count: number;
  download: ReturnType<typeof useZipDownload>;
  variant?: "outline";
}) {
  const t = useTranslations("campaign.designs.download");

  return (
    <Button
      type="button"
      variant={variant}
      loading={download.isPending}
      focusableWhenDisabled
      onClick={() => download.mutate(campaignId)}
    >
      <DownloadIcon />
      {download.isPending ? t("making") : t("zip", { count })}
    </Button>
  );
}
