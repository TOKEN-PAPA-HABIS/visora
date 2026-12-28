"use client";

import { ORPCError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type Campaign,
  MAX_CAMPAIGNS_PER_MONTH,
  MAX_PLAN_CHANGES,
  MAX_PLAN_ITEMS,
  type Plan,
  type PlanItem,
} from "@visora/api/contracts/campaign";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@visora/ui/components/alert";
import { Badge } from "@visora/ui/components/badge";
import { Button } from "@visora/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@visora/ui/components/empty";
import { Skeleton } from "@visora/ui/components/skeleton";
import { Spinner } from "@visora/ui/components/spinner";
import {
  CalendarIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CirclePauseIcon,
  FileTextIcon,
  ImageIcon,
  InfoIcon,
  LayersIcon,
  PencilIcon,
  PlusIcon,
  TagIcon,
  Trash2Icon,
  TriangleAlertIcon,
  UsersIcon,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { orpc } from "@/utils/orpc";

import { PlanChangeDialog } from "./plan-change-dialog";
import { parseIsoDate } from "./plan-date";
import { PlanItemDialog } from "./plan-item-dialog";

type ItemDialogState =
  | { open: false }
  | { open: true; item: PlanItem | null; focusSchedule: boolean };

function useReloadCampaign() {
  const queryClient = useQueryClient();
  const reload = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.campaign.get.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.campaign.list.key() }),
    ]);
  return { onSuccess: reload, onError: () => void reload() };
}

/**
 * The **Plan** of a **Campaign** on the right side of `/campaigns/[id]`. Shows every state
 * (planning, paused, failed, goal declined, ready, no items left, approved), lets the seller edit,
 * add and remove items while in review, and approve or request changes.
 */
export function CampaignPlan({ campaign }: { campaign: Campaign | undefined }) {
  const t = useTranslations("campaign.plan");
  const tAgent = useTranslations("campaign.agent");
  const tFormats = useTranslations("campaign.designs.formats");
  const tGoalProblems = useTranslations("goalBox.problems");
  const format = useFormatter();
  const reloadOptions = useReloadCampaign();

  const [itemDialog, setItemDialog] = useState<ItemDialogState>({ open: false });
  const [changeDialogOpen, setChangeDialogOpen] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const resume = useMutation(orpc.agentRun.resume.mutationOptions(reloadOptions));
  const retry = useMutation(orpc.campaign.retry.mutationOptions(reloadOptions));
  const removeItem = useMutation(
    orpc.campaign.removeItem.mutationOptions({
      onSuccess: async () => {
        setRemovingId(null);
        await reloadOptions.onSuccess();
        toast.success(t("toast.itemRemoved"));
      },
      onError: () => {
        setRemovingId(null);
        reloadOptions.onError();
      },
    }),
  );
  const approve = useMutation(
    orpc.approval.decide.mutationOptions({
      onSuccess: async () => {
        const count = campaign?.plan?.items.length ?? 0;
        await reloadOptions.onSuccess();
        toast.success(t("toast.approved", { count }));
      },
      onError: reloadOptions.onError,
    }),
  );

  const plan = campaign?.plan ?? null;
  const waiting = !campaign || campaign.state === "planning";
  const canEdit = campaign?.state === "plan_review";
  const goalDeclined = campaign?.state === "failed" && campaign.run.error === "goal_declined";
  const isFailed = campaign?.state === "failed" && !goalDeclined;
  const isPaused = campaign?.state === "paused";
  const itemCount = plan?.items.length ?? 0;

  const eyebrow = isFailed
    ? t("eyebrow.failed")
    : isPaused
      ? t("eyebrow.paused")
      : goalDeclined
        ? t("eyebrow.declined")
        : t("label");

  const periodLabel = plan?.period
    ? format.dateTimeRange(parseIsoDate(plan.period.start), parseIsoDate(plan.period.end), {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

  const actionError = approve.error ?? removeItem.error ?? resume.error ?? retry.error;
  const actionErrorText = actionError
    ? actionError instanceof ORPCError && actionError.defined
      ? actionError.code === "PLAN_EMPTY"
        ? t("gate.emptyHint")
        : actionError.code === "CAMPAIGN_LIMIT"
          ? tGoalProblems("CAMPAIGN_LIMIT", { limit: MAX_CAMPAIGNS_PER_MONTH })
          : tAgent("stale")
      : tAgent("actionFailed")
    : null;

  return (
    <section
      aria-label={t("label")}
      aria-busy={waiting}
      className="flex min-w-0 flex-1 flex-col lg:overflow-y-auto"
    >
      <div className="flex flex-1 flex-col gap-5 p-4 sm:p-6">
        {/* Top breadcrumb, eyebrow, campaign title and metadata chips */}
        <header className="flex flex-col gap-2">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Link
              href="/home"
              className="flex w-fit items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("home")}
              <ChevronRightIcon aria-hidden className="size-2.5" />
            </Link>
            <span>{eyebrow}</span>
          </div>

          <h1 className="text-xl font-semibold text-foreground">
            {plan?.name ?? campaign?.goal ?? t("label")}
          </h1>

          {plan && (
            <ul aria-label={t("metaLabel")} className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {periodLabel && (
                <li className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-2xs text-muted-foreground">
                  <CalendarIcon aria-hidden className="size-3 text-subtle-foreground" />
                  <span>{periodLabel}</span>
                </li>
              )}
              <li className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-2xs text-muted-foreground">
                <LayersIcon aria-hidden className="size-3 text-subtle-foreground" />
                <span>{t("itemCount", { count: itemCount })}</span>
              </li>
              <li className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-2xs text-muted-foreground">
                <UsersIcon aria-hidden className="size-3 text-subtle-foreground" />
                <span>{plan.summary.audience}</span>
              </li>
              {plan.summary.discountPercent !== null && (
                <li className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-2xs text-muted-foreground">
                  <TagIcon aria-hidden className="size-3 text-subtle-foreground" />
                  <span>{t("discount", { percent: plan.summary.discountPercent })}</span>
                </li>
              )}
            </ul>
          )}
        </header>

        {/* State banners: replanning, paused, failed, goal declined */}
        {campaign?.state === "planning" && plan && (
          <Alert variant="default">
            <Spinner aria-hidden />
            <AlertTitle>{t("banners.replanningTitle")}</AlertTitle>
            <AlertDescription>{t("banners.replanningText")}</AlertDescription>
          </Alert>
        )}

        {isPaused && campaign && (
          <Alert variant="warning">
            <CirclePauseIcon />
            <AlertTitle>{t("banners.pausedTitle")}</AlertTitle>
            <AlertDescription>
              {campaign.run.error && campaign.run.error !== "goal_declined"
                ? `${tAgent(`reasons.${campaign.run.error}`)} ${t("banners.savedNote")}`
                : t("banners.savedNote")}
            </AlertDescription>
            <AlertAction>
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={resume.isPending}
                onClick={() => resume.mutate({ runId: campaign.run.id })}
              >
                {tAgent("resume")}
              </Button>
            </AlertAction>
          </Alert>
        )}

        {isFailed && campaign && (
          <Alert variant="danger">
            <CircleAlertIcon />
            <AlertTitle>{t("banners.failedTitle")}</AlertTitle>
            <AlertDescription>
              {campaign.run.error && campaign.run.error !== "goal_declined"
                ? `${tAgent(`reasons.${campaign.run.error}`)} ${t("banners.failedNote")}`
                : t("banners.failedNote")}
            </AlertDescription>
            <AlertAction>
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={retry.isPending}
                onClick={() => retry.mutate({ campaignId: campaign.id })}
              >
                {tAgent("retry")}
              </Button>
            </AlertAction>
          </Alert>
        )}

        {goalDeclined && (
          <Alert variant="warning">
            <TriangleAlertIcon />
            <AlertTitle>{t("banners.declinedTitle")}</AlertTitle>
            <AlertDescription>{t("banners.declinedText")}</AlertDescription>
          </Alert>
        )}

        {actionErrorText && (
          <Alert variant="danger">
            <CircleAlertIcon />
            <AlertTitle className="font-normal text-danger-foreground">
              {actionErrorText}
            </AlertTitle>
          </Alert>
        )}

        {/* Summary card (or skeleton while making first plan) */}
        {plan ? (
          <PlanSummaryCard summary={plan.summary} />
        ) : waiting ? (
          <div className="grid grid-cols-1 divide-y rounded-lg border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            {(["keyMessage", "cta", "tone"] as const).map((field) => (
              <div key={field} className="flex flex-col gap-1.5 p-3.5">
                <span className="text-2xs text-subtle-foreground">{t(`summary.${field}`)}</span>
                <Skeleton className="h-3.5 w-4/5" />
              </div>
            ))}
          </div>
        ) : null}

        {/* Agent's assumptions, visible next to the plan */}
        {plan && plan.summary.assumptions.length > 0 && (
          <Alert variant="info">
            <InfoIcon />
            <AlertTitle>{t("assumptionsTitle")}</AlertTitle>
            <AlertDescription>
              <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-foreground">
                {plan.summary.assumptions.map((assumption, index) => (
                  <li key={index}>{assumption}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {/* Plan items table / skeleton / empty states */}
        {plan ? (
          plan.items.length === 0 ? (
            <Empty className="border bg-card">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <LayersIcon />
                </EmptyMedia>
                <EmptyTitle>{t("noItems.title")}</EmptyTitle>
                <EmptyDescription>{t("noItems.description")}</EmptyDescription>
              </EmptyHeader>
              {canEdit && (
                <EmptyContent>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setItemDialog({ open: true, item: null, focusSchedule: false })}
                  >
                    <PlusIcon />
                    {t("actions.addItem")}
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          ) : (
            <div className="overflow-hidden rounded-lg border bg-card">
              <div className="hidden grid-cols-[minmax(0,1.25fr)_6.5rem_10rem_minmax(0,1.5fr)_4.5rem] items-center gap-3 border-b bg-muted/50 px-3.5 py-2 text-2xs font-medium text-subtle-foreground md:grid">
                <span>{t("table.item")}</span>
                <span>{t("table.format")}</span>
                <span>{t("table.schedule")}</span>
                <span>{t("table.mainText")}</span>
                <span className="sr-only">{t("table.actions")}</span>
              </div>

              <ol className="divide-y">
                {plan.items.map((item, index) => (
                  <li
                    key={item.id}
                    className="grid grid-cols-1 gap-2.5 px-3.5 py-3 md:grid-cols-[minmax(0,1.25fr)_6.5rem_10rem_minmax(0,1.5fr)_4.5rem] md:items-center md:gap-3"
                  >
                    {/* Title + optional product thumbnail */}
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-sm border bg-muted">
                        {item.product ? (
                          <img
                            src={item.product.photoUrl}
                            alt={item.product.name}
                            className="size-full object-contain p-0.5"
                          />
                        ) : (
                          <ImageIcon aria-hidden className="size-3.5 text-subtle-foreground" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-foreground">
                          {index + 1}. {item.title}
                        </p>
                        {item.product && (
                          <p className="truncate text-2xs text-subtle-foreground">
                            {item.product.name}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Format badge */}
                    <div className="flex items-center gap-2 md:block">
                      <span className="text-2xs text-subtle-foreground md:hidden">
                        {t("table.format")}:
                      </span>
                      <Badge variant="default">{tFormats(item.format)}</Badge>
                    </div>

                    {/* Publish time or offer to add one */}
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      {item.publishAt ? (
                        <span className="text-muted-foreground">
                          {format.dateTime(item.publishAt, {
                            weekday: "short",
                            day: "numeric",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                            hour12: false,
                          })}
                        </span>
                      ) : (
                        <div className="flex flex-col items-start gap-0.5">
                          <span className="text-2xs text-subtle-foreground">
                            {t("noPublishTime")}
                          </span>
                          {canEdit && (
                            <Button
                              type="button"
                              variant="link"
                              size="xs"
                              className="h-auto px-0 text-2xs"
                              onClick={() =>
                                setItemDialog({ open: true, item, focusSchedule: true })
                              }
                            >
                              {t("addPublishTime")}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Headline, subline, and caption indicator */}
                    <div className="min-w-0">
                      <p className="line-clamp-2 text-foreground">{item.copy.headline}</p>
                      {item.copy.subline && (
                        <p className="line-clamp-1 text-2xs text-muted-foreground">
                          {item.copy.subline}
                        </p>
                      )}
                      {item.caption && (
                        <p className="mt-0.5 flex items-center gap-1 truncate text-2xs text-subtle-foreground">
                          <FileTextIcon aria-hidden className="size-2.5 shrink-0" />
                          <span className="truncate">{item.caption}</span>
                        </p>
                      )}
                    </div>

                    {/* Edit & Remove actions */}
                    <div className="flex items-center justify-end gap-1">
                      {canEdit && campaign && (
                        <>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t("actions.editItem", { title: item.title })}
                            onClick={() =>
                              setItemDialog({ open: true, item, focusSchedule: false })
                            }
                          >
                            <PencilIcon />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            loading={removingId === item.id && removeItem.isPending}
                            disabled={removeItem.isPending && removingId !== item.id}
                            aria-label={t("actions.removeItem", { title: item.title })}
                            onClick={() => {
                              setRemovingId(item.id);
                              removeItem.mutate({ campaignId: campaign.id, itemId: item.id });
                            }}
                          >
                            <Trash2Icon />
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ol>

              {/* Add item footer row */}
              {canEdit && (
                <div className="flex items-center justify-between border-t px-3.5 py-2">
                  {itemCount < MAX_PLAN_ITEMS ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() =>
                        setItemDialog({ open: true, item: null, focusSchedule: false })
                      }
                    >
                      <PlusIcon />
                      {t("actions.addItem")}
                    </Button>
                  ) : (
                    <span className="text-2xs text-subtle-foreground">
                      {t("maxItemsReached", { max: MAX_PLAN_ITEMS })}
                    </span>
                  )}
                  <span className="text-2xs text-subtle-foreground">
                    {t("itemQuota", { count: itemCount, max: MAX_PLAN_ITEMS })}
                  </span>
                </div>
              )}
            </div>
          )
        ) : waiting ? (
          <div className="overflow-hidden rounded-lg border bg-card">
            <div className="hidden grid-cols-[minmax(0,1.25fr)_6.5rem_10rem_minmax(0,1.5fr)_4.5rem] items-center gap-3 border-b bg-muted/50 px-3.5 py-2 text-2xs font-medium text-subtle-foreground md:grid">
              <span>{t("table.item")}</span>
              <span>{t("table.format")}</span>
              <span>{t("table.schedule")}</span>
              <span>{t("table.mainText")}</span>
              <span />
            </div>
            <div className="divide-y">
              {Array.from({ length: 4 }, (_, index) => (
                <div
                  key={index}
                  className="grid grid-cols-1 gap-2 px-3.5 py-3.5 md:grid-cols-[minmax(0,1.25fr)_6.5rem_10rem_minmax(0,1.5fr)_4.5rem] md:items-center md:gap-3"
                >
                  <Skeleton className="h-3.5 w-3/4" />
                  <Skeleton className="h-4 w-16" />
                  <Skeleton className="h-3.5 w-24" />
                  <Skeleton className="h-3.5 w-5/6" />
                  <Skeleton className="h-4 w-10 justify-self-end" />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <Empty className="border bg-card">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                {isPaused ? <CirclePauseIcon /> : <TriangleAlertIcon />}
              </EmptyMedia>
              <EmptyTitle>{t("emptyTitle")}</EmptyTitle>
              <EmptyDescription>
                {goalDeclined ? t("emptyDeclined") : isPaused ? t("emptyPaused") : t("emptyFailed")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </div>

      {/* Bottom Gate 2 Approval Bar */}
      {campaign?.state === "plan_review" && (
        <div className="sticky bottom-0 border-t bg-background/95 p-4 backdrop-blur-xs sm:px-6">
          <div className="flex flex-col gap-3 rounded-lg border border-gate-border bg-gate px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-0.5">
              <p className="font-semibold text-gate-foreground">{t("gate.title")}</p>
              <p className="text-muted-foreground">
                {itemCount === 0 ? t("gate.emptyHint") : t("gate.description")}
              </p>
              {campaign.changesLeft === 0 && (
                <p id="plan-no-changes-reason" className="text-2xs text-muted-foreground">
                  {t("gate.noChangesLeft", { limit: MAX_PLAN_CHANGES })}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
              <Button
                type="button"
                variant="outline"
                disabled={campaign.changesLeft === 0 || approve.isPending}
                aria-describedby={campaign.changesLeft === 0 ? "plan-no-changes-reason" : undefined}
                title={
                  campaign.changesLeft === 0
                    ? t("gate.noChangesLeft", { limit: MAX_PLAN_CHANGES })
                    : undefined
                }
                onClick={() => setChangeDialogOpen(true)}
              >
                {t("gate.requestChange")}
              </Button>
              <Button
                type="button"
                disabled={itemCount === 0}
                loading={approve.isPending}
                onClick={() =>
                  approve.mutate({ approvalId: campaign.approvalId, decision: "approved" })
                }
              >
                <CheckIcon />
                {t("gate.approve")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {campaign?.state === "plan_approved" && (
        <div className="sticky bottom-0 border-t bg-background/95 p-4 backdrop-blur-xs sm:px-6">
          <div className="flex items-center gap-2.5 rounded-lg border border-success-border bg-success px-4 py-3">
            <CheckCircle2Icon aria-hidden className="size-4 shrink-0 text-success-foreground" />
            <div className="flex flex-col gap-0.5">
              <p className="font-semibold text-success-foreground">
                {campaign.planApprovedAt
                  ? t("gate.approvedAt", {
                      time: format.dateTime(campaign.planApprovedAt, {
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: false,
                      }),
                    })
                  : t("gate.approvedTitle")}
              </p>
              <p className="text-muted-foreground">
                {t("gate.approvedDescription", { count: itemCount })}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Dialogs */}
      {campaign && (
        <PlanItemDialog
          open={itemDialog.open}
          campaignId={campaign.id}
          item={itemDialog.open ? itemDialog.item : null}
          focusSchedule={itemDialog.open ? itemDialog.focusSchedule : false}
          onOpenChange={(open) => {
            if (!open) setItemDialog({ open: false });
          }}
        />
      )}

      {campaign?.state === "plan_review" && (
        <PlanChangeDialog
          open={changeDialogOpen}
          approvalId={campaign.approvalId}
          changesLeft={campaign.changesLeft}
          onOpenChange={setChangeDialogOpen}
        />
      )}
    </section>
  );
}

function PlanSummaryCard({ summary }: { summary: Plan["summary"] }) {
  const t = useTranslations("campaign.plan.summary");

  return (
    <dl className="grid grid-cols-1 divide-y rounded-lg border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      <div className="flex flex-col gap-1 p-3.5">
        <dt className="text-2xs text-subtle-foreground">{t("keyMessage")}</dt>
        <dd className="text-foreground">{summary.keyMessage}</dd>
      </div>
      <div className="flex flex-col gap-1 p-3.5">
        <dt className="text-2xs text-subtle-foreground">{t("cta")}</dt>
        <dd className="text-foreground">{summary.cta}</dd>
      </div>
      <div className="flex flex-col gap-1 p-3.5">
        <dt className="text-2xs text-subtle-foreground">{t("tone")}</dt>
        <dd className="text-foreground">{summary.tone}</dd>
      </div>
    </dl>
  );
}
