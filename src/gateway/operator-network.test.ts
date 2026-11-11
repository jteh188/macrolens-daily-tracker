// @vitest-environment node
import { expect, it } from "vitest";
import { operatorLoopbackProbe } from "../../gateway/tools/operator-loopback-probe.mjs";
import { operatorRequestOptions } from "../../gateway/tools/operator-request.mjs";
it("reproduces cold duplicate framing and verifies corrected fetch over real loopback HTTP", async () => {
  const result = await operatorLoopbackProbe();
  expect(result.results[0]).toMatchObject({ mode: "plain", status: 200, ok: true });
  expect(result.results[1]).toMatchObject({
    mode: "exact-bad",
    status: null,
    causeCode: "UND_ERR_INVALID_ARG",
    dispatcherHeaderCount: 1,
    invalidMergedZero: true,
  });
  expect(result.results[2]).toMatchObject({ mode: "exact-fixed", status: 200, ok: true });
  expect(result.received).toHaveLength(2);
  expect(
    result.received.every((r) => r.authorized && r.contentLengthCount === 1 && r.contentLengthZero),
  ).toBe(true);
  expect(JSON.stringify(result)).not.toContain("loopback-only-canary");
}, 30000);
it("keeps fixed timeouts, redirect rejection and credentials while delegating framing to fetch", () => {
  const options = operatorRequestOptions({
    key: "local-canary",
    headers: {
      "Content-Length": "0",
      "Transfer-Encoding": "chunked",
      "x-macrolens-scan-permit": "local-permit",
    },
  });
  const headers = new Headers(options.headers);
  expect(headers.has("content-length")).toBe(false);
  expect(headers.has("transfer-encoding")).toBe(false);
  expect(headers.get("authorization")).toBe("Bearer local-canary");
  expect(headers.get("x-macrolens-scan-permit")).toBe("local-permit");
  expect(options.redirect).toBe("error");
  expect(options.signal).toBeInstanceOf(AbortSignal);
  expect(new Headers(operatorRequestOptions({ key: null }).headers).has("authorization")).toBe(
    false,
  );
});
