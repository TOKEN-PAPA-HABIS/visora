"use client";

import { ORPCError } from "@orpc/client";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Brand } from "@visora/api/contracts/brand";
import { type BrandKitState, MAX_REREADS_PER_DAY } from "@visora/api/contracts/brand-kit";
import { Button } from "@visora/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@visora/ui/components/dialog";
import { RefreshCwIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";

import { orpc } from "@/utils/orpc";

import { ColorSection } from "./color-section";
import { FontSection } from "./font-section";
import { KIT_WIDTH, KitColumns } from "./kit-columns";
import { useMissingText } from "./kit-draft";
import { KitPreview } from "./kit-preview";
import { LogoSection } from "./logo-section";
import { FRAME_HINT, FrameTitle, OnboardingFrame } from "./onboarding-frame";
import { ToneSection } from "./tone-section";
import { useSaveKit } from "./use-save-kit";

/** Step 3 when the proposal is ready: check it, change it and approve it. */
export function ReviewStep({
  state: { brandKit, approvalId, pastPostCount, rereadsLeft },
  brand,
  onBack,
  onApproved,
}: {
  state: Extract<BrandKitState, { state: "review" }>;
  brand: Brand;
  onBack: () => void;
  onApproved: (version: number) => void;
}) {
  const t = useTranslations("onboarding");
  const queryClient = useQueryClient();
  const missing = useMissingText(brandKit);
  const save = useSaveKit();
  const saving = useIsMutating({ predicate: isSavingKit }) > 0;

  const approve = useMutation(
    orpc.approval.decide.mutationOptions({
      onSuccess: () => onApproved(brandKit.version),
      onError: () => {
        void queryClient.invalidateQueries({ queryKey: orpc.brandKit.current.key() });
        toast.error(t("actionFailed"));
      },
    }),
  );
  // Until Home opens, a second click has nothing left to approve.
  const leaving = approve.isPending || approve.isSuccess;

  return (
    <OnboardingFrame
      step="kit"
      onBack={leaving ? undefined : onBack}
      className={KIT_WIDTH}
      hint={missing ?? (rereadsLeft === 0 ? t("review.noRereads") : null)}
      actions={
        <>
          <RereadDialog left={rereadsLeft} disabled={leaving} />
          <Button
            aria-describedby={FRAME_HINT}
            disabled={!!missing || saving}
            loading={leaving}
            onClick={() => approve.mutate({ approvalId, decision: "approved" })}
          >
            {t(approve.isSuccess ? "openingHome" : "review.approve")}
          </Button>
        </>
      }
    >
      <KitColumns
        header={
          <FrameTitle title={t("review.title", { brand: brand.name })} className="text-lg">
            {t("review.description", { count: pastPostCount })}
          </FrameTitle>
        }
        preview={<KitPreview draft={brandKit} />}
      >
        <LogoSection draft={brandKit} onChange={save.mutateAsync} note={t("notes.logo")} />
        <ColorSection
          palette={brandKit.palette}
          onChange={save.mutateAsync}
          note={t("notes.colors", { count: pastPostCount })}
        />
        <FontSection
          fonts={brandKit.fonts}
          onChange={save.mutateAsync}
          note={t("notes.fonts")}
          warn
        />
        <ToneSection
          tone={brandKit.tone}
          onChange={save.mutateAsync}
          note={t("notes.tone", { count: pastPostCount })}
        />
      </KitColumns>
    </OnboardingFrame>
  );
}

const isSavingKit = ({ options }: { options: { scope?: { id: string } } }) =>
  options.scope?.id === "brand-kit";

/** "Baca ulang": the user agrees first, because their changes go with the old proposal. */
function RereadDialog({ left, disabled }: { left: number; disabled: boolean }) {
  const t = useTranslations("onboarding.reread");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const reload = () => queryClient.invalidateQueries({ queryKey: orpc.brandKit.current.key() });

  const reread = useMutation(
    orpc.brandKit.reread.mutationOptions({
      onSuccess: reload,
      onError: (error) => {
        void reload();
        setOpen(false);
        const code = error instanceof ORPCError && error.defined ? error.code : null;
        toast.error(
          code === "FILES_MISSING"
            ? t("filesMissing")
            : code === "REREAD_LIMIT"
              ? t("limit")
              : t("failed"),
        );
      },
    }),
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !reread.isPending && setOpen(next)}>
      <DialogTrigger
        disabled={disabled || left === 0}
        render={<Button variant="outline" aria-describedby={FRAME_HINT} />}
      >
        <RefreshCwIcon />
        {t("open")}
      </DialogTrigger>
      <DialogContent closeLabel={t("cancel")}>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t("description")} {t("left", { left, limit: MAX_REREADS_PER_DAY })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" disabled={reread.isPending} />}>
            {t("cancel")}
          </DialogClose>
          <Button loading={reread.isPending} onClick={() => reread.mutate({})}>
            {t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
