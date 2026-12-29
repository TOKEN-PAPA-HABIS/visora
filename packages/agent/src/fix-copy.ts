import type { BrandReport } from "@visora/db/values/campaign";
import { type AssetCopy, type DesignDoc, assetCopySchema, textSlots } from "@visora/design-doc";

import { amountsIn, formatRupiah, percentagesIn } from "./plan-facts";

type Failed = { designDoc: DesignDoc; qcReport: BrandReport | null };

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}%]+/u)
    .filter(Boolean);
/** "25.000", "Rp25rb" or "25 ribu": the parts of an amount, which a correction may replace. */
const isAmountPart = (word: string) =>
  /\d/.test(word) || /^(?:rp|idr|ribu|rb|k|juta|jt)$/.test(word);

/**
 * The texts of a corrected design. The seller approved them, so an **Auto-fix** may touch only what
 * the **Brand check** found: a misspelled word, a wrong amount, or the length of a text that does
 * not fit. Throws in words for the model.
 */
export function fixCopy(
  { designDoc, qcReport }: Failed,
  change: Partial<AssetCopy>,
  amounts: number[] | null,
): AssetCopy {
  const before = designDoc.content.copy;
  const problems = qcReport?.problems ?? [];
  const texts = Object.values(before);

  for (const slot of textSlots) {
    const [old, next] = [before[slot], change[slot]];
    if (next === undefined || next === old) continue;
    const found = problems.filter((problem) => "slot" in problem && problem.slot === slot);
    const types = new Set(found.map(({ type }) => type));
    const rewritable = types.has("too_long") || types.has("spelling") || types.has("price");
    if (!old || !rewritable) {
      throw new Error(`The seller approved the ${slot} and nothing is wrong with it. Leave it out`);
    }

    if (!types.has("too_long")) {
      const wrong = found.flatMap((problem) =>
        problem.type === "spelling" ? wordsOf(problem.wrong) : [],
      );
      const right = found.flatMap((problem) =>
        problem.type === "spelling" ? wordsOf(problem.correct) : [],
      );
      const kept = wordsOf(old).filter(
        (word) => !wrong.includes(word) && !(types.has("price") && isAmountPart(word)),
      );
      const lost = kept.filter((word) => !wordsOf(next).includes(word));
      if (lost.length > 0) {
        throw new Error(
          `${slot}: correct only what is wrong. These words have to stay: ${lost.join(", ")}`,
        );
      }
      const added = wordsOf(next).filter(
        (word) => !wordsOf(old).includes(word) && !isAmountPart(word),
      );
      if (added.length > right.length) {
        throw new Error(`${slot}: correct only what is wrong, and add nothing`);
      }
    }

    const known = [...(amounts ?? []), ...(types.has("price") ? [] : texts.flatMap(amountsIn))];
    const invented = amountsIn(next).find((amount) => !known.includes(amount));
    if (invented !== undefined) {
      const choices = amounts?.length ? [...new Set(amounts)].map(formatRupiah).join(", ") : "none";
      throw new Error(
        `${slot}: ${formatRupiah(invented)} is not a known amount. Amounts allowed: ${choices}`,
      );
    }
    const percentages = texts.flatMap(percentagesIn);
    const unknown = percentagesIn(next).find((percentage) => !percentages.includes(percentage));
    if (unknown !== undefined) throw new Error(`${slot}: the seller never said ${unknown}%`);
  }
  return assetCopySchema.parse({ ...before, ...change });
}
