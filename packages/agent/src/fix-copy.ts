import type { BrandReport } from "@visora/db/values/campaign";
import { type AssetCopy, type DesignDoc, assetCopySchema, textSlots } from "@visora/design-doc";

import { amountsIn, formatRupiah, percentagesIn, withoutAmounts } from "./plan-facts";

/** Null takes a text out. Only a **Revision** may do that. */
export type CopyChange = {
  headline?: string;
  subline?: string | null;
  cta?: string | null;
};

type Facts = {
  /** The amounts and percentages that are true, because the app or the seller names them. */
  amounts: number[];
  percentages: number[];
};

/** Throws in words for the model when `text` names a number that nobody gave. */
export function assertKnownNumbers(where: string, text: string, { amounts, percentages }: Facts) {
  const invented = amountsIn(text).find((amount) => !amounts.includes(amount));
  if (invented !== undefined) {
    const choices =
      amounts.length > 0 ? [...new Set(amounts)].map(formatRupiah).join(", ") : "none";
    throw new Error(
      `${where}: ${formatRupiah(invented)} is not a known amount. Amounts allowed: ${choices}`,
    );
  }
  const unknown = percentagesIn(text).find((percentage) => !percentages.includes(percentage));
  if (unknown !== undefined) throw new Error(`${where}: the seller never said ${unknown}%`);
}

/** The texts of a **Revision**. The seller asked for it, so only the numbers have to be true. */
export function reviseCopy(before: AssetCopy, change: CopyChange, facts: Facts): AssetCopy {
  for (const slot of textSlots) {
    const next = change[slot];
    if (next && next !== before[slot]) assertKnownNumbers(slot, next, facts);
  }
  const kept = Object.entries({ ...before, ...change }).filter(([, text]) => text != null);
  return assetCopySchema.parse(Object.fromEntries(kept));
}

type Failed = { designDoc: DesignDoc; qcReport: BrandReport | null };

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}%]+/u)
    .filter(Boolean);

/** Replaces whole words, so that correcting "kopi" leaves "kopinya" alone. */
function replaceWords(text: string, wrong: string, correct: string) {
  const whole = new RegExp(`(?<!\\p{L})${RegExp.escape(wrong)}(?!\\p{L})`, "gu");
  return whole.test(text)
    ? text.replace(whole, () => correct)
    : text.replaceAll(wrong, () => correct);
}

/** A shorter text still says the same: most of its words are the seller's. */
function isShortened(old: string, next: string) {
  const words = wordsOf(next);
  const kept = words.filter((word) => wordsOf(old).includes(word));
  return next.length < old.length && kept.length > words.length / 2;
}

/**
 * The texts of a corrected design. The seller approved them, so an **Auto-fix** may touch only what
 * the **Brand check** found: a misspelled word, a wrong amount, or the length of a text that does
 * not fit. Throws in words for the model.
 */
export function fixCopy(
  { designDoc, qcReport }: Failed,
  change: CopyChange,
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
    if (!old || !next || !rewritable) {
      throw new Error(`The seller approved the ${slot} and nothing is wrong with it. Leave it out`);
    }

    // The text without its typos: the only spelling that is accepted.
    const corrected = found.reduce(
      (text, problem) =>
        problem.type === "spelling" ? replaceWords(text, problem.wrong, problem.correct) : text,
      old,
    );
    const compared = types.has("price") ? withoutAmounts : (text: string) => text;
    if (types.has("too_long")) {
      if (!isShortened(compared(corrected), compared(next))) {
        throw new Error(`${slot}: make it shorter with the seller's own words: "${corrected}"`);
      }
    } else if (
      !Bun.deepEquals(wordsOf(compared(next)), wordsOf(compared(corrected))) ||
      amountsIn(next).length !== amountsIn(old).length
    ) {
      const also = types.has("price") ? ", with the right amount in it" : "";
      throw new Error(`${slot}: correct only what is wrong. Write "${corrected}"${also}`);
    }

    const known = [...(amounts ?? []), ...(types.has("price") ? [] : texts.flatMap(amountsIn))];
    assertKnownNumbers(slot, next, { amounts: known, percentages: texts.flatMap(percentagesIn) });
  }
  return assetCopySchema.parse({ ...before, ...change });
}
