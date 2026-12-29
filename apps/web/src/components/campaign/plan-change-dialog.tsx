"use client";

import { ORPCError } from "@orpc/client";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { changeNoteSchema } from "@visora/api/contracts/approval";
import { MAX_PLAN_CHANGES } from "@visora/api/contracts/campaign";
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
import { useEffect } from "react";
import { z } from "zod";

import { orpc } from "@/utils/orpc";

import { useReloadCampaign } from "./use-reload-campaign";

const NOTE_ID = "plan-change-note";
const NOTE_MESSAGE_ID = "plan-change-note-message";

export function PlanChangeDialog({
  open,
  approvalId,
  changesLeft,
  onOpenChange,
}: {
  open: boolean;
  approvalId: string;
  changesLeft: number;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("campaign.plan.changeDialog");
  const reload = useReloadCampaign();

  const submit = useMutation(
    orpc.approval.decide.mutationOptions({
      onSuccess: async () => {
        await reload.onSuccess();
        onOpenChange(false);
      },
      onError: reload.onError,
    }),
  );

  const form = useForm({
    defaultValues: { note: "" },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        note: z
          .string()
          .refine((value) => changeNoteSchema.safeParse(value).success, t("tooShort", { min: 3 })),
      }),
    },
    onSubmit: async ({ value }) => {
      await submit
        .mutateAsync({ approvalId, decision: "rejected", note: value.note.trim() })
        .catch(() => {});
    },
    onSubmitInvalid: () => document.getElementById(NOTE_ID)?.focus(),
  });

  useEffect(() => {
    if (!open) return;
    form.reset({ note: "" });
    submit.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const errorMessage = submit.error
    ? submit.error instanceof ORPCError && submit.error.defined
      ? submit.error.code === "PLAN_CHANGE_LIMIT"
        ? t("errors.limit", { limit: MAX_PLAN_CHANGES })
        : t("errors.stale")
      : t("errors.unknown")
    : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (submit.isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        closeLabel={t("close")}
        // Not `autoFocus`: the dialog could then not return the focus to the button that opened it.
        initialFocus={() => document.getElementById(NOTE_ID)}
        className="sm:max-w-110"
      >
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t("description", { left: changesLeft, limit: MAX_PLAN_CHANGES })}
          </DialogDescription>
        </DialogHeader>

        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          {errorMessage && (
            <Alert variant="danger">
              <CircleAlertIcon />
              <AlertTitle className="font-normal text-danger-foreground">{errorMessage}</AlertTitle>
            </Alert>
          )}

          <form.Field name="note">
            {(field) => {
              const { errors } = field.state.meta;
              const invalid = errors.length > 0;
              return (
                <Field data-invalid={invalid || undefined}>
                  <FieldLabel htmlFor={NOTE_ID}>{t("label")}</FieldLabel>
                  <Textarea
                    id={NOTE_ID}
                    name={NOTE_ID}
                    rows={3}
                    maxLength={500}
                    placeholder={t("placeholder")}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                    aria-invalid={invalid || undefined}
                    aria-describedby={NOTE_MESSAGE_ID}
                  />
                  {invalid ? (
                    <FieldError id={NOTE_MESSAGE_ID} errors={errors.slice(0, 1)} />
                  ) : (
                    <FieldDescription id={NOTE_MESSAGE_ID}>{t("hint")}</FieldDescription>
                  )}
                </Field>
              );
            }}
          </form.Field>

          <DialogFooter>
            <DialogClose
              render={<Button type="button" variant="outline" disabled={submit.isPending} />}
            >
              {t("cancel")}
            </DialogClose>
            <Button type="submit" loading={submit.isPending}>
              {t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
