/** Shared by local rehearsal and the one authorized M3.7D trial. No provider retries. */
import { concurrentStatusDelta } from "./image-hosted-operation.mjs";
export async function imageTrialSequence(io) {
  const check = (ok, name) => {
    io.record(name, Boolean(ok));
    if (!ok) throw new Error("trial-check-failed");
  };
  const call = (path, options) => io.request(path, options);
  const mint = (fixture) =>
    call(`/trial/permits/${fixture}`, {
      headers: { "x-macrolens-synthetic-consent": "m37-synthetic-consent-v1" },
    });
  const image = (fixture, permit) =>
    call(`/trial/images/${fixture}`, { headers: { "x-macrolens-scan-permit": permit } });
  const snapshot = async () => {
    const r = await call("/trial/status");
    io.snapshot(r.body);
    return r;
  };
  check((await call("/trial/status", { key: null })).status === 401, "missingAuthDenied");
  check((await call("/trial/status", { key: "wrong" })).status === 401, "wrongAuthDenied");
  check((await call("/trial/status", { method: "GET" })).status === 400, "methodDenied");
  check(
    (await call("/trial/status", { body: "synthetic-invalid-body" })).status === 400,
    "bodyDenied",
  );
  check((await call("/trial/permits/clean")).status === 403, "consentRequired");
  const before = await snapshot();
  const settled = await Promise.allSettled(Array.from({ length: 5 }, () => call("/trial/status")));
  const replies = settled.map((r) =>
    r.status === "fulfilled" ? r.value : { status: 0, body: {} },
  );
  const after = await snapshot();
  io.counters({
    before: before.body.used,
    snapshots: replies.map((r) => r.body.used ?? null),
    after: after.body.used,
    minimumExpectedDelta: 6,
    extraCharges: Number(after.body.used) - Number(before.body.used) - 6,
    partialFailures: settled.filter((r) => r.status === "rejected").length,
  });
  check(
    before.status === 200 &&
      after.status === 200 &&
      concurrentStatusDelta(before.body.used, replies, after.body.used),
    "concurrentRequestsAccountedWithRepeatedSnapshots",
  );
  for (const id of [
    "truncated",
    "oversized",
    "bad-crc",
    "overpixels",
    "overdimension",
    "too-many-chunks",
    "animated",
  ])
    check((await image(id, "")).body.code === "input", `input-${id}`);
  const p = await mint("clean");
  check(p.status === 200, "signedFixturePermit");
  check((await image("metadata", p.body.permit)).status === 403, "fixtureMismatchDenied");
  check((await image("clean", p.body.permit + "A")).status === 403, "tamperedPermitDenied");
  if (io.now() > io.end() - 15000) return { completed: false, reason: "window-safety-reserve" };
  const attempts = await Promise.allSettled(
    Array.from({ length: 5 }, () => image("clean", p.body.permit)),
  );
  const responses = attempts.map((r) =>
    r.status === "fulfilled"
      ? {
          status: r.value.status,
          code: r.value.body.code ?? null,
          operationId: r.value.body.operationId ?? null,
        }
      : { status: 0, code: "transport-unknown" },
  );
  const current = await snapshot();
  check(
    attempts.filter((r) => r.status === "fulfilled" && r.value.status === 200).length <= 1,
    "duplicatesHaveAtMostOneSuccess",
  );
  check(
    current.status === 200 && current.body.dispatches === 1,
    "singleDurableDispatchForDuplicates",
  );
  if (
    attempts.some((r) => r.status === "rejected") ||
    !attempts.some((r) => r.status === "fulfilled" && r.value.status === 200)
  )
    return { completed: false, reason: "managed-outcome-failed-or-unknown", responses };
  check((await image("clean", p.body.permit)).status === 403, "permitReplayDenied");
  for (const id of ["metadata", "wide"]) {
    if (io.now() > io.end() - 15000) return { completed: false, reason: "window-safety-reserve" };
    const p = await mint(id);
    check(p.status === 200, `permit-${id}`);
    const r = await image(id, p.body.permit);
    if (r.status !== 200) {
      await snapshot();
      return { completed: false, reason: `managed-failure-${id}`, code: r.body.code ?? null };
    }
    check(
      r.body.width === (id === "wide" ? 512 : 2) &&
        r.body.height === (id === "wide" ? 256 : 2) &&
        r.body.outputBytes <= 1048576 &&
        r.noStore,
      `bounded-dimensions-${id}`,
    );
  }
  const expired = await mint("clean");
  check(expired.status === 200, "expiryPermit");
  if (expired.body.expiresAt >= io.end() - 15000)
    return { completed: false, reason: "insufficient-window-for-expiry" };
  await io.waitUntil(expired.body.expiresAt + 100);
  check((await image("clean", expired.body.permit)).status === 403, "permitExpiryDenied");
  const bad = await mint("bad-deflate");
  check(bad.status === 200, "malformedDecodePermit");
  const r = await image("bad-deflate", bad.body.permit);
  await snapshot();
  return {
    completed: false,
    reason: "malformed-decode-terminal",
    status: r.status,
    code: r.body.code ?? null,
    limitations: [
      "RGB-only catalogue: transparency positive case unavailable",
      "metadata-only HTTP output: independent hosted pixel decode unavailable",
      "no public storage fault injection",
    ],
  };
}
