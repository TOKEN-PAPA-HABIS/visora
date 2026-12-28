import type { Database } from "@visora/db";
import { backgroundCache } from "@visora/db/schema/output";
import type { Palette } from "@visora/db/values/brand";
import { type StoredImage, readUpload } from "@visora/imaging";
import type { Storage } from "@visora/storage";

import { type ImageProvider, imageProviderError } from "./image-provider";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

export type BackgroundRequest = {
  /** What the picture shows, in English: the place, the light, the mood. */
  scene: string;
  width: number;
  height: number;
  palette: Palette;
  signal: AbortSignal;
};

type BackgroundDeps = { db: Database; storage: Storage; provider: ImageProvider };

/**
 * Makes the pictures behind **Assets**. The same request gives the same picture without asking the
 * provider again, so repeating a turn costs nothing.
 *
 * The cache is shared by all brands. A brand that uses the picture stores its own copy, because
 * removing a Media file also deletes what is behind its key.
 */
export function createBackgrounds({ db, storage, provider }: BackgroundDeps) {
  /** Null when there is no such picture, or its file is gone. */
  async function read(promptHash: string): Promise<StoredImage | null> {
    const cached = await db.query.backgroundCache.findFirst({ where: { promptHash } });
    const bytes = cached && (await storage.read(cached.storageKey));
    return bytes ? readUpload(bytes, IMAGE_TYPES) : null;
  }

  /** Returns the hash to `read` the picture with. */
  async function make(request: BackgroundRequest): Promise<string> {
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

/** FLUX.2 has no separate field for what to leave out, so the prompt itself says it. */
export function backgroundPrompt({ scene, palette }: Pick<BackgroundRequest, "scene" | "palette">) {
  return [
    scene.trim(),
    `Colours: mostly ${palette.mainBackground.hex}, with ${palette.secondaryBackground.hex}, and small accents of ${palette.accent.hex}.`,
    "An empty background for an advert, seen as a photograph.",
    "No text, no letters, no numbers, no signs, no logos, no people, no hands, no product in the centre.",
  ].join(" ");
}
