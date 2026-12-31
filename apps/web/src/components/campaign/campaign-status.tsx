import type { Campaign, ReviewSummary } from "@visora/api/contracts/campaign";
import { Badge, BadgeDot } from "@visora/ui/components/badge";
import { Spinner } from "@visora/ui/components/spinner";
import { useTranslations } from "next-intl";

type Props = {
  state: Campaign["state"];
  /** Why the run is paused or failed. */
  error: Campaign["run"]["error"];
  review: ReviewSummary;
};

/** The page has to ask again: the agent changes the campaign on its own. */
export const isAgentWorking = ({ state, review }: Pick<Campaign, "state" | "review">) =>
  state === "planning" || state === "plan_approved" || review.revising + review.checking > 0;

export const isAllApproved = ({ total, approved }: ReviewSummary) =>
  total > 0 && approved === total;

const variants = {
  planning: "agent",
  paused: "warning",
  failed: "danger",
  // The agent did its work; the user only has to ask for something else.
  declined: "warning",
  plan_review: "success",
  plan_approved: "agent",
  designs_ready: "success",
  revising: "agent",
  /** The user edited a design, and its **Brand check** runs. */
  checking: "agent",
  /** A design did not pass its **Brand check**, or its revision stopped. */
  needsAttention: "warning",
  approved: "success",
} as const satisfies Record<
  Campaign["state"] | "declined" | "revising" | "checking" | "needsAttention" | "approved",
  string
>;

function toShown({ state, error, review }: Props) {
  if (state === "failed" && error === "goal_declined") return "declined";
  if (state !== "designs_ready") return state;
  if (review.revising > 0) return "revising";
  if (review.checking > 0) return "checking";
  if (review.failedChecks + review.stoppedRevisions > 0) return "needsAttention";
  return isAllApproved(review) ? "approved" : state;
}

export function CampaignStatus(props: Props) {
  const t = useTranslations("campaign.state");

  const shown = toShown(props);

  return (
    <Badge variant={variants[shown]}>
      {variants[shown] === "agent" ? <Spinner aria-hidden /> : <BadgeDot />}
      {t(shown)}
    </Badge>
  );
}
