"use client";

import { revalidateLogic, useForm, useStore } from "@tanstack/react-form";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { EditableDesign } from "@visora/api/contracts/asset";
import type { DesignCheck, PlanItem } from "@visora/api/contracts/campaign";
import {
  type DesignContent,
  type DesignDoc,
  type PaletteRole,
  type TextLayer,
  type TextSlot,
  assetCopySchema,
  createDesign,
  paletteRoles,
  textSlots,
} from "@visora/design-doc";
import type { ImageSource } from "@visora/design-doc/draw";
import { Alert, AlertDescription, AlertTitle } from "@visora/ui/components/alert";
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
import { Spinner } from "@visora/ui/components/spinner";
import { Textarea } from "@visora/ui/components/textarea";
import { CircleAlertIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";

import { DesignCanvas } from "@/components/design-canvas";
import { LoadError } from "@/components/load-error";
import { focusFirstError } from "@/lib/focus-first-error";
import { poll } from "@/lib/poll";
import { client, orpc } from "@/utils/orpc";

import { DesignProblems } from "./design-notes";
import { useDesignName } from "./use-design-name";
import { useProblemText } from "./use-problem-text";
import { useReloadCampaign } from "./use-reload-campaign";

const { headline, subline, cta } = assetCopySchema.shape;
const MAX_LENGTH: Record<TextSlot, number | undefined> = {
  headline: headline.maxLength ?? undefined,
  subline: subline.unwrap().maxLength ?? undefined,
  cta: cta.unwrap().maxLength ?? undefined,
};

const PROBLEMS = "editor-problems";

/** The worker gave up, so the design is what it was before the edit. */
class NotChecked extends Error {}

type Colors = NonNullable<DesignContent["colors"]>;
type Values = Record<TextSlot, string> & { colors: Colors };

const toValues = ({ copy, colors = {} }: DesignContent): Values => ({
  headline: copy.headline,
  subline: copy.subline ?? "",
  cta: copy.cta ?? "",
  colors,
});

function toEdit({ headline, subline, cta, colors }: Values) {
  const copy: DesignContent["copy"] = { headline: headline.trim() };
  if (subline.trim()) copy.subline = subline.trim();
  if (cta.trim()) copy.cta = cta.trim();
  return { copy, colors };
}

const textOf = (doc: DesignDoc, slot: TextSlot) =>
  doc.layers.find((layer): layer is TextLayer => layer.type === "text" && layer.slot === slot);

type Props = {
  campaignId: string;
  item: PlanItem;
  onClose: () => void;
};

/** Where the user changes the texts of one design and their colours, and sees the result at once. */
export function DesignEditor({ campaignId, item, onClose }: Props) {
  const t = useTranslations("campaign.designs.editor");
  const name = useDesignName()(item);
  // From when the editor opened: while an edit is checked, the item has no design.
  const [approved] = useState(item.review === "approved");
  const [check] = useState(item.design?.check ?? null);
  const [dirty, setDirty] = useState(false);
  const { data, refetch, isFetching, isError } = useQuery(
    orpc.asset.design.queryOptions({
      input: { campaignId, assetId: item.id },
      // Another answer would have other links, and draw everything again.
      staleTime: Infinity,
      gcTime: 0,
    }),
  );

  return (
    <Dialog
      open
      onOpenChange={(open, { reason }) => {
        // A click beside the editor should not throw away what the user typed.
        if (!open && !(dirty && reason === "outside-press")) onClose();
      }}
    >
      <DialogContent
        closeLabel={t("close")}
        // The button that opened the editor may be gone after a change.
        finalFocus={() => document.getElementById(`design-${item.id}`)}
        className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-240"
      >
        <DialogHeader>
          <DialogTitle className="pr-6">{t("title", { name })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        {data ? (
          <EditorForm
            campaignId={campaignId}
            assetId={item.id}
            title={item.title}
            design={data}
            approved={approved}
            check={check}
            onDirtyChange={setDirty}
            onClose={onClose}
          />
        ) : isError ? (
          <LoadError onRetry={() => void refetch()} retrying={isFetching} />
        ) : (
          <div role="status" className="flex h-80 items-center justify-center gap-2">
            <Spinner aria-hidden />
            {t("loading")}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditorForm({
  campaignId,
  assetId,
  title,
  design: { versionId, doc, brand, images },
  approved,
  check,
  onDirtyChange,
  onClose,
}: {
  campaignId: string;
  assetId: string;
  title: string;
  design: EditableDesign;
  approved: boolean;
  /** What was wrong with the design when the editor opened. */
  check: DesignCheck | null;
  onDirtyChange: (dirty: boolean) => void;
  onClose: () => void;
}) {
  const t = useTranslations("campaign.designs.editor");
  const tDesigns = useTranslations("campaign.designs");
  const problemText = useProblemText();
  const reload = useReloadCampaign();
  const draw = (values: Values) =>
    createDesign({
      layoutKey: doc.layoutKey,
      content: { ...doc.content, ...toEdit(values) },
      brand,
    });
  /** The version the user edits. It moves on when a saved edit did not pass its check. */
  const [saved, setSaved] = useState(() => {
    const values = toValues(doc.content);
    return { versionId, values, design: draw(values), check };
  });
  const savedAgain = saved.versionId !== versionId;
  useEffect(() => {
    if (savedAgain) document.getElementById(PROBLEMS)?.focus();
  }, [savedAgain, saved.versionId]);

  const save = useMutation({
    mutationFn: async (values: Values) => {
      const input = { campaignId, assetId, versionId: saved.versionId, ...toEdit(values) };
      const edit = await client.asset.edit(input);
      // So the page behind shows the check too, also when the user closes the editor now.
      void reload.onSuccess();
      const result = await poll(async () => {
        // The edit is on its way, so a short break in the connection does not matter.
        const answer = await client.asset.editStatus({ ...input, ...edit }).catch(() => null);
        return answer?.status === "checking" ? null : answer;
      });
      if (result?.status === "failed") throw new NotChecked();
      // Without a check it still runs after two minutes.
      return { ...edit, values, design: draw(values), check: result?.check ?? null };
    },
    ...reload,
  });

  const form = useForm({
    defaultValues: saved.values,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        headline: z.string().trim().min(1, t("headlineRequired")),
        subline: z.string(),
        cta: z.string(),
        colors: z.custom<Colors>(),
      }),
    },
    onSubmit: async ({ value }) => {
      const long = textSlots.find((slot) => textOf(preview, slot)?.fits === false);
      if (long) return document.getElementById(long)?.focus();
      // An error shows through `save.error`.
      await save
        .mutateAsync(value, {
          // Not called once this editor is closed, so it cannot close the next one.
          onSuccess: (result) => {
            // The card of the design shows a check that still runs.
            if (!result.check || result.check.passed) onClose();
            else setSaved(result);
          },
        })
        .catch(() => {});
    },
    onSubmitInvalid: ({ formApi }) => focusFirstError(formApi.state.fieldMeta),
  });
  const values = useStore(form.store, (state) => state.values);
  const preview = draw(values);
  // Compares what is drawn: choosing the colour a text already has changes nothing.
  const dirty = JSON.stringify(preview.layers) !== JSON.stringify(saved.design.layers);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  const problem = save.error instanceof NotChecked ? t("failed") : problemText(save.error);

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:gap-6">
        <Preview doc={preview} brand={brand} images={images} title={title} />
        <div className="flex flex-col gap-4 lg:w-75 lg:shrink-0">
          {problem && (
            <Alert variant="danger">
              <CircleAlertIcon />
              <AlertTitle className="font-normal text-danger-foreground">{problem}</AlertTitle>
            </Alert>
          )}
          {saved.check?.passed === false && (
            <Alert id={PROBLEMS} tabIndex={-1} variant="warning" className="outline-none">
              <TriangleAlertIcon />
              <AlertTitle>{t("problems")}</AlertTitle>
              <AlertDescription>
                <DesignProblems problems={saved.check.problems} />
              </AlertDescription>
            </Alert>
          )}
          {textSlots.map((slot) => {
            const layer = textOf(preview, slot);
            const label = tDesigns(`slots.${slot}`);
            const messageId = `${slot}-message`;
            return (
              <div key={slot} className="flex flex-col gap-2">
                <form.Field name={slot}>
                  {(field) => {
                    const errors =
                      layer?.fits === false
                        ? [{ message: t("tooLong") }]
                        : field.state.meta.errors.slice(0, 1);
                    const invalid = errors.length > 0;
                    const hint = slot === "headline" ? null : t("canBeEmpty");
                    return (
                      <Field data-invalid={invalid || undefined}>
                        <FieldLabel htmlFor={slot}>{label}</FieldLabel>
                        <Textarea
                          id={slot}
                          name={slot}
                          rows={1}
                          className="min-h-8"
                          maxLength={MAX_LENGTH[slot]}
                          readOnly={save.isPending}
                          value={field.state.value}
                          onBlur={field.handleBlur}
                          // The design breaks the lines itself.
                          onChange={(event) =>
                            field.handleChange(event.target.value.replace(/\s*\n\s*/g, " "))
                          }
                          aria-invalid={invalid || undefined}
                          aria-describedby={invalid || hint ? messageId : undefined}
                        />
                        {invalid ? (
                          <FieldError id={messageId} errors={errors} />
                        ) : (
                          hint && <FieldDescription id={messageId}>{hint}</FieldDescription>
                        )}
                      </Field>
                    );
                  }}
                </form.Field>
                {layer && (
                  <form.Field name="colors">
                    {(field) => (
                      <ColorChoice
                        name={`${slot}-color`}
                        label={t("color", { slot: label })}
                        palette={brand.palette}
                        value={layer.color}
                        disabled={save.isPending}
                        onChange={(role) =>
                          field.handleChange({ ...field.state.value, [slot]: role })
                        }
                      />
                    )}
                  </form.Field>
                )}
              </div>
            );
          })}
          <div className="flex gap-2 rounded-md border p-3">
            <RefreshCwIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <div className="flex flex-col gap-0.5">
              <p className="font-medium">{t("recheck.title")}</p>
              <p className="text-muted-foreground">
                {t(approved && !savedAgain ? "recheck.approved" : "recheck.text")}
              </p>
            </div>
          </div>
        </div>
      </div>
      <DialogFooter className="items-center">
        <p role="status" className="text-muted-foreground sm:mr-auto">
          {save.isPending && t("checking")}
        </p>
        <DialogClose render={<Button type="button" variant="outline" />}>
          {/* Closing does not stop an edit that is on its way. */}
          {t(dirty && !save.isPending ? "cancel" : "close")}
        </DialogClose>
        <Button
          type="submit"
          loading={save.isPending}
          disabled={!dirty}
          focusableWhenDisabled={dirty}
        >
          {t("save")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The design as its PNG will look, as large as the space allows. */
function Preview({
  doc,
  brand,
  images,
  title,
}: Pick<EditableDesign, "doc" | "brand" | "images"> & { title: string }) {
  const t = useTranslations("campaign.designs");
  const [space, setSpace] = useState<{ width: number; height: number } | null>(null);
  const imageUrl = useMemo(
    () => (source: ImageSource) => {
      if (source.kind === "logo")
        return images[source.on === "dark" ? "logoOnDark" : "logoOnLight"];
      return images[source.kind] ?? "";
    },
    [images],
  );
  const scale = space && Math.min(space.width / doc.width, space.height / doc.height);

  return (
    <div className="z-10 -mx-4 bg-popover px-4 pb-2 max-lg:sticky max-lg:-top-4 max-lg:pt-2 lg:mx-0 lg:min-w-0 lg:flex-1 lg:p-0">
      <div
        className="flex h-[38svh] items-center justify-center lg:h-[min(66svh,40rem)]"
        ref={(element) => {
          if (!element) return;
          const observer = new ResizeObserver(() =>
            setSpace({ width: element.clientWidth, height: element.clientHeight }),
          );
          observer.observe(element);
          return () => observer.disconnect();
        }}
      >
        {scale && (
          <DesignCanvas
            doc={doc}
            brand={brand}
            imageUrl={imageUrl}
            width={Math.floor(doc.width * scale)}
            label={t("image", { title })}
          />
        )}
      </div>
    </div>
  );
}

/** The colours of the **Brand kit** for one text. */
function ColorChoice({
  name,
  label,
  palette,
  value,
  disabled,
  onChange,
}: {
  name: string;
  label: string;
  palette: EditableDesign["brand"]["palette"];
  value: PaletteRole;
  disabled: boolean;
  onChange: (role: PaletteRole) => void;
}) {
  return (
    <fieldset disabled={disabled} className="flex flex-wrap items-center gap-2.5">
      <legend className="sr-only">{label}</legend>
      {paletteRoles.map((role) => (
        <label
          key={role}
          title={palette[role].name}
          style={{ backgroundColor: palette[role].hex }}
          className="relative size-6 cursor-pointer rounded-md border ring-offset-2 ring-offset-popover has-checked:ring-2 has-checked:ring-primary-accent has-disabled:cursor-default has-focus-visible:outline-2 has-focus-visible:outline-offset-5 has-focus-visible:outline-ring"
        >
          <input
            type="radio"
            name={name}
            value={role}
            checked={value === role}
            onChange={() => onChange(role)}
            className="sr-only"
          />
          <span className="sr-only">{palette[role].name}</span>
        </label>
      ))}
    </fieldset>
  );
}
