"use client";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import {
  type PaletteInput,
  type PaletteRole,
  hexColorSchema,
  paletteColorSchema,
  paletteRoles,
} from "@visora/api/contracts/brand";
import { isReadable } from "@visora/design-doc/contrast";
import { Alert, AlertTitle } from "@visora/ui/components/alert";
import { FieldError } from "@visora/ui/components/field";
import { Input } from "@visora/ui/components/input";
import { PlusIcon, TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { z } from "zod";

import { focusFirstError } from "@/lib/focus-first-error";

import type { ChangeKit } from "./kit-draft";
import { EDIT_FORM, EditDialog, KitSection } from "./kit-section";

/** The class of the list around the colours. */
export const SWATCH_GRID = "grid grid-cols-3 gap-3 sm:grid-cols-5";

export function Swatch({ hex, name }: { hex: string; name?: string }) {
  return (
    <li className="flex min-w-0 flex-col gap-0.5">
      <div className="mb-1 h-14 rounded-md border" style={{ backgroundColor: hex }} />
      {name && <p className="truncate font-medium">{name}</p>}
      <p className="font-mono text-2xs text-muted-foreground">{hex}</p>
    </li>
  );
}

export function ColorSection({
  palette,
  onChange,
  note,
}: {
  palette: PaletteInput | null;
  onChange: ChangeKit;
  note?: string | null;
}) {
  const t = useTranslations("brandKit.colors");
  const [open, setOpen] = useState(false);

  return (
    <KitSection
      title={t("title")}
      note={note}
      action={
        <EditDialog
          title={t("edit")}
          description={t("editDescription")}
          filled={!!palette}
          open={open}
          onOpenChange={setOpen}
          onChange={onChange}
        >
          {(save) => <ColorForm palette={palette} onSubmit={(next) => save({ palette: next })} />}
        </EditDialog>
      }
    >
      <ul className={SWATCH_GRID}>
        {paletteRoles.map((role) =>
          palette ? (
            <Swatch key={role} {...palette[role]} />
          ) : (
            <li key={role} className="flex flex-col gap-1.5">
              <button
                type="button"
                aria-label={t("choose", { role: t(`roles.${role}`) })}
                onClick={() => setOpen(true)}
                className="flex h-14 items-center justify-center rounded-md border border-dashed border-border-strong transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                <PlusIcon className="size-3.5 text-muted-foreground" aria-hidden />
              </button>
              <p className="text-2xs text-muted-foreground">{t(`roles.${role}`)}</p>
            </li>
          ),
        )}
      </ul>
    </KitSection>
  );
}

/** What the user typed as a colour code; the "#" is optional. */
function toHex(typed: string) {
  const { data } = hexColorSchema.safeParse(`#${typed.trim().replace(/^#/, "")}`);
  return data ?? null;
}

const forEachRole = <Value,>(value: (role: PaletteRole) => Value) =>
  Object.fromEntries(paletteRoles.map((role) => [role, value(role)])) as Record<PaletteRole, Value>;

function ColorForm({
  palette,
  onSubmit,
}: {
  palette: PaletteInput | null;
  onSubmit: (palette: PaletteInput) => void;
}) {
  const t = useTranslations("brandKit.colors");
  const form = useForm({
    defaultValues: forEachRole((role) => ({
      hex: palette?.[role].hex ?? "",
      name: palette?.[role].name ?? "",
    })),
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object(
        forEachRole(() =>
          z.object({
            hex: z.string().refine((typed) => toHex(typed) !== null, t("hexInvalid")),
            name: z.string(),
          }),
        ),
      ),
    },
    onSubmit: ({ value }) =>
      onSubmit(
        forEachRole((role) => ({
          hex: toHex(value[role].hex)!,
          name: value[role].name.trim() || t(`roles.${role}`),
        })),
      ),
    onSubmitInvalid: ({ formApi }) => focusFirstError(formApi.state.fieldMeta),
  });

  return (
    <form
      id={EDIT_FORM}
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      {paletteRoles.map((role) => (
        <fieldset key={role} className="flex flex-col gap-1.5">
          <legend className="mb-1.5 font-medium text-muted-foreground">{t(`roles.${role}`)}</legend>
          <form.Field name={`${role}.hex`}>
            {(field) => {
              const { errors } = field.state.meta;
              const invalid = errors.length > 0;
              const hex = toHex(field.state.value);
              return (
                <>
                  <div className="grid grid-cols-[2rem_1fr_1.5fr] gap-2">
                    <span
                      className="relative size-8 overflow-hidden rounded-md border has-focus-visible:ring-2 has-focus-visible:ring-ring data-empty:border-dashed data-empty:border-border-strong"
                      data-empty={!hex || undefined}
                      style={{ backgroundColor: hex ?? undefined }}
                    >
                      {!hex && (
                        <PlusIcon
                          className="absolute inset-0 m-auto size-3.5 text-muted-foreground"
                          aria-hidden
                        />
                      )}
                      <input
                        type="color"
                        aria-label={t("pick")}
                        value={hex?.toLowerCase() ?? "#808080"}
                        onChange={(event) => field.handleChange(event.target.value.toUpperCase())}
                        className="absolute inset-0 size-full cursor-pointer opacity-0"
                      />
                    </span>
                    <Input
                      id={field.name}
                      name={field.name}
                      aria-label={t("hex")}
                      aria-invalid={invalid || undefined}
                      aria-describedby={invalid ? `${field.name}-message` : undefined}
                      placeholder="#2B1B12"
                      maxLength={7}
                      autoComplete="off"
                      spellCheck={false}
                      className="font-mono"
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                    />
                    <form.Field name={`${role}.name`}>
                      {(nameField) => (
                        <Input
                          name={nameField.name}
                          aria-label={t("name")}
                          placeholder={t("namePlaceholder")}
                          maxLength={paletteColorSchema.shape.name.maxLength ?? undefined}
                          autoComplete="off"
                          value={nameField.state.value}
                          onBlur={nameField.handleBlur}
                          onChange={(event) => nameField.handleChange(event.target.value)}
                        />
                      )}
                    </form.Field>
                  </div>
                  {invalid && (
                    <FieldError id={`${field.name}-message`} errors={errors.slice(0, 1)} />
                  )}
                </>
              );
            }}
          </form.Field>
        </fieldset>
      ))}
      <form.Subscribe
        selector={({ values }) => {
          const heading = toHex(values.headingOnDark.hex);
          const background = toHex(values.mainBackground.hex);
          return !!heading && !!background && !isReadable(heading, background);
        }}
      >
        {(hardToRead) =>
          hardToRead && (
            <Alert variant="warning">
              <TriangleAlertIcon />
              <AlertTitle className="font-normal">{t("hardToRead")}</AlertTitle>
            </Alert>
          )
        }
      </form.Subscribe>
    </form>
  );
}
