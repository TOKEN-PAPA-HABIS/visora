import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { auth } from "@/services";
import { serverClient } from "@/utils/orpc.server";

/** Where everyone enters: a brand without an approved **Brand kit** starts with onboarding. */
export default async function RootPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");

  const { state } = await serverClient.brandKit.current();
  redirect(state === "approved" ? "/home" : "/brand-kit");
}
