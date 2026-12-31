"use client";

import { useMutation } from "@tanstack/react-query";
import type { Campaign, PlanItem } from "@visora/api/contracts/campaign";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@visora/ui/components/alert";
import { Button } from "@visora/ui/components/button";
import { CheckIcon, CircleCheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { orpc } from "@/utils/orpc";

import { CampaignHeading } from "./campaign-heading";
import { isAllApproved } from "./campaign-status";
import { DesignCard } from "./design-card";
import { DesignEditor } from "./design-editor";
import { useZipDownload } from "./use-download";
import { useProblemText } from "./use-problem-text";
import { useReloadCampaign } from "./use-reload-campaign";
import { ZipButton } from "./zip-button";

const SECTION = "campaign-designs";

/** The designs of an approved **Plan**, each with what the user can decide about it. */
export function CampaignDesigns({ campaign }: { campaign: Campaign }) {
  const t = useTranslations("campaign.designs");
  const { id, state, plan, review, revisions } = campaign;
  // Here, because the bar and the banner take turns while a ZIP is on its way.
  const download = useZipDownload();
  const [editing, setEditing] = useState<string | null>(null);
  const edited = plan?.items.find((item) => item.id === editing);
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
          <AllApproved campaignId={id} count={review.approved} download={download} />
        )}
        <ul className="flex flex-wrap items-start gap-x-8 gap-y-6">
          {plan?.items.map((item) => (
            <DesignCard
              key={item.id}
              campaignId={id}
              item={item}
              missing={stopped}
              revision={revisions.findLast(({ itemId }) => itemId === item.id)}
              onEdit={() => setEditing(item.id)}
            />
          ))}
        </ul>
      </div>
      {/* Not in the card, which has nothing to edit while the change is being checked. */}
      {edited && (
        <DesignEditor
          key={edited.id}
          campaignId={id}
          item={edited}
          // The answer to an earlier edit does not close the editor of another design.
          onClose={() => setEditing((current) => (current === edited.id ? null : current))}
        />
      )}
      {state === "designs_ready" && !isAllApproved(review) && (
        <ReviewBar campaignId={id} items={plan?.items ?? []} review={review} download={download} />
      )}
    </section>
  );
}

type Download = ReturnType<typeof useZipDownload>;

function AllApproved({
  campaignId,
  count,
  download,
}: {
  campaignId: string;
  count: number;
  download: Download;
}) {
  const t = useTranslations("campaign.designs");
  const problem = useProblemText()(download.error, t("download.failed"));

  return (
    <Alert variant="success" role="status">
      <CircleCheckIcon />
      <AlertTitle>{t("allApproved.title", { count })}</AlertTitle>
      <AlertDescription>
        {t("allApproved.text")}
        {problem && <p className="text-danger-foreground">{problem}</p>}
      </AlertDescription>
      {/* On a phone the button goes below the text. */}
      <AlertAction className="max-sm:col-start-2 max-sm:col-end-4 max-sm:row-start-3 max-sm:mt-2 max-sm:justify-self-start">
        <ZipButton campaignId={campaignId} count={count} download={download} />
      </AlertAction>
    </Alert>
  );
}

/** Where the user stands, and the one button for every design that needs no other decision. */
function ReviewBar({
  campaignId,
  items,
  review: { total, approved },
  download,
}: Pick<Campaign, "review"> & { campaignId: string; items: PlanItem[]; download: Download }) {
  const t = useTranslations("campaign.designs.reviewBar");
  const tDownload = useTranslations("campaign.designs.download");
  const problemText = useProblemText();
  const approve = useMutation(orpc.asset.approve.mutationOptions(useReloadCampaign()));
  const designs = items.flatMap(({ id, design, review }) =>
    review === "open" && design && design.check?.passed !== false
      ? { assetId: id, versionId: design.versionId }
      : [],
  );
  const problems = [
    problemText(approve.error),
    problemText(download.error, tDownload("failed")),
  ].filter((problem) => problem !== null);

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
          {problems.map((problem) => (
            <p key={problem} role="alert" className="text-danger-foreground">
              {problem}
            </p>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:shrink-0 sm:flex-row">
          {approved > 0 && (
            <ZipButton
              variant="outline"
              campaignId={campaignId}
              count={approved}
              download={download}
            />
          )}
          {designs.length > 0 && (
            <Button
              type="button"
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
    </div>
  );
}
