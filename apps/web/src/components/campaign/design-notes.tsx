import type { PlanItem } from "@visora/api/contracts/campaign";
import { MIN_TEXT_CONTRAST } from "@visora/design-doc/contrast";
import { useFormatter, useTranslations } from "next-intl";

export type Design = NonNullable<PlanItem["design"]>;
type Problem = NonNullable<Design["check"]>["problems"][number];

/** Why a design did not pass the **Brand check**, and the approved texts the agent changed. */
export function DesignNotes({ design: { check, corrections } }: { design: Design }) {
  const t = useTranslations("campaign.designs");
  const problems = check?.problems ?? [];

  return (
    <>
      {problems.length > 0 && (
        <ul className="flex flex-col gap-1 text-danger-foreground">
          {problems.map((problem) => (
            <li key={JSON.stringify(problem)}>
              <ProblemText problem={problem} />
            </li>
          ))}
        </ul>
      )}
      {corrections.length > 0 && (
        <div className="flex flex-col gap-1 text-muted-foreground">
          <h3 className="font-medium text-foreground">{t("corrections")}</h3>
          <ul className="flex flex-col gap-1">
            {corrections.map(({ slot, from, to }) => (
              <li key={slot} className="wrap-break-word">
                {t("correction", { slot: t(`slots.${slot}`), from, to })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function ProblemText({ problem }: { problem: Problem }) {
  const t = useTranslations("campaign.designs");
  const format = useFormatter();

  switch (problem.type) {
    case "contrast":
      return t("problems.contrast", {
        slot: t(`slots.${problem.slot}`),
        contrast: format.number(problem.contrast),
        minimum: format.number(MIN_TEXT_CONTRAST),
      });
    case "too_long":
      return t("problems.too_long", { slot: t(`slots.${problem.slot}`) });
    case "spelling":
      return t("problems.spelling", {
        slot: t(`slots.${problem.slot}`),
        wrong: problem.wrong,
        correct: problem.correct,
      });
    case "price":
      return t("problems.price", {
        slot: t(`slots.${problem.slot}`),
        amount: format.number(problem.amountIdr),
      });
    default:
      return t(`problems.${problem.type}`);
  }
}
