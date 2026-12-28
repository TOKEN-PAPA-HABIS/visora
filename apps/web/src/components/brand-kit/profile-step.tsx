"use client";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type Brand, brandCategories, brandProfileSchema } from "@visora/api/contracts/brand";
import { Alert, AlertTitle } from "@visora/ui/components/alert";
import { Button } from "@visora/ui/components/button";
import { FieldError, FieldGroup } from "@visora/ui/components/field";
import { CircleAlertIcon, StoreIcon, UserRoundIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { z } from "zod";

import { FormField } from "@/components/form-field";
import { focusFirstError } from "@/lib/focus-first-error";
import { orpc } from "@/utils/orpc";

import { FrameTitle, OnboardingFrame } from "./onboarding-frame";
import { useReloadKit } from "./use-save-kit";

const FORM = "profile-form";
const { name, city, mainCustomer } = brandProfileSchema.shape;

/** Step 1: who the brand is. */
export function ProfileStep({ brand, onNext }: { brand: Brand | null; onNext: () => void }) {
  const t = useTranslations("onboarding");
  const router = useRouter();
  const queryClient = useQueryClient();
  const reloadKit = useReloadKit();

  const save = useMutation(
    orpc.brand.save.mutationOptions({
      onSuccess: (saved) => {
        queryClient.setQueryData(orpc.brand.get.queryKey(), saved);
        return reloadKit();
      },
    }),
  );

  const form = useForm({
    defaultValues: {
      name: brand?.name ?? "",
      category: brand?.category ?? "",
      city: brand?.city ?? "",
      mainCustomer: brand?.mainCustomer ?? "",
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        name: z.string().trim().min(1, t("profile.errors.name")),
        category: z.string().min(1, t("profile.errors.category")),
        city: z.string().trim().min(1, t("profile.errors.city")),
        mainCustomer: z.string().trim().min(1, t("profile.errors.mainCustomer")),
      }),
    },
    onSubmitMeta: { onSaved: onNext },
    // The error shows above the fields through `save.error`.
    onSubmit: ({ value, meta }) =>
      save.mutateAsync(brandProfileSchema.parse(value)).then(meta.onSaved, () => {}),
    onSubmitInvalid: ({ formApi }) => focusFirstError(formApi.state.fieldMeta),
  });

  return (
    <OnboardingFrame
      step="profile"
      exit={
        <form.Subscribe selector={({ values }) => brandProfileSchema.safeParse(values).success}>
          {(complete) =>
            complete ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={save.isPending}
                onClick={() => form.handleSubmit({ onSaved: () => router.push("/home") })}
              >
                {t("saveAndExit")}
              </Button>
            ) : (
              <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/home" />}>
                {t("exit")}
              </Button>
            )
          }
        </form.Subscribe>
      }
      actions={
        <Button type="submit" form={FORM} loading={save.isPending}>
          {t("next")}
        </Button>
      }
    >
      <form
        id={FORM}
        noValidate
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <FrameTitle title={t("profile.title")}>{t("profile.description")}</FrameTitle>
        {save.error && (
          <Alert variant="danger">
            <CircleAlertIcon />
            <AlertTitle className="font-normal text-danger-foreground">
              {t("saveFailed")}
            </AlertTitle>
          </Alert>
        )}
        <FieldGroup className="gap-5">
          <form.Field name="name">
            {(field) => (
              <FormField
                field={field}
                label={t("profile.name")}
                icon={<StoreIcon />}
                placeholder={t("profile.namePlaceholder")}
                maxLength={name.maxLength ?? undefined}
                autoComplete="organization"
              />
            )}
          </form.Field>
          <form.Field name="category">
            {(field) => {
              const { errors } = field.state.meta;
              const invalid = errors.length > 0;
              return (
                <fieldset
                  className="flex flex-col gap-1.5"
                  aria-describedby={invalid ? "category-message" : undefined}
                >
                  <legend className="mb-1.5 leading-4 font-medium text-muted-foreground">
                    {t("profile.category")}
                  </legend>
                  <div className="flex flex-wrap gap-1.5">
                    {brandCategories.map((category, index) => (
                      <label
                        key={category}
                        className="relative flex h-6 cursor-pointer items-center rounded-full border px-2.5 transition-colors hover:bg-muted has-checked:border-primary-accent has-checked:bg-primary-subtle has-checked:text-gate-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring"
                      >
                        <input
                          type="radio"
                          // The first one is where the focus goes when nothing is chosen.
                          id={index === 0 ? field.name : undefined}
                          name={field.name}
                          value={category}
                          checked={field.state.value === category}
                          onChange={() => field.handleChange(category)}
                          onBlur={field.handleBlur}
                          className="sr-only"
                        />
                        {t(`profile.categories.${category}`)}
                      </label>
                    ))}
                  </div>
                  {invalid && <FieldError id="category-message" errors={errors.slice(0, 1)} />}
                </fieldset>
              );
            }}
          </form.Field>
          <form.Field name="city">
            {(field) => (
              <FormField
                field={field}
                label={t("profile.city")}
                placeholder={t("profile.cityPlaceholder")}
                maxLength={city.maxLength ?? undefined}
                autoComplete="address-level2"
              />
            )}
          </form.Field>
          <form.Field name="mainCustomer">
            {(field) => (
              <FormField
                field={field}
                label={t("profile.mainCustomer")}
                icon={<UserRoundIcon />}
                placeholder={t("profile.mainCustomerPlaceholder")}
                maxLength={mainCustomer.maxLength ?? undefined}
              />
            )}
          </form.Field>
        </FieldGroup>
      </form>
    </OnboardingFrame>
  );
}
