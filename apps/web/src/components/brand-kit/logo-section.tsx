"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { MediaFile } from "@visora/api/contracts/media";
import { Alert, AlertTitle } from "@visora/ui/components/alert";
import { FieldError } from "@visora/ui/components/field";
import { Progress } from "@visora/ui/components/progress";
import { TriangleAlertIcon, UploadIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { acceptFor, MAX_UPLOAD_MB, tryUpload } from "@/lib/upload-media";
import { orpc } from "@/utils/orpc";

import { Dropzone, FileButton } from "./file-inputs";
import type { ChangeKit, KitDraft } from "./kit-draft";
import { KitSection } from "./kit-section";
import { LOGO_CHANGE, useSaveErrorText } from "./use-save-kit";

const tiles = ["logoOnDark", "logoOnLight"] as const;
type Tile = (typeof tiles)[number];

/** Uploads a logo and saves it in the kit. */
function useLogoUpload(kind: "logo" | "logo_variant", save: (file: MediaFile) => Promise<unknown>) {
  const tErrors = useTranslations("uploadErrors");
  const errorText = useSaveErrorText();
  const queryClient = useQueryClient();
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function uploadAndSave(file: File) {
    setError(null);
    setPercent(0);
    const result = await tryUpload(kind, file, {
      onProgress: (share) => setPercent(Math.floor(share * 100)),
    });
    if ("problem" in result) {
      setError(tErrors(result.problem, { size: MAX_UPLOAD_MB, max: 1 }));
    } else {
      // The files of step 2 are kept in the browser too.
      void queryClient.invalidateQueries({ queryKey: orpc.media.list.key() });
      await save(result.media).catch((saveError) => setError(errorText(saveError)));
    }
    setPercent(null);
  }

  const { mutate: upload } = useMutation({
    mutationKey: LOGO_CHANGE,
    mutationFn: uploadAndSave,
    // Offline, it should fail and say so instead of waiting.
    networkMode: "always",
  });

  return { upload, percent, error };
}

export function LogoSection({
  draft,
  onChange,
  note,
}: {
  draft: KitDraft;
  onChange: ChangeKit;
  note?: string | null;
}) {
  const t = useTranslations("brandKit.logo");
  const missing = tiles.filter((tile) => !draft[tile]);

  return (
    <KitSection title={t("title")} note={note}>
      {missing.length === 2 ? (
        <FirstLogo onChange={onChange} />
      ) : (
        <>
          {missing[0] && (
            <Alert variant="warning">
              <TriangleAlertIcon />
              <AlertTitle className="font-normal">{t(`missing.${missing[0]}`)}</AlertTitle>
            </Alert>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {tiles.map((tile) => (
              <LogoTile key={tile} tile={tile} draft={draft} onChange={onChange} />
            ))}
          </div>
        </>
      )}
    </KitSection>
  );
}

/** One file for both backgrounds, until the user replaces one of them. */
function FirstLogo({ onChange }: { onChange: ChangeKit }) {
  const t = useTranslations("brandKit.logo");
  const { upload, percent, error } = useLogoUpload("logo", (file) =>
    onChange({ logoOnDark: file, logoOnLight: file }),
  );

  return (
    <div className="flex flex-col gap-1.5">
      <Dropzone
        label={t("title")}
        accept={acceptFor("logo")}
        disabled={percent !== null}
        onFiles={([file]) => file && upload(file)}
        className="min-h-22"
      >
        <UploadIcon className="size-3.5 text-muted-foreground" aria-hidden />
        {percent === null ? t("uploadFirst") : <UploadProgress percent={percent} />}
      </Dropzone>
      {error && <FieldError>{error}</FieldError>}
    </div>
  );
}

function LogoTile({ tile, draft, onChange }: { tile: Tile; draft: KitDraft; onChange: ChangeKit }) {
  const t = useTranslations("brandKit.logo");
  const { upload, percent, error } = useLogoUpload("logo_variant", (file) =>
    onChange({ [tile]: file }),
  );
  const logo = draft[tile];
  const accept = acceptFor("logo_variant");

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {logo ? (
        <LogoOnBackground tile={tile} logo={logo} palette={draft.palette} />
      ) : (
        <Dropzone
          label={t(`upload.${tile}`)}
          accept={accept}
          disabled={percent !== null}
          onFiles={([file]) => file && upload(file)}
          className="h-22"
        >
          <UploadIcon className="size-3.5 text-muted-foreground" aria-hidden />
          {t(`upload.${tile}`)}
        </Dropzone>
      )}
      <div className="flex h-6 items-center justify-between gap-2 text-muted-foreground">
        {percent === null ? t(tile) : <UploadProgress percent={percent} />}
        {logo && (
          <FileButton
            variant="ghost"
            size="sm"
            accept={accept}
            disabled={percent !== null}
            onFile={(file) => upload(file)}
            aria-label={t(`replace.${tile}`)}
            className="text-foreground"
          >
            {t("replaceShort")}
          </FileButton>
        )}
      </div>
      {error && <FieldError>{error}</FieldError>}
    </div>
  );
}

function UploadProgress({ percent }: { percent: number }) {
  const t = useTranslations("brandKit.logo");
  return <Progress value={percent} aria-label={t("uploading")} className="w-24" />;
}

/** Before the colours are known, the logo stands on plain black or white. */
export function LogoOnBackground({
  tile,
  logo,
  palette,
}: {
  tile: Tile;
  logo: MediaFile;
  palette: KitDraft["palette"];
}) {
  const t = useTranslations("brandKit.logo");
  const background =
    tile === "logoOnDark"
      ? (palette?.mainBackground.hex ?? "black")
      : (palette?.lightBackground.hex ?? "white");

  return (
    <div
      className="flex h-22 items-center justify-center rounded-lg border px-4"
      style={{ backgroundColor: background }}
    >
      <img src={logo.url} alt={t(tile)} className="max-h-12 max-w-full object-contain" />
    </div>
  );
}
