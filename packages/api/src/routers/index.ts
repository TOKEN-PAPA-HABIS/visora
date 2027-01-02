import type { RouterClient } from "@orpc/server";

import { protectedProcedure, publicProcedure } from "../index";
import { agentRunRouter } from "./agent-run";
import { approvalRouter } from "./approval";
import { assetRouter } from "./asset";
import { brandRouter } from "./brand";
import { brandKitRouter } from "./brand-kit";
import { calendarRouter } from "./calendar";
import { campaignRouter } from "./campaign";
import { exportRouter } from "./export";
import { mediaRouter } from "./media";
import { productRouter } from "./product";

export const appRouter = {
  healthCheck: publicProcedure.handler(() => {
    return "OK";
  }),
  privateData: protectedProcedure.handler(({ context }) => {
    return {
      message: "This is private",
      user: context.session?.user,
    };
  }),
  brand: brandRouter,
  media: mediaRouter,
  product: productRouter,
  brandKit: brandKitRouter,
  campaign: campaignRouter,
  calendar: calendarRouter,
  asset: assetRouter,
  export: exportRouter,
  approval: approvalRouter,
  agentRun: agentRunRouter,
};
export type AppRouter = typeof appRouter;
export type AppRouterClient = RouterClient<typeof appRouter>;
