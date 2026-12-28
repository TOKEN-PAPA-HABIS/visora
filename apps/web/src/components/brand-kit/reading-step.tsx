"use client";

import type { Brand } from "@visora/api/contracts/brand";
import { type BrandKitState } from "@visora/api/contracts/brand-kit";
import { brandKitTools } from "@visora/api/contracts/agent-run";
import { Button } from "@visora/ui/components/button";
import { Progress } from "@visora/ui/components/progress";
import { Skeleton } from "@visora/ui/components/skeleton";
import { useTranslations } from "next-intl";

import { Swatch, SWATCHES } from "./color-section";
import { ROW } from "./font-section";
import { KIT_WIDTH, KitColumns } from "./kit-columns";
import { emptyDraft } from "./kit-draft";
import { KitPreview } from "./kit-preview";
import { KitSection } from "./kit-section";
import { LogoOnBackground } from "./logo-section";
import { FRAME_HINT, FrameTitle, OnboardingFrame } from "./onboarding-frame";
import { toneRows } from "./tone-section";

const COLORS = 5;

/** Step 3 while the agent reads. It shows every part as soon as the agent has it. */
export function ReadingStep({
  state: { stage, found, pastPostCount },
  brand,
}: {
  state: Extract<BrandKitState, { state: "reading" }>;
  brand: Brand;
}) {
  const t = useTranslations("onboarding");
  const tKit = useTranslations("brandKit");
  const step = brandKitTools.indexOf(stage) + 1;
  const { logoOnDark, logoOnLight, colors } = found;

  return (
    <OnboardingFrame
      step="kit"
      className={KIT_WIDTH}
      hint={t("reading.wait")}
      actions={
        <Button disabled aria-describedby={FRAME_HINT}>
          {t("review.approve")}
        </Button>
      }
    >
      <KitColumns
        header={
          <div className="flex flex-col gap-3">
            <FrameTitle title={t("review.title", { brand: brand.name })} className="text-lg">
              {t("reading.description", { count: pastPostCount })}
            </FrameTitle>
            <div className="flex items-center gap-2.5">
              <Progress
                value={step}
                max={brandKitTools.length}
                aria-label={t("reading.progress")}
                className="w-50"
              />
              <p role="status" className="text-muted-foreground">
                {t("reading.stage", {
                  step,
                  total: brandKitTools.length,
                  name: t(`reading.stages.${stage}`),
                })}
              </p>
            </div>
          </div>
        }
        preview={
          <KitPreview
            draft={emptyDraft}
            empty={<Skeleton className="aspect-4/5 w-full max-w-88" />}
          />
        }
      >
        <KitSection title={tKit("logo.title")} note={logoOnDark && t("notes.logo")}>
          <div className="grid gap-3 sm:grid-cols-2">
            {logoOnDark || logoOnLight ? (
              <>
                {logoOnDark && (
                  <LogoOnBackground tile="logoOnDark" logo={logoOnDark} palette={null} />
                )}
                {logoOnLight && (
                  <LogoOnBackground tile="logoOnLight" logo={logoOnLight} palette={null} />
                )}
              </>
            ) : (
              <>
                <Skeleton className="h-22" />
                <Skeleton className="h-22" />
              </>
            )}
          </div>
        </KitSection>
        <KitSection title={tKit("colors.title")}>
          <ul className={SWATCHES}>
            {colors
              ? colors.slice(0, COLORS).map(({ hex }) => <Swatch key={hex} hex={hex} />)
              : Array.from({ length: COLORS }, (_, index) => (
                  <li key={index}>
                    <Skeleton className="h-14" />
                  </li>
                ))}
          </ul>
        </KitSection>
        <KitSection title={tKit("fonts.title")}>
          <Placeholders labels={[tKit("fonts.heading"), tKit("fonts.body")]} />
        </KitSection>
        <KitSection title={tKit("tone.title")}>
          <Placeholders labels={toneRows.map((row) => tKit(`tone.rows.${row}`))} />
        </KitSection>
      </KitColumns>
    </OnboardingFrame>
  );
}

function Placeholders({ labels }: { labels: string[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {labels.map((label) => (
        <li key={label} className={ROW}>
          <span className="text-muted-foreground">{label}</span>
          <Skeleton className="h-4 w-40" />
        </li>
      ))}
    </ul>
  );
}
