"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { BrandKitState } from "@visora/api/contracts/brand-kit";
import { Button } from "@visora/ui/components/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@visora/ui/components/empty";
import { CirclePauseIcon, CircleXIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { orpc } from "@/utils/orpc";

import { FRAME_TITLE, OnboardingFrame } from "./onboarding-frame";
import { useStartReading } from "./use-start-reading";

/** Step 3 when the agent could not finish reading. */
export function StoppedStep({
  state: { state, run },
  onBack,
  onManual,
}: {
  state: Extract<BrandKitState, { state: "paused" | "failed" }>;
  onBack: () => void;
  onManual: () => void;
}) {
  const t = useTranslations("onboarding");
  const queryClient = useQueryClient();
  const reload = () => queryClient.invalidateQueries({ queryKey: orpc.brandKit.current.key() });

  const start = useStartReading();
  const resume = useMutation(
    orpc.agentRun.resume.mutationOptions({
      onSuccess: reload,
      onError: () => {
        void reload();
        toast.error(t("actionFailed"));
      },
    }),
  );

  return (
    <OnboardingFrame
      step="kit"
      onBack={onBack}
      actions={
        <>
          <Button variant="outline" onClick={onManual}>
            {t("manual.open")}
          </Button>
          <Button
            loading={start.isPending || resume.isPending}
            onClick={() =>
              state === "paused" ? resume.mutate({ runId: run.id }) : start.mutate({})
            }
          >
            {t("stopped.retry")}
          </Button>
        </>
      }
    >
      <Empty className="border bg-card py-12">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            {state === "paused" ? <CirclePauseIcon /> : <CircleXIcon />}
          </EmptyMedia>
          <EmptyTitle>
            <h1 id={FRAME_TITLE} tabIndex={-1} className="outline-none">
              {t(`stopped.${state}`)}
            </h1>
          </EmptyTitle>
          <EmptyDescription>
            {t(run.error === "provider_quota" ? "stopped.noCredit" : "stopped.trouble")}{" "}
            {t("stopped.next")}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </OnboardingFrame>
  );
}
