import { createRouterClient } from "@orpc/server";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { appRouter } from "@visora/api/routers/index";

import { createContext } from "../context";

/** Calls the procedures from a server component, in-process and as the signed-in user. */
export const serverClient = createRouterClient(appRouter, { context: createContext });

/** The same query keys as `orpc` in the browser, to fill its cache. See docs/api.md. */
export const serverOrpc = createTanstackQueryUtils(serverClient);
