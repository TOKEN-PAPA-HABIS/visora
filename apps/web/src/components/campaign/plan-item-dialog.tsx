"use client";

import { ORPCError } from "@orpc/client";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  MAX_PLAN_ITEMS,
  type PlanItem,
  type PlanItemInput,
  formatKeySchema,
} from "@visora/api/contracts/campaign";
import { type FormatKey, formats } from "@visora/design-doc/formats";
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
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@visora/ui/components/field";
import { Input } from "@visora/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@visora/ui/components/select";
import { Textarea } from "@visora/ui/components/textarea";
import { CircleAlertIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { FormField } from "@/components/form-field";
import { focusFirstError } from "@/lib/focus-first-error";
import { orpc } from "@/utils/orpc";

import { fromDateTimeLocal, toDateTimeLocal } from "./plan-date";
import { useReloadCampaign } from "./use-reload-campaign";

const NO_PRODUCT = "__none__";
const formatKeys = Object.keys(formats) as FormatKey[];

type ServerErrorCode =
  | "PUBLISH_TIME_PAST"
  | "PLAN_FULL"
  | "PLAN_NOT_IN_REVIEW"
  | "PRODUCT_NOT_FOUND"
  | "PLAN_ITEM_NOT_FOUND"
  | "unknown";

function toServerError(error: Error | null): ServerErrorCode | null {
  if (!error) return null;
  if (!(error instanceof ORPCError && error.defined)) return "unknown";
  switch (error.code) {
    case "PUBLISH_TIME_PAST":
    case "PLAN_FULL":
    case "PLAN_NOT_IN_REVIEW":
    case "PRODUCT_NOT_FOUND":
    case "PLAN_ITEM_NOT_FOUND":
      return error.code;
    default:
      return "unknown";
  }
}

export function PlanItemDialog({
  open,
  campaignId,
  item,
  focusSchedule = false,
  onOpenChange,
}: {
  open: boolean;
  campaignId: string;
  /** When set, edits this plan item; when null, adds a new item. */
  item: PlanItem | null;
  /** Focuses the publish time field when opened from "Add publish time". */
  focusSchedule?: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("campaign.plan.itemDialog");
  const tFormats = useTranslations("campaign.designs.formats");

  const { data: products = [] } = useQuery(
    orpc.product.list.queryOptions({
      enabled: open,
    }),
  );

  const reload = useReloadCampaign();

  const add = useMutation(
    orpc.campaign.addItem.mutationOptions({
      onSuccess: async () => {
        await reload.onSuccess();
        toast.success(t("toast.added"));
        onOpenChange(false);
      },
      onError: reload.onError,
    }),
  );

  const save = useMutation(
    orpc.campaign.saveItem.mutationOptions({
      onSuccess: async () => {
        await reload.onSuccess();
        toast.success(t("toast.saved"));
        onOpenChange(false);
      },
      onError: reload.onError,
    }),
  );

  const isEditing = item !== null;
  const savedPublishAt = toDateTimeLocal(item?.publishAt ?? null);
  const mutation = isEditing ? save : add;

  const form = useForm({
    defaultValues: {
      title: item?.title ?? "",
      format: (item?.format ?? "feed") as FormatKey,
      headline: item?.copy.headline ?? "",
      subline: item?.copy.subline ?? "",
      cta: item?.copy.cta ?? "",
      caption: item?.caption ?? "",
      productId: item?.product?.id ?? NO_PRODUCT,
      publishAt: savedPublishAt,
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        title: z
          .string()
          .trim()
          .min(1, t("errors.titleRequired"))
          .max(80, t("errors.tooLong", { max: 80 })),
        format: formatKeySchema,
        headline: z
          .string()
          .trim()
          .min(1, t("errors.headlineRequired"))
          .max(200, t("errors.tooLong", { max: 200 })),
        subline: z
          .string()
          .trim()
          .max(300, t("errors.tooLong", { max: 300 })),
        cta: z
          .string()
          .trim()
          .max(60, t("errors.tooLong", { max: 60 })),
        caption: z
          .string()
          .trim()
          .max(2200, t("errors.tooLong", { max: 2200 })),
        productId: z.string(),
        publishAt: z.string().superRefine((raw, ctx) => {
          // A saved time may have passed by now. That is no reason to refuse a change of the text.
          if (!raw || raw === savedPublishAt) return;
          const date = fromDateTimeLocal(raw);
          if (!date) {
            ctx.addIssue({ code: "custom", message: t("errors.publishAtInvalid") });
            return;
          }
          if (date < new Date()) {
            ctx.addIssue({ code: "custom", message: t("errors.PUBLISH_TIME_PAST") });
          }
        }),
      }),
    },
    onSubmit: async ({ value }) => {
      const subline = value.subline.trim();
      const cta = value.cta.trim();
      const caption = value.caption.trim();
      const payload: PlanItemInput = {
        title: value.title.trim(),
        format: value.format,
        copy: {
          headline: value.headline.trim(),
          ...(subline ? { subline } : {}),
          ...(cta ? { cta } : {}),
        },
        caption: caption || null,
        productId: value.productId === NO_PRODUCT ? null : value.productId,
        publishAt: fromDateTimeLocal(value.publishAt),
      };

      if (item) {
        const { publishAt, ...changes } = payload;
        await save
          .mutateAsync({
            campaignId,
            itemId: item.id,
            // The server refuses a time in the past, so an unchanged one stays out.
            changes: value.publishAt === savedPublishAt ? changes : { ...changes, publishAt },
          })
          .catch(() => {});
      } else {
        await add.mutateAsync({ campaignId, item: payload }).catch(() => {});
      }
    },
    onSubmitInvalid: ({ formApi }) => focusFirstError(formApi.state.fieldMeta),
  });

  useEffect(() => {
    if (!open) return;
    form.reset({
      title: item?.title ?? "",
      format: (item?.format ?? "feed") as FormatKey,
      headline: item?.copy.headline ?? "",
      subline: item?.copy.subline ?? "",
      cta: item?.copy.cta ?? "",
      caption: item?.caption ?? "",
      productId: item?.product?.id ?? NO_PRODUCT,
      publishAt: savedPublishAt,
    });
    add.reset();
    save.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item?.id]);

  // Include the currently linked product even if product.list hasn't loaded yet or uses placeholder data.
  const productOptions =
    item?.product && !products.some((p) => p.id === item.product!.id)
      ? [{ id: item.product.id, name: item.product.name }, ...products]
      : products;

  const errorCode = toServerError(mutation.error);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (mutation.isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        closeLabel={t("close")}
        // Not `autoFocus`: the dialog could then not return the focus to the button that opened it.
        initialFocus={() => document.getElementById(focusSchedule ? "publishAt" : "title")}
        className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-130"
      >
        <DialogHeader>
          <DialogTitle>{isEditing ? t("editTitle") : t("addTitle")}</DialogTitle>
          <DialogDescription>
            {isEditing ? t("editDescription") : t("addDescription")}
          </DialogDescription>
        </DialogHeader>

        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          {errorCode && (
            <Alert variant="danger">
              <CircleAlertIcon />
              <AlertTitle className="font-normal text-danger-foreground">
                {t(`errors.${errorCode}`, { max: MAX_PLAN_ITEMS })}
              </AlertTitle>
            </Alert>
          )}

          <FieldGroup>
            <form.Field name="title">
              {(field) => (
                <FormField
                  field={field}
                  label={t("fields.title")}
                  placeholder={t("fields.titlePlaceholder")}
                  maxLength={80}
                />
              )}
            </form.Field>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <form.Field name="format">
                {(field) => (
                  <Field>
                    <FieldLabel htmlFor="item-format">{t("fields.format")}</FieldLabel>
                    <Select
                      value={field.state.value}
                      onValueChange={(value) => {
                        if (value) field.handleChange(value as FormatKey);
                      }}
                    >
                      <SelectTrigger id="item-format" className="w-full">
                        <SelectValue>{tFormats(field.state.value)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {formatKeys.map((key) => (
                          <SelectItem key={key} value={key}>
                            {tFormats(key)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}
              </form.Field>

              <form.Field name="productId">
                {(field) => {
                  const selectedName =
                    field.state.value === NO_PRODUCT
                      ? t("fields.noProduct")
                      : (productOptions.find((p) => p.id === field.state.value)?.name ??
                        t("fields.noProduct"));
                  const photoRejected =
                    products.find((p) => p.id === field.state.value)?.photo.check.status ===
                    "rejected";
                  return (
                    <Field>
                      <FieldLabel htmlFor="item-product">{t("fields.product")}</FieldLabel>
                      <Select
                        value={field.state.value}
                        onValueChange={(value) => {
                          if (value) field.handleChange(value);
                        }}
                      >
                        <SelectTrigger
                          id="item-product"
                          className="w-full"
                          aria-describedby={photoRejected ? "item-product-message" : undefined}
                        >
                          <SelectValue>{selectedName}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_PRODUCT}>{t("fields.noProduct")}</SelectItem>
                          {productOptions.map((p) => (
                            <SelectItem key={p.id} value={p.id}>
                              {p.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {photoRejected && (
                        <FieldDescription id="item-product-message">
                          {t("fields.photoRejected")}
                        </FieldDescription>
                      )}
                    </Field>
                  );
                }}
              </form.Field>
            </div>

            <form.Field name="publishAt">
              {(field) => {
                const { errors } = field.state.meta;
                const invalid = errors.length > 0;
                const messageId = "publishAt-message";
                return (
                  <Field data-invalid={invalid || undefined}>
                    <FieldLabel htmlFor="publishAt">{t("fields.publishAt")}</FieldLabel>
                    <div className="flex items-center gap-1.5">
                      <Input
                        id="publishAt"
                        name="publishAt"
                        type="datetime-local"
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onChange={(event) => field.handleChange(event.target.value)}
                        aria-invalid={invalid || undefined}
                        aria-describedby={messageId}
                      />
                      {field.state.value && (
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          aria-label={t("fields.clearPublishAt")}
                          onClick={() => field.handleChange("")}
                        >
                          <XIcon />
                        </Button>
                      )}
                    </div>
                    {invalid ? (
                      <FieldError id={messageId} errors={errors.slice(0, 1)} />
                    ) : (
                      <FieldDescription id={messageId}>
                        {t("fields.publishAtHint")}
                      </FieldDescription>
                    )}
                  </Field>
                );
              }}
            </form.Field>

            <form.Field name="headline">
              {(field) => (
                <FormField
                  field={field}
                  label={t("fields.headline")}
                  placeholder={t("fields.headlinePlaceholder")}
                  maxLength={200}
                />
              )}
            </form.Field>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <form.Field name="subline">
                {(field) => (
                  <FormField
                    field={field}
                    label={t("fields.subline")}
                    placeholder={t("fields.sublinePlaceholder")}
                    maxLength={300}
                  />
                )}
              </form.Field>

              <form.Field name="cta">
                {(field) => (
                  <FormField
                    field={field}
                    label={t("fields.cta")}
                    placeholder={t("fields.ctaPlaceholder")}
                    maxLength={60}
                  />
                )}
              </form.Field>
            </div>

            <form.Field name="caption">
              {(field) => {
                const { errors } = field.state.meta;
                const invalid = errors.length > 0;
                const messageId = "caption-message";
                return (
                  <Field data-invalid={invalid || undefined}>
                    <FieldLabel htmlFor="caption">{t("fields.caption")}</FieldLabel>
                    <Textarea
                      id="caption"
                      name="caption"
                      rows={3}
                      maxLength={2200}
                      placeholder={t("fields.captionPlaceholder")}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                      aria-invalid={invalid || undefined}
                      aria-describedby={messageId}
                    />
                    {invalid ? (
                      <FieldError id={messageId} errors={errors.slice(0, 1)} />
                    ) : (
                      <FieldDescription id={messageId}>{t("fields.captionHint")}</FieldDescription>
                    )}
                  </Field>
                );
              }}
            </form.Field>
          </FieldGroup>

          <DialogFooter>
            <DialogClose
              render={<Button type="button" variant="outline" disabled={mutation.isPending} />}
            >
              {t("cancel")}
            </DialogClose>
            <Button type="submit" loading={mutation.isPending}>
              {isEditing ? t("save") : t("add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
