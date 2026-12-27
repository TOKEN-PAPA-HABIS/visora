"use client";

import { useQuery } from "@tanstack/react-query";
import { MAX_PRODUCT_PHOTOS } from "@visora/api/contracts/media";
import type { Product } from "@visora/api/contracts/product";
import { Button } from "@visora/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@visora/ui/components/empty";
import { Skeleton } from "@visora/ui/components/skeleton";
import { PackageIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { LoadError } from "@/components/load-error";
import { orpc } from "@/utils/orpc";

import { ProductCard } from "./product-card";
import { ProductFormDialog } from "./product-form-dialog";
import { RemoveProductDialog } from "./remove-product-dialog";

const POLL_MS = 3000;

/** Closing a dialog only changes `open`, so its text stays the same while it fades out. */
type FormDialogState = { open: boolean; product: Product | null; focusPhoto: boolean };
type RemoveDialogState = { open: boolean; product: Product | null };

export function ProductManager() {
  const t = useTranslations("products");
  const [formDialog, setFormDialog] = useState<FormDialogState>({
    open: false,
    product: null,
    focusPhoto: false,
  });
  const [removeDialog, setRemoveDialog] = useState<RemoveDialogState>({
    open: false,
    product: null,
  });

  const { data, isPending, refetch, isFetching } = useQuery(
    orpc.product.list.queryOptions({
      refetchInterval: ({ state }) =>
        state.data?.some((item) => item.photo.check.status === "checking") ? POLL_MS : false,
    }),
  );

  const isEmpty = data?.length === 0;

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 p-4 sm:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-base font-semibold text-foreground">{t("title")}</h1>
          <p className="text-xs text-muted-foreground">
            {data
              ? t("subtitleWithCount", { count: data.length, max: MAX_PRODUCT_PHOTOS })
              : t("subtitle")}
          </p>
        </div>
        {!isEmpty && (
          <Button
            type="button"
            className="w-full sm:w-auto"
            onClick={() => setFormDialog({ open: true, product: null, focusPhoto: false })}
          >
            <PlusIcon />
            {t("actions.add")}
          </Button>
        )}
      </header>

      {isPending ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="overflow-hidden rounded-lg border bg-card">
              <Skeleton className="aspect-[4/3] w-full rounded-none" />
              <div className="flex flex-col gap-2 p-3.5">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </div>
          ))}
        </div>
      ) : !data ? (
        <LoadError onRetry={() => void refetch()} retrying={isFetching} />
      ) : data.length === 0 ? (
        <Empty className="border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <PackageIcon />
            </EmptyMedia>
            <EmptyTitle>{t("empty.title")}</EmptyTitle>
            <EmptyDescription>{t("empty.description")}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              type="button"
              onClick={() => setFormDialog({ open: true, product: null, focusPhoto: false })}
            >
              <PlusIcon />
              {t("actions.addFirst")}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((product) => (
            <li key={product.id} className="flex">
              <div className="flex w-full flex-col">
                <ProductCard
                  product={product}
                  onEdit={(item) => setFormDialog({ open: true, product: item, focusPhoto: false })}
                  onReplacePhoto={(item) =>
                    setFormDialog({ open: true, product: item, focusPhoto: true })
                  }
                  onRemove={(item) => setRemoveDialog({ open: true, product: item })}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      <ProductFormDialog
        open={formDialog.open}
        product={formDialog.product}
        focusPhoto={formDialog.focusPhoto}
        onOpenChange={(open) => setFormDialog((current) => ({ ...current, open }))}
      />

      <RemoveProductDialog
        open={removeDialog.open}
        product={removeDialog.product}
        onOpenChange={(open) => setRemoveDialog((current) => ({ ...current, open }))}
      />
    </main>
  );
}
