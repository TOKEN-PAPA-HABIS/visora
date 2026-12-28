import type { Database } from "@visora/db";
import { agentRun, approval } from "@visora/db/schema/agent";
import { user } from "@visora/db/schema/auth";
import { brand, brandKit, media, product } from "@visora/db/schema/brand";
import { asset, campaign } from "@visora/db/schema/campaign";
import { backgroundCache } from "@visora/db/schema/output";
import { createTestDatabase } from "@visora/db/testing";
import { createMemoryStorage } from "@visora/storage/memory";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";

import { createBackgrounds } from "../src/background";
import { type ImageProvider, createImageProvider } from "../src/image-provider";
import { type RunDefinition, createAgent, createCampaignRun } from "../src/index";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Database;
let campaignRun: RunDefinition;
const storage = createMemoryStorage();
const stub = createImageProvider({ IMAGE_PROVIDER: "stub", IMAGE_MODEL: "" });
/** A test can put another one in its place. */
let provider: ImageProvider;
beforeEach(async () => {
  provider = stub;
  await db.delete(backgroundCache);
});
beforeAll(async () => {
  database = await createTestDatabase();
  db = database.db;
  campaignRun = createCampaignRun({
    storage,
    backgrounds: createBackgrounds({
      db,
      storage,
      provider: { name: "test", model: "test", generate: (request) => provider.generate(request) },
    }),
  });
});
afterAll(() => database.drop());

type Turn = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

let calls = 0;
const uses = (...tools: [name: string, input?: object][]): Turn => ({
  content: tools.map(([toolName, input = {}]) => ({
    type: "tool-call",
    toolCallId: `call-${++calls}`,
    toolName,
    input: JSON.stringify(input),
  })),
  finishReason: { unified: "tool-calls", raw: undefined },
  usage: {
    inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 5, text: 5, reasoning: 0 },
  },
  warnings: [],
});

const PRODUCT_COLOR = "#00C853";
const DAY = 24 * 60 * 60 * 1000;
/** The day in Jakarta, `days` from now. */
const day = (days: number) =>
  new Date(Date.now() + days * DAY + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

const item = (changes: object = {}) => ({
  title: "Kenalan dengan rasanya",
  format: "feed",
  copy: { headline: "Kopi susu buat sore kamu", cta: "Pesan sekarang" },
  caption: "Sore-sore paling pas ditemani kopi susu.",
  publishAt: null as { date: string; time: string } | null,
  productId: null as string | null,
  ...changes,
});
const plan = (changes: object = {}) => ({
  name: "Kenalkan kopi susu",
  audience: "Mahasiswa",
  keyMessage: "Kopi susu buat sore santai",
  cta: "Pesan sekarang",
  tone: "Hangat",
  assumptions: ["Produk belum disebut."],
  period: null,
  discount: null,
  items: [item()],
  reply: null,
  ...changes,
});
const proposes = (input: object) => uses(["plan_campaign", input], ["request_approval"]);

/** A plain square, in storage and in **Media**. A product photo has its cut-out, like after a check. */
async function addImage(brandId: string, kind: "logo" | "product_photo", background: string) {
  const bytes = await sharp({ create: { width: 40, height: 40, channels: 3, background } })
    .png()
    .toBuffer();
  const storageKey = crypto.randomUUID();
  await storage.write(storageKey, bytes, "image/png");
  const [added] = await db
    .insert(media)
    .values({
      brandId,
      kind,
      storageKey,
      ...(kind === "product_photo" && {
        cutoutKey: storageKey,
        cutoutWidth: 40,
        cutoutHeight: 40,
        photoProblems: [],
      }),
      mime: "image/png",
      width: 40,
      height: 40,
      sizeBytes: bytes.byteLength,
    })
    .returning();
  return added!.id;
}

/** A seller with an approved kit, a campaign and its queued run. */
async function newCampaign(goal: string, prices: Record<string, number | null> = {}) {
  const userId = crypto.randomUUID();
  await db.insert(user).values({ id: userId, name: "Seller", email: `${userId}@example.com` });
  const [seller] = await db
    .insert(brand)
    .values({
      ownerUserId: userId,
      name: "Kopi Senja",
      category: "food_drink",
      city: "Bogor",
      mainCustomer: "Mahasiswa",
    })
    .returning();
  const brandId = seller!.id;
  const color = { hex: "#2B1B12", name: "Espresso", share: null };
  const logo = await addImage(brandId, "logo", "#E8833A");
  const [kit] = await db
    .insert(brandKit)
    .values({
      brandId,
      version: 1,
      source: "agent",
      status: "approved",
      approvedAt: new Date(),
      palette: {
        mainBackground: color,
        secondaryBackground: color,
        accent: color,
        headingOnDark: color,
        lightBackground: color,
      },
      fonts: { heading: "fraunces", body: "inter" },
      logoOnDarkMediaId: logo,
      logoOnLightMediaId: logo,
      tone: { tone: "Hangat", address: "kamu", emoji: "jarang", avoid: [] },
    })
    .returning();
  const products: Record<string, string> = {};
  for (const [name, priceIdr] of Object.entries(prices)) {
    const photoMediaId = await addImage(brandId, "product_photo", PRODUCT_COLOR);
    const [added] = await db
      .insert(product)
      .values({ brandId, photoMediaId, name, priceIdr })
      .returning();
    products[name] = added!.id;
  }
  const [started] = await db
    .insert(campaign)
    .values({ brandId, brandKitId: kit!.id, goal, contentLanguage: "id" })
    .returning();
  const campaignId = started!.id;
  return { brandId, campaignId, products, runId: await queueRun(brandId, campaignId) };
}

async function queueRun(brandId: string, campaignId: string) {
  const [run] = await db
    .insert(agentRun)
    .values({ brandId, campaignId, kind: "campaign" })
    .returning();
  return run!.id;
}

async function work(runId: string, ...script: Turn[]) {
  let next = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      const turn = script[next++];
      if (!turn) throw new Error("The model was called more often than the script allows");
      return turn;
    },
  });
  await createAgent({
    db,
    model,
    definitions: { campaign: campaignRun },
    log: { info() {}, error() {} },
  }).continueRun(runId, new AbortController().signal);
  const run = await db.query.agentRun.findFirst({
    where: { id: runId },
    with: { steps: { orderBy: { seq: "asc" } }, approvals: true },
  });
  return {
    run: run!,
    steps: run!.steps.map(({ tool, status }) => `${tool} ${status}`),
    /** What the model was sent before its answer number `turn`. */
    heard: (turn: number) => JSON.stringify(model.doGenerateCalls[turn]!.prompt.at(-1)),
  };
}

const saved = async (campaignId: string) =>
  (await db.query.campaign.findFirst({
    where: { id: campaignId },
    with: { assets: { orderBy: { position: "asc" } } },
  }))!;

/** What `approval.decide` in packages/api leaves behind for the worker. */
async function decide(runId: string, decision: "approved" | "rejected", note?: string) {
  await db
    .update(approval)
    .set({ decision, note, decidedAt: new Date() })
    .where(eq(approval.agentRunId, runId));
  await db.update(agentRun).set({ status: "queued" }).where(eq(agentRun.id, runId));
}

test("a goal without dates and products becomes a plan that waits for the approval", async () => {
  const { campaignId, runId } = await newCampaign("kenalkan kopi susu kami");
  const { run, steps, heard } = await work(
    runId,
    uses(["get_brand_kit"], ["get_products"]),
    proposes(plan({ items: [item(), item({ format: "story", caption: null })] })),
  );

  expect(heard(0)).toContain("kenalkan kopi susu kami");
  expect(heard(0)).toContain(day(0));
  expect(heard(1)).toContain("Hangat");
  expect(steps).toEqual([
    "get_brand_kit ok",
    "get_products ok",
    "plan_campaign ok",
    "request_approval ok",
  ]);
  // The agent panel shows these.
  expect(run.steps.slice(0, 3)).toMatchObject([
    { output: { version: 1 } },
    { output: { products: [] } },
    { output: { itemCount: 2, reply: null } },
  ]);
  expect(run).toMatchObject({ status: "waiting_approval", error: null });
  expect(run.approvals).toMatchObject([{ kind: "plan", campaignId, decision: "pending" }]);
  expect(await saved(campaignId)).toMatchObject({
    name: "Kenalkan kopi susu",
    periodStart: null,
    periodEnd: null,
    plan: { audience: "Mahasiswa", discountPercent: null, assumptions: ["Produk belum disebut."] },
    assets: [
      { position: 1, formatKey: "feed", width: 1080, height: 1350, publishAt: null },
      { position: 2, formatKey: "story", width: 1080, height: 1920, status: "planned" },
    ],
  });
});

test("the agent is told which products have no usable photo", async () => {
  const { runId, products } = await newCampaign("Promo keripik", { Balado: 15_000, Pisang: null });
  const { photoMediaId } = (await db.query.product.findFirst({
    where: { id: products["Balado"] },
  }))!;
  await db
    .update(media)
    .set({ photoProblems: ["hand"] })
    .where(eq(media.id, photoMediaId));

  const { run } = await work(runId, uses(["get_products"]), proposes(plan()));
  expect(run.steps[0]).toMatchObject({
    output: {
      products: [
        { name: "Balado", priceIdr: 15_000, hasUsablePhoto: false },
        { name: "Pisang", priceIdr: null, hasUsablePhoto: true },
      ],
    },
  });
});

test("dates in the goal become a period and publish times in Jakarta", async () => {
  const { campaignId, runId, products } = await newCampaign(
    "Diskon 20% kopi susu mulai  Jumat, 3 hari",
    { "Kopi Susu": 25_000 },
  );
  const { run } = await work(
    runId,
    proposes(
      plan({
        period: { start: day(2), end: day(4), goalSays: "Mulai Jumat, 3 hari" },
        discount: { percent: 20, goalSays: "diskon 20%" },
        items: [
          item({
            copy: { headline: "Kopi Susu cuma Rp20.000", subline: "Hemat 5rb, diskon 20%" },
            publishAt: { date: day(1), time: "18:30" },
            productId: products["Kopi Susu"],
          }),
        ],
      }),
    ),
  );

  expect(run.status).toBe("waiting_approval");
  expect(await saved(campaignId)).toMatchObject({
    periodStart: day(2),
    periodEnd: day(4),
    plan: { discountPercent: 20 },
    assets: [{ productId: products["Kopi Susu"], publishAt: new Date(`${day(1)}T18:30:00+07:00`) }],
  });
});

test("facts nobody gave are refused, and the model is told all of them at once", async () => {
  const { campaignId, runId, products } = await newCampaign("Promo kopi susu", {
    "Kopi Susu": 25_000,
    "Kopi Pandan": 28_000,
  });
  const { run, steps, heard } = await work(
    runId,
    proposes(
      plan({
        period: { start: day(1), end: day(1), goalSays: "besok" },
        discount: { percent: 20, goalSays: "diskon 20%" },
        items: [
          item({ copy: { headline: "Cuma Rp15.000" } }),
          item({ copy: { headline: "100% arabika" }, productId: crypto.randomUUID() }),
          item({ copy: { headline: "Rp28.000" }, productId: products["Kopi Susu"] }),
          item({ publishAt: { date: day(-1), time: "09:00" } }),
        ],
      }),
    ),
    proposes(plan({ items: [item({ publishAt: { date: day(1), time: "09:00" } })] })),
    proposes(plan({ items: [item({ format: "reel" })] })),
    proposes(plan({ items: Array.from({ length: 7 }, () => item()) })),
    // Another product's price is fine in the caption, where the text says which one it is.
    proposes(
      plan({
        items: [item({ caption: "Kopi Pandan Rp28.000", productId: products["Kopi Susu"] })],
      }),
    ),
  );

  for (const problem of [
    `period.goalSays: \\"besok\\" is not in the goal`,
    `discount.goalSays: \\"diskon 20%\\" is not in the goal`,
    "items[0] title and copy: Rp15.000 is not a known amount",
    "items[1] title and copy: the seller never said 100%",
    "items[1].productId: no such product",
    "items[2] title and copy: Rp28.000 is not a known amount. Amounts allowed here: Rp25.000",
    "items[3].publishAt is in the past",
  ]) {
    expect(heard(1)).toContain(problem);
  }
  expect(heard(2)).toContain("the plan has no period");
  expect(steps.slice(0, 8).every((step) => step.endsWith("error"))).toBe(true);
  expect(run.status).toBe("waiting_approval");
  expect((await saved(campaignId)).assets).toHaveLength(1);
});

test("a discount has the size the seller named", async () => {
  const { runId } = await newCampaign("Diskon 20% semua kopi");
  const discount = { percent: 25, goalSays: "Diskon 20%" };
  const { heard } = await work(runId, proposes(plan({ discount })), proposes(plan()));
  expect(heard(1)).toContain("does not say 25%");
});

test("after a note the model gets the plan as the seller left it", async () => {
  const { campaignId, runId } = await newCampaign("Kenalkan kopi susu", { "Kopi Susu": 25_000 });
  await work(runId, proposes(plan({ items: [item(), item({ title: "Kedua" }), item()] })));

  const [first, second, third] = (await saved(campaignId)).assets;
  const publishAt = new Date(Date.now() + 3 * DAY);
  await db
    .update(asset)
    .set({ copy: { headline: "Ngopi 18rb aja" }, publishAt, changedByUser: true })
    .where(eq(asset.id, first!.id));
  await db.delete(asset).where(eq(asset.id, third!.id));
  await decide(runId, "rejected", "Tambah diskon 10% di item kedua");

  const [date, time] = new Date(publishAt.getTime() + 7 * 60 * 60 * 1000).toISOString().split("T");
  const kept = item({
    copy: { headline: "Ngopi 18rb aja" },
    publishAt: { date, time: time!.slice(0, 5) },
  });
  const changed = plan({
    discount: { percent: 10, goalSays: "diskon 10%" },
    items: [kept, item({ title: "Kedua", copy: { headline: "Diskon 10%, jadi Rp22.500" } })],
    reply: "Diskon 10% sudah saya tambahkan di “Kedua”. Yang lain tetap.",
  });
  const again = await work(
    runId,
    // Asking again without a new plan is not enough.
    uses(["request_approval"]),
    proposes(changed),
  );

  const told = again.heard(0);
  expect(told).toContain("Tambah diskon 10% di item kedua");
  expect(told).toContain("Ngopi 18rb aja");
  expect(told.match(/"changedBySeller":true/g)).toHaveLength(1);
  expect(told.match(/"changedBySeller":false/g)).toHaveLength(1);
  expect(again.heard(1)).toContain("Call plan_campaign first");
  expect(again.run.status).toBe("waiting_approval");
  expect(again.run.approvals.map(({ decision }) => decision).sort()).toEqual([
    "pending",
    "rejected",
  ]);
  expect(again.run.steps.at(-2)!.output).toEqual({ itemCount: 2, reply: changed.reply });
  const { assets, plan: summary } = await saved(campaignId);
  expect(summary).not.toHaveProperty("reply");
  expect(summary!.discountPercent).toBe(10);
  expect(assets.map(({ copy }) => copy.headline)).toEqual([
    "Ngopi 18rb aja",
    "Diskon 10%, jadi Rp22.500",
  ]);
  expect(assets.map(({ id }) => id)).not.toContain(second!.id);

  // The seller's price stays theirs when the discount changes once more.
  await decide(runId, "rejected", "diskonnya 20% saja");
  const last = await work(
    runId,
    proposes(
      plan({
        discount: { percent: 20, goalSays: "20% saja" },
        items: [kept],
        reply: "Diskonnya sekarang 20%.",
      }),
    ),
  );
  expect(last.heard(0).match(/"changedBySeller":true/g)).toHaveLength(1);
  expect(last.steps.at(-1)).toBe("request_approval ok");
});

test("a price from the old discount does not survive a new one", async () => {
  const { runId } = await newCampaign("Diskon 20% kopi susu", { "Kopi Susu": 25_000 });
  const cheap = [item({ copy: { headline: "Cuma Rp20.000" } })];
  await work(
    runId,
    proposes(plan({ discount: { percent: 20, goalSays: "Diskon 20%" }, items: cheap })),
  );
  await decide(runId, "rejected", "diskonnya 10% saja");

  const discount = { percent: 10, goalSays: "10% saja" };
  const { heard } = await work(
    runId,
    proposes(plan({ discount, items: cheap })),
    proposes(plan({ discount, reply: "Harganya jadi Rp15.000." })),
    proposes(plan({ discount, reply: "Harganya jadi Rp22.500." })),
  );
  expect(heard(1)).toContain("Rp20.000 is not a known amount");
  // The seller also hears what changed, and that has to be true as well.
  expect(heard(1)).toContain("reply: the seller asked for a change");
  expect(heard(2)).toContain("reply: Rp15.000 is not a known amount");
});

test("a goal that does not fit ends the run without a plan", async () => {
  const { campaignId, runId } = await newCampaign("kerjakan PR matematika saya");
  const { run, steps } = await work(runId, uses(["decline_goal", { reason: "Homework" }]));

  expect(run).toMatchObject({ status: "failed", error: "goal_declined", approvals: [] });
  expect(steps).toEqual(["decline_goal ok"]);
  expect((await saved(campaignId)).plan).toBeNull();
});

test("a new run after a failure continues with the plan and the notes there are", async () => {
  const { brandId, campaignId, runId } = await newCampaign("Kenalkan kopi susu");
  await work(runId, proposes(plan({ name: "Rencana pertama" })));
  await decide(runId, "rejected", "Lebih lucu");
  await db.update(agentRun).set({ status: "failed" }).where(eq(agentRun.id, runId));

  const { heard, run } = await work(
    await queueRun(brandId, campaignId),
    uses(["decline_goal", { reason: "Not funny" }]),
    proposes(plan({ reply: "Semua judul saya buat lebih lucu." })),
  );
  expect(heard(0)).toContain("Rencana pertama");
  expect(heard(0)).toContain("Lebih lucu");
  expect(heard(1)).toContain("has a plan already");
  expect(run.status).toBe("waiting_approval");
});

test("a run that was ended in the meantime changes no plan", async () => {
  const { campaignId, runId } = await newCampaign("Kenalkan kopi susu");
  await db.update(agentRun).set({ status: "failed" }).where(eq(agentRun.id, runId));
  const run = (await db.query.agentRun.findFirst({ where: { id: runId } }))!;
  const context = { db, run, signal: new AbortController().signal, fail() {} };

  await expect(campaignRun.tools.plan_campaign!.execute(plan(), context)).rejects.toThrow("ended");
  expect((await saved(campaignId)).assets).toEqual([]);
});

/** A campaign whose approved plan has these items, with its run queued to make the designs. */
async function approvedCampaign(
  items: (products: Record<string, string>) => object[],
  prices: Record<string, number | null> = {},
) {
  const started = await newCampaign("Kenalkan kopi susu", prices);
  await work(started.runId, proposes(plan({ items: items(started.products) })));
  await decide(started.runId, "approved");
  const { assets } = await saved(started.campaignId);
  return { ...started, ids: assets.map(({ id }) => id) };
}

const scene = "A plain studio wall in soft evening light.";
const background = (itemId: string): [string, object] => ["generate_background", { itemId, scene }];
const render = (itemId: string, layout: string): [string, object] => [
  "render_template",
  { itemId, layout },
];

const designs = async (campaignId: string) =>
  (await db.query.campaign.findFirst({
    where: { id: campaignId },
    with: {
      assets: {
        orderBy: { position: "asc" },
        with: { versions: true, currentVersion: { with: { render: true } } },
      },
    },
  }))!.assets;

test("an approved plan becomes one design per item, with the product and the brand on it", async () => {
  const { brandId, campaignId, runId, ids } = await approvedCampaign(
    (products) => [item({ productId: products["Kopi Susu"] }), item({ format: "story" })],
    { "Kopi Susu": 25_000 },
  );
  const [feed, story] = ids as [string, string];
  // Two turns: the run ends by itself after the last design.
  const { run, steps, heard } = await work(
    runId,
    uses(background(feed), background(story)),
    uses(render(feed, "feed-photo"), render(story, "story-text")),
  );

  const briefing = heard(0);
  expect(briefing).toContain(feed);
  expect(briefing).toContain("feed-photo");
  expect(briefing).not.toContain("feed-text");
  expect(briefing).toContain("story-text");
  expect(briefing.match(/"mediaType":"image\/jpeg"/g)).toHaveLength(1);
  expect(steps.slice(-4)).toEqual([
    "generate_background ok",
    "generate_background ok",
    "render_template ok",
    "render_template ok",
  ]);
  expect(run).toMatchObject({ status: "done", error: null });

  const made = await designs(campaignId);
  expect(made).toMatchObject([
    {
      status: "ready",
      layoutKey: "feed-photo",
      versions: [{ version: 1, reason: "initial" }],
      currentVersion: { render: { brandId, kind: "asset_render", width: 1080, height: 1350 } },
    },
    { status: "ready", layoutKey: "story-text", currentVersion: { render: { height: 1920 } } },
  ]);

  const { designDoc, render: png } = made[0]!.currentVersion!;
  const ownBackground = await db.query.media.findFirst({
    where: { id: designDoc.content.background!.mediaId },
  });
  expect(ownBackground).toMatchObject({ brandId, kind: "background" });
  expect(storage.files.has(ownBackground!.storageKey)).toBe(true);

  const picture = sharp((await storage.read(png!.storageKey))!);
  expect(await picture.metadata()).toMatchObject({ format: "png", width: 1080, height: 1350 });
  const photo = designDoc.layers.find(
    (layer) => layer.type === "image" && layer.source.kind === "photo",
  )!;
  const [r, g, b] = await picture
    .extract({
      left: Math.round(photo.x + photo.width / 2),
      top: Math.round(photo.y + photo.height / 2),
      width: 1,
      height: 1,
    })
    .raw()
    .toBuffer();
  expect([r, g, b]).toEqual([0x00, 0xc8, 0x53]);
});

test.each([
  ["was rejected", ["hand" as const]],
  ["is not checked yet", null],
])("a photo that %s is not used", async (_, photoProblems) => {
  const { campaignId, runId, products, ids } = await approvedCampaign(
    (known) => [item({ productId: known["Keripik"] })],
    { Keripik: null },
  );
  const { photoMediaId } = (await db.query.product.findFirst({
    where: { id: products["Keripik"] },
  }))!;
  await db.update(media).set({ photoProblems }).where(eq(media.id, photoMediaId));

  const { heard } = await work(
    runId,
    uses(background(ids[0]!)),
    uses(render(ids[0]!, "feed-photo")),
    uses(render(ids[0]!, "feed-text")),
  );
  expect(heard(0)).not.toContain("image/jpeg");
  expect(heard(2)).toContain("Use one of: feed-text");
  expect((await designs(campaignId))[0]!.currentVersion!.designDoc.content.photo).toBeNull();
});

test("a background does not count any more when the photo has changed since", async () => {
  const { brandId, campaignId, runId, ids } = await approvedCampaign(
    (products) => [item({ productId: products["Kopi Susu"] }), item()],
    { "Kopi Susu": 25_000 },
  );
  const [withPhoto, without] = ids as [string, string];
  provider = failsAfter(1, 503);
  await work(
    runId,
    uses(background(withPhoto)),
    uses(["generate_background", { itemId: without, scene: `${scene} Seen from the left.` }]),
  );
  await db
    .update(media)
    .set({ photoProblems: ["hand"] })
    .where(and(eq(media.brandId, brandId), eq(media.kind, "product_photo")));

  provider = stub;
  const { run, heard } = await work(
    await queueRun(brandId, campaignId),
    uses(render(withPhoto, "feed-text")),
    uses(background(withPhoto), background(without)),
    uses(render(withPhoto, "feed-text"), render(without, "feed-text")),
  );
  expect(heard(0)).not.toContain('\\"hasBackground\\": true');
  expect(heard(1)).toContain("its photo has changed since");
  expect(run.status).toBe("done");
});

test("the model cannot skip the background, make a design twice or change the plan", async () => {
  const { campaignId, runId, ids } = await approvedCampaign(() => [item(), item()]);
  const [first, second] = ids as [string, string];
  const { run, heard } = await work(
    runId,
    uses(render(first, "feed-text"), background(crypto.randomUUID()), ["plan_campaign", plan()]),
    uses(background(first)),
    uses(render(first, "feed-text"), render(first, "feed-text")),
    uses(background(first), background(second)),
    uses(render(second, "feed-text")),
  );
  for (const problem of ["has no background", "no such item", "The seller approved the plan"]) {
    expect(heard(1)).toContain(problem);
  }
  expect(heard(3)).toContain("has its design already");
  expect(heard(4)).toContain("has its design already");
  expect(run.status).toBe("done");
  expect((await designs(campaignId)).map(({ versions }) => versions.length)).toEqual([1, 1]);
});

/** Works for the first `working` pictures. */
function failsAfter(working: number, statusCode: number): ImageProvider {
  let made = 0;
  return {
    ...stub,
    async generate(request) {
      if (made++ < working) return stub.generate(request);
      const details = { url: "https://example.com", requestBodyValues: {}, isRetryable: false };
      throw new APICallError({ message: "refused", statusCode, ...details });
    },
  };
}

test("an image provider that stays down fails the run, and a new run makes what is missing", async () => {
  const { brandId, campaignId, runId, ids } = await approvedCampaign(() => [item(), item()]);
  const [first, second] = ids as [string, string];
  provider = failsAfter(1, 503);
  const failed = await work(
    runId,
    uses(
      ["generate_background", { itemId: first, scene }],
      ["generate_background", { itemId: second, scene: `${scene} Seen from the left.` }],
    ),
  );
  expect(failed.run).toMatchObject({ status: "failed", error: "image_provider" });
  const worked = failed.run.steps.find(
    ({ tool, status }) => tool === "generate_background" && status === "ok",
  )!;
  const { itemId: done } = worked.output as { itemId: string };
  const missing = done === first ? second : first;

  provider = stub;
  const { run, heard } = await work(
    await queueRun(brandId, campaignId),
    uses(background(missing)),
    uses(render(first, "feed-text"), render(second, "feed-text")),
  );
  expect(heard(0).match(/\\"hasBackground\\": true/g)).toHaveLength(1);
  expect(heard(0).match(/\\"hasBackground\\": false/g)).toHaveLength(1);
  expect(run).toMatchObject({ status: "done", error: null });
});

test("a used up allowance pauses the run, and it goes on with the backgrounds it has", async () => {
  const { runId, ids } = await approvedCampaign(() => [item(), item()]);
  const [first, second] = ids as [string, string];
  provider = failsAfter(1, 429);
  const paused = await work(
    runId,
    uses(background(first)),
    uses(["generate_background", { itemId: second, scene: `${scene} Seen from the left.` }]),
  );
  expect(paused.run).toMatchObject({ status: "paused", error: "provider_quota" });

  provider = stub;
  await db.update(agentRun).set({ status: "queued" }).where(eq(agentRun.id, runId));
  const { run, heard } = await work(
    runId,
    uses(background(second)),
    uses(render(first, "feed-text"), render(second, "feed-text")),
  );
  expect(heard(0)).toContain("make this call again");
  expect(run).toMatchObject({ status: "done", error: null });
});

test("the model can describe another scene when the provider refuses one", async () => {
  const { runId, ids } = await approvedCampaign(() => [item()]);
  provider = failsAfter(0, 400);
  const { run } = await work(
    runId,
    uses(background(ids[0]!)),
    // The model gives up, so nobody can say why better than "unexpected".
    { ...uses(), content: [], finishReason: { unified: "stop", raw: undefined } },
  );
  expect(run).toMatchObject({ status: "failed", error: "unexpected" });
});
