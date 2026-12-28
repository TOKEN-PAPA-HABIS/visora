import type { Plan } from "@visora/api/contracts/campaign";
import { ChevronRightIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";

/** The top of the right side of the campaign page, with the way back. */
export function CampaignHeading({ plan }: { plan: Plan | null | undefined }) {
  const t = useTranslations("campaign.plan");

  return (
    <div className="flex flex-col gap-1.5">
      <Link
        href="/home"
        className="flex w-fit items-center gap-1 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t("home")}
        <ChevronRightIcon aria-hidden className="size-2.5" />
      </Link>
      <h1 className="text-lg font-semibold">{plan?.name ?? t("label")}</h1>
      {plan && <p className="text-sm text-muted-foreground">{plan.summary.keyMessage}</p>}
    </div>
  );
}
