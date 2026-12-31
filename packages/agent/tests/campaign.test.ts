import type { Database } from "@visora/db";
import { agentRun, approval } from "@visora/db/schema/agent";
import { user } from "@visora/db/schema/auth";
import { brand, brandKit, media, product } from "@visora/db/schema/brand";
import { asset, assetVersion, campaign } from "@visora/db/schema/campaign";
import { backgroundCache, campaignExport, exportItem } from "@visora/db/schema/output";
import { createTestDatabase } from "@visora/db/testing";
import { createDesign, toDesignBrand } from "@visora/design-doc";
import { sampleBrand } from "@visora/design-doc/samples";
import type { DesignContent } from "@visora/design-doc/schema";
import { createMemoryStorage } from "@visora/storage/memory";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { unzipSync } from "fflate";
import sharp from "sharp";

import { createBackgrounds } from "../src/background";
import { type ImageProvider, createImageProviders } from "../src/image-provider";
import {
  type RunDefinition,
  createAgent,
  createBrandCheck,
  createCampaignRun,
  createEdits,
  createExports,
  createRevisionRun,
} from "../src/index";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Database;
let campaignRun: RunDefinition;
let revisionRun: RunDefinition;
let edits: ReturnType<typeof createEdits>;
const storage = createMemoryStorage();
const { provider: stub } = createImageProviders({ IMAGE_PROVIDER: "stub", IMAGE_MODEL: "" });
/** A test can put another one in its place. */
let provider: ImageProvider;
/** What the model that checks designs finds in the texts of one, or the error of its provider. */
let findings: (seen: string) => { words?: object[]; writing?: object } | Error;
let checks: string[];
beforeEach(async () => {
  provider = stub;
  findings = () => ({});
  checks = [];
  await db.delete(backgroundCache);
});
// A test draws up to six designs, which takes longer than 5 seconds on a busy machine.
setDefaultTimeout(30_000);

beforeAll(async () => {
  database = await createTestDatabase();
  db = database.db;
  const deps = {
    storage,
    backgrounds: createBackgrounds({
      db,
      storage,
      provider: { name: "test", model: "test", generate: (request) => provider.generate(request) },
    }),
    checkBrand: createBrandCheck({
      model: new MockLanguageModelV4({
        doGenerate: async ({ prompt }) => {
          const seen = JSON.stringify(prompt.at(-1));
          checks.push(seen);
          const found = findings(seen);
          if (found instanceof Error) throw found;
          const nothing = { words: [], writing: { seen: "", kind: "none" } };
          return {
            ...uses(),
            content: [{ type: "text", text: JSON.stringify({ ...nothing, ...found }) }],
            finishReason: { unified: "stop", raw: undefined },
          };
        },
      }),
      log: { info() {} },
    }),
  };
  campaignRun = createCampaignRun(deps);
  revisionRun = createRevisionRun(deps);
  edits = createEdits({ db, ...deps, log: { error() {} } });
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
async function newCampaign(
  goal: string,
  prices: Record<string, number | null> = {},
  palette: Partial<Record<keyof typeof sampleBrand.palette, string>> = {},
) {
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
  const color = (role: keyof typeof sampleBrand.palette) => ({
    hex: palette[role] ?? sampleBrand.palette[role].hex,
    name: role,
    share: null,
  });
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
        mainBackground: color("mainBackground"),
        secondaryBackground: color("secondaryBackground"),
        accent: color("accent"),
        headingOnDark: color("headingOnDark"),
        lightBackground: color("lightBackground"),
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
    definitions: { campaign: campaignRun, revision: revisionRun },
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
  palette: Parameters<typeof newCampaign>[2] = {},
) {
  const started = await newCampaign("Kenalkan kopi susu", prices, palette);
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

const check = (itemId: string): [string, object] => ["run_brand_qc", { itemId }];

const designs = async (campaignId: string) =>
  (await db.query.campaign.findFirst({
    where: { id: campaignId },
    with: {
      assets: {
        orderBy: { position: "asc" },
        with: {
          versions: { orderBy: { version: "asc" } },
          currentVersion: { with: { render: true } },
        },
      },
    },
  }))!.assets;

test("an approved plan becomes one design per item, with the product and the brand on it", async () => {
  const { brandId, campaignId, runId, ids } = await approvedCampaign(
    (products) => [item({ productId: products["Kopi Susu"] }), item({ format: "story" })],
    { "Kopi Susu": 25_000 },
  );
  const [feed, story] = ids as [string, string];
  // Three turns: the run ends by itself after the last check.
  const { run, steps, heard } = await work(
    runId,
    uses(background(feed), background(story)),
    uses(render(feed, "feed-photo"), render(story, "story-text")),
    uses(check(feed), check(story)),
  );

  const briefing = heard(0);
  expect(briefing).toContain(feed);
  expect(briefing).toContain("feed-photo");
  expect(briefing).not.toContain("feed-text");
  expect(briefing).toContain("story-text");
  expect(briefing.match(/"mediaType":"image\/jpeg"/g)).toHaveLength(1);
  expect(steps.slice(-6)).toEqual([
    "generate_background ok",
    "generate_background ok",
    "render_template ok",
    "render_template ok",
    "run_brand_qc ok",
    "run_brand_qc ok",
  ]);
  expect(run).toMatchObject({ status: "done", error: null });

  const made = await designs(campaignId);
  expect(made).toMatchObject([
    {
      status: "ready",
      layoutKey: "feed-photo",
      versions: [{ version: 1, reason: "initial", qcPassed: true, qcReport: { problems: [] } }],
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
    uses(check(ids[0]!)),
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
    uses(check(withPhoto), check(without)),
  );
  expect(heard(0)).not.toContain('\\"hasBackground\\": true');
  expect(heard(1)).toContain("its photo has changed since");
  expect(run.status).toBe("done");
});

test("the model cannot skip the background, make a design twice or change the plan", async () => {
  const { campaignId, runId, ids } = await approvedCampaign(() => [item(), item()]);
  const [first, second] = ids as [string, string];
  const { run, steps, heard } = await work(
    runId,
    uses(render(first, "feed-text"), background(crypto.randomUUID()), ["plan_campaign", plan()]),
    uses(background(first)),
    uses(render(first, "feed-text"), render(first, "feed-text")),
    uses(background(first), background(second), check(second)),
    uses(check(first), render(second, "feed-text")),
    uses(check(first), check(second)),
  );
  for (const problem of ["has no background", "no such item", "The seller approved the plan"]) {
    expect(heard(1)).toContain(problem);
  }
  expect(heard(3)).toMatch(/not checked yet|has changed in the meantime/);
  expect(heard(4)).toContain("not checked yet");
  expect(heard(4)).toContain("has no design yet");
  // The first design had passed already.
  expect(steps.slice(-2).toSorted()).toEqual(["run_brand_qc error", "run_brand_qc ok"]);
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
    uses(check(first), check(second)),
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
    uses(check(first), check(second)),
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

const typo = (slot: string, wrong: string, correct: string, kind = "typo") => ({
  slot,
  wrong,
  correct,
  kind,
});
/** One approved item without a photo, with its first design on the way to the check. */
async function oneDesign(
  changes: object = {},
  palette?: Parameters<typeof approvedCampaign>[2],
  prices: Record<string, number | null> = {},
) {
  const started = await approvedCampaign(
    (products) => [item({ ...changes, productId: Object.values(products)[0] ?? null })],
    prices,
    palette,
  );
  const id = started.ids[0]!;
  const layout = Object.keys(prices).length > 0 ? "feed-photo" : "feed-text";
  const first = [uses(background(id)), uses(render(id, layout)), uses(check(id))];
  /** Corrects the design. */
  const fix = (corrections: object, key = layout) =>
    uses(["render_template", { itemId: id, layout: key, ...corrections }]);
  return { ...started, id, first, fix };
}
const problemsOf = async (campaignId: string) =>
  (await designs(campaignId))[0]!.versions.map(({ qcReport }) =>
    qcReport?.problems.map(({ type }) => type),
  );

test("a misspelled word is corrected, and nothing else in the approved texts", async () => {
  findings = (seen) => ({
    words: seen.includes("sekrang") ? [typo("cta", "sekrang", "sekarang")] : [],
  });
  const { campaignId, runId, id, first, fix } = await oneDesign({
    copy: { headline: "Kopi susu buat sore kamu", cta: "Pesan sekrang" },
  });
  const { run, heard } = await work(
    runId,
    ...first,
    fix({}),
    fix({ copy: { headline: "Kopi susu paling enak" } }),
    fix({ copy: { cta: "Beli sekarang" } }),
    fix({ copy: { cta: "Pesan sekarang juga hari ini" } }),
    fix({ copy: { cta: "Pesan sekarang" } }),
    uses(check(id)),
  );

  expect(heard(3)).toContain('"wrong":"sekrang"');
  expect(heard(4)).toContain("This is the design that failed");
  expect(heard(5)).toContain("nothing is wrong with it");
  expect(heard(6)).toContain('Write \\"Pesan sekarang\\"');
  expect(heard(7)).toContain("correct only what is wrong");
  expect(run).toMatchObject({ status: "done", error: null });
  const [made] = await designs(campaignId);
  expect(made).toMatchObject({
    status: "ready",
    copy: { cta: "Pesan sekrang" },
    versions: [
      { version: 1, reason: "initial", qcPassed: false },
      { version: 2, reason: "auto_fix", qcPassed: true },
    ],
    currentVersion: {
      version: 2,
      designDoc: {
        content: { copy: { headline: "Kopi susu buat sore kamu", cta: "Pesan sekarang" } },
      },
    },
  });
  expect(made!.versions[0]!.qcScore!).toBeLessThan(80);
  expect(made!.versions[1]!.qcScore!).toBeGreaterThanOrEqual(80);
});

test("words that are intended, or not in the text, are no mistakes", async () => {
  findings = () => ({
    words: [
      typo("headline", "buat", "untuk", "informal"),
      typo("headline", "Kopi", "kopi"),
      typo("cta", "sekrang", "sekarang"),
    ],
    writing: { seen: "Lines in the wood", kind: "pattern" },
  });
  const { campaignId, runId, first } = await oneDesign();
  const { run } = await work(runId, ...first);
  expect(run.status).toBe("done");
  expect(await problemsOf(campaignId)).toEqual([[]]);
});

test("a text that is hard to read gets another colour of the brand kit", async () => {
  // Only the light background colour can be read on the main one.
  const { campaignId, runId, id, first, fix } = await oneDesign({}, { headingOnDark: "#6B4226" });
  const { heard } = await work(
    runId,
    ...first,
    fix({ colors: { headline: "lightBackground" } }),
    uses(check(id)),
  );
  expect(heard(3)).toContain('"better":"lightBackground"');
  expect(await problemsOf(campaignId)).toEqual([["contrast"], []]);
});

test("a text that does not fit is shortened, without a new price or discount", async () => {
  const long = "Diskon 20% untuk semua pelanggan setia yang sudah menemani dari awal buka ".repeat(
    2,
  );
  const { campaignId, runId, id, first, fix } = await oneDesign({}, {}, { "Kopi Susu": 25_000 });
  // The seller wrote it: a plan of the agent cannot hold a text like this.
  await db
    .update(asset)
    .set({ copy: { headline: long.trim().slice(0, 200) }, changedByUser: true })
    .where(eq(asset.id, id));
  const { heard } = await work(
    runId,
    ...first,
    fix({ copy: { headline: "Diskon 50% untuk pelanggan setia" } }),
    fix({ copy: { headline: "Diskon untuk pelanggan setia Rp10.000" } }),
    fix({ copy: { headline: "Diskon 20% untuk pelanggan setia" } }),
    uses(check(id)),
  );
  expect(heard(4)).toContain("never said 50%");
  expect(heard(5)).toContain("Rp10.000 is not a known amount. Amounts allowed: Rp25.000");
  expect(await problemsOf(campaignId)).toEqual([["too_long"], []]);
});

test("a price that has changed since the plan is corrected", async () => {
  const { campaignId, runId, id, products, first, fix } = await oneDesign(
    { copy: { headline: "Kopi Susu cuma Rp25.000" } },
    {},
    { "Kopi Susu": 25_000 },
  );
  await db.update(product).set({ priceIdr: 27_000 }).where(eq(product.id, products["Kopi Susu"]!));
  await work(
    runId,
    ...first,
    fix({ copy: { headline: "Kopi Susu cuma Rp27.000" } }),
    uses(check(id)),
  );
  expect(await problemsOf(campaignId)).toEqual([["price"], []]);
});

test("a price the seller typed is theirs, also when it is not in the list", async () => {
  const { campaignId, runId, id, first } = await oneDesign({}, {}, { "Kopi Susu": 25_000 });
  await db
    .update(asset)
    .set({ copy: { headline: "2 cup cuma Rp40.000" }, changedByUser: true })
    .where(eq(asset.id, id));
  await work(runId, ...first);
  expect(await problemsOf(campaignId)).toEqual([[]]);
});

test("letters in the background need another picture", async () => {
  findings = () => (checks.length === 1 ? { writing: { seen: "OPEN", kind: "letters" } } : {});
  const { campaignId, runId, id, first, fix } = await oneDesign();
  const { heard } = await work(
    runId,
    ...first,
    fix({ colors: { headline: "lightBackground" } }),
    uses(background(id)),
    uses(["generate_background", { itemId: id, scene: "Plain soft light on a dark wall." }]),
    fix({}),
    uses(check(id)),
  );
  expect(checks[0]).toContain("image/jpeg");
  expect(heard(4)).toContain("The background is the problem");
  expect(heard(5)).toContain("gives the same picture again");
  expect(await problemsOf(campaignId)).toEqual([["stray_text"], []]);
  const [before, after] = (await designs(campaignId))[0]!.versions;
  expect(after!.designDoc.content.background).not.toEqual(before!.designDoc.content.background);
});

test("a picture in the colours of another brand does not pass", async () => {
  const blue = { mainBackground: "#1030D0", secondaryBackground: "#2040E0", accent: "#3050F0" };
  provider = {
    ...stub,
    generate: (request) => {
      const palette = { ...request.palette };
      for (const [role, hex] of Object.entries(blue)) {
        palette[role as keyof typeof blue] = { hex, name: role, share: null };
      }
      return stub.generate({ ...request, palette });
    },
  };
  const { campaignId, runId, first } = await oneDesign();
  // The script ends here, so the run fails; the check was saved before.
  await work(runId, ...first);
  expect(await problemsOf(campaignId)).toEqual([["off_palette"]]);
});

test("after two corrections a design that still fails is left to the seller", async () => {
  findings = () => ({ words: [typo("cta", "sekrang", "sekarang")] });
  const { campaignId, runId, id, first, fix } = await oneDesign({
    copy: { headline: "Kopi susu buat sore kamu", cta: "Pesan sekrang" },
  });
  const { run, heard } = await work(
    runId,
    ...first,
    fix({ colors: { headline: "lightBackground" } }),
    uses(check(id)),
    fix({ colors: { headline: "headingOnDark" } }),
    uses(check(id)),
  );
  expect(heard(3)).toContain('"fixesLeft":2');
  expect(heard(5)).toContain('"fixesLeft":1');
  expect(run).toMatchObject({ status: "done", error: null });
  const [made] = await designs(campaignId);
  expect(made).toMatchObject({ status: "qc_failed", currentVersion: { version: 3 } });
});

test("nothing is corrected when only another brand kit would help", async () => {
  const { campaignId, runId, first } = await oneDesign(
    {},
    { mainBackground: "#F7D046", secondaryBackground: "#F2A541", accent: "#FFE08A" },
  );
  const { run } = await work(runId, ...first);
  expect(run).toMatchObject({ status: "done", error: null });
  const [made] = await designs(campaignId);
  expect(made).toMatchObject({ status: "qc_failed", currentVersion: { version: 1 } });
});

test("an answer in the wrong shape is asked for again", async () => {
  findings = () => (checks.length === 1 ? { words: [{ slot: "logo" }] } : {});
  const { campaignId, runId, first } = await oneDesign();
  const { run } = await work(runId, ...first);
  expect(run).toMatchObject({ status: "done", error: null });
  expect(checks).toHaveLength(2);
  expect((await designs(campaignId))[0]).toMatchObject({ status: "ready" });
});

test.each([
  ["has no credit", 429, { status: "paused", error: "provider_quota" }],
  ["is down", 401, { status: "failed", error: "unexpected" }],
])("no design passes while the model that checks it %s", async (_, statusCode, ended) => {
  findings = () =>
    new APICallError({
      message: "no",
      statusCode,
      url: "",
      requestBodyValues: {},
      isRetryable: false,
    });
  const { brandId, campaignId, runId, id, first } = await oneDesign();
  const { run } = await work(runId, ...first);
  expect(run).toMatchObject(ended);
  expect((await designs(campaignId))[0]).toMatchObject({
    status: "generating",
    versions: [{ qcPassed: null }],
  });

  // Another run checks the design there is, and makes no new one.
  findings = () => ({});
  const { run: next, heard } = await work(await queueRun(brandId, campaignId), uses(check(id)));
  expect(heard(0)).toContain("not checked yet");
  expect(next.status).toBe("done");
  expect((await designs(campaignId))[0]).toMatchObject({ status: "ready", versions: [{}] });
});

/** What `asset.revise` in packages/api leaves behind for the worker. */
async function sendBack(brandId: string, campaignId: string, note: string) {
  const [made] = await designs(campaignId);
  const { id: assetId, currentVersionId } = made!;
  await db.insert(approval).values({
    kind: "asset",
    assetVersionId: currentVersionId,
    decision: "rejected",
    note,
    decidedAt: new Date(),
  });
  await db.update(asset).set({ status: "rejected" }).where(eq(asset.id, assetId));
  return queueRevision(brandId, campaignId, assetId);
}

async function queueRevision(brandId: string, campaignId: string, assetId: string) {
  const [run] = await db
    .insert(agentRun)
    .values({ brandId, campaignId, assetId, kind: "revision" })
    .returning();
  return run!.id;
}

test("a note gives a new version of that design, with the texts the seller asked for", async () => {
  const { brandId, campaignId, runId, id, first, fix } = await oneDesign(
    {},
    {},
    { "Kopi Susu": 25_000 },
  );
  await work(runId, ...first);
  const revision = await sendBack(brandId, campaignId, "Tambah harganya, bonus stiker 5rb");
  const reply = "Harganya sudah saya tambahkan.";
  const subline = "Cuma Rp25.000, bonus stiker Rp5.000";
  const { run, heard, steps } = await work(
    revision,
    fix({ copy: { subline } }),
    fix({ reply }),
    fix({ reply, copy: { subline: "Cuma Rp19.000" } }),
    fix({ reply, copy: { subline: "Diskon 50%" } }),
    fix({ reply: "Sekarang Rp1.000", copy: { subline } }),
    uses(check(id)),
    fix({ reply, copy: { subline, cta: null } }),
    uses(check(id)),
  );

  const briefing = heard(0);
  expect(briefing).toContain("Tambah harganya");
  // The design as the seller saw it, and the photo.
  expect(briefing.match(/"mediaType":"image\/jpeg"/g)).toHaveLength(2);
  expect(heard(1)).toContain("reply: tell the seller");
  expect(heard(2)).toContain("the design the seller sent back");
  expect(heard(3)).toContain("Rp19.000 is not a known amount");
  expect(heard(4)).toContain("never said 50%");
  expect(heard(5)).toContain("reply: Rp1.000");
  expect(heard(6)).toContain("sent this design back. Call render_template");
  expect(steps.slice(-2)).toEqual(["render_template ok", "run_brand_qc ok"]);
  expect(run).toMatchObject({ status: "done", error: null });
  expect(run.steps.at(-2)).toMatchObject({ output: { reply } });

  const [made] = await designs(campaignId);
  expect(made).toMatchObject({
    status: "ready",
    versions: [{ reason: "initial" }, { version: 2, reason: "revision", qcPassed: true }],
  });
  expect(made!.currentVersion!.designDoc.content.copy).toEqual({
    headline: "Kopi susu buat sore kamu",
    subline,
  });
});

test("a revision is checked and corrected like the first design, with its own two corrections", async () => {
  findings = () => ({ words: [typo("cta", "sekrang", "sekarang")] });
  const { brandId, campaignId, runId, id, first, fix } = await oneDesign({
    copy: { headline: "Kopi susu buat sore kamu", cta: "Pesan sekrang" },
  });
  const recolor = (headline: string) => [fix({ colors: { headline } }), uses(check(id))];
  await work(runId, ...first, ...recolor("lightBackground"), ...recolor("headingOnDark"));
  expect((await designs(campaignId))[0]).toMatchObject({ status: "qc_failed" });

  const revision = await sendBack(brandId, campaignId, "Latarnya lebih terang");
  const lighter: Turn = uses([
    "generate_background",
    { itemId: id, scene: "A plain and bright studio wall in morning light." },
  ]);
  const { run, heard } = await work(
    revision,
    uses(background(id)),
    lighter,
    fix({ reply: "Latarnya saya buat lebih terang." }),
    uses(check(id)),
    ...recolor("lightBackground"),
    ...recolor("headingOnDark"),
  );
  expect(heard(1)).toContain("gives the same picture again");
  expect(heard(4)).toContain('"fixesLeft":2');
  expect(run).toMatchObject({ status: "done", error: null });
  const [made] = await designs(campaignId);
  expect(made!.status).toBe("qc_failed");
  expect(made!.versions.map(({ reason }) => reason)).toEqual([
    "initial",
    "auto_fix",
    "auto_fix",
    "revision",
    "auto_fix",
    "auto_fix",
  ]);
});

test("a revision keeps the photo of the design, and uses no picture made for an earlier note", async () => {
  const { brandId, campaignId, runId, id, first, fix } = await oneDesign(
    {},
    {},
    { "Kopi Susu": 25_000 },
  );
  await work(runId, ...first);
  const looks = async () => {
    const { content } = (await designs(campaignId))[0]!.currentVersion!.designDoc;
    const picture = await db.query.media.findFirst({ where: { id: content.background!.mediaId } });
    const bytes = (await storage.read(picture!.storageKey))!;
    return { photo: content.photo, picture: Bun.hash(bytes) };
  };
  const before = await looks();
  expect(before.photo).not.toBeNull();

  // The first note got a new picture, but the run stopped before the seller saw it.
  const stopped = await sendBack(brandId, campaignId, "Latarnya lebih terang");
  const scene = "A plain and bright studio wall in morning light.";
  provider = {
    ...stub,
    generate: ({ width, height }) =>
      sharp({ create: { width, height, channels: 3, background: "#ffffff" } })
        .png()
        .toBuffer(),
  };
  await work(stopped, uses(["generate_background", { itemId: id, scene }]));

  const photoMediaId = await addImage(brandId, "product_photo", "#00ff00");
  await db.update(product).set({ photoMediaId }).where(eq(product.brandId, brandId));
  const revision = await sendBack(brandId, campaignId, "Judulnya lebih pendek");
  const { run } = await work(
    revision,
    fix({ reply: "Judulnya saya pendekkan.", copy: { headline: "Kopi sore" } }),
    uses(check(id)),
  );
  expect(run).toMatchObject({ status: "done", error: null });
  expect(await looks()).toEqual(before);
});

test("a revision changes no other design, and none that was left out in the meantime", async () => {
  const { brandId, campaignId, runId, ids } = await approvedCampaign(() => [item(), item()]);
  const [mine, other] = ids as [string, string];
  await work(
    runId,
    uses(background(mine), background(other)),
    uses(render(mine, "feed-text"), render(other, "feed-text")),
    uses(check(mine), check(other)),
  );
  const revision = await sendBack(brandId, campaignId, "Latarnya lebih terang");
  const { heard, run } = await work(revision, uses(background(other)));
  expect(heard(0)).not.toContain(other);
  expect(run.steps).toMatchObject([{ status: "error" }]);
  expect(run.status).toBe("failed");

  await db.update(asset).set({ status: "discarded" }).where(eq(asset.id, mine));
  const { run: next } = await work(await queueRevision(brandId, campaignId, mine));
  expect(next).toMatchObject({ status: "done", steps: [] });
});

test("a ZIP holds the approved versions, each under its own name", async () => {
  const { campaignId, runId, ids } = await approvedCampaign(() => [item(), item()]);
  const [first, second] = ids as [string, string];
  await work(
    runId,
    uses(background(first), background(second)),
    uses(render(first, "feed-text"), render(second, "feed-text")),
    uses(check(first), check(second)),
  );
  const made = await designs(campaignId);
  const queue = async () => {
    const [queued] = await db
      .insert(campaignExport)
      .values({ campaignId, format: "zip" })
      .returning();
    const exportId = queued!.id;
    await db
      .insert(exportItem)
      .values(
        made.map(({ currentVersionId }) => ({ exportId, assetVersionId: currentVersionId! })),
      );
    return exportId;
  };
  const find = (id: string) => db.query.campaignExport.findFirst({ where: { id } });
  const exports = createExports({ db, storage, log: { error() {} } });

  const exportId = await queue();
  await exports.build(exportId);
  // A late job of the same export changes nothing.
  await exports.giveUp(exportId);
  const ready = await find(exportId);
  expect(ready).toMatchObject({ status: "ready" });
  const files = unzipSync((await storage.read(ready!.storageKey!))!);
  const name = Object.keys(files)[0]!;
  expect(name).toEndWith("_kenalkan-kopi-susu_feed_kenalan-dengan-rasanya.png");
  expect(Object.keys(files)).toEqual([name, name.replace(".png", "_2.png")]);
  for (const [index, bytes] of Object.values(files).entries()) {
    const { storageKey } = made[index]!.currentVersion!.render!;
    expect(Bun.hash(bytes)).toBe(Bun.hash((await storage.read(storageKey))!));
  }

  // A file that cannot be read: the queue tries again, and gives up in the end.
  const broken = await queue();
  await storage.delete(made[0]!.currentVersion!.render!.storageKey);
  await expect(exports.build(broken)).rejects.toThrow("missing in storage");
  expect(await find(broken)).toMatchObject({ status: "queued" });
  await exports.giveUp(broken);
  expect(await find(broken)).toMatchObject({ status: "failed" });
});

/** What `asset.edit` in packages/api leaves behind for the worker. */
async function edit(campaignId: string, changes: Partial<DesignContent>) {
  const [made] = await designs(campaignId);
  const { version, designDoc } = made!.currentVersion!;
  const { brandKit: kit } = (await db.query.campaign.findFirst({
    where: { id: campaignId },
    with: { brandKit: { with: { logoOnDark: true, logoOnLight: true } } },
  }))!;
  const [created] = await db
    .insert(assetVersion)
    .values({
      assetId: made!.id,
      version: version + 1,
      reason: "edit",
      designDoc: createDesign({
        layoutKey: designDoc.layoutKey,
        content: { ...designDoc.content, ...changes },
        brand: toDesignBrand(kit),
      }),
    })
    .returning();
  return created!.id;
}
const checkEdit = (versionId: string) => edits.check(versionId, new AbortController().signal);

test("a text the seller edited is drawn and checked, and a price they typed is theirs", async () => {
  const { campaignId, runId, first } = await oneDesign({}, {}, { "Kopi Susu": 25_000 });
  await work(runId, ...first);
  const [before] = await designs(campaignId);
  await db.update(asset).set({ status: "approved" }).where(eq(asset.id, before!.id));

  const copy = { headline: "Kopi susu buat sore kamu", subline: "Beli 2 cuma Rp40.000" };
  const versionId = await edit(campaignId, { copy, colors: { headline: "lightBackground" } });
  await checkEdit(versionId);
  // A late second job changes nothing.
  await checkEdit(versionId);
  await edits.giveUp(versionId);

  const [after] = await designs(campaignId);
  expect(after).toMatchObject({
    status: "ready",
    currentVersionId: versionId,
    versions: [{ reason: "initial" }, { version: 2, reason: "edit", qcPassed: true }],
  });
  // The seller's own words are not a correction of the agent.
  expect(after!.copy).toEqual(copy);
  const render = (await storage.read(after!.currentVersion!.render!.storageKey))!;
  const old = (await storage.read(before!.currentVersion!.render!.storageKey))!;
  expect(Bun.hash(render)).not.toBe(Bun.hash(old));
  expect(await sharp(render).metadata()).toMatchObject({ width: 1080, height: 1350 });
});

test("an edit that fails its check says why, and a price nobody typed stays wrong", async () => {
  const { brandId, campaignId, runId, id, first, fix } = await oneDesign(
    { copy: { headline: "Kopi susu buat sore kamu", subline: "Cuma Rp25.000" } },
    {},
    { "Kopi Susu": 25_000 },
  );
  await work(runId, ...first);
  await db.update(product).set({ priceIdr: 30_000 }).where(eq(product.brandId, brandId));
  const { copy } = (await designs(campaignId))[0]!.currentVersion!.designDoc.content;

  findings = () => ({ words: [typo("headline", "sorre", "sore")] });
  await checkEdit(await edit(campaignId, { copy: { ...copy, headline: "Kopi buat sorre kamu" } }));
  expect((await designs(campaignId))[0]).toMatchObject({
    status: "qc_failed",
    currentVersion: {
      qcPassed: false,
      qcReport: {
        problems: [
          { type: "spelling", wrong: "sorre" },
          { type: "price", amountIdr: 25_000 },
        ],
      },
    },
  });

  // The agent goes on from the seller's edit, and keeps the picture.
  findings = () => ({});
  const revision = await sendBack(brandId, campaignId, "Betulkan yang salah");
  const { run, heard } = await work(
    revision,
    fix({ reply: "Sudah saya betulkan.", copy: { headline: "Kopi sore", subline: "Rp30.000" } }),
    uses(check(id)),
  );
  expect(heard(0)).toContain("Kopi buat sorre kamu");
  expect(run).toMatchObject({ status: "done", error: null });
  expect((await designs(campaignId))[0]).toMatchObject({ status: "ready" });
});

test("an edit that cannot be checked is taken away, and the design stays approved", async () => {
  const { campaignId, runId, first } = await oneDesign();
  await work(runId, ...first);
  await db.update(asset).set({ status: "approved" }).where(eq(asset.campaignId, campaignId));
  const [before] = await designs(campaignId);

  findings = () => new Error("no credit");
  const versionId = await edit(campaignId, { copy: { headline: "Kopi sore" } });
  await expect(checkEdit(versionId)).rejects.toThrow("no credit");
  expect((await designs(campaignId))[0]).toMatchObject({
    status: "approved",
    currentVersionId: before!.currentVersionId,
  });
  await edits.giveUp(versionId);
  expect((await designs(campaignId))[0]).toEqual(before!);
});
