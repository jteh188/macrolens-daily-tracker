// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  createImageHostedRuntime,
  type ImageHostedRuntime,
} from "../../gateway/tools/image-hosted-runtime.mjs";
import { IMAGE_FIXTURE_DIGESTS } from "./image-fixtures.server";
const runtimes = new Set<ImageHostedRuntime>(),
  dirs: string[] = [];
afterEach(async () => {
  await Promise.all([...runtimes].map((r) => r.dispose()));
  runtimes.clear();
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
async function setup(
  overrides: Record<string, string> = {},
  entry: "test" | "production" | "retired" = "test",
) {
  const dir = await mkdtemp(join(tmpdir(), "macrolens-m37b-test-"));
  dirs.push(dir);
  const start = Date.now(),
    key = randomBytes(32).toString("hex"),
    signing = randomBytes(32).toString("hex");
  const bindings = {
    IMAGE_TRIAL_MODE: "synthetic",
    IMAGE_TRIAL_START: String(start),
    IMAGE_TRIAL_END: String(start + 900000),
    IMAGE_TRIAL_AUTH_KEY: key,
    IMAGE_TRIAL_SIGNING_KEY: signing,
    ...overrides,
  };
  const runtime = await createImageHostedRuntime(dir, bindings, entry);
  runtimes.add(runtime);
  const request = (path: string, options: Parameters<ImageHostedRuntime["request"]>[2] = {}) =>
    runtime.request(path, key, options);
  const mint = async (fixture = "clean") => {
    const r = await request(`/trial/permits/${fixture}`, {
      headers: { "x-macrolens-synthetic-consent": "m37-synthetic-consent-v1" },
    });
    expect(r.status).toBe(200);
    return { token: String(r.body["permit"]), id: String(r.body["operationId"]) };
  };
  const image = (fixture: string, token: string) =>
    request(`/trial/images/${fixture}`, { headers: { "x-macrolens-scan-permit": token } });
  return { runtime, dir, start, key, signing, bindings, request, mint, image };
}
describe("prepared hosted image HTTP adapter on native local workerd; image doubles only", () => {
  it("charges invalid auth, methods, bodies, routes and queries before100total slots", async () => {
    const t = await setup();
    expect((await t.runtime.request("/trial/status")).status).toBe(401);
    expect((await t.runtime.request("/trial/status", "wrong")).status).toBe(401);
    expect((await t.request("/trial/status", { method: "GET" })).status).toBe(400);
    expect((await t.request("/trial/status", { body: "PRIVATE_PAYLOAD" })).status).toBe(400);
    expect((await t.request("/trial/status?width=1")).status).toBe(400);
    expect((await t.request("/scan")).status).toBe(400);
    const replies = await Promise.all(
      Array.from({ length: 100 }, () => t.request("/trial/status")),
    );
    expect(replies.filter((r) => r.status === 200)).toHaveLength(94);
    expect(replies.filter((r) => r.status === 429)).toHaveLength(6);
    const inspected = await t.runtime.inspect();
    expect(inspected.state.guard.used).toBe(100);
    expect(inspected.calls).toBe(0);
    expect(t.runtime.outbound).toBe(0);
    expect(t.runtime.logs.join("\n")).not.toContain("PRIVATE_PAYLOAD");
  });
  it("requires authenticated explicit synthetic consent and fixture-bound, single-use permits", async () => {
    const t = await setup();
    expect((await t.request("/trial/permits/clean")).status).toBe(403);
    expect(
      (
        await t.runtime.request("/trial/permits/clean", undefined, {
          headers: { "x-macrolens-synthetic-consent": "m37-synthetic-consent-v1" },
        })
      ).status,
    ).toBe(401);
    const p = await t.mint();
    expect((await t.image("metadata", p.token)).status).toBe(403);
    expect((await t.image("clean", p.token + "A")).status).toBe(403);
    const replies = await Promise.all(Array.from({ length: 5 }, () => t.image("clean", p.token)));
    expect(replies.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await t.image("clean", p.token)).status).toBe(403);
    const state = await t.runtime.inspect();
    expect(state.calls).toBe(1);
    expect(state.state.dispatches).toHaveLength(1);
    const stored = JSON.parse(state.stored[0]!.value);
    expect(stored).toMatchObject({
      operationId: p.id,
      fixture: "clean",
      outcome: "validated",
      width: 2,
      height: 2,
    });
    expect(stored.outputDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(state)).not.toContain(t.key);
    expect(JSON.stringify(state)).not.toContain(t.signing);
    expect(t.runtime.logs.join("\n")).not.toContain(t.key);
    expect(t.runtime.logs.join("\n")).not.toContain(p.token);
  });
  it("admits only five managed dispatches, even with new permits and concurrent duplicates", async () => {
    const t = await setup();
    for (let n = 0; n < 5; n++) {
      const p = await t.mint();
      expect((await t.image("clean", p.token)).status).toBe(200);
    }
    const p = await t.mint();
    const replies = await Promise.all(Array.from({ length: 5 }, () => t.image("clean", p.token)));
    expect(replies.every((r) => r.status === 403)).toBe(true);
    const s = await t.runtime.inspect();
    expect(s.calls).toBe(5);
    expect(s.state.dispatches).toHaveLength(5);
    expect(s.stored).toHaveLength(5);
  });
  it("accepts the twelve locally prepared fixture names, rejects malformed inputs before managed calls", async () => {
    const t = await setup();
    for (const id of ["clean", "metadata", "transparency", "wide"]) {
      const p = await t.mint(id);
      const r = await t.image(id, p.token);
      expect(r.status, id).toBe(200);
      expect(r.body["width"]).toBe(id === "wide" ? 512 : id === "transparency" ? 48 : 2);
      expect(r.body["height"]).toBe(id === "wide" ? 256 : id === "transparency" ? 16 : 2);
    }
    for (const id of Object.keys(IMAGE_FIXTURE_DIGESTS).filter(
      (id) => !["clean", "metadata", "wide", "bad-deflate", "transparency"].includes(id),
    )) {
      const p = await t.mint(id);
      expect((await t.image(id, p.token)).body["code"], id).toBe("input");
    }
    expect((await t.runtime.inspect()).calls).toBe(4);
    const p = await t.mint("bad-deflate");
    expect((await t.image("bad-deflate", p.token)).body["code"]).toBe("unavailable");
    expect((await t.runtime.inspect()).calls).toBe(5);
    expect((await t.request("/trial/permits/__proto__")).status).toBe(400);
    expect((await t.request("/trial/images/https://example.com/image")).status).toBe(400);
    expect(t.runtime.outbound).toBe(0);
  });
  it.each(["metadata", "oversized", "wrong-format", "throw"])(
    "keeps %s failures uncertain and blocks replacements",
    async (mode) => {
      const t = await setup();
      const p = await t.mint();
      await t.runtime.control({ mode });
      const result = await t.image("clean", p.token);
      expect(result.status).toBe(503);
      expect(JSON.stringify(result)).not.toContain("PRIVATE");
      await t.runtime.control({ mode: "success" });
      const next = await t.mint();
      expect((await t.image("clean", next.token)).status).toBe(403);
      const s = await t.runtime.inspect();
      expect(s.calls).toBe(1);
      expect(s.state.dispatches[0]?.status).toBe("uncertain");
      expect(JSON.parse(s.stored[0]!.value).outputBytes).toBe(0);
      const expected = {
        metadata: "jpeg-metadata",
        oversized: "declared-length-cap",
        "wrong-format": "response-mime",
        throw: "service-exception",
      }[mode];
      expect(result.body["diagnostic"]).toBe(expected);
      expect(JSON.parse(s.stored[0]!.value).diagnostic).toBe(expected);
      expect(JSON.stringify((await t.request("/trial/status")).body)).toContain(expected);
      expect(t.runtime.logs.join("\n")).not.toContain("PRIVATE");
    },
  );
  it("times out slow processing, keeps its hold after late completion and enforces one in flight", async () => {
    const t = await setup();
    const p = await t.mint(),
      next = await t.mint();
    await t.runtime.control({ mode: "slow" });
    const first = t.image("clean", p.token);
    for (let n = 0; n < 30 && (await t.runtime.inspect()).calls === 0; n++)
      await t.runtime.inspect();
    expect((await t.image("clean", next.token)).status).toBe(403);
    expect((await first).body["code"]).toBe("timeout");
    await new Promise((resolve) => setTimeout(resolve, 400));
    const s = await t.runtime.inspect();
    expect(s.calls).toBe(1);
    expect(s.state.dispatches[0]?.status).toBe("uncertain");
    expect(JSON.parse(s.stored[0]!.value).outcome).toBe("timeout");
  }, 10000);
  it("persists counts, replay records and closure across runtime replacement, then independently retires all routes", async () => {
    const t = await setup();
    const p = await t.mint();
    expect((await t.image("clean", p.token)).status).toBe(200);
    const before = await t.runtime.inspect();
    await t.runtime.dispose();
    runtimes.delete(t.runtime);
    const next = await createImageHostedRuntime(t.dir, t.bindings);
    runtimes.add(next);
    const after = await next.inspect();
    expect(after.state).toEqual(before.state);
    expect(after.stored).toEqual(before.stored);
    expect(
      (
        await next.request("/trial/images/clean", t.key, {
          headers: { "x-macrolens-scan-permit": p.token },
        })
      ).status,
    ).toBe(403);
    expect((await next.request("/trial/close", t.key)).status).toBe(200);
    expect((await next.request("/trial/status", t.key)).status).toBe(403);
    await next.dispose();
    runtimes.delete(next);
    const retired = await createImageHostedRuntime(t.dir, {}, "retired");
    runtimes.add(retired);
    expect(retired.bundle).not.toMatch(
      /IMAGE_TRIAL_AUTH_KEY|IMAGE_TRIAL_SIGNING_KEY|IMAGES|image_trial_results|execute|__local|IMAGE_TRIAL_DOUBLE_JPEGS/,
    );
    for (const path of [
      "/trial/status",
      "/trial/close",
      "/trial/permits/clean",
      "/trial/images/clean",
      "/__local/inspect",
    ])
      for (const key of [undefined, t.key, "wrong"]) {
        const r = await retired.request(path, key);
        expect(r.status).toBe(410);
        expect(r.body).toEqual({ ok: false, code: "closed" });
        expect(r.headers["cache-control"]).toBe("no-store");
      }
    expect(retired.outbound).toBe(0);
  });
  it("rejects expired permits, rollback clocks and renewal of pinned keys/windows", async () => {
    const t = await setup();
    await t.runtime.control({ now: t.start });
    const p = await t.mint();
    await t.runtime.control({ now: t.start + 60000 });
    expect((await t.image("clean", p.token)).status).toBe(403);
    await t.runtime.control({ now: t.start + 59999 });
    expect((await t.request("/trial/status")).status).toBe(503);
    await t.runtime.control({ now: t.start + 900000 });
    expect((await t.request("/trial/status")).status).toBe(403);
    await t.runtime.dispose();
    runtimes.delete(t.runtime);
    const changed = await createImageHostedRuntime(t.dir, {
      ...t.bindings,
      IMAGE_TRIAL_AUTH_KEY: randomBytes(32).toString("hex"),
    });
    runtimes.add(changed);
    expect((await changed.request("/trial/status", t.key)).status).toBe(503);
  });
  it("fails closed on a real transaction rollback, corrupt state and lost durable dispatch acknowledgement", async () => {
    const t = await setup();
    await t.request("/trial/status");
    const before = await t.runtime.inspect();
    expect(await t.runtime.control({ rollback: true })).toEqual({ ok: true, rolledBack: true });
    expect((await t.runtime.inspect()).state).toEqual(before.state);
    const p = await t.mint();
    await t.runtime.control({ fault: "dispatch" });
    expect((await t.image("clean", p.token)).status).toBe(503);
    const s = await t.runtime.inspect();
    expect(s.calls).toBe(0);
    expect(s.state.dispatches[0]?.status).toBe("uncertain");
    await t.runtime.control({ corrupt: true });
    const r = await t.request("/trial/status");
    expect(r.status).toBe(503);
    expect(r.body).toEqual({ ok: false, code: "unavailable" });
  });
  it("rechecks permit expiry after the durable barrier before image transmission", async () => {
    const t = await setup();
    await t.runtime.control({ now: t.start });
    const p = await t.mint();
    await t.runtime.control({ fault: "expire-before-input" });
    expect((await t.image("clean", p.token)).status).toBe(503);
    const s = await t.runtime.inspect();
    expect(s.calls).toBe(0);
    expect(s.state.dispatches[0]?.status).toBe("uncertain");
  });
  it("refuses dispatch before image processing when outcome storage is missing", async () => {
    const t = await setup();
    const p = await t.mint();
    await t.runtime.control({ dropResults: true });
    expect((await t.image("clean", p.token)).status).toBe(503);
    expect(await t.runtime.control({})).toEqual({ ok: true, calls: 0 });
  });
  it("sanitizes corrupt stored result records and rejects missing image adapters", async () => {
    const t = await setup();
    const p = await t.mint();
    expect((await t.image("clean", p.token)).status).toBe(200);
    await t.runtime.control({ corruptResult: true });
    const r = await t.request("/trial/status");
    expect(r.status).toBe(503);
    expect(JSON.stringify(r)).not.toContain("M37B_PRIVATE_STORED_PAYLOAD");
    await t.runtime.control({ mode: "missing" });
    expect((await t.request("/trial/status")).status).toBe(503);
  });
  it("denies signing/auth key reuse and window renewal across restart", async () => {
    const key = randomBytes(32).toString("hex");
    const invalid = await setup({ IMAGE_TRIAL_AUTH_KEY: key, IMAGE_TRIAL_SIGNING_KEY: key });
    expect((await invalid.request("/trial/status")).status).toBe(503);
    const t = await setup();
    await t.request("/trial/status");
    await t.runtime.dispose();
    runtimes.delete(t.runtime);
    const changed = await createImageHostedRuntime(t.dir, {
      ...t.bindings,
      IMAGE_TRIAL_END: String(Number(t.bindings.IMAGE_TRIAL_END) - 1),
    });
    runtimes.add(changed);
    expect((await changed.request("/trial/status", t.key)).status).toBe(503);
  });
  it.each([
    { IMAGE_TRIAL_MODE: "disabled" },
    { IMAGE_TRIAL_AUTH_KEY: "" },
    { IMAGE_TRIAL_SIGNING_KEY: "" },
    { IMAGE_TRIAL_START: "1", IMAGE_TRIAL_END: "900002" },
    { AI: "forbidden" },
  ])("denies configuration %j", async (overrides) => {
    const t = await setup(overrides);
    expect((await t.request("/trial/status")).status).toBe(503);
  });
  it("denies missing real Images bindings in the actual production entry", async () => {
    const t = await setup({}, "production");
    expect((await t.request("/trial/status")).status).toBe(503);
    expect(t.runtime.outbound).toBe(0);
  });
});
