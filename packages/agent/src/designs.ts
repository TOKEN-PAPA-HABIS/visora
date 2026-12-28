import type { Database } from "@visora/db";
import { media } from "@visora/db/schema/brand";
import { asset, assetVersion } from "@visora/db/schema/campaign";
import { backgroundMadeSchema } from "@visora/db/values/agent";
import { type DesignBrand, type FormatKey, createDesign, layoutsFor } from "@visora/design-doc";
import type { ImageSource } from "@visora/design-doc/draw";
import { renderPng } from "@visora/design-doc/png";
import type { StoredImage } from "@visora/imaging";
import { shrinkForModel } from "@visora/imaging/shrink";
import type { Storage } from "@visora/storage";
import { APICallError, type ModelMessage, type UserContent } from "ai";
import { eq } from "drizzle-orm";
import { z } from "zod";

import type { Backgrounds } from "./background";
import { type RunContext, defineTool } from "./definition";
import { describeError, isQuotaError } from "./provider-error";
import { readFile } from "./read-file";
import { type Transaction, assertRunning } from "./run-state";

/** The part of the instructions for the time after the **Plan** is approved. */
export const designInstructions = `The designs
After the approval you get every item that still needs a design, with its itemId, the layouts that fit it and the photo of its product. The texts are the seller's now: they go onto the image as they are.
1. Call generate_background for every item that has no background yet, all in one turn.
2. Call render_template for every item, all in one turn.
The work ends by itself when every item has its design. Write no message to the seller.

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
      brand: true,
      brandKit: { with: { logoOnDark: true, logoOnLight: true } },
      assets: {
        orderBy: { position: "asc", id: "asc" },
        with: { product: { with: { photo: true } } },
      },
    },
  });
}
type Campaign = NonNullable<Awaited<ReturnType<typeof findCampaign>>>;
type Item = Campaign["assets"][number];

/** The newest picture of each item, also from an earlier run. */
async function findBackgrounds({ db, run }: Pick<RunContext, "db" | "run">) {
  const steps = await db.query.agentStep.findMany({
    where: {
      run: { campaignId: run.campaignId! },
      tool: "generate_background",
      status: "ok",
    },
    orderBy: { createdAt: "asc", seq: "asc" },
    columns: { output: true },
  });
  const made = steps.flatMap(({ output }) => backgroundMadeSchema.safeParse(output).data ?? []);
  return new Map(made.map((background) => [background.itemId, background]));
}

async function findOpenItem(context: RunContext, itemId: string) {
  const current = await findCampaign(context.db, context);
  if (!current) throw new Error("The seller has not approved the plan yet");
  const item = current.assets.find(({ id }) => id === itemId);
  if (!item) throw new Error("There is no such item. Use an itemId from the list");
  if (item.currentVersionId) throw new Error("This item has its design already. Leave it as it is");
  return { current, item };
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

export type DesignDeps = { storage: Storage; backgrounds: Backgrounds };

/** The second half of a campaign run: it makes one design for each item of the approved **Plan**. */
export function createDesigns({ storage, backgrounds }: DesignDeps) {
  /** What the model needs to know to make the designs that are missing. */
  async function briefing(context: RunContext): Promise<ModelMessage[]> {
    const current = await findCampaign(context.db, context);
    if (!current) throw new Error("The plan is not approved");
    const made = await findBackgrounds(context);
    const open = current.assets.filter((item) => !item.currentVersionId);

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
        layouts: layoutsOf(item).map(({ key, description }) => ({ key, description })),
      })),
    };
    const content: Exclude<UserContent, string> = [
      {
        type: "text",
        text: `The plan is approved. Make the designs of these items:\n${JSON.stringify(facts, null, 2)}`,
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
    return !!current && current.assets.every((item) => item.currentVersionId);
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
        const { current, item } = await findOpenItem(context, itemId);
        const { width, height } = item;
        const { palette } = current.brandKit;
        const { signal } = context;
        try {
          const promptHash = await backgrounds.make({ scene, width, height, palette, signal });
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
        "Makes the design of one item: puts its background, product photo, texts and the logo onto a layout. Call it after generate_background has worked for this item, never in the same turn.",
      inputSchema: z.object({
        itemId: itemIdSchema,
        layout: z.string().describe("The key of one of the layouts listed for this item"),
      }),
      async execute({ itemId, layout: layoutKey }, context) {
        const { current, item } = await findOpenItem(context, itemId);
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

        const photo = usablePhoto(item);
        const { design: brand, logoFiles } = brandOf(current);
        const background = newMedia(context, "background", picture);
        const doc = createDesign({
          layoutKey,
          content: {
            copy: item.copy,
            background: { mediaId: background.id },
            photo: photo && { mediaId: photo.id, width: photo.width, height: photo.height },
          },
          brand,
        });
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
            const [locked] = await tx
              .select()
              .from(asset)
              .where(eq(asset.id, itemId))
              .for("update");
            await assertRunning(tx, context.run.id);
            if (!locked || locked.currentVersionId) {
              throw new Error("This item has its design already. Leave it as it is");
            }
            await tx.insert(media).values([background, render]);
            const [version] = await tx
              .insert(assetVersion)
              .values({
                assetId: itemId,
                version: 1,
                reason: "initial",
                designDoc: doc,
                renderMediaId: render.id,
              })
              .returning({ id: assetVersion.id });
            await tx
              .update(asset)
              .set({ layoutKey, status: "ready", currentVersionId: version!.id })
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
  };

  return { briefing, isDone, tools };
}
