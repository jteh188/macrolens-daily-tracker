import { afterEach, describe, expect, it } from "vitest";
import { addDestination, isValidDateKey, localDateKey, msUntilNextLocalMidnight } from "./dates";

const originalTZ = process.env["TZ"];
afterEach(() => {
  process.env["TZ"] = originalTZ;
});

describe("local dates", () => {
  it("uses the local calendar date, not UTC, across the UTC boundary", () => {
    process.env["TZ"] = "Pacific/Auckland";
    const d = new Date("2026-10-26T12:30:00Z"); // 01:30 on the 27th in Auckland
    expect(d.toISOString().slice(0, 10)).toBe("2026-10-26");
    expect(localDateKey(d)).toBe("2026-10-27");
    process.env["TZ"] = "America/Los_Angeles";
    expect(localDateKey(new Date("2026-10-27T03:00:00Z"))).toBe("2026-10-26");
  });
  it("validates real calendar dates only", () => {
    expect(isValidDateKey("2026-10-26")).toBe(true);
    expect(isValidDateKey("2028-02-29")).toBe(true);
    expect(isValidDateKey("2026-02-29")).toBe(false);
    expect(isValidDateKey("2026-13-01")).toBe(false);
    expect(isValidDateKey("26-10-2026")).toBe(false);
    expect(isValidDateKey(20261026)).toBe(false);
  });
  it("computes time to next local midnight", () => {
    expect(msUntilNextLocalMidnight(new Date(2026, 9, 26, 23, 59, 0))).toBe(60_000);
  });
  it("Home always targets today; Diary targets the viewed date", () => {
    expect(addDestination("home", "2026-10-27", "2026-10-20")).toBe("2026-10-27");
    expect(addDestination("diary", "2026-10-27", "2026-10-20")).toBe("2026-10-20");
  });
});
