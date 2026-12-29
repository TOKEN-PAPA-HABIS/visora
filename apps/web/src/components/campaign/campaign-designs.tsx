import type { Campaign, PlanItem } from "@visora/api/contracts/campaign";
import { MIN_TEXT_CONTRAST } from "@visora/design-doc/contrast";
import { formats } from "@visora/design-doc/formats";
import { Badge, BadgeDot } from "@visora/ui/components/badge";
import { Skeleton } from "@visora/ui/components/skeleton";
import { Spinner } from "@visora/ui/components/spinner";
import { cn } from "@visora/ui/lib/utils";
import { CirclePauseIcon, TriangleAlertIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { CampaignHeading } from "./campaign-heading";

/** What an item without a design shows. */
type Missing = "making" | "paused" | "failed";

const missing = {
  making: { badge: "agent", icon: <Spinner aria-hidden className="size-3.5" /> },
  paused: {
    badge: "warning",
    icon: <CirclePauseIcon aria-hidden className="size-3.5 text-warning-foreground" />,
  },
  failed: {
    badge: "danger",
    icon: <TriangleAlertIcon aria-hidden className="size-3.5 text-danger-foreground" />,
  },
} as const satisfies Record<Missing, { badge: string; icon: React.ReactNode }>;

/** The designs of an approved **Plan**. Each one appears as soon as the agent has made it. */
export function CampaignDesigns({ campaign: { state, plan } }: { campaign: Campaign }) {
  const t = useTranslations("campaign.designs");
  const stopped = state === "paused" || state === "failed" ? state : "making";

  return (
    <section
      aria-label={t("label")}
      aria-busy={state === "plan_approved"}
      className="flex min-w-0 flex-1 flex-col gap-6 p-6 lg:overflow-y-auto"
    >
      <CampaignHeading plan={plan} />
      <ul className="flex flex-wrap items-start gap-x-8 gap-y-6">
        {plan?.items.map((item) => (
          <DesignCard key={item.id} item={item} missing={stopped} />
        ))}
      </ul>
    </section>
  );
}

function DesignCard({ item, missing: reason }: { item: PlanItem; missing: Missing }) {
  const t = useTranslations("campaign.designs");
  const { title, format, design } = item;
  const { width, height } = formats[format];
  const { icon } = missing[reason];

  return (
    <li className="flex w-full flex-col gap-2 sm:w-60">
      <div className="flex items-center gap-1.5">
        <h2 className="min-w-0 flex-1 truncate text-muted-foreground" title={title}>
          {t(`formats.${format}`)} · {title}
        </h2>
        <DesignBadge design={design} missing={reason} />
      </div>
      <div
        style={{ aspectRatio: `${width} / ${height}` }}
        className={cn("relative w-full overflow-hidden bg-muted", !design && "border")}
      >
        {design ? (
          <img src={design.imageUrl} alt={t("image", { title })} className="size-full" />
        ) : (
          <>
            <div
              aria-hidden
              className={cn(
                "absolute top-4 left-4 flex w-full flex-col gap-2",
                reason !== "making" && "*:animate-none",
              )}
            >
              <Skeleton className="h-2.5 w-1/2" />
              <Skeleton className="h-2.5 w-1/3" />
            </div>
            <div className="flex size-full flex-col items-center justify-center gap-1.5 text-muted-foreground">
              {icon}
              {t(`missing.${reason}`)}
            </div>
          </>
        )}
      </div>
      {design && <CheckNotes design={design} />}
    </li>
  );
}

type Design = NonNullable<PlanItem["design"]>;
type Problem = NonNullable<Design["check"]>["problems"][number];

function DesignBadge({ design, missing: reason }: { design: Design | null; missing: Missing }) {
  const t = useTranslations("campaign.designs.status");
  const check = design?.check;

  return (
    <Badge
      variant={design ? (check?.passed === false ? "danger" : "success") : missing[reason].badge}
    >
      <BadgeDot />
      {check
        ? t(check.passed ? "passed" : "checkFailed", { score: check.score })
        : t(design ? "ready" : reason)}
    </Badge>
  );
}

/** Why a design did not pass the **Brand check**, and the approved texts the agent had to change. */
function CheckNotes({ design: { check, corrections } }: { design: Design }) {
  const t = useTranslations("campaign.designs");
  const problems = check?.problems ?? [];

  return (
    <>
      {problems.length > 0 && (
        <ul className="flex flex-col gap-1 text-danger-foreground">
          {problems.map((problem) => (
            <li key={JSON.stringify(problem)}>
              <ProblemText problem={problem} />
            </li>
          ))}
        </ul>
      )}
      {corrections.length > 0 && (
        <div className="flex flex-col gap-1 text-muted-foreground">
          <h3 className="font-medium text-foreground">{t("corrections")}</h3>
          <ul className="flex flex-col gap-1">
            {corrections.map(({ slot, from, to }) => (
              <li key={slot} className="wrap-break-word">
                {t("correction", { slot: t(`slots.${slot}`), from, to })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function ProblemText({ problem }: { problem: Problem }) {
  const t = useTranslations("campaign.designs");
  const format = useFormatter();

  switch (problem.type) {
    case "contrast":
      return t("problems.contrast", {
        slot: t(`slots.${problem.slot}`),
        contrast: format.number(problem.contrast),
        minimum: format.number(MIN_TEXT_CONTRAST),
      });
    case "too_long":
      return t("problems.too_long", { slot: t(`slots.${problem.slot}`) });
    case "spelling":
      return t("problems.spelling", {
        slot: t(`slots.${problem.slot}`),
        wrong: problem.wrong,
        correct: problem.correct,
      });
    case "price":
      return t("problems.price", {
        slot: t(`slots.${problem.slot}`),
        amount: format.number(problem.amountIdr),
      });
    default:
      return t(`problems.${problem.type}`);
  }
}
