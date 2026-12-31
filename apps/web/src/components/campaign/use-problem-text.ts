import { ORPCError } from "@orpc/client";
import { MAX_CAMPAIGNS_PER_MONTH } from "@visora/api/contracts/campaign";
import { useTranslations } from "next-intl";

/** What to tell the user when a change to the campaign failed. */
export function useProblemText() {
  const t = useTranslations();
  return (error: Error | null) => {
    if (!error) return null;
    // Only an error the procedure declares says something about the campaign.
    if (!(error instanceof ORPCError && error.defined)) return t("campaign.agent.actionFailed");
    return error.code === "CAMPAIGN_LIMIT"
      ? t("goalBox.problems.CAMPAIGN_LIMIT", { limit: MAX_CAMPAIGNS_PER_MONTH })
      : t("campaign.agent.stale");
  };
}
