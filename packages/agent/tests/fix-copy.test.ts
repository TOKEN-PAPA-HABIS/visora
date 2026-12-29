import type { BrandProblem } from "@visora/db/values/campaign";
import type { DesignDoc } from "@visora/design-doc";
import { expect, test } from "bun:test";

import { fixCopy } from "../src/fix-copy";

const typo = (wrong: string, correct: string): BrandProblem => ({
  type: "spelling",
  slot: "headline",
  wrong,
  correct,
});
const price: BrandProblem = { type: "price", slot: "headline", amountIdr: 25_000 };
const tooLong: BrandProblem = { type: "too_long", slot: "headline" };

function fix(old: string, next: string, ...problems: BrandProblem[]) {
  const measured = { contrast: 7, textSize: 40, offPalette: 0, logoContrast: 5 };
  const designDoc = { content: { copy: { headline: old } } } as DesignDoc;
  return fixCopy({ designDoc, qcReport: { problems, measured } }, { headline: next }, [30_000])
    .headline;
}

test.each<[string, string, ...BrandProblem[]]>([
  ["Pesan sekrang", "Pesan sekarang", typo("sekrang", "sekarang")],
  ["Kopii pagi, kopii sore", "Kopi pagi, kopi sore", typo("kopii", "kopi"), typo("Kopii", "Kopi")],
  ["Terimakasih, kak", "Terima kasih, kak", typo("Terimakasih", "Terima kasih")],
  ["Beli 2 cuma Rp25.000", "Beli 2 cuma Rp30.000", price],
  ["Mulai 25 ribuan", "Mulai Rp30.000", price],
  ["Kopi sekrang Rp25.000", "Kopi sekarang Rp30.000", price, typo("sekrang", "sekarang")],
  ["Kopi susu enak untuk semua pelanggan", "Kopi susu untuk semua", tooLong],
])("%s may become %s", (old, next, ...problems) => {
  expect(fix(old, next, ...problems)).toBe(next);
});

test.each<[string, string, ...BrandProblem[]]>([
  ["Pesan sekrang", "Pesan sekarang 24 7", typo("sekrang", "sekarang")],
  ["Kopii pagi", "Teh pagi", typo("Kopii", "Kopi")],
  ["Beli 2 gratis 1 cuma Rp25.000", "Beli 1 gratis 5 cuma Rp30.000", price],
  ["Dari Rp30.000 jadi Rp25.000", "Dari jadi Rp30.000", price],
  ["Cuma Rp25.000", "Cuma Rp20.000", price],
  ["Kopi susu enak untuk semua pelanggan", "Gratis ongkir selamanya", tooLong],
  ["Kopi susu", "Kopi susu paling enak", tooLong],
  ["Kopi susu", "Kopi enak"],
])("%s may not become %s", (old, next, ...problems) => {
  expect(() => fix(old, next, ...problems)).toThrow();
});
