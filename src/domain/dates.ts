/** Injectable local clock. Production uses the browser's real time; tests pass fixed dates. */
export type Clock = () => Date;

export const systemClock: Clock = () => new Date();

const pad = (n: number) => String(n).padStart(2, "0");

/** Local calendar date as YYYY-MM-DD (never derived from UTC via toISOString). */
export function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** True for a real calendar date in YYYY-MM-DD form (rejects 2026-02-30 etc.). */
export function isValidDateKey(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y = NaN, m = NaN, d = NaN] = s.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** Milliseconds until the next local midnight (at least 1). */
export function msUntilNextLocalMidnight(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
  return Math.max(1, next.getTime() - now.getTime());
}

/** Where a new entry goes: Home always logs to today; Diary logs to the date being viewed. */
export function addDestination(
  source: "home" | "diary",
  today: string,
  selectedDate: string,
): string {
  return source === "home" ? today : selectedDate;
}
