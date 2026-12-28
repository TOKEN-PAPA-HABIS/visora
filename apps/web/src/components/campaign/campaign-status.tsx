import type { Campaign } from "@visora/api/contracts/campaign";
import { Badge, BadgeDot } from "@visora/ui/components/badge";
import { Spinner } from "@visora/ui/components/spinner";
import { useTranslations } from "next-intl";

type Props = {
  state: Campaign["state"];
  /** Why the run is paused or failed. */
  error: Campaign["run"]["error"];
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
} as const satisfies Record<Campaign["state"] | "declined", string>;

export function CampaignStatus({ state, error }: Props) {
  const t = useTranslations("campaign.state");

  const shown = state === "failed" && error === "goal_declined" ? "declined" : state;

  return (
    <Badge variant={variants[shown]}>
      {isAgentWorking(state) ? <Spinner aria-hidden /> : <BadgeDot />}
      {t(shown)}
    </Badge>
  );
}
