import type { PlanItem } from "@visora/api/contracts/campaign";
import { useTranslations } from "next-intl";

/** How the page calls one design everywhere: "Feed 4:5 · Menu andalan". */
export function useDesignName() {
  const t = useTranslations("campaign.designs.formats");
  return ({ format, title }: Pick<PlanItem, "format" | "title">) => `${t(format)} · ${title}`;
}
