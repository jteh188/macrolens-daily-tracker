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
  type UsdaDetailResult,
  type UsdaErrorKind,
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

type Fetched = { ok: true; json: unknown } | { ok: false; kind: UsdaErrorKind };

async function readCapped(res: Response, max: number): Promise<string | null> {
  const len = Number(res.headers.get("content-length"));
  if (Number.isFinite(len) && len > max) return null;
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    buf.set(c, o);
    o += c.byteLength;
  }
  return new TextDecoder().decode(buf);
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
    if (!apiKey) return { ok: false, kind: "missing-key" };
    const t = now();
    if (t < cooldownUntil) return { ok: false, kind: "rate-limited" };
    recent = recent.filter((x) => t - x < windowMs);
    if (recent.length >= maxRequests) return { ok: false, kind: "rate-limited" };
    recent.push(t);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await doFetch(`${USDA_BASE}${path}`, {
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
      if (res.status === 429) {
        const ra = Number(res.headers.get("retry-after"));
        const secs = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 3600) : 60;
        cooldownUntil = now() + secs * 1000;
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, kind: "rate-limited" };
      }
      if (res.status === 401 || res.status === 403) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, kind: "key-rejected" };
      }
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, kind: "not-found" };
      }
      if (!res.ok || res.status >= 300) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, kind: "unavailable" };
      }
      const text = await readCapped(res, maxBytes);
      if (text === null) return { ok: false, kind: "bad-response" };
      try {
        return { ok: true, json: JSON.parse(text) };
      } catch {
        return { ok: false, kind: "bad-response" };
      }
    } catch {
      return { ok: false, kind: ctrl.signal.aborted ? "timeout" : "unavailable" };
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
      return r.ok ? normalizeSearch(r.json, input.page) : r;
    },
    async details(apiKey: string | undefined, fdcId: number): Promise<UsdaDetailResult> {
      const r = await request(apiKey, `/food/${fdcId}`, { method: "GET" }, DETAIL_MAX_BYTES);
      return r.ok ? normalizeDetail(r.json, fdcId, now()) : r;
    },
  };
}

let shared: ReturnType<typeof createUsdaGateway> | null = null;
/** Lazily created per server instance (never at module evaluation). */
export const usdaGateway = () => (shared ??= createUsdaGateway());
