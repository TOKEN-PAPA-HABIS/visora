import { ORPCError } from "@orpc/client";
import { MAX_CAMPAIGNS, MAX_REVISIONS } from "@visora/api/contracts/campaign";
import { useTranslations } from "next-intl";

/** What to tell the user when a change to the campaign failed. */
export function useProblemText() {
  const t = useTranslations();
  /** `failed` replaces the general text for an error the procedure does not declare. */
  return (error: Error | null, failed?: string) => {
    if (!error) return null;
    // Only an error the procedure declares says something about the campaign.
    if (!(error instanceof ORPCError && error.defined)) {
      return failed ?? t("campaign.agent.actionFailed");
    }
    switch (error.code) {
      case "CAMPAIGN_LIMIT":
        return t("goalBox.problems.CAMPAIGN_LIMIT", {
          limit: MAX_CAMPAIGNS,
          period: error.data.period,
        });
      case "REVISION_LIMIT":
        return t("campaign.designs.hints.noRevisions", { limit: MAX_REVISIONS });
      case "TEXT_TOO_LONG":
        return t("campaign.designs.editor.tooLong");
      case "BRAND_CHECK_FAILED":
        return t("campaign.designs.hints.failed");
      default:
        return t("campaign.agent.stale");
    }
  };
}
