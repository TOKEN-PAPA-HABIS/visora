"use client";

import { useQuery } from "@tanstack/react-query";
import type { BrandKitState } from "@visora/api/contracts/brand-kit";
import { Spinner } from "@visora/ui/components/spinner";
import { useTranslations } from "next-intl";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { LoadError } from "@/components/load-error";
import { orpc } from "@/utils/orpc";

import { ApprovedKit } from "./approved-kit";
import { emptyDraft } from "./kit-draft";
import { ManualStep } from "./manual-step";
import { FRAME_TITLE } from "./onboarding-frame";
import { ProfileStep } from "./profile-step";
import { ReadingStep } from "./reading-step";
import { ReviewStep } from "./review-step";
import { StoppedStep } from "./stopped-step";
import { UploadStep } from "./upload-step";
import { useBrandUploads } from "./use-brand-uploads";
import { useReloadKit } from "./use-save-kit";

const POLL_MS = 1500;

/** Steps the user can open themselves. Step 3 has no name: it shows what the agent made. */
const openSteps = ["profile", "upload", "manual"] as const;
type OpenStep = (typeof openSteps)[number];

/**
 * What to show. The server knows how far the brand is; `asked` only lets the user look back, or fill
 * in the kit by hand.
 */
function findScreen({ state }: BrandKitState, asked: string | null) {
  if (state === "profile" || state === "reading" || state === "approved") return state;
  return openSteps.find((step) => step === asked) ?? state;
}

/** Onboarding until the **Brand kit** is approved, and after that the approved kit. */
export function BrandKitPage({ appHeader }: { appHeader: React.ReactNode }) {
  const t = useTranslations("onboarding");
  const router = useRouter();
  const searchParams = useSearchParams();
  const reload = useReloadKit();
  const uploads = useBrandUploads();
  const [draft, setDraft] = useState(emptyDraft);
  /** The step the user approved on. It stays until Home opens. */
  const [finished, setFinished] = useState<BrandKitState | null>(null);

  const brand = useQuery(orpc.brand.get.queryOptions());
  const kit = useQuery(
    orpc.brandKit.current.queryOptions({
      refetchInterval: ({ state }) => (state.data?.state === "reading" ? POLL_MS : false),
    }),
  );
  const current = finished ?? kit.data;
  const screen = current && findScreen(current, searchParams.get("step"));
  useFocusOnChange(screen);

  // Here the address cannot choose the step. Left in place, it would hide what comes next.
  const ignored = searchParams.has("step") && (screen === "reading" || screen === "approved");
  useEffect(() => {
    if (ignored) window.history.replaceState(null, "", "/brand-kit");
  }, [ignored]);

  if (!current || !screen || brand.data === undefined) {
    return (
      <main className="flex min-h-svh flex-col items-center justify-center">
        {kit.isError || brand.isError ? (
          <LoadError
            retrying={kit.isFetching || brand.isFetching}
            onRetry={() => {
              void kit.refetch();
              void brand.refetch();
            }}
          />
        ) : (
          <Spinner aria-label={t("loading")} />
        )}
      </main>
    );
  }

  /** Changes only the address: loading the page again from the server would add nothing. */
  function open(step?: OpenStep) {
    // Without its name in the address, "Back" could not return to the step the user leaves.
    if (openSteps.some((name) => name === screen)) {
      window.history.replaceState(null, "", `/brand-kit?step=${screen}`);
    }
    window.history.pushState(null, "", step ? `/brand-kit?step=${step}` : "/brand-kit");
  }

  function finish(version: number) {
    setFinished(current!);
    toast.success(t("approved.title"), { description: t("approved.text", { version }) });
    void reload();
    router.replace("/home");
  }

  if (screen === "profile" || !brand.data) {
    return <ProfileStep brand={brand.data} onNext={() => open("upload")} />;
  }
  if (screen === "upload") {
    return (
      <UploadStep
        state={current.state}
        uploads={uploads}
        onBack={() => open("profile")}
        onNext={() => open()}
        onManual={() => open("manual")}
      />
    );
  }
  if (screen === "manual") {
    return (
      <ManualStep
        draft={draft}
        onDraftChange={(parts) => setDraft((all) => ({ ...all, ...parts }))}
        onBack={() => open("upload")}
        onApproved={finish}
      />
    );
  }
  switch (current.state) {
    case "reading":
      return <ReadingStep state={current} brand={brand.data} />;
    case "paused":
    case "failed":
      return (
        <StoppedStep
          state={current}
          onBack={() => open("upload")}
          onManual={() => open("manual")}
        />
      );
    case "review":
      return (
        <ReviewStep
          // A new proposal starts with a fresh page.
          key={current.brandKit.id}
          state={current}
          brand={brand.data}
          onBack={() => open("upload")}
          onApproved={finish}
        />
      );
    case "approved":
      return (
        <div className="flex min-h-svh flex-col">
          {appHeader}
          <ApprovedKit state={current} />
        </div>
      );
  }
}

/**
 * Starts every new screen at its title. The button that opened it is gone, and a keyboard or screen
 * reader user would otherwise start again at the top of the page.
 */
function useFocusOnChange(screen: string | undefined) {
  const last = useRef(screen);
  useEffect(() => {
    const changed = last.current !== undefined && last.current !== screen;
    last.current = screen;
    if (!changed) return;
    window.scrollTo(0, 0);
    if (document.activeElement === document.body) {
      document.getElementById(FRAME_TITLE)?.focus({ preventScroll: true });
    }
  }, [screen]);
}
