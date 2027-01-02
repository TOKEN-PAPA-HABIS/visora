import type { Context as ApiContext } from "@visora/api/context";
import { cookies, headers } from "next/headers";

import { ENV } from "./env.server";
import { auth, db, jobs, storage } from "./services";

/** Holds the name of a placeholder state; see docs/api.md, "Placeholder data". */
const PLACEHOLDER_COOKIE = "visora-placeholder";

/** The context of the current request, for the API route and for `serverOrpc`. */
export async function createContext(): Promise<ApiContext> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  return {
    db,
    jobs,
    session,
    storage,
    demoAccountEmail: ENV.DEMO_ACCOUNT_EMAIL,
    placeholder:
      ENV.NODE_ENV === "development" ? (await cookies()).get(PLACEHOLDER_COOKIE)?.value : undefined,
  };
}

export type Context = Awaited<ReturnType<typeof createContext>>;
