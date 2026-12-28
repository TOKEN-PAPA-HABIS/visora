const pad = (value: number) => String(value).padStart(2, "0");

/** Converts a Date into a value suitable for `<input type="datetime-local">`. */
export function toDateTimeLocal(date: Date | null): string {
  if (!date) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Parses an `<input type="datetime-local">` value into a Date, or null when empty. */
export function fromDateTimeLocal(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Parses an ISO date string (`YYYY-MM-DD`) at midday UTC so formatting never shifts the calendar day. */
export function parseIsoDate(isoDate: string): Date {
  return new Date(`${isoDate}T12:00:00Z`);
}
