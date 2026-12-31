"use client";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { changeNoteSchema } from "@visora/api/contracts/approval";
import {
  MAX_REVISIONS,
  type PlanItem,
  type Revision,
  revisionReasons,
} from "@visora/api/contracts/campaign";
import { Alert, AlertTitle } from "@visora/ui/components/alert";
import { Button } from "@visora/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@visora/ui/components/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@visora/ui/components/field";
import { Textarea } from "@visora/ui/components/textarea";
import { CircleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { z } from "zod";

import { orpc } from "@/utils/orpc";

import { useDesignName } from "./use-design-name";
import { useProblemText } from "./use-problem-text";
import { useReloadCampaign } from "./use-reload-campaign";

const NOTE = "revision-note";
const MESSAGE = "revision-note-message";
const REASONS = "revision-reasons";

type Props = Pick<PlanItem, "title" | "format" | "revisionsLeft"> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Gets the focus once the note is sent, because the button that opened the dialog is gone. */
  cardId: string;
  campaignId: string;
  assetId: string;
  versionId: string;
};

/** Where the user says what the agent should change in one design. */
export function RevisionDialog({ open, onOpenChange, title, format, ...form }: Props) {
  const t = useTranslations("campaign.designs.revisionDialog");
  const name = useDesignName()({ title, format });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        closeLabel={t("close")}
        // Not `autoFocus`: the dialog could then not return the focus to the button that opened it.
        initialFocus={() => document.getElementById(NOTE)}
        className="sm:max-w-110"
      >
        <DialogHeader>
          <DialogTitle className="pr-6">{t("title", { name })}</DialogTitle>
          <DialogDescription>
            {t("description", { left: form.revisionsLeft, limit: MAX_REVISIONS })}
          </DialogDescription>
        </DialogHeader>
        {/* Closing the dialog removes the form, so it is empty the next time. */}
        <RevisionForm {...form} />
      </DialogContent>
    </Dialog>
  );
}

function RevisionForm({
  campaignId,
  assetId,
  versionId,
  cardId,
}: Omit<Props, "open" | "onOpenChange" | "title" | "format">) {
  const t = useTranslations("campaign.designs");
  const problemText = useProblemText();
  const reload = useReloadCampaign();
  const revise = useMutation(
    orpc.asset.revise.mutationOptions({
      ...reload,
      // The reload closes the dialog: the card has none while its design is being revised.
      onSuccess: async () => {
        await reload.onSuccess();
        document.getElementById(cardId)?.focus({ preventScroll: true });
      },
    }),
  );

  const form = useForm({
    defaultValues: { note: "", reasons: [] as Revision["reasons"] },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z
        .object({ note: z.string(), reasons: z.array(z.enum(revisionReasons)) })
        .refine(
          ({ note, reasons }) =>
            note.trim() === "" ? reasons.length > 0 : changeNoteSchema.safeParse(note).success,
          { path: ["note"], error: t("revisionDialog.tooShort", { min: 3 }) },
        ),
    },
    onSubmit: async ({ value: { note, reasons } }) => {
      const request = { note: note.trim() || null, reasons };
      // An error shows through `revise.error`.
      await revise.mutateAsync({ campaignId, assetId, versionId, request }).catch(() => {});
    },
    onSubmitInvalid: () => document.getElementById(NOTE)?.focus(),
  });
  const problem = problemText(revise.error);

  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      {problem && (
        <Alert variant="danger">
          <CircleAlertIcon />
          <AlertTitle className="font-normal text-danger-foreground">{problem}</AlertTitle>
        </Alert>
      )}
      <form.Field name="note">
        {(field) => {
          const { errors } = field.state.meta;
          const invalid = errors.length > 0;
          return (
            <Field data-invalid={invalid || undefined}>
              <FieldLabel htmlFor={NOTE}>{t("revisionDialog.label")}</FieldLabel>
              <Textarea
                id={NOTE}
                name={NOTE}
                rows={3}
                maxLength={changeNoteSchema.maxLength ?? undefined}
                placeholder={t("revisionDialog.placeholder")}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                aria-invalid={invalid || undefined}
                aria-describedby={MESSAGE}
              />
              {invalid ? (
                <FieldError id={MESSAGE} errors={errors.slice(0, 1)} />
              ) : (
                <FieldDescription id={MESSAGE}>{t("revisionDialog.hint")}</FieldDescription>
              )}
            </Field>
          );
        }}
      </form.Field>
      <form.Field name="reasons">
        {(field) => (
          <div role="group" aria-labelledby={REASONS} className="flex flex-col gap-1.5">
            <span id={REASONS} className="text-muted-foreground">
              {t("revisionDialog.reasons")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {revisionReasons.map((reason) => {
                const chosen = field.state.value.includes(reason);
                return (
                  <Button
                    key={reason}
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-pressed={chosen}
                    className="rounded-full px-2.5 aria-pressed:border-primary-accent aria-pressed:bg-primary-subtle"
                    onClick={() =>
                      field.handleChange(
                        chosen
                          ? field.state.value.filter((other) => other !== reason)
                          : [...field.state.value, reason],
                      )
                    }
                  >
                    {t(`reasons.${reason}`)}
                  </Button>
                );
              })}
            </div>
          </div>
        )}
      </form.Field>
      <DialogFooter>
        <DialogClose
          render={<Button type="button" variant="outline" disabled={revise.isPending} />}
        >
          {t("revisionDialog.cancel")}
        </DialogClose>
        <Button type="submit" loading={revise.isPending}>
          {t("revisionDialog.submit")}
        </Button>
      </DialogFooter>
    </form>
  );
}
