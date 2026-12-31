"use client";

import { useMutation } from "@tanstack/react-query";
import type { Campaign, PlanItem } from "@visora/api/contracts/campaign";
import { Alert, AlertDescription, AlertTitle } from "@visora/ui/components/alert";
import { Button } from "@visora/ui/components/button";
import { CheckIcon, CircleCheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { orpc } from "@/utils/orpc";

import { CampaignHeading } from "./campaign-heading";
import { isAllApproved } from "./campaign-status";
import { DesignCard } from "./design-card";
import { useProblemText } from "./use-problem-text";
import { useReloadCampaign } from "./use-reload-campaign";

const SECTION = "campaign-designs";

/** The designs of an approved **Plan**, each with what the user can decide about it. */
export function CampaignDesigns({ campaign }: { campaign: Campaign }) {
  const t = useTranslations("campaign.designs");
  const { id, state, plan, review, revisions } = campaign;
  const stopped = state === "paused" || state === "failed" ? state : "making";

  return (
    <section
      id={SECTION}
      tabIndex={-1}
      aria-label={t("label")}
      aria-busy={state === "plan_approved"}
      className="flex min-w-0 flex-1 flex-col outline-none lg:overflow-y-auto"
    >
      <div className="flex flex-1 flex-col gap-6 p-6">
        <CampaignHeading plan={plan} />
        {state === "designs_ready" && isAllApproved(review) && (
          <Alert variant="success" role="status">
            <CircleCheckIcon />
            <AlertTitle>{t("allApproved.title", { count: review.approved })}</AlertTitle>
            <AlertDescription>{t("allApproved.text")}</AlertDescription>
          </Alert>
        )}
        <ul className="flex flex-wrap items-start gap-x-8 gap-y-6">
          {plan?.items.map((item) => (
            <DesignCard
              key={item.id}
              campaignId={id}
              item={item}
              missing={stopped}
              revision={revisions.findLast(({ itemId }) => itemId === item.id)}
            />
          ))}
        </ul>
      </div>
      {state === "designs_ready" && !isAllApproved(review) && (
        <ReviewBar campaignId={id} items={plan?.items ?? []} review={review} />
      )}
    </section>
  );
}

/** Where the user stands, and the one button for every design that needs no other decision. */
function ReviewBar({
  campaignId,
  items,
  review: { total, approved },
}: Pick<Campaign, "review"> & { campaignId: string; items: PlanItem[] }) {
  const t = useTranslations("campaign.designs.reviewBar");
  const problemText = useProblemText();
  const approve = useMutation(orpc.asset.approve.mutationOptions(useReloadCampaign()));
  const designs = items.flatMap(({ id, design, review }) =>
    review === "open" && design && design.check?.passed !== false
      ? { assetId: id, versionId: design.versionId }
      : [],
  );
  const problem = problemText(approve.error);

  return (
    <div className="sticky bottom-0 border-t bg-background/95 p-4 backdrop-blur-xs sm:px-6">
      <div className="flex flex-col gap-3 rounded-lg border border-gate-border bg-gate px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-0.5">
          <p role="status" className="font-semibold text-gate-foreground">
            {t("title", { approved, total })}
          </p>
          <p className="text-muted-foreground">
            {t(total === 0 ? "allDiscarded" : designs.length > 0 ? "choose" : "rest")}
          </p>
          {problem && (
            <p role="alert" className="text-danger-foreground">
              {problem}
            </p>
          )}
        </div>
        {designs.length > 0 && (
          <Button
            type="button"
            className="sm:shrink-0"
            loading={approve.isPending}
            focusableWhenDisabled
            onClick={() => {
              approve.mutate({ campaignId, designs });
              // The button goes away with the last design.
              document.getElementById(SECTION)?.focus({ preventScroll: true });
            }}
          >
            <CheckIcon />
            {t("approveAll", { count: designs.length })}
          </Button>
        )}
      </div>
    </div>
  );
}
