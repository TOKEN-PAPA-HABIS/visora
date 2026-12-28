"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type BrandKitState, missingFiles } from "@visora/api/contracts/brand-kit";
import {
  MAX_PAST_POSTS,
  MAX_UPLOAD_BYTES,
  MIN_PAST_POSTS,
  type MediaFile,
} from "@visora/api/contracts/media";
import { Alert, AlertTitle } from "@visora/ui/components/alert";
import {
  Attachment,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
} from "@visora/ui/components/attachment";
import { Button } from "@visora/ui/components/button";
import { Progress } from "@visora/ui/components/progress";
import { Skeleton } from "@visora/ui/components/skeleton";
import { cn } from "@visora/ui/lib/utils";
import { CircleCheckIcon, ImageIcon, InfoIcon, Trash2Icon, XIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { LoadError } from "@/components/load-error";
import { acceptFor } from "@/lib/upload-media";
import { orpc } from "@/utils/orpc";

import { Dropzone, DropzoneIcon, FileButton } from "./file-inputs";
import { FRAME_HINT, FrameTitle, OnboardingFrame } from "./onboarding-frame";
import { type BrandUploads, fileListOptions, type PendingUpload } from "./use-brand-uploads";
import { useStartReading } from "./use-start-reading";

const PAST_POSTS = "past-posts";
const MAX_MB = MAX_UPLOAD_BYTES / 1024 / 1024;

/** Step 2: the files the agent reads. */
export function UploadStep({
  state,
  uploads,
  onBack,
  onNext,
  onManual,
}: {
  state: BrandKitState["state"];
  uploads: BrandUploads;
  onBack: () => void;
  /** Opens step 3. */
  onNext: () => void;
  onManual: () => void;
}) {
  const t = useTranslations("onboarding");
  const logos = useQuery(fileListOptions("logo"));
  const posts = useQuery(fileListOptions("past_post"));
  const start = useStartReading({ onStarted: onNext });

  const uploading = uploads.pending.some(({ problem }) => !problem);
  const loaded = logos.data && posts.data;
  const missing = loaded
    ? missingFiles({ hasLogo: logos.data.length > 0, pastPostCount: posts.data.length })
    : [];
  // The agent already read the files; going on only opens what it made.
  const alreadyRead = state === "review" || state === "paused";

  return (
    <OnboardingFrame
      step="upload"
      onBack={onBack}
      hint={
        uploading
          ? t("upload.waiting")
          : missing.length > 0 && !alreadyRead
            ? t(`upload.missing.${missing.length === 2 ? "both" : missing[0]!}`, {
                count: MIN_PAST_POSTS - (posts.data?.length ?? 0),
              })
            : null
      }
      actions={
        <Button
          aria-describedby={FRAME_HINT}
          disabled={!alreadyRead && (!loaded || missing.length > 0 || uploading)}
          loading={start.isPending}
          onClick={() => (alreadyRead ? onNext() : start.mutate({}))}
        >
          {t("next")}
        </Button>
      }
    >
      <div className="flex flex-col gap-6">
        <FrameTitle title={t("upload.title")}>
          {t("upload.description", { count: MIN_PAST_POSTS })}
        </FrameTitle>
        {state === "review" && (
          <Alert variant="info">
            <InfoIcon />
            <AlertTitle className="font-normal">{t("upload.alreadyRead")}</AlertTitle>
          </Alert>
        )}
        {loaded ? (
          <>
            <LogoField logo={logos.data[0]} uploads={uploads} />
            <PastPostsField posts={posts.data} uploads={uploads} />
          </>
        ) : logos.isError || posts.isError ? (
          <LoadError
            retrying={logos.isFetching || posts.isFetching}
            onRetry={() => {
              void logos.refetch();
              void posts.refetch();
            }}
          />
        ) : (
          <>
            <Skeleton className="h-20" />
            <Skeleton className="h-37" />
          </>
        )}
        <p className="text-muted-foreground">
          {t("upload.manualPrompt")}{" "}
          <Button variant="link" size="sm" className="h-auto px-0" onClick={onManual}>
            {t("manual.open")}
          </Button>
        </p>
      </div>
    </OnboardingFrame>
  );
}

function FieldHeading({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <h2 className="font-semibold">{title}</h2>
      {children && <p className="text-right text-2xs text-muted-foreground">{children}</p>}
    </div>
  );
}

function LogoField({ logo, uploads }: { logo?: MediaFile; uploads: BrandUploads }) {
  const t = useTranslations("onboarding.upload");
  const pending = uploads.pending.find(({ kind }) => kind === "logo");
  const accept = acceptFor("logo");

  return (
    <section className="flex flex-col gap-2">
      <FieldHeading title={t("logo")} />
      {pending ? (
        <PendingFile upload={pending} uploads={uploads} large />
      ) : logo ? (
        <SavedFile file={logo} name={uploads.names[logo.id] ?? t("logoName")} large>
          <FileButton
            variant="outline"
            size="sm"
            accept={accept}
            onFile={uploads.addLogo}
            aria-label={t("replaceLogo")}
          >
            {t("replace")}
          </FileButton>
        </SavedFile>
      ) : (
        <Dropzone
          label={t("logo")}
          accept={accept}
          onFiles={([file]) => file && uploads.addLogo(file)}
          className="min-h-20"
        >
          <DropText />
          <p className="text-2xs text-muted-foreground">{t("logoFormats", { size: MAX_MB })}</p>
        </Dropzone>
      )}
    </section>
  );
}

function PastPostsField({ posts, uploads }: { posts: MediaFile[]; uploads: BrandUploads }) {
  const t = useTranslations("onboarding.upload");
  const queryClient = useQueryClient();
  const { queryKey } = fileListOptions("past_post");
  const pending = uploads.pending.filter(({ kind }) => kind === "past_post");
  const failed = pending.filter(({ problem }) => problem).length;
  const active = pending.length - failed;
  const full = posts.length + active >= MAX_PAST_POSTS;

  const remove = useMutation(
    orpc.media.remove.mutationOptions({
      onSuccess: (_, { mediaId }) => {
        queryClient.setQueryData(queryKey, (files) => files?.filter(({ id }) => id !== mediaId));
        document.getElementById(PAST_POSTS)?.focus();
        void queryClient.invalidateQueries({ queryKey: orpc.brandKit.current.key() });
      },
      onError: () => {
        toast.error(t("removeFailed"));
        void queryClient.invalidateQueries({ queryKey });
      },
    }),
  );

  const counts = [
    posts.length > 0 && t("ready", { count: posts.length }),
    active > 0 && t("uploading", { count: active }),
    failed > 0 && t("failed", { count: failed }),
  ].filter(Boolean);

  return (
    <section className="flex flex-col gap-2">
      <FieldHeading title={t("pastPosts")}>{counts.join(" · ")}</FieldHeading>
      <Dropzone
        id={PAST_POSTS}
        label={t("pastPosts")}
        accept={acceptFor("past_post")}
        multiple
        disabled={full}
        onFiles={uploads.addPastPosts}
        className="min-h-37"
      >
        <DropzoneIcon />
        {full ? <p>{t("full", { max: MAX_PAST_POSTS })}</p> : <DropText />}
        <p className="text-2xs text-muted-foreground">
          {t("postFormats", { min: MIN_PAST_POSTS, max: MAX_PAST_POSTS, size: MAX_MB })}
        </p>
      </Dropzone>
      {uploads.refused > 0 && (
        <Alert variant="warning">
          <InfoIcon />
          <AlertTitle className="font-normal">
            {t("refused", { count: uploads.refused, max: MAX_PAST_POSTS })}
          </AlertTitle>
        </Alert>
      )}
      <ul aria-label={t("pastPosts")} className="flex flex-col gap-2">
        {posts.map((post, index) => {
          const name = uploads.names[post.id] ?? t("postName", { number: index + 1 });
          return (
            <li key={post.id}>
              <SavedFile file={post} name={name}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("remove", { name })}
                  loading={remove.isPending && remove.variables.mediaId === post.id}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate({ mediaId: post.id })}
                >
                  {!(remove.isPending && remove.variables.mediaId === post.id) && <Trash2Icon />}
                </Button>
              </SavedFile>
            </li>
          );
        })}
        {pending.map((upload) => (
          <li key={upload.key}>
            <PendingFile upload={upload} uploads={uploads} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function DropText() {
  const t = useTranslations("onboarding.upload");
  return (
    <p>
      {t.rich("drop", { link: (text) => <span className="font-medium text-link">{text}</span> })}
    </p>
  );
}

function useFileSize() {
  const format = useFormatter();
  return (bytes: number) =>
    bytes < 1024 * 1024
      ? format.number(Math.ceil(bytes / 1024), { style: "unit", unit: "kilobyte" })
      : format.number(bytes / 1024 / 1024, {
          style: "unit",
          unit: "megabyte",
          maximumFractionDigits: 1,
        });
}

/** `large` is for the logo: it shows the whole picture, on a grey that suits light and dark logos. */
function Thumbnail({ url, large }: { url: string | null; large: boolean }) {
  return (
    <AttachmentMedia
      variant={url ? "image" : "icon"}
      className={cn(large && "w-16 bg-subtle-foreground *:[img]:object-contain *:[img]:p-1.5")}
    >
      {url ? <img src={url} alt="" /> : <ImageIcon aria-hidden />}
    </AttachmentMedia>
  );
}

function SavedFile({
  file,
  name,
  large = false,
  children,
}: {
  file: MediaFile;
  name: string;
  large?: boolean;
  /** What the user can do with it. */
  children: React.ReactNode;
}) {
  const t = useTranslations("onboarding.upload");
  const fileSize = useFileSize();

  return (
    <Attachment size="sm" className="w-full flex-nowrap pr-2.5">
      <Thumbnail url={file.url} large={large} />
      <AttachmentContent>
        <AttachmentTitle title={name}>{name}</AttachmentTitle>
        <AttachmentDescription className="text-2xs">
          {fileSize(file.sizeBytes)}
        </AttachmentDescription>
      </AttachmentContent>
      <AttachmentActions className="gap-1.5">
        <CircleCheckIcon
          className="size-3.5 text-success-solid"
          role="img"
          aria-label={t("done")}
        />
        {children}
      </AttachmentActions>
    </Attachment>
  );
}

function PendingFile({
  upload,
  uploads,
  large = false,
}: {
  upload: PendingUpload;
  uploads: BrandUploads;
  large?: boolean;
}) {
  const t = useTranslations("onboarding.upload");
  const tErrors = useTranslations("uploadErrors");
  const fileSize = useFileSize();
  const { key, kind, file, share, problem } = upload;
  const url = useObjectUrl(file);
  const percent = Math.floor(share * 100);

  return (
    <Attachment
      size="sm"
      state={problem ? "error" : "uploading"}
      className="w-full flex-nowrap pr-2.5"
    >
      <Thumbnail url={problem ? null : url} large={large} />
      <AttachmentContent>
        <AttachmentTitle title={file.name}>{file.name}</AttachmentTitle>
        <AttachmentDescription
          className="text-2xs whitespace-normal"
          role={problem ? "alert" : undefined}
        >
          {problem
            ? tErrors(problem, { size: MAX_MB, max: MAX_PAST_POSTS })
            : percent < 100
              ? t("sending", { size: fileSize(file.size), percent })
              : t("checking", { size: fileSize(file.size) })}
        </AttachmentDescription>
      </AttachmentContent>
      <AttachmentActions className="gap-1.5">
        {!problem ? (
          <Progress
            value={percent}
            aria-label={t("progress", { name: file.name })}
            className="w-24 max-sm:w-12"
          />
        ) : problem === "unknown" ? (
          <Button variant="outline" size="sm" onClick={() => uploads.retry(upload)}>
            {t("retry")}
          </Button>
        ) : (
          <FileButton
            variant="outline"
            size="sm"
            accept={acceptFor(kind)}
            onFile={(other) => uploads.retry(upload, other)}
          >
            {t("replaceFile")}
          </FileButton>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t(problem ? "remove" : "cancel", { name: file.name })}
          onClick={() => uploads.cancel(key)}
        >
          {problem ? <Trash2Icon /> : <XIcon />}
        </Button>
      </AttachmentActions>
    </Attachment>
  );
}

/** A link to a file on the user's own device. */
function useObjectUrl(file: File) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const created = URL.createObjectURL(file);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [file]);
  return url;
}
