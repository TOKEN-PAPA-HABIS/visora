"use client";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { type BrandTone, brandToneSchema } from "@visora/api/contracts/brand";
import { Field, FieldDescription, FieldError, FieldLabel } from "@visora/ui/components/field";
import { Textarea } from "@visora/ui/components/textarea";
import { useTranslations } from "next-intl";
import { z } from "zod";

import { FormField } from "@/components/form-field";
import { focusFirstError } from "@/lib/focus-first-error";

import { ROW } from "./font-section";
import type { ChangeKit } from "./kit-draft";
import { EDIT_FORM, EditDialog, KitSection } from "./kit-section";

export const toneRows = ["tone", "address", "emoji", "avoid"] as const;
const texts = ["tone", "address", "emoji"] as const;
const MAX_LENGTH = brandToneSchema.shape.tone.maxLength ?? undefined;
const MAX_AVOID = 10;

export function ToneSection({
  tone,
  onChange,
  note,
}: {
  tone: BrandTone | null;
  onChange: ChangeKit;
  note?: string | null;
}) {
  const t = useTranslations("brandKit.tone");

  return (
    <KitSection
      title={t("title")}
      note={note}
      action={
        <EditDialog
          title={t("edit")}
          description={t("editDescription")}
          filled={!!tone}
          onChange={onChange}
        >
          {(save) => <ToneForm tone={tone} onSubmit={(next) => save({ tone: next })} />}
        </EditDialog>
      }
    >
      <dl className="flex flex-col gap-3">
        {toneRows.map((row) => {
          const value =
            row === "avoid" ? tone?.avoid.join("; ") || (tone && t("nothing")) : tone?.[row];
          return (
            <div key={row} className={ROW}>
              <dt className="self-start text-muted-foreground">{t(`rows.${row}`)}</dt>
              <dd className={value ? undefined : "text-muted-foreground"}>{value || t("empty")}</dd>
            </div>
          );
        })}
      </dl>
    </KitSection>
  );
}

const toLines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

function ToneForm({
  tone,
  onSubmit,
}: {
  tone: BrandTone | null;
  onSubmit: (tone: BrandTone) => void;
}) {
  const t = useTranslations("brandKit.tone");
  const form = useForm({
    defaultValues: {
      tone: tone?.tone ?? "",
      address: tone?.address ?? "",
      emoji: tone?.emoji ?? "",
      avoid: tone?.avoid.join("\n") ?? "",
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        tone: z.string().trim().min(1, t("errors.tone")),
        address: z.string().trim().min(1, t("errors.address")),
        emoji: z.string().trim().min(1, t("errors.emoji")),
        avoid: z
          .string()
          .refine(
            (text) => brandToneSchema.shape.avoid.safeParse(toLines(text)).success,
            t("errors.avoid", { lines: MAX_AVOID, length: MAX_LENGTH ?? 0 }),
          ),
      }),
    },
    onSubmit: ({ value }) =>
      onSubmit(brandToneSchema.parse({ ...value, avoid: toLines(value.avoid) })),
    onSubmitInvalid: ({ formApi }) => focusFirstError(formApi.state.fieldMeta),
  });

  return (
    <form
      id={EDIT_FORM}
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      {texts.map((name) => (
        <form.Field key={name} name={name}>
          {(field) => (
            <FormField
              field={field}
              label={t(`rows.${name}`)}
              placeholder={t(`placeholders.${name}`)}
              maxLength={MAX_LENGTH}
              autoComplete="off"
            />
          )}
        </form.Field>
      ))}
      <form.Field name="avoid">
        {(field) => {
          const { errors } = field.state.meta;
          const invalid = errors.length > 0;
          return (
            <Field data-invalid={invalid || undefined}>
              <FieldLabel htmlFor={field.name}>{t("rows.avoid")}</FieldLabel>
              <Textarea
                id={field.name}
                name={field.name}
                placeholder={t("placeholders.avoid")}
                aria-invalid={invalid || undefined}
                aria-describedby="avoid-message"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
              />
              {invalid ? (
                <FieldError id="avoid-message" errors={errors.slice(0, 1)} />
              ) : (
                <FieldDescription id="avoid-message">{t("avoidHint")}</FieldDescription>
              )}
            </Field>
          );
        }}
      </form.Field>
    </form>
  );
}
