import type { Campaign, Revision } from "@visora/api/contracts/campaign";
import { Bubble, BubbleContent } from "@visora/ui/components/bubble";
import { Message, MessageAvatar, MessageContent } from "@visora/ui/components/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@visora/ui/components/message-scroller";
import { Skeleton } from "@visora/ui/components/skeleton";
import { BotIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { UserAvatar } from "@/components/user-avatar";

import { AgentActions, AgentInput } from "./agent-actions";
import { AgentLines } from "./agent-lines";
import { AgentMessage } from "./agent-message";
import { type Round, toRevisionLines, toRevisionReply, toRounds } from "./agent-rounds";
import { CampaignStatus, isAllApproved } from "./campaign-status";
import { useDesignName } from "./use-design-name";
import { CONVERSATION } from "./use-keep-focus";

type Props = {
  /** Undefined while the page loads. */
  campaign: Campaign | undefined;
  userName: string;
};

/**
 * What the agent does for this **Campaign**, and the one place to ask it for something. Everything
 * the agent says is fixed text, except its sentence about what it changed.
 */
export function AgentPanel({ campaign, userName }: Props) {
  const t = useTranslations("campaign.agent");

  return (
    <aside
      aria-labelledby="agent-panel-title"
      className="flex shrink-0 flex-col border-b bg-card lg:w-90 lg:border-r lg:border-b-0"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 px-4">
        <BotIcon className="size-3.5" />
        <h2 id="agent-panel-title" className="mr-auto font-semibold">
          {t("title")}
        </h2>
        {/* Tells a screen reader when the agent is done. */}
        <div role="status">
          {campaign && (
            <CampaignStatus
              state={campaign.state}
              error={campaign.run.error}
              review={campaign.review}
            />
          )}
        </div>
      </header>
      {campaign ? (
        <>
          <Conversation campaign={campaign} userName={userName} />
          <AgentInput campaign={campaign} />
        </>
      ) : (
        <div className="flex gap-2 px-4 py-2">
          <Skeleton className="size-6 rounded-full" />
          <Skeleton className="h-12 flex-1" />
        </div>
      )}
    </aside>
  );
}

function Conversation({ campaign, userName }: { campaign: Campaign; userName: string }) {
  const t = useTranslations("campaign.agent");
  const rounds = toRounds(campaign);

  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      {/* On a small screen the plan has to stay within reach below a long conversation. */}
      <MessageScroller className="h-auto max-h-[60svh] lg:max-h-none lg:flex-1">
        <MessageScrollerViewport id={CONVERSATION} aria-label={t("conversation")}>
          <MessageScrollerContent className="gap-3.5 px-4 py-2">
            {rounds.map((round, index) => (
              <RoundMessages
                key={round.key}
                round={round}
                first={index === 0}
                campaign={campaign}
                userName={userName}
              />
            ))}
            {campaign.state === "designs_ready" && (
              <AgentMessage id="designs-ready">
                {t("designsReady", { failed: campaign.review.failedChecks })}
              </AgentMessage>
            )}
            <AgentActions campaign={campaign} />
            {campaign.revisions.map((revision) => (
              <RevisionMessages
                key={revision.id}
                revision={revision}
                campaign={campaign}
                userName={userName}
              />
            ))}
            {campaign.state === "designs_ready" && isAllApproved(campaign.review) && (
              <AgentMessage id="all-approved">
                {t("allApproved", { count: campaign.review.approved })}
              </AgentMessage>
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton label={t("latest")} />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

/** Something the user asked for. */
function UserMessage({
  id,
  userName,
  children,
}: {
  id: string;
  userName: string;
  children: ReactNode;
}) {
  const t = useTranslations("campaign.agent");

  return (
    <MessageScrollerItem messageId={`request-${id}`} scrollAnchor>
      <Message className="gap-2">
        <MessageAvatar className="min-w-0 self-start bg-transparent" aria-hidden>
          <UserAvatar name={userName} />
        </MessageAvatar>
        <MessageContent>
          <Bubble variant="muted" className="w-full max-w-full">
            <BubbleContent className="w-full whitespace-pre-line">
              <span className="sr-only">{t("you")}: </span>
              {children}
            </BubbleContent>
          </Bubble>
        </MessageContent>
      </Message>
    </MessageScrollerItem>
  );
}

/** One design the user sent back, and what the agent did for it. */
function RevisionMessages({
  revision,
  campaign,
  userName,
}: {
  revision: Revision;
  campaign: Campaign;
  userName: string;
}) {
  const t = useTranslations("campaign");
  const designName = useDesignName();
  const { id, itemId, note, reasons, run } = revision;
  const item = campaign.plan?.items.find((candidate) => candidate.id === itemId);

  return (
    <>
      <UserMessage id={id} userName={userName}>
        {item && <span className="block font-medium">{designName(item)}</span>}
        {[reasons.map((reason) => t(`designs.reasons.${reason}`)).join(", "), note]
          .filter(Boolean)
          .join("\n")}
      </UserMessage>
      <MessageScrollerItem messageId={`steps-${id}`}>
        <AgentLines lines={toRevisionLines(revision)} error={run.error} />
      </MessageScrollerItem>
      {run.status === "done" && (
        <AgentMessage id={`answer-${id}`}>
          {toRevisionReply(revision) ?? t("agent.revised")}
        </AgentMessage>
      )}
    </>
  );
}

function RoundMessages({
  round: { key, request, lines, answer },
  first,
  campaign,
  userName,
}: {
  round: Round;
  first: boolean;
  campaign: Campaign;
  userName: string;
}) {
  const t = useTranslations("campaign.agent");

  return (
    <>
      <UserMessage id={key} userName={userName}>
        {request}
      </UserMessage>
      {first && campaign.run.error !== "goal_declined" && (
        <AgentMessage id="intro">{t("intro")}</AgentMessage>
      )}
      {lines.length > 0 && (
        <MessageScrollerItem messageId={`steps-${key}`}>
          <AgentLines lines={lines} error={campaign.run.error} />
        </MessageScrollerItem>
      )}
      {answer && first && !campaign.planApprovedAt && (
        <AgentMessage id="ready">{t("ready")}</AgentMessage>
      )}
      {answer && !first && (
        <AgentMessage id={`answer-${key}`}>{answer.reply ?? t("changed")}</AgentMessage>
      )}
    </>
  );
}
