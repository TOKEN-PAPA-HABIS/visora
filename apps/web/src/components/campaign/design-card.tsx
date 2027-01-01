"use client";

import { useMutation } from "@tanstack/react-query";
import { MAX_REVISIONS, type PlanItem, type Revision } from "@visora/api/contracts/campaign";
import { formats } from "@visora/design-doc/formats";
import { Badge, BadgeDot } from "@visora/ui/components/badge";
import { Button } from "@visora/ui/components/button";
import { Skeleton } from "@visora/ui/components/skeleton";
import { Spinner } from "@visora/ui/components/spinner";
import { cn } from "@visora/ui/lib/utils";
import { CheckIcon, CirclePauseIcon, TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { orpc } from "@/utils/orpc";

import { DesignNotes } from "./design-notes";
import { RevisionDialog } from "./revision-dialog";
import { useDesignName } from "./use-design-name";
import { usePngDownload } from "./use-download";
import { useKeepFocus } from "./use-keep-focus";
import { useProblemText } from "./use-problem-text";
import { useReloadCampaign } from "./use-reload-campaign";

const busy = { badge: "agent", icon: <Spinner aria-hidden className="size-3.5" /> } as const;
const missing = {
  making: busy,
  /** What the user edited. */
  checking: busy,
  paused: {
    badge: "warning",
    icon: <CirclePauseIcon aria-hidden className="size-3.5 text-warning-foreground" />,
  },
  failed: {
    badge: "danger",
    icon: <TriangleAlertIcon aria-hidden className="size-3.5 text-danger-foreground" />,
  },
} as const;
/** Why an item shows no design: something is still working on it, or has stopped. */
type Missing = keyof typeof missing;

type Props = {
  campaignId: string;
  item: PlanItem;
  /** How the first design is going, when there is none yet. */
  missing: Missing;
  /** The last time the user sent this design back. */
  revision: Revision | undefined;
  onEdit: () => void;
};

function toMissing({ run }: Revision): Exclude<Missing, "checking"> {
  if (run.status === "paused") return "paused";
  return run.status === "queued" || run.status === "running" ? "making" : "failed";
}

/** One design with its **Brand check** and what the user can decide about it. */
export function DesignCard({ campaignId, item, missing: first, revision, onEdit }: Props) {
  const t = useTranslations("campaign.designs");
  const { id, title, format, design, review } = item;
  const { width, height } = formats[format];
  const name = useDesignName()(item);
  const cardId = `design-${id}`;
  const revising = review === "revising" ? revision : undefined;
  const reason = revising ? toMissing(revising) : review === "checking" ? review : first;
  const discarded = review === "discarded";

  return (
    <li
      id={cardId}
      tabIndex={-1}
      aria-label={name}
      className="flex w-full flex-col gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background sm:w-60"
    >
      <div className="flex items-center gap-1.5">
        <h2 className="min-w-0 flex-1 truncate text-muted-foreground" title={name}>
          {name}
        </h2>
        <DesignBadge item={item} missing={reason} revising={revising !== undefined} />
      </div>
      <div
        style={{ aspectRatio: `${width} / ${height}` }}
        className={cn(
          "relative w-full overflow-hidden bg-muted",
          !design && "border",
          review === "approved" && "outline-2 outline-success-solid",
        )}
      >
        {design ? (
          <img
            src={design.imageUrl}
            alt={t("image", { title })}
            className={cn("size-full", discarded && "opacity-40 grayscale")}
          />
        ) : (
          <NoDesign missing={reason} revising={revising} />
        )}
        {review === "approved" && (
          <span
            aria-hidden
            className="absolute top-2 right-2 flex size-5 items-center justify-center rounded-full bg-success-solid text-primary-foreground"
          >
            <CheckIcon className="size-3.5" />
          </span>
        )}
      </div>
      {review && (
        <DesignActions
          // What was on its way, or went wrong, belongs to the earlier decision.
          key={`${review} ${revising?.run.id} ${revising?.run.status}`}
          campaignId={campaignId}
          cardId={cardId}
          item={item}
          revising={revising}
          onEdit={onEdit}
        />
      )}
      {design && !discarded && <DesignNotes design={design} />}
    </li>
  );
}

function NoDesign({ missing: reason, revising }: { missing: Missing; revising?: Revision }) {
  const t = useTranslations("campaign");
  const error = revising?.run.error;
  const stopped = reason === "paused" || reason === "failed";

  return (
    <>
      <div
        aria-hidden
        className={cn(
          "absolute top-4 left-4 flex w-full flex-col gap-2",
          stopped && "*:animate-none",
        )}
      >
        <Skeleton className="h-2.5 w-1/2" />
        <Skeleton className="h-2.5 w-1/3" />
      </div>
      <div className="flex size-full flex-col items-center justify-center gap-1.5 px-4 text-center text-muted-foreground">
        {missing[reason].icon}
        {reason === "checking"
          ? t("designs.missing.checking")
          : t(`designs.${revising ? "revising" : "missing"}.${reason}`)}
        {stopped && error && error !== "goal_declined" && (
          <span className="text-2xs">{t(`agent.reasons.${error}`)}</span>
        )}
      </div>
    </>
  );
}

function DesignBadge({
  item: { design, review },
  missing: reason,
  revising,
}: {
  item: PlanItem;
  missing: Missing;
  revising: boolean;
}) {
  const t = useTranslations("campaign.designs.status");
  const check = design?.check;

  if (review === "approved" || review === "discarded") {
    return (
      <Badge variant={review === "approved" ? "success" : "default"}>
        <BadgeDot />
        {t(review)}
      </Badge>
    );
  }
  return (
    <Badge
      variant={design ? (check?.passed === false ? "danger" : "success") : missing[reason].badge}
    >
      <BadgeDot />
      {check
        ? t(check.passed ? "passed" : "checkFailed", { score: check.score })
        : t(design ? "ready" : revising && reason === "making" ? "revising" : reason)}
    </Badge>
  );
}

function DesignActions({
  campaignId,
  cardId,
  item: { id: assetId, title, format, design, review, revisionsLeft },
  revising,
  onEdit,
}: {
  campaignId: string;
  cardId: string;
  item: PlanItem;
  revising: Revision | undefined;
  onEdit: () => void;
}) {
  const t = useTranslations("campaign.designs");
  const tAgent = useTranslations("campaign.agent");
  const problemText = useProblemText();
  const [dialogOpen, setDialogOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useKeepFocus(ref, cardId);

  const reload = useReloadCampaign();
  const approve = useMutation(orpc.asset.approve.mutationOptions(reload));
  const discard = useMutation(orpc.asset.discard.mutationOptions(reload));
  const reopen = useMutation(orpc.asset.reopen.mutationOptions(reload));
  const retry = useMutation(orpc.asset.retryRevision.mutationOptions(reload));
  const resume = useMutation(orpc.agentRun.resume.mutationOptions(reload));
  const download = usePngDownload();
  const all = [approve, discard, reopen, retry, resume, download];
  const busy = all.some(({ isPending }) => isPending);
  /** Only the last click counts, and nothing while another one is on its way. */
  const start = (run: () => void) => () => {
    if (busy) return;
    for (const mutation of all) mutation.reset();
    run();
  };
  const problem = problemText(all.find(({ error }) => error)?.error ?? null);

  const input = { campaignId, assetId };
  const small = { type: "button", size: "sm", focusableWhenDisabled: true } as const;
  const edit = (
    <Button {...small} variant="outline" onClick={start(onEdit)}>
      {t("actions.edit")}
    </Button>
  );
  const leaveOut = (
    <Button
      {...small}
      variant="ghost"
      loading={discard.isPending}
      onClick={start(() => discard.mutate(input))}
    >
      {t("actions.discard")}
    </Button>
  );

  // Meanwhile there is nothing to decide.
  const stopped = revising && toMissing(revising) !== "making";
  if (review === "checking" || (review === "revising" && !stopped)) return null;

  const failed = design?.check?.passed === false;
  const hint =
    review !== "open"
      ? null
      : revisionsLeft === 0
        ? t(failed ? "hints.failedNoRevisions" : "hints.noRevisions", { limit: MAX_REVISIONS })
        : failed
          ? t("hints.failed")
          : null;
  const hintId = `${cardId}-hint`;

  return (
    <div ref={ref} className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {review === "open" && design && (
          <>
            {!failed && (
              <Button
                {...small}
                variant="outline"
                loading={approve.isPending}
                onClick={start(() =>
                  approve.mutate({
                    campaignId,
                    designs: [{ assetId, versionId: design.versionId }],
                  }),
                )}
              >
                {t("actions.approve")}
              </Button>
            )}
            <Button
              {...small}
              variant="outline"
              disabled={revisionsLeft === 0}
              focusableWhenDisabled={false}
              aria-describedby={hint ? hintId : undefined}
              onClick={start(() => setDialogOpen(true))}
            >
              {t("actions.revise")}
            </Button>
            {edit}
            {leaveOut}
            <RevisionDialog
              open={dialogOpen}
              onOpenChange={setDialogOpen}
              cardId={cardId}
              campaignId={campaignId}
              assetId={assetId}
              versionId={design.versionId}
              title={title}
              format={format}
              revisionsLeft={revisionsLeft}
            />
          </>
        )}
        {stopped && (
          <>
            <Button
              {...small}
              variant="outline"
              loading={retry.isPending || resume.isPending}
              onClick={start(() =>
                revising.run.status === "paused"
                  ? resume.mutate({ runId: revising.run.id })
                  : retry.mutate(input),
              )}
            >
              {tAgent(revising.run.status === "paused" ? "resume" : "retry")}
            </Button>
            {leaveOut}
          </>
        )}
        {review === "approved" && (
          <Button
            {...small}
            variant="outline"
            loading={download.isPending}
            onClick={start(() => download.mutate(input))}
          >
            {t("actions.download")}
          </Button>
        )}
        {review === "approved" && edit}
        {(review === "approved" || review === "discarded") && (
          <Button
            {...small}
            variant="ghost"
            loading={reopen.isPending}
            onClick={start(() => reopen.mutate(input))}
          >
            {t(review === "approved" ? "actions.undoApproval" : "actions.useAgain")}
          </Button>
        )}
      </div>
      {hint && (
        <p id={hintId} className="text-muted-foreground">
          {hint}
        </p>
      )}
      {problem && (
        <p role="alert" className="text-danger-foreground">
          {problem}
        </p>
      )}
    </div>
  );
}
