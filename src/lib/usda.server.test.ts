import { describe, expect, it, vi } from "vitest";
import { createUsdaGateway, USDA_BASE } from "./usda.server";
import foundation from "@/test/fixtures/usda/detail-328637.json";
import brandedSearch from "@/test/fixtures/usda/search-branded.json";

const KEY = "test-key-not-real-0000";
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
const q = { query: "cheddar", page: 1, dataType: "all" as const };

function setup(impl: (url: string, init: RequestInit) => Promise<Response>, extra = {}) {
  const fetch = vi.fn(impl);
  let t = 1000;
  const gw = createUsdaGateway({
    fetch: fetch as unknown as typeof globalThis.fetch,
    now: () => t,
    ...extra,
  });
  return { gw, fetch, advance: (ms: number) => (t += ms) };
}

describe("USDA gateway", () => {
  it("missing key returns an actionable state without any request", async () => {
    const { gw, fetch } = setup(async () => json({}));
    const missing = { ok: false, kind: "missing-key", code: "KEY" };
    expect(await gw.search(undefined, q)).toEqual(missing);
    expect(await gw.details("", 1)).toEqual(missing);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("calls only the fixed endpoints, key in header not URL, body has only search terms", async () => {
    const { gw, fetch } = setup(async (url) =>
      url.includes("/foods/search") ? json(brandedSearch) : json(foundation),
    );
    const r = await gw.search(KEY, q);
    expect(r.ok && r.items).toHaveLength(2);
    await gw.details(KEY, 328637);
    const [[u1, i1], [u2, i2]] = fetch.mock.calls as [[string, RequestInit], [string, RequestInit]];
    expect(u1).toBe(`${USDA_BASE}/foods/search`);
    expect(u2).toBe(`${USDA_BASE}/food/328637`);
    for (const [u, i] of [
      [u1, i1],
      [u2, i2],
    ] as const) {
      expect(u).not.toContain(KEY);
      expect((i.headers as Record<string, string>)["X-Api-Key"]).toBe(KEY);
      expect(i.redirect).toBe("manual");
    }
    expect(JSON.parse(i1.body as string)).toEqual({
      query: "cheddar",
      pageSize: 20,
      pageNumber: 1,
      dataType: ["Foundation", "SR Legacy", "Survey (FNDDS)", "Branded"],
    });
  });

  it("429 → rate-limited, no retry, and a cooldown that skips upstream", async () => {
    const { gw, fetch, advance } = setup(async () => json({}, 429, { "retry-after": "30" }));
    expect(await gw.search(KEY, q)).toEqual({
      ok: false,
      kind: "rate-limited",
      code: "RL",
      status: 429,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await gw.search(KEY, q)).toEqual({ ok: false, kind: "rate-limited", code: "CDN" });
    expect(fetch).toHaveBeenCalledTimes(1);
    advance(31_000);
    await gw.search(KEY, q);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("throttles bursts per instance", async () => {
    const { gw, fetch, advance } = setup(async () => json(brandedSearch), {
      maxRequests: 2,
      windowMs: 10_000,
    });
    await gw.search(KEY, q);
    await gw.search(KEY, q);
    expect(await gw.search(KEY, q)).toEqual({ ok: false, kind: "rate-limited", code: "THR" });
    expect(fetch).toHaveBeenCalledTimes(2);
    advance(10_001);
    expect((await gw.search(KEY, q)).ok).toBe(true);
  });

  it("maps timeout, 403, 404, 5xx, network error, bad JSON and oversized bodies", async () => {
    const hang = setup(
      (_u, init) =>
        new Promise((_, rej) =>
          init.signal?.addEventListener("abort", () => rej(new DOMException("x", "AbortError"))),
        ),
      { timeoutMs: 10 },
    );
    expect(await hang.gw.search(KEY, q)).toEqual({ ok: false, kind: "timeout", code: "TMO" });
    type Case = [() => Promise<Response>, string, string, number?];
    const cases: Case[] = [
      [async () => json({ error: { code: "API_KEY_INVALID" } }, 403), "key-rejected", "AUTH", 403],
      [async () => json({}, 404), "not-found", "NF", 404],
      [async () => json({}, 503), "unavailable", "UPS", 503],
      [
        async () => new Response(null, { status: 302, headers: { location: "https://x" } }),
        "unavailable",
        "RDR",
        302,
      ],
      [async () => Promise.reject(new TypeError("fetch failed " + KEY)), "unavailable", "NET"],
      [async () => new Response("<html>oops</html>"), "bad-response", "JSN", 200],
      [
        async () => new Response("x".repeat(10), { headers: { "content-length": "99999999" } }),
        "bad-response",
        "LEN",
        200,
      ],
      [async () => new Response("[" + "1,".repeat(600_000) + "1]"), "bad-response", "BIG", 200],
      [
        async () =>
          new Response(
            new ReadableStream({
              pull: (c) => c.error(new Error("stream broke " + KEY)),
            }),
          ),
        "unavailable",
        "BDY",
        200,
      ],
      [async () => json({ nope: true }), "bad-response", "SHP"],
    ];
    for (const [impl, kind, code, status] of cases) {
      const { gw } = setup(impl);
      const r = await gw.search(KEY, q);
      expect(r).toEqual(
        status === undefined ? { ok: false, kind, code } : { ok: false, kind, code, status },
      );
      expect(JSON.stringify(r)).not.toContain(KEY);
      expect(JSON.stringify(r)).not.toContain("broke");
    }
  });

  it("detail failures carry the same fixed codes as search (GET path)", async () => {
    const cases: Array<[() => Promise<Response>, Record<string, unknown>]> = [
      [async () => json({}, 502), { kind: "unavailable", code: "UPS", status: 502 }],
      [async () => json({ ...foundation, fdcId: 1 }), { kind: "bad-response", code: "IDM" }],
      [
        async () => json({ ...foundation, dataType: "Experimental" }),
        { kind: "not-found", code: "TYP" },
      ],
      [
        async () => json({ ...foundation, description: "  " }),
        { kind: "bad-response", code: "DSC" },
      ],
      [async () => Promise.reject(new Error("boom")), { kind: "unavailable", code: "NET" }],
    ];
    for (const [impl, expected] of cases) {
      const { gw, fetch } = setup(impl);
      expect(await gw.details(KEY, 328637)).toEqual({ ok: false, ...expected });
      expect((fetch.mock.calls[0]![1] as RequestInit).method).toBe("GET");
    }
  });

  it("successful client responses never contain the key or upstream URL", async () => {
    const { gw } = setup(async (u) =>
      u.includes("search") ? json(brandedSearch) : json(foundation),
    );
    const out = JSON.stringify([await gw.search(KEY, q), await gw.details(KEY, 328637)]);
    expect(out).not.toContain(KEY);
    expect(out).not.toContain("api.nal.usda.gov");
  });
});
