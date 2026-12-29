/** Jakarta, like every time this app shows (`i18n/request.ts`). It has no daylight saving time. */
const OFFSET = "+07:00";
const OFFSET_MS = 7 * 60 * 60 * 1000;

/** A moment as the value of an `<input type="datetime-local">`, in Jakarta time on every device. */
export function toDateTimeLocal(date: Date | null): string {
  return date ? new Date(date.getTime() + OFFSET_MS).toISOString().slice(0, 16) : "";
}

/** The moment an `<input type="datetime-local">` means, or null when it is empty or not a date. */
export function fromDateTimeLocal(value: string): Date | null {
  const parsed = new Date(`${value}${OFFSET}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Parses an ISO date string (`YYYY-MM-DD`) at midday UTC so formatting never shifts the calendar day. */
export function parseIsoDate(isoDate: string): Date {
  return new Date(`${isoDate}T12:00:00Z`);
}
