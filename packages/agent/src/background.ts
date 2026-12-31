import type { Database } from "@visora/db";
import { backgroundCache } from "@visora/db/schema/output";
import type { Palette } from "@visora/db/values/brand";
import { type StoredImage, readUpload } from "@visora/imaging";
import type { Storage } from "@visora/storage";
import { APICallError } from "ai";

import { type ImageProvider, type ImageProviders, imageProviderError } from "./image-provider";
import { describeError } from "./provider-error";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

export type BackgroundRequest = {
  /** What the picture shows, in English: the place, the light, the mood. */
  scene: string;
  width: number;
  height: number;
  palette: Palette;
  signal: AbortSignal;
};

type BackgroundDeps = { db: Database; storage: Storage } & ImageProviders;

/**
 * Makes the pictures behind **Assets**. The same request gives the same picture without asking the
 * provider again, so repeating a turn costs nothing. Only a picture of the `fallback` is not kept in
 * place of the provider's: the next request asks the provider again.
 *
 * The cache is shared by all brands. A brand that uses the picture stores its own copy, because
 * removing a Media file also deletes what is behind its key.
 */
export function createBackgrounds({ db, storage, provider, fallback }: BackgroundDeps) {
  /** Null when there is no such picture, or its file is gone. */
  async function read(promptHash: string): Promise<StoredImage | null> {
    const cached = await db.query.backgroundCache.findFirst({ where: { promptHash } });
    const bytes = cached && (await storage.read(cached.storageKey));
    return bytes ? readUpload(bytes, IMAGE_TYPES) : null;
  }

  /**
   * Returns the hash to `read` the picture with. The `fallback` steps in for every problem, also a
   * refused prompt, so an error always comes from the last provider that could help.
   */
  async function make(request: BackgroundRequest): Promise<string> {
    if (!fallback) return makeWith(provider, request);
    try {
      return await makeWith(provider, request);
    } catch (error) {
      if (!APICallError.isInstance(error)) throw error; // The run was stopped.
      console.warn(
        `[agent] ${provider.model} made no background, using ${fallback.model}: ${describeError(error)}`,
      );
      return makeWith(fallback, request);
    }
  }

  async function makeWith(provider: ImageProvider, request: BackgroundRequest): Promise<string> {
    const { width, height, palette, signal } = request;
    const prompt = backgroundPrompt(request);
    const promptHash = new Bun.CryptoHasher("sha256")
      .update(JSON.stringify([provider.name, provider.model, width, height, prompt]))
      .digest("hex");
    if (await read(promptHash)) return promptHash;

    const bytes = await provider.generate({ prompt, width, height, palette, signal });
    const image = await readUpload(bytes, IMAGE_TYPES);
    if (!image) {
      throw imageProviderError({ message: "The image provider returned a broken picture" });
    }

    const storageKey = `backgrounds/${promptHash}.${image.extension}`;
    await storage.write(storageKey, image.bytes, image.mime);
    await db
      .insert(backgroundCache)
      .values({ promptHash, provider: provider.name, model: provider.model, storageKey })
      .onConflictDoUpdate({ target: backgroundCache.promptHash, set: { storageKey } });
    return promptHash;
  }

  return { make, read };
}
export type Backgrounds = ReturnType<typeof createBackgrounds>;

/** FLUX has no separate field for what to leave out, so the prompt itself says it. */
export function backgroundPrompt({ scene, palette }: Pick<BackgroundRequest, "scene" | "palette">) {
  return [
    scene.trim(),
    `Colours: mostly ${palette.mainBackground.hex}, with ${palette.secondaryBackground.hex}, and small accents of ${palette.accent.hex}.`,
    "An empty background for an advert, seen as a photograph.",
    "No text, no letters, no numbers, no signs, no logos, no people, no hands, no product in the centre.",
  ].join(" ");
}
