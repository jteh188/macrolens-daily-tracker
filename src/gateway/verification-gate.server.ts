/** Synthetic verifier only; never imported by the ordinary gateway. All attempts consume a
 * slot before authentication/routing. Refused attempts after100 cannot execute scenarios. */
export interface VerificationGate {
  version: 1;
  start: number;
  end: number;
  fingerprint: string;
  lastNow: number;
  used: number;
  closed: boolean;
}
export interface VerificationWindow {
  start: number;
  end: number;
  fingerprint: string;
}
const epoch = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 8_000_000_000_000;
export function validVerificationWindow(w: VerificationWindow): boolean {
  return (
    epoch(w.start) &&
    epoch(w.end) &&
    w.end > w.start &&
    w.end - w.start <= 900_000 &&
    /^[a-f0-9]{64}$/.test(w.fingerprint)
  );
}
export function consumeVerificationSlot(s: VerificationGate, w: VerificationWindow, now: number) {
  if (
    !validVerificationWindow(w) ||
    !s ||
    Object.keys(s).sort().join(",") !== "closed,end,fingerprint,lastNow,start,used,version" ||
    s.version !== 1 ||
    s.start !== w.start ||
    s.end !== w.end ||
    s.fingerprint !== w.fingerprint ||
    !epoch(s.lastNow) ||
    s.lastNow < s.start ||
    !Number.isSafeInteger(s.used) ||
    s.used < 0 ||
    s.used > 100 ||
    typeof s.closed !== "boolean" ||
    !epoch(now) ||
    now < s.lastNow ||
    now < w.start
  )
    return { ok: false as const, code: "unavailable" as const };
  if (s.closed) return { ok: false as const, code: "closed" as const };
  if (now >= s.end) {
    s.lastNow = now;
    s.closed = true;
    return { ok: false as const, code: "expired" as const };
  }
  if (s.used >= 100) return { ok: false as const, code: "limit" as const };
  s.lastNow = now;
  s.used++;
  return { ok: true as const, used: s.used };
}
