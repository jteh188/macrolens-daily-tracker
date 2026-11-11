/** Prepared sequence only: no deployment/account access, images, credentials or retry code. */
export async function targetedImageSequence(io) {
  const require = (ok, name) => {
    io.record(name, Boolean(ok));
    if (!ok) throw new Error("targeted-check-failed");
  };
  const request = (path, options) => io.request(path, options);
  const mint = (id) =>
    request(`/trial/permits/${id}`, {
      headers: { "x-macrolens-synthetic-consent": "m37-synthetic-consent-v1" },
    });
  const image = (id, permit) =>
    request(`/trial/images/${id}`, { headers: { "x-macrolens-scan-permit": permit } });
  const snapshot = async () => {
    const r = await request("/trial/status");
    require(r.status === 200, "status");
    io.snapshot(r.body);
    return r.body;
  };
  require((await request("/trial/status", { key: null })).status === 401, "missing-auth");
  require((await request("/trial/status", { key: "wrong" })).status === 401, "wrong-auth");
  require((await request("/trial/permits/clean")).status === 403, "consent");
  const expiring = await mint("clean");
  require(expiring.status === 200, "expiry-permit");
  if (typeof expiring.body.expiresAt !== "number" || expiring.body.expiresAt >= io.end() - 15000)
    return { complete: false, reason: "insufficient-window-for-expiry" };
  await io.waitUntil(expiring.body.expiresAt + 100);
  require((await image("clean", expiring.body.permit)).status === 403, "expiry-no-dispatch");
  require((await snapshot()).dispatches === 0, "expiry-reserved-zero");
  const permit = await mint("clean");
  require(permit.status === 200, "clean-permit");
  const duplicates = await Promise.allSettled(
    Array.from({ length: 5 }, () => image("clean", permit.body.permit)),
  );
  await snapshot();
  if (duplicates.some((r) => r.status === "rejected"))
    return { complete: false, reason: "duplicate-transport-unknown" };
  const successes = duplicates.filter((r) => r.status === "fulfilled" && r.value.status === 200);
  if (successes.length !== 1) return { complete: false, reason: "clean-failed-or-unknown" };
  require((await snapshot()).dispatches === 1, "duplicates-one-reservation");
  require((await image("clean", permit.body.permit)).status === 403, "replay");
  for (const id of ["metadata", "transparency", "wide"]) {
    if (io.now() > io.end() - 15000) return { complete: false, reason: "window-safety" };
    const p = await mint(id);
    require(p.status === 200, `permit-${id}`);
    const r = await image(id, p.body.permit);
    if (r.status !== 200) {
      await snapshot();
      return { complete: false, reason: `rejected-${id}`, diagnostic: r.body.diagnostic ?? null };
    }
    require(r.noStore === true &&
      r.body.outputBytes > 0 &&
      r.body.outputBytes <= 1048576, `bounded-${id}`);
  }
  // Intentional malformed decode is last: uncertainty prevents all replacement work.
  if (io.now() > io.end() - 15000) return { complete: false, reason: "window-safety" };
  const p = await mint("bad-deflate");
  require(p.status === 200, "malformed-permit");
  const r = await image("bad-deflate", p.body.permit);
  const final = await snapshot();
  require(r.status === 503 &&
    final.dispatches === 5 &&
    final.uncertain === 1, "terminal-uncertainty");
  return {
    complete: true,
    reason: "four-controls-and-terminal-malformed",
    hostedIndependentDecode: false,
  };
}
