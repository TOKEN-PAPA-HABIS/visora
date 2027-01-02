import type { Database } from "@visora/db";
import { brandKit, media } from "@visora/db/schema/brand";
import { asset, assetVersion, campaign } from "@visora/db/schema/campaign";
import { createTestDatabase } from "@visora/db/testing";
import { createDesign } from "@visora/design-doc";
import { sampleBrand } from "@visora/design-doc/samples";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { signedInClient } from "./client";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Database;
beforeAll(async () => {
  database = await createTestDatabase();
  db = database.db;
});
afterAll(() => database.drop());

async function sellerWithCampaign(name: string) {
  const client = await signedInClient(db);
  const { id: brandId } = await client.brand.save({
    name,
    category: "food_drink",
    city: "Bogor",
    mainCustomer: "Mahasiswa",
  });
  const color = { hex: "#2B1B12", name: "Espresso", share: null };
  const [kit] = await db
    .insert(brandKit)
    .values({
      brandId,
      version: 1,
      source: "agent",
      status: "approved",
      palette: {
        mainBackground: color,
        secondaryBackground: color,
        accent: color,
        headingOnDark: color,
        lightBackground: color,
      },
      fonts: { heading: "fraunces", body: "inter" },
      tone: { tone: "Hangat", address: "kamu", emoji: "jarang", avoid: [] },
    })
    .returning();

  const [camp] = await db
    .insert(campaign)
    .values({
      brandId,
      brandKitId: kit!.id,
      goal: "Promo kopi susu 20%",
      name: "Promo Kopi Susu",
      contentLanguage: "id",
    })
    .returning();

  return { client, brandId, campaignId: camp!.id };
}

async function addAsset({
  brandId,
  campaignId,
  position,
  title,
  status,
  publishAt,
  withPendingEdit = false,
}: {
  brandId: string;
  campaignId: string;
  position: number;
  title: string;
  status: "planned" | "ready" | "approved" | "rejected" | "discarded";
  publishAt: Date | null;
  withPendingEdit?: boolean;
}) {
  const [render] = await db
    .insert(media)
    .values({
      brandId,
      kind: "asset_render",
      storageKey: `renders/${crypto.randomUUID()}.png`,
      mime: "image/png",
      width: 1080,
      height: 1350,
      sizeBytes: 1000,
    })
    .returning();

  const designDoc = createDesign({
    layoutKey: "feed-text",
    content: { copy: { headline: title }, background: null, photo: null },
    brand: sampleBrand,
  });

  const [row] = await db
    .insert(asset)
    .values({
      campaignId,
      position,
      title,
      formatKey: "feed",
      width: 1080,
      height: 1350,
      publishAt,
      copy: { headline: title },
      status,
    })
    .returning();

  const [version] = await db
    .insert(assetVersion)
    .values({
      assetId: row!.id,
      version: 1,
      reason: "initial",
      designDoc,
      renderMediaId: render!.id,
      qcPassed: true,
    })
    .returning();

  await db.update(asset).set({ currentVersionId: version!.id }).where(eq(asset.id, row!.id));

  if (withPendingEdit) {
    await db.insert(assetVersion).values({
      assetId: row!.id,
      version: 2,
      reason: "edit",
      designDoc,
      renderMediaId: null,
      qcPassed: null,
    });
  }

  return row!.id;
}

test("lists only approved designs in the requested month (Jakarta time) and excludes pending edits", async () => {
  const { client, brandId, campaignId } = await sellerWithCampaign("Kopi Senja");
  const other = await sellerWithCampaign("Toko Sebelah");

  // 2027-01-31 23:30 WIB -> 2027-01-31T16:30:00Z (still January in Jakarta)
  const janLastNight = new Date("2027-01-31T16:30:00.000Z");
  // 2027-02-01 00:00 WIB -> 2027-01-31T17:00:00Z (already February in Jakarta)
  const febMidnight = new Date("2027-01-31T17:00:00.000Z");
  const janMid = new Date("2027-01-15T05:00:00.000Z");

  const expectedJanId = await addAsset({
    brandId,
    campaignId,
    position: 1,
    title: "Last Night Jan",
    status: "approved",
    publishAt: janLastNight,
  });
  const expectedFebId = await addAsset({
    brandId,
    campaignId,
    position: 2,
    title: "Midnight Feb",
    status: "approved",
    publishAt: febMidnight,
  });

  // Excluded cases: not approved, no publishAt, pending edit, and another user's brand
  await addAsset({
    brandId,
    campaignId,
    position: 3,
    title: "Not Approved",
    status: "ready",
    publishAt: janMid,
  });
  await addAsset({
    brandId,
    campaignId,
    position: 4,
    title: "Rejected",
    status: "rejected",
    publishAt: janMid,
  });
  await addAsset({
    brandId,
    campaignId,
    position: 5,
    title: "Discarded",
    status: "discarded",
    publishAt: janMid,
  });
  await addAsset({
    brandId,
    campaignId,
    position: 6,
    title: "Undated",
    status: "approved",
    publishAt: null,
  });
  await addAsset({
    brandId,
    campaignId,
    position: 7,
    title: "Pending Edit",
    status: "approved",
    publishAt: janMid,
    withPendingEdit: true,
  });
  await addAsset({
    brandId: other.brandId,
    campaignId: other.campaignId,
    position: 1,
    title: "Other Brand",
    status: "approved",
    publishAt: janMid,
  });

  const jan = await client.calendar.list({ month: "2027-01" });
  expect(jan.month).toBe("2027-01");
  expect(jan.entries.map((entry) => entry.assetId)).toEqual([expectedJanId]);
  expect(jan.entries[0]).toMatchObject({
    assetId: expectedJanId,
    campaignId,
    campaignName: "Promo Kopi Susu",
    title: "Last Night Jan",
    format: "feed",
    publishAt: janLastNight,
  });
  expect(jan.entries[0]!.imageUrl).toContain("renders/");

  const feb = await client.calendar.list({ month: "2027-02" });
  expect(feb.entries.map((entry) => entry.assetId)).toEqual([expectedFebId]);

  const otherJan = await other.client.calendar.list({ month: "2027-01" });
  expect(otherJan.entries.map((entry) => entry.title)).toEqual(["Other Brand"]);
});
