"use client";

import { useMutation } from "@tanstack/react-query";
import type { BrandFonts } from "@visora/api/contracts/brand";
import { type FontId, type FontUse, fontStyles, fonts as catalogue, getFont } from "@visora/fonts";
import "@visora/fonts/fonts.css";
import { Alert, AlertTitle } from "@visora/ui/components/alert";
import { FieldError } from "@visora/ui/components/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@visora/ui/components/select";
import { cn } from "@visora/ui/lib/utils";
import { TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import type { ChangeKit } from "./kit-draft";
import { EDIT_FORM, EditDialog, KitSection } from "./kit-section";
import { useSaveErrorText } from "./use-save-kit";

const uses = ["heading", "body"] as const satisfies FontUse[];

/** A label and its value, as in the font and the tone section. */
export const ROW = "grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-0";

function fontStyle(id: FontId, use: FontUse) {
  const { name, weights } = getFont(id);
  // Another weight than these gives a fake bold.
  return { fontFamily: name, fontWeight: use === "heading" && weights.includes(700) ? 700 : 400 };
}

export function FontSection({
  fonts,
  onChange,
  note,
  warn,
}: {
  fonts: BrandFonts;
  onChange: ChangeKit;
  note?: string | null;
  /** Whether an empty font is a problem to point out, or simply not filled in yet. */
  warn: boolean;
}) {
  const t = useTranslations("brandKit.fonts");
  const errorText = useSaveErrorText();
  const save = useMutation({ mutationFn: onChange });
  // A font that was missing keeps its picker, so it does not disappear under the user's hands.
  const [picked] = useState(() => uses.filter((use) => !fonts[use]));
  const missing = uses.filter((use) => !fonts[use]);
  const open = uses.filter((use) => picked.includes(use) || !fonts[use]);

  return (
    <KitSection
      title={t("title")}
      note={warn && missing.length > 0 ? t("toChoose", { count: missing.length }) : note}
      action={
        open.length < uses.length && (
          <EditDialog title={t("edit")} description={t("editDescription")} onChange={onChange}>
            {(submit) => <FontForm fonts={fonts} onSubmit={(next) => submit({ fonts: next })} />}
          </EditDialog>
        )
      }
    >
      {warn && missing.length > 0 && (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertTitle className="font-normal">
            {t(`missing.${missing.length === 2 ? "both" : missing[0]!}`)}
          </AlertTitle>
        </Alert>
      )}
      <dl className="flex flex-col gap-3">
        {uses.map((use) => {
          const font = fonts[use];
          return (
            <div key={use} className={ROW}>
              <dt className="text-muted-foreground">{t(use)}</dt>
              <dd className="flex min-w-0 flex-col gap-2">
                {open.includes(use) && (
                  <FontSelect
                    use={use}
                    value={font}
                    disabled={save.isPending}
                    invalid={warn && !font}
                    onChange={(id) => save.mutate({ fonts: { ...fonts, [use]: id } })}
                    className={cn("w-full", !warn && !font && "border-dashed border-border-strong")}
                  />
                )}
                {font && (
                  <div className="flex items-baseline justify-between gap-4">
                    <FontSample use={use} font={font} />
                    {!open.includes(use) && (
                      <span className="shrink-0 text-muted-foreground">{getFont(font).name}</span>
                    )}
                  </div>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {save.error && <FieldError>{errorText(save.error)}</FieldError>}
    </KitSection>
  );
}

function FontSample({ use, font }: { use: FontUse; font: FontId }) {
  const t = useTranslations("brandKit.fonts.samples");
  return (
    <p
      className={cn("min-w-0", use === "heading" ? "text-xl" : "text-base")}
      style={fontStyle(font, use)}
    >
      {t(use)}
    </p>
  );
}

function FontSelect({
  use,
  value,
  onChange,
  invalid = false,
  disabled,
  className,
}: {
  use: FontUse;
  value: FontId | null;
  onChange: (font: FontId) => void;
  invalid?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const t = useTranslations("brandKit.fonts");
  const suitable = catalogue.filter(
    ({ id, suits }) => id === value || suits.some((suited) => suited === use),
  );

  return (
    <Select value={value} disabled={disabled} onValueChange={(id) => id && onChange(id)}>
      <SelectTrigger
        aria-label={t(`label.${use}`)}
        aria-invalid={invalid || undefined}
        className={className}
      >
        <SelectValue>
          {(id: FontId | null) => (id ? getFont(id).name : t(`pick.${use}`))}
        </SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} className="max-h-80">
        {fontStyles.map((style) => {
          const group = suitable.filter((font) => font.style === style);
          return (
            group.length > 0 && (
              <SelectGroup key={style}>
                <SelectLabel>{t(`styles.${style}`)}</SelectLabel>
                {group.map(({ id, name }) => (
                  <SelectItem key={id} value={id}>
                    <span className="text-base" style={fontStyle(id, use)}>
                      {name}
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            )
          );
        })}
      </SelectContent>
    </Select>
  );
}

function FontForm({
  fonts,
  onSubmit,
}: {
  fonts: BrandFonts;
  onSubmit: (fonts: BrandFonts) => void;
}) {
  const t = useTranslations("brandKit.fonts");
  const [chosen, setChosen] = useState(fonts);

  return (
    <form
      id={EDIT_FORM}
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(chosen);
      }}
    >
      {uses.map((use) => {
        const font = chosen[use];
        return (
          <div key={use} className="flex flex-col gap-2">
            <p className="font-medium text-muted-foreground">{t(`label.${use}`)}</p>
            <FontSelect
              use={use}
              value={font}
              onChange={(id) => setChosen({ ...chosen, [use]: id })}
              className="w-full"
            />
            {font && <FontSample use={use} font={font} />}
          </div>
        );
      })}
    </form>
  );
}
