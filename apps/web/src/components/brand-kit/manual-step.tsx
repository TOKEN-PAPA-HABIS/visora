"use client";

import { ORPCError } from "@orpc/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { completeFontsSchema } from "@visora/api/contracts/brand";
import { Button } from "@visora/ui/components/button";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { toast } from "sonner";

import { orpc } from "@/utils/orpc";

import { ColorSection } from "./color-section";
import { FontSection } from "./font-section";
import { KIT_WIDTH, KitColumns } from "./kit-columns";
import { type ChangeKit, type KitDraft, useMissingText } from "./kit-draft";
import { KitPreview } from "./kit-preview";
import { LogoSection } from "./logo-section";
import { FRAME_HINT, FrameTitle, OnboardingFrame } from "./onboarding-frame";
import { ToneSection } from "./tone-section";
import { fileListOptions } from "./use-brand-uploads";
import { useKitChanges, useReloadKit } from "./use-save-kit";

/** Step 3 without the agent: the user fills in every part. Nothing is saved until the end. */
export function ManualStep({
  draft: filledIn,
  onDraftChange,
  onBack,
  onApproved,
}: {
  draft: KitDraft;
  /** Gets only the parts that change: a logo can arrive after the user has filled in more. */
  onDraftChange: (parts: Partial<KitDraft>) => void;
  onBack: () => void;
  onApproved: (version: number) => void;
}) {
  const t = useTranslations("onboarding");
  const reload = useReloadKit();
  const { uploading } = useKitChanges();
  // The logo of step 2 serves until the user picks another one.
  const uploaded = useQuery(fileListOptions("logo")).data?.[0] ?? null;
  const draft: KitDraft = {
    ...filledIn,
    logoOnDark: filledIn.logoOnDark ?? uploaded,
    logoOnLight: filledIn.logoOnLight ?? uploaded,
  };
  const missing = useMissingText(draft);

  const create = useMutation(
    orpc.brandKit.createManually.mutationOptions({
      onSuccess: ({ version }) => onApproved(version),
      onError: (error) => {
        void reload();
        const gone =
          error instanceof ORPCError && error.defined && error.code === "MEDIA_NOT_FOUND";
        if (gone) onDraftChange({ logoOnDark: null, logoOnLight: null });
        toast.error(t(gone ? "manual.logoGone" : "actionFailed"));
      },
    }),
  );
  const leaving = create.isPending || create.isSuccess;

  const change: ChangeKit = async (parts) => onDraftChange(parts);

  function submit() {
    const { logoOnDark, logoOnLight, palette, tone } = draft;
    if (!logoOnDark || !logoOnLight || !palette || !tone) return;
    create.mutate({
      palette,
      tone,
      fonts: completeFontsSchema.parse(draft.fonts),
      logoOnDarkMediaId: logoOnDark.id,
      logoOnLightMediaId: logoOnLight.id,
    });
  }

  return (
    <OnboardingFrame
      step="kit"
      onBack={leaving ? undefined : onBack}
      className={KIT_WIDTH}
      exit={
        <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/home" />}>
          {t("exit")}
        </Button>
      }
      hint={uploading ? t("upload.waiting") : missing}
      actions={
        <Button
          aria-describedby={FRAME_HINT}
          disabled={!!missing || uploading}
          loading={leaving}
          onClick={submit}
        >
          {t(create.isSuccess ? "openingHome" : "review.approve")}
        </Button>
      }
    >
      <KitColumns
        header={
          <FrameTitle title={t("manual.title")} className="text-lg">
            {t("manual.description")}
          </FrameTitle>
        }
        preview={<KitPreview draft={draft} />}
      >
        <LogoSection draft={draft} onChange={change} />
        <ColorSection palette={draft.palette} onChange={change} />
        <FontSection fonts={draft.fonts} onChange={change} warn={false} />
        <ToneSection tone={draft.tone} onChange={change} />
      </KitColumns>
    </OnboardingFrame>
  );
}
