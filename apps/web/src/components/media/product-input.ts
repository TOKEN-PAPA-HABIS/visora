import { ORPCError } from "@orpc/client";
import { MAX_PRICE_IDR } from "@visora/api/contracts/product";

export type ProductFileError = "FILE_TOO_BIG" | "UNSUPPORTED_FILE";

export type ProductServerError =
  | "FILE_TOO_BIG"
  | "UNSUPPORTED_FILE"
  | "TOO_MANY_PRODUCT_PHOTOS"
  | "BRAND_REQUIRED"
  | "UPLOAD_NOT_FOUND"
  | "PHOTO_IN_USE"
  | "PRODUCT_NOT_FOUND"
  | "unknown";

const knownServerErrors = new Set<ProductServerError>([
  "FILE_TOO_BIG",
  "UNSUPPORTED_FILE",
  "TOO_MANY_PRODUCT_PHOTOS",
  "BRAND_REQUIRED",
  "UPLOAD_NOT_FOUND",
  "PHOTO_IN_USE",
  "PRODUCT_NOT_FOUND",
]);

/** Maps an oRPC or network error to a translation key under `products.errors`. */
export function toProductServerError(error: unknown): ProductServerError {
  if (
    error instanceof ORPCError &&
    error.defined &&
    knownServerErrors.has(error.code as ProductServerError)
  ) {
    return error.code as ProductServerError;
  }
  return "unknown";
}

export type PriceParseResult =
  | { ok: true; value: number | null }
  | { ok: false; reason: "invalid" | "tooHigh" };

/** Whole rupiah, with or without one kind of thousands separator: "25000", "25.000", "25,000". */
const WHOLE_RUPIAH = /^(\d+|[1-9]\d{0,2}((\.\d{3})+|(,\d{3})+|(\s\d{3})+))$/;

/**
 * Parses an optional price into whole rupiah, or null when it is empty. Anything else that has a
 * separator is refused: dropping the comma of "25.000,00" would store a price 100 times too high.
 */
export function parsePriceIdr(raw: string): PriceParseResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };

  if (!WHOLE_RUPIAH.test(trimmed)) return { ok: false, reason: "invalid" };

  const value = Number(trimmed.replaceAll(/\D/g, ""));
  if (!Number.isSafeInteger(value) || value <= 0) return { ok: false, reason: "invalid" };
  if (value > MAX_PRICE_IDR) return { ok: false, reason: "tooHigh" };

  return { ok: true, value };
}
