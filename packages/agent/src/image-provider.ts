import type { Palette } from "@visora/db/values/brand";
import { drawPlaceholder } from "@visora/imaging/placeholder";
import { APICallError } from "ai";
import { z } from "zod";

export type ImageConfig = {
  IMAGE_PROVIDER: "stub" | "cloudflare";
  /** The provider's own name for the model. `stub` ignores it. */
  IMAGE_MODEL: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_API_TOKEN?: string;
};

export type ImageRequest = {
  prompt: string;
  width: number;
  height: number;
  /** Already described in `prompt`; for `stub`, which cannot read. */
  palette: Palette;
  signal: AbortSignal;
};

/** Makes one picture from text (ADR 0004). */
export type ImageProvider = {
  name: string;
  model: string;
  /**
   * The bytes of an image file. Its size may differ a little from the request.
   * Throws an `imageProviderError` for every problem. Its status is 402 or 429 only for a quota, and
   * 400 only when another prompt can help.
   */
  generate(request: ImageRequest): Promise<Uint8Array>;
};

/** The class is the AI SDK's, so that `isQuotaError` recognises a quota. */
export const imageProviderError = (
  details: Pick<
    ConstructorParameters<typeof APICallError>[0],
    "message" | "statusCode" | "isRetryable" | "cause"
  >,
) => new APICallError({ isRetryable: false, ...details, url: "", requestBodyValues: {} });

/** The model that needs no credit. It makes the picture when the paid one cannot. */
const FREE_MODEL = "flux-2-klein-4b";

export type ImageProviders = { provider: ImageProvider; fallback?: ImageProvider };

/** To add a provider, write its adapter here and add its name to apps/worker/.env.schema. */
export function createImageProviders(env: ImageConfig): ImageProviders {
  if (env.IMAGE_PROVIDER === "stub") return { provider: stub };
  // Named one by one: spreading Varlock's `ENV` gives an empty object.
  const { IMAGE_PROVIDER, IMAGE_MODEL, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN } = env;
  const cloudflare = (model: string) =>
    createCloudflare({
      IMAGE_PROVIDER,
      IMAGE_MODEL: model,
      CLOUDFLARE_ACCOUNT_ID,
      CLOUDFLARE_API_TOKEN,
    });
  return {
    provider: cloudflare(IMAGE_MODEL),
    fallback: isPaid(IMAGE_MODEL) ? cloudflare(FREE_MODEL) : undefined,
  };
}

const stub: ImageProvider = {
  name: "stub",
  model: "gradient",
  generate: ({ width, height, palette }) =>
    drawPlaceholder({
      width,
      height,
      colors: {
        main: palette.mainBackground.hex,
        second: palette.secondaryBackground.hex,
        accent: palette.accent.hex,
      },
    }),
};

/** Cloudflare runs FLUX.2 itself, within the free allowance. It passes other models on, for credit. */
const isPaid = (model: string) => !model.startsWith("flux-2-");

const cloudflareAnswer = z.object({
  errors: z.array(z.object({ code: z.number(), message: z.string() })).default([]),
});
const ownPicture = z.object({ result: z.object({ image: z.base64() }) });
/** A link to the picture that works for about an hour. */
const paidPicture = z.object({ result: z.object({ result: z.object({ image: z.url() }) }) });
/** Both come with status 429, but only the first one lasts until the next day. */
const ALLOWANCE_USED_UP = 3036;
const OUT_OF_CAPACITY = 3040;
/** Cloudflare's own status says "quota" for the first, and "bad prompt" for a wrong model name. */
const clearerStatus: Record<number, number> = { [OUT_OF_CAPACITY]: 503, 5007: 404 };

type CloudflareOptions = { fetch?: (request: Request) => Promise<Response>; retryDelayMs?: number };

/** The FLUX models on Cloudflare: FLUX.2 on Workers AI, and the paid ones of Black Forest Labs. */
export function createCloudflare(
  { IMAGE_MODEL, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN }: ImageConfig,
  { fetch: send = fetch, retryDelayMs = 1500 }: CloudflareOptions = {},
): ImageProvider {
  const paid = isPaid(IMAGE_MODEL);
  // The paid model answers in 6 to 8 seconds and has a fallback, so nobody waits long for it.
  const { attempts, timeoutMs } = paid
    ? { attempts: 2, timeoutMs: 30_000 }
    : { attempts: 3, timeoutMs: 60_000 };

  function ask({ prompt, width, height }: ImageRequest, signal: AbortSignal) {
    const url = `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/ai/run`;
    const headers = { Authorization: `Bearer ${CLOUDFLARE_API_TOKEN}` };
    if (paid) {
      return new Request(url, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: `black-forest-labs/${IMAGE_MODEL}`,
          input: { prompt, width, height, mode: "fast", output_format: "jpeg" },
        }),
        signal,
      });
    }
    const body = new FormData();
    body.set("prompt", prompt);
    body.set("width", String(width));
    body.set("height", String(height));
    return new Request(`${url}/@cf/black-forest-labs/${IMAGE_MODEL}`, {
      method: "POST",
      headers,
      body,
      signal,
    });
  }

  async function download(url: string, signal: AbortSignal) {
    const response = await send(new Request(url, { signal }));
    if (!response.ok) throw new Error(`The picture's link answered ${response.status}`);
    return response.bytes();
  }

  async function attempt(request: ImageRequest) {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)]);
    let response: Response;
    let answer: unknown;
    try {
      response = await send(ask(request, signal));
      answer = parseJson(await response.text());
      if (response.ok) {
        const link = paidPicture.safeParse(answer).data?.result.result.image;
        if (link) return await download(link, signal);
      }
    } catch (error) {
      request.signal.throwIfAborted();
      throw imageProviderError({
        message: "The image provider did not answer",
        isRetryable: true,
        cause: error,
      });
    }
    const own = response.ok && ownPicture.safeParse(answer).data;
    if (own) return Buffer.from(own.result.image, "base64");

    const problem = cloudflareAnswer.safeParse(answer).data?.errors[0];
    const statusCode = clearerStatus[problem?.code ?? 0] ?? response.status;
    throw imageProviderError({
      message:
        problem?.code === ALLOWANCE_USED_UP
          ? "The free daily allowance is used up"
          : (problem?.message ?? "The image provider gave no reason"),
      statusCode,
      isRetryable: statusCode === 408 || statusCode >= 500 || response.ok,
    });
  }

  return {
    name: "cloudflare",
    model: IMAGE_MODEL,
    async generate(request) {
      if (!CLOUDFLARE_ACCOUNT_ID || !CLOUDFLARE_API_TOKEN) {
        throw imageProviderError({
          message: "CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are not set",
        });
      }
      for (let tries = 1; ; tries++) {
        try {
          return await attempt(request);
        } catch (error) {
          const again = APICallError.isInstance(error) && error.isRetryable && tries < attempts;
          if (!again) throw error;
          await Bun.sleep(retryDelayMs * tries);
          request.signal.throwIfAborted();
        }
      }
    },
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined; // An error page from a server in between.
  }
}
