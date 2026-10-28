/**
 * Narrow server-side USDA FoodData Central gateway. Server-only (blocked from client bundles).
 *
 * - Only two fixed endpoints: POST /foods/search and GET /food/{fdcId}. No arbitrary URLs.
 * - API key is sent in the X-Api-Key header, never in a URL, and never logged or returned.
 * - Timeout, bounded response size, per-instance throttle, and a cooldown after HTTP 429.
 *   No retries: one upstream request per user action.
 * - Nothing here logs queries, ids, URLs or upstream errors.
 */
import {
  normalizeDetail,
  normalizeSearch,
  searchRequestBody,
  usdaFailure,
  type UsdaDetailResult,
  type UsdaFailure,
  type UsdaSearchInput,
  type UsdaSearchResult,
} from "@/domain/usda";

export const USDA_BASE = "https://api.nal.usda.gov/fdc/v1";
export const SEARCH_MAX_BYTES = 1_000_000;
/** Full-format Foundation records can exceed 2 MB (they include sample/lab metadata). */
export const DETAIL_MAX_BYTES = 6_000_000;

export interface GatewayOptions {
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  /** Max upstream requests per window, per server instance. */
  maxRequests?: number;
  windowMs?: number;
}

type Fetched = { ok: true; json: unknown } | UsdaFailure;
type Read = { ok: true; text: string } | { ok: false; code: "LEN" | "BIG" };

async function readCapped(res: Response, max: number): Promise<Read> {
  const len = Number(res.headers.get("content-length"));
  if (Number.isFinite(len) && len > max) {
    await res.body?.cancel().catch(() => undefined);
    return { ok: false, code: "LEN" };
  }
  if (!res.body) return { ok: true, text: "" };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, code: "BIG" };
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    buf.set(c, o);
    o += c.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(buf) };
}

export function createUsdaGateway(opts: GatewayOptions = {}) {
  const doFetch = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const now = opts.now ?? Date.now;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const maxRequests = opts.maxRequests ?? 30;
  const windowMs = opts.windowMs ?? 60_000;
  let recent: number[] = [];
  let cooldownUntil = 0;

  async function request(
    apiKey: string | undefined,
    path: string,
    init: RequestInit,
    maxBytes: number,
  ): Promise<Fetched> {
    if (!apiKey) return usdaFailure("missing-key", "KEY");
    const t = now();
    if (t < cooldownUntil) return usdaFailure("rate-limited", "CDN");
    recent = recent.filter((x) => t - x < windowMs);
    if (recent.length >= maxRequests) return usdaFailure("rate-limited", "THR");
    recent.push(t);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const discard = (res: Response) => res.body?.cancel().catch(() => undefined);
    try {
      let res: Response;
      try {
        res = await doFetch(`${USDA_BASE}${path}`, {
          ...init,
          headers: {
            ...(init.headers as Record<string, string>),
            "X-Api-Key": apiKey,
            Accept: "application/json",
          },
          signal: ctrl.signal,
          // Workers reject redirect:"error"; "manual" + status check never follows redirects.
          redirect: "manual",
        });
      } catch {
        return ctrl.signal.aborted
          ? usdaFailure("timeout", "TMO")
          : usdaFailure("unavailable", "NET");
      }
      const status = res.status;
      if (status === 429) {
        const ra = Number(res.headers.get("retry-after"));
        const secs = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 3600) : 60;
        cooldownUntil = now() + secs * 1000;
        await discard(res);
        return usdaFailure("rate-limited", "RL", status);
      }
      if (status === 401 || status === 403) {
        await discard(res);
        return usdaFailure("key-rejected", "AUTH", status);
      }
      if (status === 404) {
        await discard(res);
        return usdaFailure("not-found", "NF", status);
      }
      if (status >= 300 && status < 400) {
        await discard(res);
        return usdaFailure("unavailable", "RDR", status);
      }
      // Opaque-redirect responses report status 0 in some runtimes.
      if (!res.ok || status >= 300) {
        await discard(res);
        return usdaFailure("unavailable", status === 0 ? "RDR" : "UPS", status);
      }
      let read: Read;
      try {
        read = await readCapped(res, maxBytes);
      } catch {
        return ctrl.signal.aborted
          ? usdaFailure("timeout", "TMO", status)
          : usdaFailure("unavailable", "BDY", status);
      }
      if (!read.ok) return usdaFailure("bad-response", read.code, status);
      try {
        return { ok: true, json: JSON.parse(read.text) };
      } catch {
        return usdaFailure("bad-response", "JSN", status);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async search(apiKey: string | undefined, input: UsdaSearchInput): Promise<UsdaSearchResult> {
      const r = await request(
        apiKey,
        "/foods/search",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(searchRequestBody(input)),
        },
        SEARCH_MAX_BYTES,
      );
      if (!r.ok) return r;
      try {
        return normalizeSearch(r.json, input.page);
      } catch {
        return usdaFailure("bad-response", "SHP");
      }
    },
    async details(apiKey: string | undefined, fdcId: number): Promise<UsdaDetailResult> {
      const r = await request(apiKey, `/food/${fdcId}`, { method: "GET" }, DETAIL_MAX_BYTES);
      if (!r.ok) return r;
      try {
        return normalizeDetail(r.json, fdcId, now());
      } catch {
        return usdaFailure("bad-response", "SHP");
      }
    },
  };
}

let shared: ReturnType<typeof createUsdaGateway> | null = null;
/** Lazily created per server instance (never at module evaluation). */
export const usdaGateway = () => (shared ??= createUsdaGateway());
