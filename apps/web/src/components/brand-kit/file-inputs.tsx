"use client";

import { Button } from "@visora/ui/components/button";
import { cn } from "@visora/ui/lib/utils";
import { UploadIcon } from "lucide-react";
import { type ComponentProps, useRef, useState } from "react";

/** Empties the input as well, so choosing the same file again also counts. */
function takeFiles(input: HTMLInputElement) {
  const files = [...(input.files ?? [])];
  input.value = "";
  return files;
}

/** An area to drop files on. A click or Enter opens the file picker. */
export function Dropzone({
  id,
  label,
  accept,
  multiple = false,
  disabled = false,
  onFiles,
  className,
  children,
}: {
  id?: string;
  /** What the files are for, for people who cannot see the page. */
  label: string;
  accept: string;
  multiple?: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
  className?: string;
  children: React.ReactNode;
}) {
  const [dragging, setDragging] = useState(false);

  return (
    <label
      data-dragging={dragging || undefined}
      className={cn(
        "relative flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border-strong bg-card p-4 text-center transition-colors hover:bg-muted has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:cursor-default has-disabled:border-border has-disabled:bg-transparent has-disabled:text-muted-foreground data-dragging:border-primary-accent data-dragging:bg-primary-subtle",
        className,
      )}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(!disabled);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const files = [...event.dataTransfer.files];
        if (!disabled && files.length > 0) onFiles(multiple ? files : files.slice(0, 1));
      }}
    >
      <input
        id={id}
        type="file"
        aria-label={label}
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => onFiles(takeFiles(event.currentTarget))}
        className="sr-only"
      />
      {children}
    </label>
  );
}

export function DropzoneIcon() {
  return (
    <span className="flex size-9 items-center justify-center rounded-full bg-emphasis">
      <UploadIcon className="size-3.5" aria-hidden />
    </span>
  );
}

/** A button that opens the file picker. */
export function FileButton({
  accept,
  onFile,
  ...props
}: { accept: string; onFile: (file: File) => void } & Omit<
  ComponentProps<typeof Button>,
  "onClick"
>) {
  const input = useRef<HTMLInputElement>(null);

  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept={accept}
        onChange={(event) => {
          const [file] = takeFiles(event.currentTarget);
          if (file) onFile(file);
        }}
      />
      <Button onClick={() => input.current?.click()} {...props} />
    </>
  );
}
