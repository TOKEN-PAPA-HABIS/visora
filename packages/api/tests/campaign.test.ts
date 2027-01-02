import type { Database } from "@visora/db";
import { agentRun, agentStep, approval } from "@visora/db/schema/agent";
import { brandKit, media, product } from "@visora/db/schema/brand";
import { asset, assetVersion, campaign } from "@visora/db/schema/campaign";
import { campaignExport } from "@visora/db/schema/output";
import { createTestDatabase } from "@visora/db/testing";
import { createDesign } from "@visora/design-doc";
import { sampleBrand } from "@visora/design-doc/samples";
import type { AssetCopy } from "@visora/design-doc/schema";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

import type { PlanItemInput } from "../src/contracts/campaign";
import { noQueue, signedInClient } from "./client";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Database;
beforeAll(async () => {
  database = await createTestDatabase();
  db = database.db;
});
afterAll(() => database.drop());

const GOAL = "Diskon 20% semua kopi susu";

async function seller({ approvedKit = true, demo = false } = {}) {
  const queued: string[] = [];
  const email = `${crypto.randomUUID()}@example.com`;
  const client = await signedInClient(
    db,
    {
      demoAccountEmail: demo ? email : "demo@example.com",
      jobs: {
        ...noQueue,
        enqueueRun: async (_, runId) => void queued.push(runId),
        enqueueExport: async (_, exportId) => void queued.push(exportId),
        enqueueEdit: async (_, versionId) => void queued.push(versionId),
      },
    },
    email,
  );
  const { id: brandId } = await client.brand.save({
    name: "Kopi Senja",
    category: "food_drink",
    city: "Bogor",
    mainCustomer: "Mahasiswa",
  });
  const color = { hex: "#2B1B12", name: "Espresso", share: null };
  await db.insert(brandKit).values({
    brandId,
    version: 1,
    source: "agent",
    status: approvedKit ? "approved" : "proposed",
    palette: {
      mainBackground: color,
      secondaryBackground: color,
      accent: color,
      headingOnDark: color,
      lightBackground: color,
    },
    fonts: { heading: "fraunces", body: "inter" },
    tone: { tone: "Hangat", address: "kamu", emoji: "jarang", avoid: [] },
  });
  return { client, brandId, queued };
}

async function addProduct(brandId: string) {
  const [photo] = await db
    .insert(media)
    .values({
      brandId,
      kind: "product_photo",
      storageKey: `brands/${brandId}/kopi.jpg`,
      mime: "image/jpeg",
      width: 1,
      height: 1,
      sizeBytes: 1,
    })
    .returning();
  const [added] = await db
    .insert(product)
    .values({ brandId, photoMediaId: photo!.id, name: "Es Kopi Susu", priceIdr: 25_000 })
    .returning();
  return added!.id;
}

const item = (values: Partial<PlanItemInput> = {}): PlanItemInput => ({
  title: "Pengumuman",
  format: "feed",
  copy: { headline: "Diskon 20%" },
  caption: null,
  publishAt: null,
  productId: null,
  ...values,
});

/** What the agent leaves behind when it asks for the **Approval** of a plan. */
async function proposePlan(campaignId: string, { items = 1 } = {}) {
  await db
    .update(campaign)
    .set({
      name: "Promo kopi susu",
      plan: {
        audience: "Mahasiswa",
        keyMessage: "Diskon 20%",
        cta: "Pesan sekarang",
        tone: "Hangat",
        discountPercent: 20,
        assumptions: [],
      },
    })
    .where(eq(campaign.id, campaignId));
  if (items > 0) {
    await db.insert(asset).values(
      Array.from({ length: items }, (_, index) => ({
        campaignId,
        position: index + 1,
        title: `Item ${index + 1}`,
        formatKey: "feed",
        width: 1080,
        height: 1350,
        copy: { headline: "Diskon 20%" },
      })),
    );
  }
  const [run] = await db
    .update(agentRun)
    .set({ status: "waiting_approval" })
    .where(eq(agentRun.campaignId, campaignId))
    .returning();
  const [pending] = await db
    .insert(approval)
    .values({ kind: "plan", campaignId, agentRunId: run!.id })
    .returning();
  return { approvalId: pending!.id, runId: run!.id };
}

async function reviewing(options?: { items?: number }) {
  const owner = await seller();
  const { campaignId } = await owner.client.campaign.start({ goal: GOAL });
  return { ...owner, campaignId, ...(await proposePlan(campaignId, options)) };
}

test("a campaign starts from a goal and queues its run", async () => {
  const { client, queued } = await seller();
  const { campaignId } = await client.campaign.start({ goal: GOAL });

  const started = await client.campaign.get({ campaignId });
  expect(started).toMatchObject({
    state: "planning",
    goal: GOAL,
    contentLanguage: "id",
    plan: null,
    run: { status: "queued" },
  });
  expect(queued).toEqual([started.run.id]);
});

test("a campaign needs an approved brand kit", async () => {
  const { client } = await seller({ approvedKit: false });
  await expect(client.campaign.start({ goal: GOAL })).rejects.toMatchObject({
    code: "BRAND_KIT_REQUIRED",
  });
});

test("a campaign that never got a plan does not count towards the limit of the month", async () => {
  const { client } = await seller();
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) ids.push((await client.campaign.start({ goal: GOAL })).campaignId);
  await expect(client.campaign.start({ goal: GOAL })).rejects.toMatchObject({
    code: "CAMPAIGN_LIMIT",
  });

  const failed = { status: "failed", error: "unexpected" } as const;
  await db.update(agentRun).set(failed).where(eq(agentRun.campaignId, ids[0]!));
  expect(await client.campaign.list()).toMatchObject({ quota: { used: 4, limit: 5 } });
  await client.campaign.start({ goal: GOAL });

  // The limit is full again, so the failed one cannot come back.
  await expect(client.campaign.retry({ campaignId: ids[0]! })).rejects.toMatchObject({
    code: "CAMPAIGN_LIMIT",
  });
});

test("the demo account gets new campaigns the next day, another account the next month", async () => {
  // Yesterday in Jakarta. On the first of a month that is also last month, for both accounts.
  const yesterday = sql`(date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta') - interval '1 minute'`;
  const [{ sameMonth }] = (
    await db.execute<{ sameMonth: boolean }>(
      sql`select extract(day from now() at time zone 'Asia/Jakarta') > 1 as "sameMonth"`,
    )
  ).rows as [{ sameMonth: boolean }];

  for (const demo of [true, false]) {
    const { client, brandId } = await seller({ demo });
    const period = demo ? "day" : "month";
    for (let i = 0; i < 5; i++) await client.campaign.start({ goal: GOAL });
    await expect(client.campaign.start({ goal: GOAL })).rejects.toMatchObject({
      code: "CAMPAIGN_LIMIT",
      data: { period },
    });

    await db.update(campaign).set({ createdAt: yesterday }).where(eq(campaign.brandId, brandId));
    const used = !demo && sameMonth ? 5 : 0;
    expect(await client.campaign.list()).toMatchObject({ quota: { used, limit: 5, period } });
    if (used === 0) await client.campaign.start({ goal: GOAL });
  }
});

test("a failed plan is tried again, with another goal", async () => {
  const { client, queued } = await seller();
  const { campaignId } = await client.campaign.start({ goal: "Kerjakan PR saya" });
  await expect(client.campaign.retry({ campaignId })).rejects.toMatchObject({
    code: "CAMPAIGN_NOT_FAILED",
  });
  await db
    .update(agentRun)
    .set({ status: "failed", error: "goal_declined" })
    .where(eq(agentRun.campaignId, campaignId));
  expect(await client.campaign.get({ campaignId })).toMatchObject({
    state: "failed",
    run: { error: "goal_declined" },
  });

  await client.campaign.retry({ campaignId, goal: GOAL });
  expect(await client.campaign.get({ campaignId })).toMatchObject({
    state: "planning",
    goal: GOAL,
  });
  expect(queued).toHaveLength(2);
});

test("items are added, changed and removed while the plan waits", async () => {
  const { client, brandId, campaignId } = await reviewing();
  const productId = await addProduct(brandId);
  const publishAt = new Date(Date.now() + 60 * 60 * 1000);

  const added = await client.campaign.addItem({ campaignId, item: item({ title: "Baru" }) });
  expect(added).toMatchObject({ title: "Baru", format: "feed", publishAt: null, product: null });

  const saved = await client.campaign.saveItem({
    campaignId,
    itemId: added.id,
    changes: { format: "story", publishAt, productId },
  });
  expect(saved.product?.photoUrl).toContain("kopi.jpg");
  expect(saved).toMatchObject({
    title: "Baru",
    format: "story",
    publishAt,
    product: { name: "Es Kopi Susu", priceIdr: 25_000 },
  });

  // A publish time can be taken off again.
  const undated = await client.campaign.saveItem({
    campaignId,
    itemId: added.id,
    changes: { publishAt: null },
  });
  expect(undated).toMatchObject({ publishAt: null, format: "story" });

  // The agent keeps the items marked like this when it makes the plan again.
  const items = await db.query.asset.findMany({ where: { campaignId } });
  expect(items.filter((row) => row.changedByUser).map(({ id }) => id)).toEqual([added.id]);

  const [first] = (await client.campaign.get({ campaignId })).plan!.items;
  await client.campaign.removeItem({ campaignId, itemId: first!.id });
  const { plan } = await client.campaign.get({ campaignId });
  expect(plan!.items.map(({ title }) => title)).toEqual(["Baru"]);
});

test("an item cannot use a past time, an unknown product or a seventh place", async () => {
  const { client, campaignId } = await reviewing({ items: 5 });
  const add = (values: Partial<PlanItemInput>) =>
    client.campaign.addItem({ campaignId, item: item(values) });
  const other = await seller();
  const foreignProduct = await addProduct(other.brandId);

  await expect(add({ publishAt: new Date(Date.now() - 1000) })).rejects.toMatchObject({
    code: "PUBLISH_TIME_PAST",
  });
  await expect(add({ productId: foreignProduct })).rejects.toMatchObject({
    code: "PRODUCT_NOT_FOUND",
  });
  // Two at once: only one still fits.
  const results = await Promise.allSettled([add({}), add({})]);
  expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  await expect(add({})).rejects.toMatchObject({ code: "PLAN_FULL" });
});

test("an approved plan lets the run continue and cannot be changed", async () => {
  const { client, campaignId, approvalId, runId, queued } = await reviewing();
  await client.approval.decide({ approvalId, decision: "approved" });

  expect(await client.campaign.get({ campaignId })).toMatchObject({ state: "plan_approved" });
  expect(queued).toEqual([runId, runId]);
  await expect(client.campaign.addItem({ campaignId, item: item() })).rejects.toMatchObject({
    code: "PLAN_NOT_IN_REVIEW",
  });
  await expect(client.approval.decide({ approvalId, decision: "approved" })).rejects.toMatchObject({
    code: "ALREADY_DECIDED",
  });
});

const measured = { contrast: 3.1, textSize: 40, offPalette: 2, logoContrast: 8 };

type Check = Partial<
  Pick<typeof assetVersion.$inferInsert, "version" | "reason" | "qcPassed" | "qcScore" | "qcReport">
>;

/** What the agent leaves behind for one item, after the **Brand check** unless `status` says so. */
async function makeDesign(
  brandId: string,
  assetId: string,
  {
    status = "ready",
    copy = { headline: "Diskon 20%" },
    ...check
  }: Check & { status?: (typeof asset.$inferInsert)["status"]; copy?: AssetCopy } = {},
) {
  const [render] = await db
    .insert(media)
    .values({
      brandId,
      kind: "asset_render",
      storageKey: `brands/${brandId}/asset_render/${assetId}.png`,
      mime: "image/png",
      width: 1080,
      height: 1350,
      sizeBytes: 1,
    })
    .returning();
  const [version] = await db
    .insert(assetVersion)
    .values({
      assetId,
      version: 1,
      reason: "initial",
      renderMediaId: render!.id,
      ...check,
      designDoc: createDesign({
        layoutKey: "feed-text",
        content: { copy, background: null, photo: null },
        brand: sampleBrand,
      }),
    })
    .returning();
  await db
    .update(asset)
    .set({ currentVersionId: version!.id, status })
    .where(eq(asset.id, assetId));
  return render!.id;
}

test("a design is hidden until its check is done, then it shows what is wrong and what changed", async () => {
  const { client, brandId, campaignId, approvalId, runId } = await reviewing({ items: 3 });
  await client.approval.decide({ approvalId, decision: "approved" });
  const { plan } = await client.campaign.get({ campaignId });
  const [first, second, third] = plan!.items.map(({ id }) => id) as [string, string, string];

  await makeDesign(brandId, first, { status: "generating" });
  expect(await client.campaign.get({ campaignId })).toMatchObject({
    state: "plan_approved",
    plan: { items: [{ design: null }, { design: null }, { design: null }] },
  });

  await db.update(asset).set({ status: "ready" }).where(eq(asset.id, first));
  await makeDesign(brandId, second, {
    copy: { headline: "Diskon 20 persen" },
    qcPassed: true,
    qcScore: 96,
    qcReport: { problems: [], measured },
  });
  const problems = [
    { type: "contrast" as const, slot: "headline" as const, contrast: 3.1, better: null },
  ];
  await makeDesign(brandId, third, {
    status: "qc_failed",
    qcPassed: false,
    qcScore: 62,
    qcReport: { problems, measured },
  });
  await db.insert(agentStep).values(
    [false, true].map((passed, index) => ({
      runId,
      seq: index + 1,
      tool: "run_brand_qc" as const,
      toolCallId: `check-${index}`,
      status: "ok" as const,
      output: { itemId: third, passed, problems, fixesLeft: 0 },
    })),
  );

  const finished = await client.campaign.get({ campaignId });
  expect(finished.state).toBe("designs_ready");
  const { campaigns } = await client.campaign.list();
  expect(campaigns).toMatchObject([
    { state: "designs_ready", review: { total: 3, failedChecks: 1 } },
  ]);
  expect(finished.plan!.items.map(({ design }) => design)).toMatchObject([
    { check: null, corrections: [] },
    {
      check: { passed: true, score: 96, problems: [] },
      corrections: [{ slot: "headline", from: "Diskon 20%", to: "Diskon 20 persen" }],
    },
    { check: { passed: false, score: 62, problems }, corrections: [] },
  ]);
  expect(finished.steps.slice(-2).map(({ result }) => result)).toEqual([
    { type: "brand_check", passed: false },
    { type: "brand_check", passed: true },
  ]);
});

test("the designs of an approved plan appear one by one, and a retry keeps them", async () => {
  const { client, brandId, campaignId, approvalId, runId, queued } = await reviewing({ items: 2 });
  await client.approval.decide({ approvalId, decision: "approved" });
  const { planApprovedAt, plan } = await client.campaign.get({ campaignId });
  expect(planApprovedAt).toBeInstanceOf(Date);
  const [first, second] = plan!.items.map(({ id }) => id) as [string, string];

  const renderId = await makeDesign(brandId, first);
  await expect(client.media.remove({ mediaId: renderId })).rejects.toMatchObject({
    code: "MEDIA_IN_USE",
  });
  await db
    .update(agentRun)
    .set({ status: "failed", error: "image_provider" })
    .where(eq(agentRun.id, runId));
  const stopped = await client.campaign.get({ campaignId });
  expect(stopped).toMatchObject({
    state: "failed",
    run: { error: "image_provider" },
    plan: { items: [{ design: {} }, { design: null }] },
  });
  expect(stopped.plan!.items[0]!.design!.imageUrl).toContain(`${first}.png`);

  await client.campaign.retry({ campaignId, goal: "Tujuan lain" });
  expect(queued).toHaveLength(3);
  expect(await client.campaign.get({ campaignId })).toMatchObject({
    state: "plan_approved",
    goal: GOAL,
  });

  await makeDesign(brandId, second);
  expect(await client.campaign.get({ campaignId })).toMatchObject({ state: "designs_ready" });
  expect((await client.campaign.list()).campaigns).toMatchObject([{ state: "designs_ready" }]);
  await expect(client.campaign.retry({ campaignId })).rejects.toMatchObject({
    code: "CAMPAIGN_NOT_FAILED",
  });
});

test("a campaign approved before the agent made designs can still get them", async () => {
  const { client, campaignId, approvalId, runId } = await reviewing();
  await client.approval.decide({ approvalId, decision: "approved" });
  await db.update(agentRun).set({ status: "done" }).where(eq(agentRun.id, runId));
  expect(await client.campaign.get({ campaignId })).toMatchObject({ state: "failed" });
  await client.campaign.retry({ campaignId });
  expect(await client.campaign.get({ campaignId })).toMatchObject({ state: "plan_approved" });
});

test("a plan without items is not approved and keeps waiting", async () => {
  const { client, campaignId, approvalId } = await reviewing({ items: 0 });
  await expect(client.approval.decide({ approvalId, decision: "approved" })).rejects.toMatchObject({
    code: "PLAN_EMPTY",
  });
  expect(await client.campaign.get({ campaignId })).toMatchObject({ state: "plan_review" });
});

test("a plan goes back to the agent with a note, at most twice", async () => {
  const { client, campaignId, approvalId, runId } = await reviewing();
  const ask = (id: string, note: string) =>
    client.approval.decide({ approvalId: id, decision: "rejected", note });
  /** The agent finishes the next plan. */
  const nextPlan = async () => {
    await db.update(agentRun).set({ status: "waiting_approval" }).where(eq(agentRun.id, runId));
    const [next] = await db
      .insert(approval)
      .values({ kind: "plan", campaignId, agentRunId: runId })
      .returning();
    return next!.id;
  };

  await ask(approvalId, "Story pindah ke malam");
  // The old plan stays visible while the agent works.
  expect(await client.campaign.get({ campaignId })).toMatchObject({
    state: "planning",
    plan: { name: "Promo kopi susu" },
    changeRequests: [{ note: "Story pindah ke malam" }],
  });

  const second = await nextPlan();
  expect(await client.campaign.get({ campaignId })).toMatchObject({ changesLeft: 1 });
  await ask(second, "Judul lebih pendek");

  const third = await nextPlan();
  expect(await client.campaign.get({ campaignId })).toMatchObject({ changesLeft: 0 });
  await expect(ask(third, "Sekali lagi")).rejects.toMatchObject({ code: "PLAN_CHANGE_LIMIT" });
  await client.approval.decide({ approvalId: third, decision: "approved" });
});

test("a finished step says what it found, and a failed one does not", async () => {
  const { client, campaignId, runId } = await reviewing();
  const step = (seq: number, tool: (typeof agentStep.$inferInsert)["tool"], output: unknown) => ({
    runId,
    seq,
    tool,
    output,
    toolCallId: `call-${seq}`,
    status: "ok" as const,
  });
  await db.insert(agentStep).values([
    step(1, "get_brand_kit", { version: 2, tone: { tone: "Hangat" } }),
    step(2, "get_products", { products: [{ name: "Es Kopi Susu" }, { name: "Es Kopi Pandan" }] }),
    { ...step(3, "plan_campaign", { error: "The plan was not saved" }), status: "error" },
    step(4, "plan_campaign", { itemCount: 4, reply: "Story saya pindahkan ke malam." }),
    step(5, "request_approval", null),
    // Saved before the agent panel existed.
    step(6, "get_brand_kit", { tone: { tone: "Hangat" } }),
  ]);

  const { steps } = await client.campaign.get({ campaignId });
  expect(steps.map(({ result }) => result)).toEqual([
    { type: "brand_kit", version: 2 },
    { type: "products", count: 2 },
    null,
    { type: "plan", itemCount: 4, reply: "Story saya pindahkan ke malam." },
    null,
    null,
  ]);
  expect(steps[2]).not.toHaveProperty("output");
});

test("after a retry the steps up to the last plan the user saw are still there", async () => {
  const { client, campaignId, approvalId, runId } = await reviewing();
  const tools = async (id: string, ...names: (typeof agentStep.$inferInsert)["tool"][]) => {
    for (const [index, tool] of names.entries()) {
      const seq = (await db.$count(agentStep, eq(agentStep.runId, id))) + 1;
      await db
        .insert(agentStep)
        .values({ runId: id, seq, tool, toolCallId: `call-${index}`, status: "ok" });
    }
  };
  await tools(runId, "get_products", "plan_campaign", "request_approval");
  await client.approval.decide({ approvalId, decision: "rejected", note: "Lebih lucu" });
  // The next plan was saved, but the run failed before the user saw it.
  await tools(runId, "plan_campaign");
  await db
    .update(agentRun)
    .set({ status: "failed", error: "unexpected" })
    .where(eq(agentRun.id, runId));
  expect(await client.campaign.get({ campaignId })).toMatchObject({ changesLeft: 1 });
  expect((await client.campaign.list()).campaigns).toMatchObject([{ error: "unexpected" }]);

  await client.campaign.retry({ campaignId });
  const retried = await client.campaign.get({ campaignId });
  expect(retried.run.steps).toEqual([]);
  await tools(retried.run.id, "get_brand_kit");
  const { steps } = await client.campaign.get({ campaignId });
  expect(steps.map(({ tool }) => tool)).toEqual([
    "get_products",
    "plan_campaign",
    "request_approval",
    "get_brand_kit",
  ]);
});

test("nobody reaches another account's campaign", async () => {
  const { campaignId, approvalId, client: owner } = await reviewing();
  const { client } = await seller();
  const notFound = { code: "CAMPAIGN_NOT_FOUND" };
  const itemId = (await owner.campaign.get({ campaignId })).plan!.items[0]!.id;

  await expect(client.campaign.get({ campaignId })).rejects.toMatchObject(notFound);
  await expect(client.campaign.retry({ campaignId })).rejects.toMatchObject(notFound);
  await expect(client.campaign.addItem({ campaignId, item: item() })).rejects.toMatchObject(
    notFound,
  );
  await expect(client.campaign.removeItem({ campaignId, itemId })).rejects.toMatchObject(notFound);
  await expect(client.approval.decide({ approvalId, decision: "approved" })).rejects.toMatchObject({
    code: "APPROVAL_NOT_FOUND",
  });
  expect((await client.campaign.list()).campaigns).toEqual([]);

  // Nor an item of another campaign through one's own.
  const mine = await reviewing();
  await expect(
    mine.client.campaign.removeItem({ campaignId: mine.campaignId, itemId }),
  ).rejects.toMatchObject({ code: "PLAN_ITEM_NOT_FOUND" });
});

/** A campaign whose designs are finished: one that passed for each `true`, one that failed for each `false`. */
async function designed(...passed: boolean[]) {
  const owner = await reviewing({ items: passed.length });
  const { client, brandId, campaignId, approvalId, runId } = owner;
  await client.approval.decide({ approvalId, decision: "approved" });
  const { plan } = await client.campaign.get({ campaignId });
  for (const [index, { id }] of plan!.items.entries()) {
    const qcPassed = passed[index]!;
    await makeDesign(brandId, id, { status: qcPassed ? "ready" : "qc_failed", qcPassed });
  }
  await db.update(agentRun).set({ status: "done" }).where(eq(agentRun.id, runId));
  owner.queued.length = 0;
  const get = () => client.campaign.get({ campaignId });
  const designs = (await get()).plan!.items.map(({ id, design }) => ({
    campaignId,
    assetId: id,
    versionId: design!.versionId,
  }));
  return { ...owner, get, designs };
}
const request = { note: "Latarnya terlalu ramai", reasons: ["too_dark" as const] };

test("designs that passed are approved together, and an approval can be taken back", async () => {
  const { client, campaignId, get, designs } = await designed(true, true, false);
  const [first, second, failed] = [designs[0]!, designs[1]!, designs[2]!];

  await expect(
    client.asset.approve({ campaignId, designs: [first, failed] }),
  ).rejects.toMatchObject({ code: "BRAND_CHECK_FAILED" });
  expect(await get()).toMatchObject({ review: { total: 3, approved: 0, failedChecks: 1 } });

  await client.asset.approve({ campaignId, designs: [first, second] });
  expect(await get()).toMatchObject({
    state: "designs_ready",
    review: { approved: 2 },
    plan: { items: [{ review: "approved" }, { review: "approved" }, { review: "open" }] },
  });
  const stored = await db.query.approval.findMany({
    where: { assetVersionId: { in: [first.versionId, second.versionId] } },
  });
  expect(stored).toHaveLength(2);
  expect(stored[0]).toMatchObject({ kind: "asset", decision: "approved", agentRunId: null });
  expect(stored[0]!.decidedBy).not.toBeNull();

  // An approved design is finished: the user takes the approval back first.
  for (const change of [
    () => client.asset.approve({ campaignId, designs: [first] }),
    () => client.asset.revise({ ...first, request }),
    () => client.asset.discard(first),
  ]) {
    await expect(change()).rejects.toMatchObject({ code: "ASSET_CHANGED" });
  }
  await client.asset.reopen(first);
  expect(await get()).toMatchObject({
    review: { approved: 1 },
    plan: { items: [{ review: "open" }, {}, {}] },
  });
});

test("a note queues a revision of that design only, at most twice", async () => {
  const { client, brandId, campaignId, queued, get, designs } = await designed(true, false);
  const failed = designs[1]!;
  await client.asset.revise({ ...failed, request });

  const revising = await get();
  expect(revising).toMatchObject({
    state: "designs_ready",
    review: { total: 2, failedChecks: 0, revising: 1 },
    plan: {
      items: [
        { review: "open", revisionsLeft: 2 },
        { review: "revising", design: null, revisionsLeft: 1 },
      ],
    },
    revisions: [{ itemId: failed.assetId, ...request, run: { status: "queued" }, steps: [] }],
  });
  const runId = revising.revisions[0]!.run.id;
  expect(queued).toEqual([runId]);
  expect(await db.query.agentRun.findFirst({ where: { id: runId } })).toMatchObject({
    kind: "revision",
    campaignId,
    assetId: failed.assetId,
  });
  for (const change of [
    () => client.asset.revise({ ...failed, request }),
    () => client.asset.discard(failed),
  ]) {
    await expect(change()).rejects.toMatchObject({ code: "ASSET_CHANGED" });
  }

  // What the agent leaves behind.
  await makeDesign(brandId, failed.assetId, { version: 2, reason: "revision", qcPassed: true });
  // Until the run has ended there is no answer, and the page has to ask again.
  expect(await get()).toMatchObject({
    review: { revising: 1 },
    plan: { items: [{}, { review: "revising", design: null }] },
  });
  await expect(client.asset.discard(failed)).rejects.toMatchObject({ code: "ASSET_CHANGED" });
  await db.update(agentRun).set({ status: "done" }).where(eq(agentRun.id, runId));
  await db.insert(agentStep).values({
    runId,
    seq: 1,
    tool: "render_template",
    toolCallId: "render",
    status: "ok",
    output: { itemId: failed.assetId, layout: "feed-text", reply: "Latarnya saya buat polos." },
  });
  const revised = await get();
  expect(revised).toMatchObject({
    review: { revising: 0, failedChecks: 0 },
    revisions: [{ steps: [{ result: { type: "revision", reply: "Latarnya saya buat polos." } }] }],
  });

  // The user cannot decide about the version that is gone.
  await expect(client.asset.approve({ campaignId, designs: [failed] })).rejects.toMatchObject({
    code: "ASSET_CHANGED",
  });
  const { versionId } = revised.plan!.items[1]!.design!;
  await client.asset.revise({
    ...failed,
    versionId,
    request: { note: null, reasons: ["too_dark"] },
  });
  const again = (await get()).revisions;
  expect(again).toMatchObject([
    { note: request.note, steps: [{}] },
    { note: null, reasons: ["too_dark"], steps: [] },
  ]);
  await makeDesign(brandId, failed.assetId, { version: 3, reason: "revision", qcPassed: true });
  await db.update(agentRun).set({ status: "done" }).where(eq(agentRun.id, again[1]!.run.id));
  const last = (await get()).plan!.items[1]!;
  expect(last.revisionsLeft).toBe(0);
  await expect(
    client.asset.revise({ ...failed, versionId: last.design!.versionId, request }),
  ).rejects.toMatchObject({ code: "REVISION_LIMIT" });
});

test("a revision that failed is tried again without counting, or its design is left out", async () => {
  const { client, brandId, queued, get, designs } = await designed(true);
  const design = designs[0]!;
  await expect(client.asset.retryRevision(design)).rejects.toMatchObject({ code: "ASSET_CHANGED" });
  await client.asset.revise({ ...design, request });
  await expect(client.asset.retryRevision(design)).rejects.toMatchObject({ code: "ASSET_CHANGED" });

  const fail = async () =>
    db
      .update(agentRun)
      .set({ status: "failed", error: "image_provider" })
      .where(eq(agentRun.assetId, design.assetId));
  await fail();
  expect(await get()).toMatchObject({
    review: { revising: 0, stoppedRevisions: 1 },
    revisions: [{ run: { status: "failed", error: "image_provider" } }],
  });
  await client.asset.retryRevision(design);
  expect(queued).toHaveLength(2);
  const retried = await get();
  expect(retried).toMatchObject({
    review: { revising: 1 },
    plan: { items: [{ revisionsLeft: 1 }] },
    revisions: [{ run: { status: "queued" } }],
  });
  expect(retried.revisions).toHaveLength(1);

  await fail();
  await client.asset.discard(design);
  expect(await get()).toMatchObject({
    state: "designs_ready",
    review: { total: 0 },
    plan: { items: [{ review: "discarded" }] },
  });
  // Nothing replaced the design the user sent back, so it is there again, and the request is free.
  const { versionId } = design;
  for (const _ of ["once", "and not a second time"]) {
    await client.asset.reopen(design);
    expect(await get()).toMatchObject({
      plan: { items: [{ review: "open", revisionsLeft: 2, design: { versionId } }] },
    });
    await client.asset.discard(design);
  }
  await client.asset.reopen(design);

  // A new version that was never checked is not shown, and the agent goes on with it.
  await client.asset.revise({ ...design, request });
  await makeDesign(brandId, design.assetId, {
    version: 2,
    reason: "revision",
    status: "rejected",
    qcPassed: null,
  });
  await fail();
  await client.asset.discard(design);
  await client.asset.reopen(design);
  expect(await get()).toMatchObject({
    review: { stoppedRevisions: 1 },
    plan: { items: [{ review: "revising", revisionsLeft: 1, design: null }] },
  });
  await client.asset.retryRevision(design);
});

test("a revision that paused goes on with the same run", async () => {
  const { client, queued, get, designs } = await designed(true);
  await client.asset.revise({ ...designs[0]!, request });
  const runId = queued[0]!;
  await db
    .update(agentRun)
    .set({ status: "paused", error: "provider_quota" })
    .where(eq(agentRun.id, runId));
  await expect(client.asset.retryRevision(designs[0]!)).rejects.toMatchObject({
    code: "ASSET_CHANGED",
  });
  await client.agentRun.resume({ runId });
  expect(queued).toEqual([runId, runId]);
  expect(await get()).toMatchObject({
    review: { revising: 1 },
    revisions: [{ run: { id: runId } }],
  });
});

test("nobody decides about another account's designs, or without saying what to change", async () => {
  const { client, campaignId, designs } = await designed(true);
  const other = await seller();
  await expect(other.client.asset.approve({ campaignId, designs })).rejects.toMatchObject({
    code: "CAMPAIGN_NOT_FOUND",
  });
  const mine = await designed(true);
  await expect(
    mine.client.asset.discard({ ...designs[0]!, campaignId: mine.campaignId }),
  ).rejects.toMatchObject({ code: "ASSET_NOT_FOUND" });
  await expect(
    client.asset.revise({ ...designs[0]!, request: { note: null, reasons: [] } }),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
});

test("only approved designs can be downloaded, one by one or together", async () => {
  const { client, campaignId, queued, designs } = await designed(true, true, false);
  const [first, second, failed] = [designs[0]!, designs[1]!, designs[2]!];
  const notApproved = { code: "ASSET_NOT_APPROVED" };
  await expect(client.export.zip({ campaignId })).rejects.toMatchObject(notApproved);
  await expect(client.export.png(first)).rejects.toMatchObject(notApproved);
  await expect(client.export.png(failed)).rejects.toMatchObject(notApproved);

  await client.asset.approve({ campaignId, designs: [first, second] });
  const { url } = await client.export.png(first);
  expect(url).toContain(`${first.assetId}.png`);
  expect(url).toMatch(/saveAs=kopi-senja_.+_feed_.+\.png$/);

  const { exportId } = await client.export.zip({ campaignId });
  expect(queued).toEqual([exportId]);
  expect(await client.export.get({ exportId })).toEqual({ status: "queued" });
  // It keeps what was approved at that moment.
  await client.asset.reopen(second);
  const stored = await db.query.campaignExport.findFirst({
    where: { id: exportId },
    with: { assetVersions: true },
  });
  expect(stored!.assetVersions.map(({ id }) => id).toSorted()).toEqual(
    [first.versionId, second.versionId].toSorted(),
  );
  await db
    .update(campaignExport)
    .set({ status: "ready", storageKey: "tmp/exports/a.zip" })
    .where(eq(campaignExport.id, exportId));
  expect(await client.export.get({ exportId })).toMatchObject({
    status: "ready",
    url: expect.stringMatching(/saveAs=kopi-senja_.+\.zip$/),
  });

  const { client: other } = await seller();
  await expect(other.export.png(first)).rejects.toMatchObject({ code: "ASSET_NOT_FOUND" });
  await expect(other.export.zip({ campaignId })).rejects.toMatchObject({
    code: "CAMPAIGN_NOT_FOUND",
  });
  await expect(other.export.get({ exportId })).rejects.toMatchObject({ code: "EXPORT_NOT_FOUND" });
});

/** Two logos for the kit of `brandId`, which a design needs. */
async function addLogos(brandId: string) {
  const logo = { brandId, mime: "image/png", height: 100, sizeBytes: 1 };
  const [dark, light] = await db
    .insert(media)
    .values([
      { ...logo, kind: "logo", storageKey: `brands/${brandId}/on-dark.png`, width: 300 },
      { ...logo, kind: "logo_variant", storageKey: `brands/${brandId}/on-light.png`, width: 200 },
    ])
    .returning();
  await db
    .update(brandKit)
    .set({ logoOnDarkMediaId: dark!.id, logoOnLightMediaId: light!.id })
    .where(eq(brandKit.brandId, brandId));
}
const newTexts = {
  copy: { headline: "Diskon 20% hari ini" },
  colors: { headline: "accent" },
} as const;
/** What the worker does when the **Brand check** of an edit has a result. */
async function finishEdit(assetId: string, versionId: string, qcPassed: boolean) {
  await db
    .update(assetVersion)
    .set({ qcPassed, qcScore: 90 })
    .where(eq(assetVersion.id, versionId));
  const status = qcPassed ? "ready" : "qc_failed";
  await db.update(asset).set({ status, currentVersionId: versionId }).where(eq(asset.id, assetId));
}

test("the editor gets a design with everything to draw it", async () => {
  const { client, campaignId, brandId, designs } = await designed(true);
  await addLogos(brandId);
  const design = await client.asset.design(designs[0]!);
  expect(design).toMatchObject({
    versionId: designs[0]!.versionId,
    doc: { layoutKey: "feed-text", content: { copy: { headline: "Diskon 20%" } } },
    brand: {
      palette: { accent: { name: "Espresso" } },
      fonts: { heading: "fraunces", body: "inter" },
      logos: { onDark: { width: 300, height: 100 }, onLight: { width: 200, height: 100 } },
    },
    images: { background: null, photo: null, logoOnDark: expect.stringContaining("on-dark.png") },
  });
  // Where the files are is nobody's business.
  expect(design.brand.logos.onDark).toEqual({ width: 300, height: 100 });

  await client.asset.discard(designs[0]!);
  await expect(client.asset.design(designs[0]!)).rejects.toMatchObject({ code: "ASSET_CHANGED" });
  const { client: other } = await seller();
  await expect(
    other.asset.design({ campaignId, assetId: designs[0]!.assetId }),
  ).rejects.toMatchObject({
    code: "ASSET_NOT_FOUND",
  });
});

test("an edit waits for its check, and then needs an approval again", async () => {
  const { client, campaignId, brandId, queued, get, designs } = await designed(true, true);
  const [mine, other] = [designs[0]!, designs[1]!];
  await addLogos(brandId);
  await client.asset.approve({ campaignId, designs });

  await expect(
    client.asset.edit({ ...mine, copy: { headline: "Diskon".repeat(33) }, colors: {} }),
  ).rejects.toMatchObject({ code: "TEXT_TOO_LONG" });
  const { versionId } = await client.asset.edit({ ...mine, ...newTexts });
  const edit = { ...mine, versionId };
  expect(queued).toEqual([versionId]);
  expect(await client.asset.editStatus(edit)).toEqual({ status: "checking" });
  expect(await get()).toMatchObject({
    state: "designs_ready",
    review: { total: 2, approved: 1, checking: 1 },
    plan: { items: [{ review: "checking", design: null }, { review: "approved" }] },
  });
  expect((await client.campaign.list()).campaigns[0]!.review).toMatchObject({ checking: 1 });
  // Nothing else happens to a design while its edit is being checked.
  for (const change of [
    () => client.asset.edit({ ...mine, ...newTexts }),
    () => client.asset.reopen(mine),
    () => client.asset.discard(mine),
  ]) {
    await expect(change()).rejects.toMatchObject({ code: "ASSET_CHANGED" });
  }

  await finishEdit(mine.assetId, versionId, true);
  expect(await client.asset.editStatus(edit)).toEqual({
    status: "saved",
    check: { passed: true, score: 90, problems: [] },
  });
  const { doc, ...design } = await client.asset.design(mine);
  expect(design.versionId).toBe(versionId);
  expect(doc).toMatchObject({ layoutKey: "feed-text", content: newTexts });
  expect(doc.layers).toContainEqual(
    expect.objectContaining({ type: "text", slot: "headline", color: "accent" }),
  );
  const after = await get();
  expect(after).toMatchObject({ review: { approved: 1, checking: 0 } });
  expect(after.plan!.items[0]).toMatchObject({ review: "open", revisionsLeft: 2 });

  await expect(client.asset.edit({ ...mine, ...newTexts })).rejects.toMatchObject({
    code: "ASSET_CHANGED",
  });
  const { client: stranger } = await seller();
  await expect(stranger.asset.edit({ ...other, ...newTexts })).rejects.toMatchObject({
    code: "CAMPAIGN_NOT_FOUND",
  });
  await expect(stranger.asset.editStatus(edit)).rejects.toMatchObject({ code: "ASSET_NOT_FOUND" });
});

test("an edit that could not be checked leaves the design and its approval as they were", async () => {
  const { client, campaignId, brandId, get, designs } = await designed(true);
  await addLogos(brandId);
  await client.asset.approve({ campaignId, designs });
  const { versionId } = await client.asset.edit({ ...designs[0]!, ...newTexts });
  const edit = { ...designs[0]!, versionId };
  const notApproved = { code: "ASSET_NOT_APPROVED" };
  await expect(client.export.png(designs[0]!)).rejects.toMatchObject(notApproved);
  await expect(client.export.zip({ campaignId })).rejects.toMatchObject(notApproved);
  // The worker gave up.
  await db.delete(assetVersion).where(eq(assetVersion.id, versionId));
  expect(await client.asset.editStatus(edit)).toEqual({ status: "failed" });
  expect(await get()).toMatchObject({
    review: { approved: 1 },
    plan: { items: [{ review: "approved", design: { versionId: designs[0]!.versionId } }] },
  });
  await client.asset.edit({ ...designs[0]!, ...newTexts });
});
