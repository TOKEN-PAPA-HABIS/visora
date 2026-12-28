/**
 * Moves focus to the first field with an error, for keyboard and screen reader users. The fields
 * have their name as `id`.
 */
export function focusFirstError(fieldMeta: Record<string, { errors: unknown[] } | undefined>) {
  const name = Object.keys(fieldMeta).find((key) => fieldMeta[key]?.errors.length);
  if (name) document.getElementById(name)?.focus();
}
