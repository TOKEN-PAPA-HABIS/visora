import { Button } from "@visora/ui/components/button";
import { cn } from "@visora/ui/lib/utils";
import { CheckIcon, ChevronLeftIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { Fragment } from "react";

import { Logo } from "@/components/logo";

const steps = ["profile", "upload", "kit"] as const;

/** The id of the text beside the main button; it says why the button is disabled. */
export const FRAME_HINT = "onboarding-hint";
/** The id of the page title, which takes the focus when the step changes. */
export const FRAME_TITLE = "onboarding-title";

/** The page around every onboarding step: the steps above, and the way back and forward below. */
export function OnboardingFrame({
  step,
  exit,
  hint,
  actions,
  onBack,
  className,
  children,
}: {
  step: (typeof steps)[number];
  /** Replaces the "Simpan & keluar" link of a step where not everything is saved. */
  exit?: React.ReactNode;
  /** What the user still has to do. Without it, the number of the step shows. */
  hint?: string | null;
  /** The buttons at the end of the footer, the main one last. */
  actions: React.ReactNode;
  onBack?: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const t = useTranslations("onboarding");
  const current = steps.indexOf(step);

  return (
    <div className="flex min-h-svh flex-col">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-y-2 border-b bg-card px-4 py-3 sm:h-14 sm:px-6 sm:py-0 md:grid md:grid-cols-[1fr_auto_1fr]">
        <Logo />
        <ol
          aria-label={t("stepsLabel")}
          className="flex items-center gap-2 max-md:order-last max-md:w-full max-md:justify-between"
        >
          {steps.map((name, index) => (
            <Fragment key={name}>
              {index > 0 && (
                <li aria-hidden className="h-px min-w-2 flex-1 bg-border md:w-8 md:flex-none" />
              )}
              <li
                aria-current={index === current ? "step" : undefined}
                className="flex items-center gap-1.5 text-muted-foreground aria-[current]:font-medium aria-[current]:text-foreground"
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex size-5 items-center justify-center rounded-full text-2xs font-medium",
                    index < current && "bg-success-solid text-primary-foreground",
                    index === current && "bg-primary text-primary-foreground",
                    index > current && "bg-emphasis",
                  )}
                >
                  {index < current ? <CheckIcon className="size-3" /> : index + 1}
                </span>
                {t(`steps.${name}`)}
                {index < current && <span className="sr-only">{t("stepDone")}</span>}
              </li>
            </Fragment>
          ))}
        </ol>
        <div className="justify-self-end">
          {exit ?? (
            <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/home" />}>
              {t("saveAndExit")}
            </Button>
          )}
        </div>
      </header>

      <main className={cn("isolate mx-auto w-full max-w-148 flex-1 px-4 py-8 sm:py-12", className)}>
        {children}
      </main>

      <footer className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-2 border-t bg-card px-4 py-3 sm:h-16 sm:flex-nowrap sm:px-6 sm:py-0">
        {onBack && (
          <Button variant="ghost" className="mr-auto" onClick={onBack}>
            <ChevronLeftIcon />
            {t("back")}
          </Button>
        )}
        <p
          id={FRAME_HINT}
          role="status"
          className="text-right text-2xs text-balance text-muted-foreground max-sm:order-first max-sm:w-full max-sm:text-left"
        >
          {hint ?? t("stepOf", { step: current + 1, total: steps.length })}
        </p>
        {actions}
      </footer>
    </div>
  );
}

export function FrameTitle({
  title,
  children,
  className,
}: {
  title: string;
  /** The opening paragraph. */
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <h1
        id={FRAME_TITLE}
        tabIndex={-1}
        className={cn("text-xl font-semibold text-balance outline-none", className)}
      >
        {title}
      </h1>
      <p className="text-sm text-pretty text-muted-foreground">{children}</p>
    </div>
  );
}
