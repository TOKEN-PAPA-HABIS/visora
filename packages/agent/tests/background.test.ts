import type { Database } from "@visora/db";
import { createTestDatabase } from "@visora/db/testing";
import type { Palette } from "@visora/db/values/brand";
import { createMemoryStorage } from "@visora/storage/memory";
import { afterAll, beforeAll, expect, test } from "bun:test";
import sharp from "sharp";

import { createBackgrounds } from "../src/background";
import { type ImageConfig, createCloudflare, createImageProviders } from "../src/image-provider";
import { isQuotaError } from "../src/provider-error";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Database;
beforeAll(async () => {
  database = await createTestDatabase();
  db = database.db;
});
afterAll(() => database.drop());

const color = (hex: string) => ({ hex, name: hex, share: null });
const palette: Palette = {
  mainBackground: color("#2B1B12"),
  secondaryBackground: color("#5A3A26"),
  accent: color("#E8833A"),
  headingOnDark: color("#FFF4E6"),
  lightBackground: color("#F7EBDD"),
};
const signal = new AbortController().signal;
const config = {
  IMAGE_PROVIDER: "cloudflare",
  IMAGE_MODEL: "flux-2-klein-4b",
  CLOUDFLARE_ACCOUNT_ID: "account",
  CLOUDFLARE_API_TOKEN: "token",
} as const;

const picture = (width = 64, height = 80) =>
  sharp({ create: { width, height, channels: 3, background: "#2B1B12" } })
    .jpeg()
    .toBuffer();
const answers = (image: Buffer) =>
  Response.json({ result: { image: image.toString("base64") }, success: true, errors: [] });
const refuses = (status: number, code: number, message = "refused") =>
  Response.json({ result: null, success: false, errors: [{ code, message }] }, { status });

/** Cloudflare, answering with `script`, one entry per request. */
const cloudflare = (...script: (Response | Error)[]) => cloudflareWith(config, ...script);
function cloudflareWith(model: ImageConfig, ...script: (Response | Error)[]) {
  const requests: Request[] = [];
  const provider = createCloudflare(model, {
    retryDelayMs: 0,
    fetch: async (request) => {
      const answer = script[requests.push(request) - 1];
      if (!answer) throw new Error("Cloudflare was called more often than the script allows");
      if (answer instanceof Error) throw answer;
      return answer;
    },
  });
  return { provider, requests };
}
const scene = (text: string) => ({ scene: text, width: 1080, height: 1350, palette, signal });

test("the stub draws the brand's colours at the exact size, without a key", async () => {
  const { provider } = createImageProviders({ IMAGE_PROVIDER: "stub", IMAGE_MODEL: "any" });
  const backgrounds = createBackgrounds({ db, storage: createMemoryStorage(), provider });
  const image = await backgrounds.read(await backgrounds.make(scene("A café table")));

  expect(image).toMatchObject({ mime: "image/jpeg", width: 1080, height: 1350 });
  const [r, g, b] = await sharp(image!.bytes)
    .extract({ left: 300, top: 100, width: 1, height: 1 })
    .raw()
    .toBuffer();
  expect(Math.abs(r! - 0x2b) + Math.abs(g! - 0x1b) + Math.abs(b! - 0x12)).toBeLessThan(12);
});

test("Cloudflare gets the scene with the brand's colours and the rule against text", async () => {
  const { provider, requests } = cloudflare(answers(await picture()));
  const backgrounds = createBackgrounds({ db, storage: createMemoryStorage(), provider });
  const promptHash = await backgrounds.make(scene("A quiet terrace"));
  expect(await backgrounds.read(promptHash)).toMatchObject({
    mime: "image/jpeg",
    width: 64,
    height: 80,
  });

  const [request] = requests;
  expect(request!.url).toEndWith("/accounts/account/ai/run/@cf/black-forest-labs/flux-2-klein-4b");
  expect(request!.headers.get("authorization")).toBe("Bearer token");
  const form = await request!.formData();
  expect(form.get("width")).toBe("1080");
  expect(form.get("height")).toBe("1350");
  for (const part of ["A quiet terrace", "#2B1B12", "#E8833A", "No text", "no logos"]) {
    expect(form.get("prompt")).toContain(part);
  }
});

test("the same request is not paid for twice; another scene, size or lost file is", async () => {
  const image = await picture();
  const { provider, requests } = cloudflare(...Array.from({ length: 4 }, () => answers(image)));
  const storage = createMemoryStorage();
  const { make, read } = createBackgrounds({ db, storage, provider });

  const first = await make(scene("A garden"));
  expect(await make(scene("A garden"))).toBe(first);
  expect(requests).toHaveLength(1);

  await make(scene("A beach"));
  await make({ ...scene("A garden"), height: 1080 });
  expect(requests).toHaveLength(3);

  storage.files.clear();
  expect(await read(first)).toBeNull();
  await make(scene("A garden"));
  expect(requests).toHaveLength(4);
});

test("a short outage is tried again", async () => {
  const { provider, requests } = cloudflare(
    refuses(429, 3040, "Out of capacity"),
    new Response("<html>Bad gateway</html>", { status: 502 }),
    answers(await picture()),
  );
  await provider.generate({ ...scene(""), prompt: "A garden" });
  expect(requests).toHaveLength(3);
});

test("an outage that lasts is an error, and not a quota", async () => {
  const { provider, requests } = cloudflare(
    ...Array.from({ length: 3 }, () => new Error("offline")),
  );
  const error = await provider.generate({ ...scene(""), prompt: "A garden" }).catch((e) => e);
  expect(error.message).toBe("The image provider did not answer");
  expect(isQuotaError(error)).toBe(false);
  expect(requests).toHaveLength(3);
});

test("a used up allowance is a quota, and is not tried again", async () => {
  const { provider, requests } = cloudflare(refuses(429, 3036));
  const error = await provider.generate({ ...scene(""), prompt: "A garden" }).catch((e) => e);
  expect(isQuotaError(error)).toBe(true);
  expect(requests).toHaveLength(1);
});

test("no capacity and a wrong model name are no quota and no refused prompt", async () => {
  const busy = cloudflare(...Array.from({ length: 3 }, () => refuses(429, 3040)));
  const request = { ...scene(""), prompt: "A garden" };
  const error = await busy.provider.generate(request).catch((e) => e);
  expect(isQuotaError(error)).toBe(false);
  expect(busy.requests).toHaveLength(3);

  const wrong = cloudflare(refuses(400, 5007, "No such model"));
  await expect(wrong.provider.generate(request)).rejects.toMatchObject({ statusCode: 404 });
});

test("a refused prompt reaches the agent with the reason, and is not tried again", async () => {
  const { provider, requests } = cloudflare(refuses(400, 3030, "Prompt was flagged"));
  await expect(provider.generate({ ...scene(""), prompt: "A garden" })).rejects.toThrow(
    "Prompt was flagged",
  );
  expect(requests).toHaveLength(1);
});

const paid = { ...config, IMAGE_MODEL: "flux-3.1-image" } as const;
const link = "https://pictures.example/sample.jpg";
const answersWithLink = () =>
  Response.json({
    result: { state: "Completed", result: { image: link } },
    success: true,
    errors: [],
  });
const refusesPaid = (status: number, code: number, message = "refused") =>
  Response.json({ result: {}, success: false, errors: [{ code, message }] }, { status });

test("the paid model gets JSON and answers with a link to the picture", async () => {
  const image = await picture();
  const { provider, requests } = cloudflareWith(
    paid,
    answersWithLink(),
    new Response(new Uint8Array(image)),
  );
  const bytes = await provider.generate({ ...scene(""), prompt: "A garden" });
  expect(Buffer.from(bytes).equals(image)).toBe(true);

  const [asked, downloaded] = requests;
  expect(asked!.url).toEndWith("/accounts/account/ai/run");
  expect(await asked!.json()).toEqual({
    model: "black-forest-labs/flux-3.1-image",
    input: { prompt: "A garden", width: 1080, height: 1350, mode: "fast", output_format: "jpeg" },
  });
  expect(downloaded!.url).toBe(link);
  // The link is on another server, which must never see the token.
  expect(downloaded!.headers.has("authorization")).toBe(false);
});

test("without credit the free model makes the picture, and the paid one is asked again next time", async () => {
  const image = await picture();
  const main = cloudflareWith(
    paid,
    refusesPaid(402, 2021, "Insufficient credits"),
    answersWithLink(),
    new Response(new Uint8Array(image)),
  );
  const free = cloudflare(answers(image));
  const { make } = createBackgrounds({
    db,
    storage: createMemoryStorage(),
    provider: main.provider,
    fallback: free.provider,
  });

  const fromFree = await make(scene("A rooftop"));
  expect(free.requests).toHaveLength(1);
  const row = await db.query.backgroundCache.findFirst({ where: { promptHash: fromFree } });
  expect(row!.model).toBe("flux-2-klein-4b");

  expect(await make(scene("A rooftop"))).not.toBe(fromFree);
  expect(free.requests).toHaveLength(1);
});

test("the free model steps in when the paid one stays down or refuses; its own refusal reaches the agent", async () => {
  const down = cloudflareWith(paid, new Error("offline"), refusesPaid(500, 7000));
  const image = await picture();
  const free = cloudflare(answers(image), answers(image), refuses(400, 3030, "Prompt was flagged"));
  const deps = { db, storage: createMemoryStorage(), fallback: free.provider };
  await createBackgrounds({ ...deps, provider: down.provider }).make(scene("A harbour"));
  expect(down.requests).toHaveLength(2);
  expect(free.requests).toHaveLength(1);

  const refusing = cloudflareWith(paid, refusesPaid(400, 7003), refusesPaid(400, 7003));
  const { make } = createBackgrounds({ ...deps, provider: refusing.provider });
  await make(scene("A market"));
  expect(free.requests).toHaveLength(2);
  await expect(make(scene("A cellar"))).rejects.toMatchObject({
    statusCode: 400,
    message: "Prompt was flagged",
  });
});

test("only a paid model has a fallback", () => {
  expect(createImageProviders(paid).fallback?.model).toBe("flux-2-klein-4b");
  expect(createImageProviders(config).fallback).toBeUndefined();
});
