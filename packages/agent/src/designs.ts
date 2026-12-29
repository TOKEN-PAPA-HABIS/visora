import type { Database } from "@visora/db";
import { media } from "@visora/db/schema/brand";
import { asset, assetVersion } from "@visora/db/schema/campaign";
import { backgroundMadeSchema } from "@visora/db/values/agent";
import { type BrandProblem, MAX_AUTO_FIXES } from "@visora/db/values/campaign";
import {
  type DesignBrand,
  type DesignDoc,
  type FormatKey,
  assetCopySchema,
  createDesign,
  layoutsFor,
  paletteRoleSchema,
  paletteRoles,
  textSlotSchema,
} from "@visora/design-doc";
import { isReadable } from "@visora/design-doc/contrast";
import type { ImageSource } from "@visora/design-doc/draw";
import { renderPng } from "@visora/design-doc/png";
import type { StoredImage } from "@visora/imaging";
import { shrinkForModel } from "@visora/imaging/shrink";
import type { Storage } from "@visora/storage";
import { APICallError, type ModelMessage, type UserContent } from "ai";
import { eq } from "drizzle-orm";
import { z } from "zod";

import type { Backgrounds } from "./background";
import type { BrandCheck } from "./brand-check";
import { type RunContext, defineTool } from "./definition";
import { fixCopy } from "./fix-copy";
import { amountsIn, amountsOf, sellerWrote } from "./plan-facts";
import { describeError, isQuotaError } from "./provider-error";
import { readFile } from "./read-file";
import { type Transaction, assertRunning } from "./run-state";

/** The part of the instructions for the time after the **Plan** is approved. */
export const designInstructions = `The designs
After the approval you get every item that still needs work, with its itemId, the layouts that fit it and the photo of its product. The texts are the seller's now: they go onto the image as they are.
1. Call generate_background for every item that has no background yet, all in one turn.
2. Call render_template for every item without a design, all in one turn.
3. Call run_brand_qc for every design that is not checked yet, all in one turn.
4. Correct the designs that failed and have fixes left, all in one turn, then check these again.
The work ends by itself when every design has passed or has no fixes left. Write no message to the seller.

How to correct a design
One call of render_template makes the corrected version, so solve all its problems at once. Give the layout, and besides it only what has to change:
- "contrast": give the text the colour in \`better\` with \`colors\`. When \`better\` is null, call generate_background first, with a plainer scene that is a little darker where the text is.
- "too_long": shorten this text with \`copy\`. Keep the offer, the price and the seller's way of speaking.
- "spelling" and "price": correct only the wrong word or amount with \`copy\`, and leave every other word.
- "stray_text" and "off_palette": call generate_background with another scene, and render_template in the next turn. Describe something simpler, without the thing that carried the letters or the wrong colour.
- "logo": call generate_background with a plainer scene that differs more from the logo.
Never change a text that has no problem: the seller approved it.

\`scene\` describes the picture behind the design, in English, in one to three sentences: the place or material, the light, the mood. The app adds the brand's colours, and puts the product, the texts and the logo on top.
- Describe a calm picture, out of focus, with little detail, so that texts on top stay readable. Name no product, food, person, hand, text, sign or logo.
- The items of one campaign belong together: keep the same kind of place and light, and vary the view.
- Choose what suits the brand and the message. Show no holiday or event that the seller did not name.
- Behind a product photo, use a background without a surface: blurred light, a plain studio wall, a soft texture. That fits a photo from any angle.
- Only when the photo was taken at eye level, so that you look at the side of the product and not into or onto it, the scene may have a table or a podium. Say then that it is seen straight from the front and that its empty top fills the lower third of the picture.`;

const itemIdSchema = z.uuid().describe("The itemId from the list after the approval");

function findCampaign(db: Database | Transaction, { run }: Pick<RunContext, "run">) {
  return db.query.campaign.findFirst({
    where: { id: run.campaignId!, planApprovals: { decision: "approved" } },
    with: {
      planApprovals: { orderBy: { createdAt: "asc" } },
      brand: true,
      brandKit: { with: { logoOnDark: true, logoOnLight: true } },
      assets: {
        orderBy: { position: "asc", id: "asc" },
        with: { product: { with: { photo: true } }, versions: { orderBy: { version: "asc" } } },
      },
    },
  });
}
type Campaign = NonNullable<Awaited<ReturnType<typeof findCampaign>>>;
type Item = Campaign["assets"][number];
type Version = Item["versions"][number];

/** Nothing is left to do for an item whose design passed, or failed for good. */
const isOpen = ({ status }: Pick<Item, "status">) =>
  status === "planned" || status === "generating";

type Palette = DesignBrand["palette"];

/**
 * Whether only another **Brand kit** solves this. A text lies on shade in the main background
 * colour, and the call to action on a button, so another picture changes nothing.
 */
const needsOtherColors = (problem: BrandProblem, palette: Palette) =>
  problem.type === "contrast" &&
  !problem.better &&
  (problem.slot === "cta" ||
    !paletteRoles.some((role) => isReadable(palette[role].hex, palette.mainBackground.hex)));

/** How many corrections the agent may still make. None when they would only cost money. */
function fixesLeft(versions: Pick<Version, "reason" | "qcReport">[], palette: Palette) {
  const [last = [], before = []] = versions
    .toReversed()
    .map(({ qcReport }) => qcReport?.problems ?? []);
  const isLogo = ({ type }: BrandProblem) => type === "logo";
  const hopeless = last.every(
    (problem) => needsOtherColors(problem, palette) || (isLogo(problem) && before.some(isLogo)),
  );
  if (last.length > 0 && hopeless) return 0;
  return MAX_AUTO_FIXES - versions.filter(({ reason }) => reason === "auto_fix").length;
}

/** The newest picture of each item, also from an earlier run. */
async function findBackgrounds({ db, run }: Pick<RunContext, "db" | "run">) {
  const steps = await db.query.agentStep.findMany({
    where: {
      run: { campaignId: run.campaignId! },
      tool: "generate_background",
      status: "ok",
    },
    orderBy: { createdAt: "asc", seq: "asc" },
    columns: { output: true, createdAt: true },
  });
  const made = steps.flatMap(({ output, createdAt }) => {
    const { data } = backgroundMadeSchema.safeParse(output);
    return data ? [{ ...data, createdAt }] : [];
  });
  return new Map(made.map((background) => [background.itemId, background]));
}

async function findItem(context: RunContext, itemId: string) {
  const current = await findCampaign(context.db, context);
  if (!current) throw new Error("The seller has not approved the plan yet");
  const item = current.assets.find(({ id }) => id === itemId);
  if (!item) throw new Error("There is no such item. Use an itemId from the list");
  if (!isOpen(item)) throw new Error("The design of this item is finished. Leave it as it is");
  return { current, item };
}

/** An item to make a design for: the first one, or one that corrects `failed`. */
async function findOpenItem(context: RunContext, itemId: string) {
  const { current, item } = await findItem(context, itemId);
  const failed = item.versions.at(-1);
  if (failed && failed.qcPassed === null) {
    throw new Error("This item has a design that is not checked yet. Call run_brand_qc for it");
  }
  return { current, item, failed };
}

/** Only a photo that passed its **Photo check**: a design keeps showing it, so it has to stay. */
function usablePhoto({ product }: Item) {
  if (!product) return null;
  const { id, storageKey, photoProblems, cutoutKey, cutoutWidth, cutoutHeight } = product.photo;
  if (photoProblems?.length !== 0 || !cutoutKey || !cutoutWidth || !cutoutHeight) return null;
  return { id, storageKey, cutoutKey, width: cutoutWidth, height: cutoutHeight };
}

/**
 * The picture for this item. A scene is described for one photo, or for none, so it does not count
 * any more when the seller has changed the photo.
 */
function backgroundOf(item: Item, made: Awaited<ReturnType<typeof findBackgrounds>>) {
  const background = made.get(item.id);
  return background?.photoId === (usablePhoto(item)?.id ?? null) ? background : undefined;
}

/** An item with a usable photo always shows it. */
function layoutsOf(item: Item) {
  const photo = usablePhoto(item) !== null;
  return layoutsFor(item.formatKey as FormatKey, { photo }).filter(
    (layout) => layout.photo === photo,
  );
}

function brandOf({ brandKit }: Campaign) {
  const { palette, fonts, logoOnDark, logoOnLight } = brandKit;
  const { heading, body } = fonts;
  if (!heading || !body || !logoOnDark || !logoOnLight) {
    throw new Error("The brand kit is not complete");
  }
  const files = { dark: logoOnDark.storageKey, light: logoOnLight.storageKey };
  const design: DesignBrand = {
    palette,
    fonts: { heading, body },
    logos: { onDark: logoOnDark, onLight: logoOnLight },
  };
  return { design, logoFiles: files };
}

/** The amounts the texts of this item may name. Null when nobody knows the price. */
function knownAmounts(current: Campaign, item: Item) {
  const price = item.product?.priceIdr ?? null;
  if (price === null) return null;
  // An item the seller edited can name a price that is not in the list, such as "2 cup Rp40.000".
  // The agent may repeat it in another item, as `plan_campaign` allows.
  const own = current.assets
    .filter(({ changedByUser }) => changedByUser)
    .flatMap(({ copy, caption }) => [...Object.values(copy), caption ?? ""]);
  return [
    ...amountsOf(price, current.plan?.discountPercent ?? null),
    ...[...sellerWrote(current), ...own].flatMap(amountsIn),
  ];
}

export type DesignDeps = { storage: Storage; backgrounds: Backgrounds; checkBrand: BrandCheck };

/**
 * The second half of a campaign run: it makes one design for each item of the approved **Plan**, and
 * corrects it until it passes the **Brand check** or no **Auto-fix** is left.
 */
export function createDesigns({ storage, backgrounds, checkBrand }: DesignDeps) {
  /** What the model needs to know to make the designs that are missing. */
  async function briefing(context: RunContext): Promise<ModelMessage[]> {
    const current = await findCampaign(context.db, context);
    if (!current) throw new Error("The plan is not approved");
    const made = await findBackgrounds(context);
    const open = current.assets.filter(isOpen);

    const photos = new Map(
      open.flatMap((item) => {
        const photo = usablePhoto(item);
        return photo ? [[photo.id, { ...photo, product: item.product!.name }] as const] : [];
      }),
    );
    const { name, category } = current.brand;
    const { palette, tone } = current.brandKit;
    const facts = {
      brand: {
        name,
        category,
        tone: tone.tone,
        colors: Object.values(palette).map((color) => color.name),
      },
      goal: current.goal,
      keyMessage: current.plan?.keyMessage,
      items: open.map((item) => ({
        itemId: item.id,
        title: item.title,
        format: item.formatKey,
        copy: item.copy,
        product: item.product?.name ?? null,
        showsProductPhoto: usablePhoto(item) !== null,
        hasBackground: backgroundOf(item, made) !== undefined,
        design: describeDesign(item, palette),
        layouts: layoutsOf(item).map(({ key, description }) => ({ key, description })),
      })),
    };
    const content: Exclude<UserContent, string> = [
      {
        type: "text",
        text: `The plan is approved. Make and check the designs of these items:\n${JSON.stringify(facts, null, 2)}`,
      },
    ];
    for (const { product, storageKey } of photos.values()) {
      content.push(
        { type: "text", text: `The photo of "${product}":` },
        {
          type: "file",
          data: await shrinkForModel(await readFile(storage, storageKey)),
          mediaType: "image/jpeg",
        },
      );
    }
    return [{ role: "user", content }];
  }

  async function isDone(context: RunContext) {
    const current = await findCampaign(context.db, context);
    return !!current && !current.assets.some(isOpen);
  }

  /** The row of a new **Media** file of the brand. */
  function newMedia(
    { run }: RunContext,
    kind: "background" | "asset_render",
    { bytes, mime, extension, width, height }: StoredImage,
  ) {
    const id = Bun.randomUUIDv7();
    const storageKey = `brands/${run.brandId}/${kind}/${id}.${extension}`;
    const sizeBytes = bytes.byteLength;
    return { id, brandId: run.brandId, kind, storageKey, mime, width, height, sizeBytes };
  }

  const tools = {
    generate_background: defineTool({
      description: "Makes the picture behind the design of one item. It never contains text.",
      inputSchema: z.object({
        itemId: itemIdSchema,
        scene: z.string().trim().min(20).max(800),
      }),
      async execute({ itemId, scene }, context) {
        const { current, item, failed } = await findOpenItem(context, itemId);
        const { width, height } = item;
        const { palette } = current.brandKit;
        const { signal } = context;
        const last = backgroundOf(item, await findBackgrounds(context));
        try {
          const promptHash = await backgrounds.make({ scene, width, height, palette, signal });
          if (failed && last?.promptHash === promptHash) {
            throw new Error("This scene gives the same picture again. Describe another one");
          }
          const photoId = usablePhoto(item)?.id ?? null;
          return { itemId, promptHash, photoId } satisfies z.infer<typeof backgroundMadeSchema>;
        } catch (error) {
          signal.throwIfAborted();
          // A refused prompt is the only problem that another call by the model can solve.
          if (APICallError.isInstance(error) && error.statusCode !== 400 && !isQuotaError(error)) {
            console.error(`[agent] run ${context.run.id}: no background: ${describeError(error)}`);
            context.fail("image_provider");
          }
          throw error;
        }
      },
    }),

    render_template: defineTool({
      description:
        "Makes the design of one item: puts its background, product photo, texts and the logo onto a layout. After a failed check it makes the corrected version. Call it after generate_background has worked for this item, never in the same turn.",
      inputSchema: z.object({
        itemId: itemIdSchema,
        layout: z.string().describe("The key of one of the layouts listed for this item"),
        copy: assetCopySchema
          .partial()
          .optional()
          .describe("Only to correct a design: the new version of each text that has a problem"),
        colors: z
          .partialRecord(textSlotSchema, paletteRoleSchema)
          .optional()
          .describe("Only to correct a design: another brand colour for a text"),
      }),
      async execute({ itemId, layout: layoutKey, copy = {}, colors = {} }, context) {
        const { current, item, failed } = await findOpenItem(context, itemId);
        const allowed = layoutsOf(item).map(({ key }) => key);
        if (!allowed.includes(layoutKey)) {
          throw new Error(`This layout does not fit the item. Use one of: ${allowed.join(", ")}`);
        }
        const made = backgroundOf(item, await findBackgrounds(context));
        const picture = made && (await backgrounds.read(made.promptHash));
        if (!picture) {
          throw new Error(
            "This item has no background, or its photo has changed since. Call generate_background for it first, with a scene without a surface",
          );
        }
        if (!failed && Object.keys({ ...copy, ...colors }).length > 0) {
          throw new Error("The seller approved these texts. Leave out `copy` and `colors`");
        }

        const photo = usablePhoto(item);
        const { design: brand, logoFiles } = brandOf(current);
        const background = newMedia(context, "background", picture);
        const doc = createDesign({
          layoutKey,
          content: {
            copy: failed ? fixCopy(failed, copy, knownAmounts(current, item)) : item.copy,
            background: { mediaId: background.id },
            photo: photo && { mediaId: photo.id, width: photo.width, height: photo.height },
            colors: { ...failed?.designDoc.content.colors, ...colors },
          },
          brand,
        });
        if (failed && made.createdAt < failed.createdAt) {
          const needsPicture = failed.qcReport?.problems.some(
            ({ type }) => type === "stray_text" || type === "off_palette",
          );
          if (needsPicture) {
            throw new Error("The background is the problem. Call generate_background first");
          }
          if (sameDesign(doc, failed.designDoc)) {
            throw new Error("This is the design that failed. Change what its problems name");
          }
        }
        const readImage = async (source: ImageSource) => {
          if (source.kind === "background") return picture.bytes;
          return readFile(
            storage,
            source.kind === "photo" ? photo!.cutoutKey : logoFiles[source.on],
          );
        };
        const png = await renderPng(doc, { brand, readImage });
        const render = newMedia(context, "asset_render", {
          bytes: png,
          mime: "image/png",
          extension: "png",
          width: doc.width,
          height: doc.height,
        });

        try {
          await storage.write(background.storageKey, picture.bytes, background.mime);
          await storage.write(render.storageKey, png, render.mime);
          await context.db.transaction(async (tx) => {
            await lockVersion(tx, context, item, failed);
            await tx.insert(media).values([background, render]);
            const [version] = await tx
              .insert(assetVersion)
              .values({
                assetId: itemId,
                version: (failed?.version ?? 0) + 1,
                reason: failed ? "auto_fix" : "initial",
                designDoc: doc,
                renderMediaId: render.id,
              })
              .returning({ id: assetVersion.id });
            await tx
              .update(asset)
              .set({ layoutKey, status: "generating", currentVersionId: version!.id })
              .where(eq(asset.id, itemId));
          });
        } catch (error) {
          await storage
            .delete(background.storageKey, render.storageKey)
            .catch((problem: unknown) =>
              console.error(`[agent] files left in storage: ${describeError(problem)}`),
            );
          throw error;
        }
        return { itemId, layout: layoutKey };
      },
    }),

    run_brand_qc: defineTool({
      description:
        "Checks the newest design of one item: readable texts, spelling, prices, brand colours, the logo, and letters in the background. Call it after render_template has worked for this item, never in the same turn.",
      inputSchema: z.object({ itemId: itemIdSchema }),
      async execute({ itemId }, context) {
        const { current, item } = await findItem(context, itemId);
        const version = item.versions.at(-1);
        if (!version) throw new Error("This item has no design yet. Call render_template first");
        const { design: brand, logoFiles } = brandOf(current);
        // A turn that runs again after a crash.
        if (version.qcPassed !== null) {
          return toResult(
            item,
            version.qcReport?.problems ?? [],
            fixesLeft(item.versions, brand.palette),
          );
        }

        const { signal } = context;
        const result = await checkBrand({
          doc: version.designDoc,
          brand,
          readImage: await openImages(context.db, version.designDoc, logoFiles),
          names: [current.brand.name, ...(item.product ? [item.product.name] : [])],
          amounts: knownAmounts(current, item),
          signal,
        }).catch((error: unknown) => {
          signal.throwIfAborted();
          // The model cannot solve this, and a design never passes unchecked.
          if (!isQuotaError(error)) context.fail("unexpected");
          throw error;
        });

        const { report, passed, score } = result;
        const left = fixesLeft(
          [...item.versions.slice(0, -1), { ...version, qcReport: report }],
          brand.palette,
        );
        await context.db.transaction(async (tx) => {
          await lockVersion(tx, context, item, version);
          await tx
            .update(assetVersion)
            .set({ qcReport: report, qcScore: score, qcPassed: passed })
            .where(eq(assetVersion.id, version.id));
          const status = passed ? "ready" : left > 0 ? "generating" : "qc_failed";
          await tx.update(asset).set({ status }).where(eq(asset.id, itemId));
        });
        return toResult(item, report.problems, left);
      },
    }),
  };

  /** Reads the files a saved design was made from. */
  async function openImages(
    db: Database,
    { content }: DesignDoc,
    logoFiles: ReturnType<typeof brandOf>["logoFiles"],
  ) {
    const ids = [content.background?.mediaId, content.photo?.mediaId].filter((id) => id != null);
    const files = await db.query.media.findMany({ where: { id: { in: ids } } });
    return async (source: ImageSource) => {
      if (source.kind === "logo") return readFile(storage, logoFiles[source.on]);
      const file = files.find(({ id }) => id === source.mediaId);
      const key = source.kind === "photo" ? file?.cutoutKey : file?.storageKey;
      if (!key) throw new Error(`The ${source.kind} of this design is gone`);
      return readFile(storage, key);
    };
  }

  return { briefing, isDone, tools };
}

const toResult = ({ id }: Item, problems: BrandProblem[], left: number) => ({
  itemId: id,
  passed: problems.length === 0,
  problems,
  fixesLeft: left,
});

/** Where the design of an item stands, for a run that takes over from an earlier one. */
function describeDesign(item: Item, palette: Palette) {
  const version = item.versions.at(-1);
  if (!version) return null;
  const { layoutKey: layout, content } = version.designDoc;
  const check =
    version.qcPassed === null
      ? "not checked yet"
      : {
          problems: version.qcReport?.problems ?? [],
          fixesLeft: fixesLeft(item.versions, palette),
        };
  return { layout, copy: content.copy, check };
}

/** Whether two designs look the same, apart from the background. */
function sameDesign(a: DesignDoc, b: DesignDoc) {
  const looks = ({ layoutKey, content: { copy, photo, colors = {} } }: DesignDoc) => ({
    layoutKey,
    copy,
    photo,
    colors,
  });
  return Bun.deepEquals(looks(a), looks(b));
}

/** Call it before saving: a run that has ended, or an item that has changed since, keeps its state. */
async function lockVersion(
  tx: Transaction,
  { run }: RunContext,
  { id }: Item,
  expected: Version | undefined,
) {
  const [locked] = await tx.select().from(asset).where(eq(asset.id, id)).for("update");
  await assertRunning(tx, run.id);
  if (!locked || locked.currentVersionId !== (expected?.id ?? null)) {
    throw new Error("The design of this item has changed in the meantime. Do not make it again");
  }
}
