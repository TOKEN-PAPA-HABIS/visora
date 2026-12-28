import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { BrandKitPage } from "@/components/brand-kit/brand-kit-page";
import { auth } from "@/services";
import { serverOrpc } from "@/utils/orpc.server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("brandKit");
  return { title: t("title") };
}

/** Onboarding has its own frame, so this page is not in the `(app)` group with its header. */
export default async function Page() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");

  // The first thing the user sees is their own step. The browser asks again for what fails here.
  const queryClient = new QueryClient();
  await Promise.all([
    queryClient.prefetchQuery(serverOrpc.brand.get.queryOptions()),
    queryClient.prefetchQuery(serverOrpc.brandKit.current.queryOptions()),
  ]);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <BrandKitPage appHeader={<AppHeader name={session.user.name} email={session.user.email} />} />
    </HydrationBoundary>
  );
}
