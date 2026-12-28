"use client";

import { useMutation } from "@tanstack/react-query";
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
  DialogTrigger,
} from "@visora/ui/components/dialog";
import { CircleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import type { ChangeKit, KitChange } from "./kit-draft";
import { useSaveErrorText } from "./use-save-kit";

/** One part of the **Brand kit** on the page. */
export function KitSection({
  title,
  note,
  action,
  children,
}: {
  title: string;
  /** Where the part comes from. */
  note?: string | null;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 border-t py-5">
      <div className="flex h-6 items-center gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {note && <p className="text-muted-foreground">{note}</p>}
        {action && <div className="ml-auto">{action}</div>}
      </div>
      {children}
    </section>
  );
}

/** The class of a label with its value beside it. */
export const LABEL_ROW = "grid grid-cols-[4.5rem_minmax(0,1fr)] items-center";

/** The `id` for the form in an `EditDialog`. Only one can be open. */
export const EDIT_FORM = "edit-brand-kit";

/**
 * The button that changes a part, with its dialog. `children` renders the form, which gives the
 * change to `save`; the dialog closes once it is saved.
 */
export function EditDialog({
  title,
  description,
  filled = true,
  onChange,
  children,
  ...controlled
}: {
  title: string;
  description?: string;
  /** False while the part is still empty. */
  filled?: boolean;
  onChange: ChangeKit;
  children: (save: (change: KitChange) => void) => React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useTranslations("brandKit");
  const errorText = useSaveErrorText();
  const trigger = useRef<HTMLButtonElement>(null);
  const [ownOpen, setOwnOpen] = useState(false);
  const { open = ownOpen, onOpenChange = setOwnOpen } = controlled;
  const save = useMutation({ mutationFn: onChange, onSuccess: () => onOpenChange(false) });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (save.isPending) return;
        save.reset();
        onOpenChange(next);
      }}
    >
      <DialogTrigger ref={trigger} aria-label={title} render={<Button variant="ghost" size="sm" />}>
        {t(filled ? "edit" : "fillIn")}
      </DialogTrigger>
      <DialogContent
        closeLabel={t("close")}
        // Another button can open it too, and that one may be gone after saving.
        finalFocus={trigger}
        className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-120"
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {save.error && (
          <Alert variant="danger">
            <CircleAlertIcon />
            <AlertTitle className="font-normal text-danger-foreground">
              {errorText(save.error)}
            </AlertTitle>
          </Alert>
        )}
        {children(save.mutate)}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" disabled={save.isPending} />}>
            {t("cancel")}
          </DialogClose>
          <Button type="submit" form={EDIT_FORM} loading={save.isPending}>
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
