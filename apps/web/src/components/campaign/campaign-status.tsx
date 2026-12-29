import type { Campaign } from "@visora/api/contracts/campaign";
import { Badge, BadgeDot } from "@visora/ui/components/badge";
import { Spinner } from "@visora/ui/components/spinner";
import { useTranslations } from "next-intl";

type Props = {
  state: Campaign["state"];
  /** Why the run is paused or failed. */
  error: Campaign["run"]["error"];
  /** How many finished designs did not pass the **Brand check**. */
  failedChecks?: number;
};

/** The page has to ask again: the agent changes the campaign on its own in these states. */
export const isAgentWorking = (state: Campaign["state"]) =>
  state === "planning" || state === "plan_approved";

const variants = {
  planning: "agent",
  paused: "warning",
  failed: "danger",
  // The agent did its work; the user only has to ask for something else.
  declined: "warning",
  plan_review: "success",
  plan_approved: "agent",
  designs_ready: "success",
  checkFailed: "warning",
} as const satisfies Record<Campaign["state"] | "declined" | "checkFailed", string>;

function toShown({ state, error, failedChecks = 0 }: Props) {
  if (state === "failed" && error === "goal_declined") return "declined";
  return state === "designs_ready" && failedChecks > 0 ? "checkFailed" : state;
}

export function CampaignStatus(props: Props) {
  const t = useTranslations("campaign.state");

  const { state } = props;
  const shown = toShown(props);

  return (
    <Badge variant={variants[shown]}>
      {isAgentWorking(state) ? <Spinner aria-hidden /> : <BadgeDot />}
      {t(shown)}
    </Badge>
  );
}
