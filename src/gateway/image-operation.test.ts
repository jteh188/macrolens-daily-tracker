// @vitest-environment node
import { expect, it, vi } from "vitest";
import {
  imageTrialLifecycle,
  concurrentStatusDelta,
} from "../../gateway/tools/image-hosted-operation.mjs";
function fake() {
  return {
    provisionClosed: vi.fn(async () => {}),
    putSecrets: vi.fn(async () => {}),
    activate: vi.fn(async () => {}),
    retire: vi.fn(async () => {}),
    deleteSecrets: vi.fn(async () => {}),
    verifyClosed: vi.fn(async () => true),
  };
}
it("always retires and deletes secrets after a failed managed trial without retry", async () => {
  const io = fake(),
    trial = vi.fn(async () => {
      throw new Error("private");
    });
  const r = await imageTrialLifecycle(io, trial);
  expect(r.failure).toBe(true);
  expect(r.cleanup).toEqual({ retired: true, secretsDeleted: true, verified: true });
  expect(trial).toHaveBeenCalledTimes(1);
});
it("cleans an uncertain secret upload acknowledgement before activating", async () => {
  const io = fake(),
    trial = vi.fn(async () => {});
  io.putSecrets.mockRejectedValue(new Error("private"));
  const r = await imageTrialLifecycle(io, trial);
  expect(r.failure).toBe(true);
  expect(io.activate).not.toHaveBeenCalled();
  expect(trial).not.toHaveBeenCalled();
  expect(io.deleteSecrets).toHaveBeenCalledTimes(1);
  expect(r.cleanup["verified"]).toBe(true);
});
it("does not let failed retirement skip secret removal or independent verification", async () => {
  const io = fake();
  io.retire.mockRejectedValue(new Error("private"));
  const r = await imageTrialLifecycle(io, async () => ({ synthetic: true }));
  expect(r.cleanup["retired"]).toBe(false);
  expect(io.deleteSecrets).toHaveBeenCalledTimes(1);
  expect(io.verifyClosed).toHaveBeenCalledTimes(1);
});

it("accepts repeated concurrent status snapshots when every request is charged", () => {
  const replies = Array.from({ length: 5 }, () => ({ status: 200, body: { used: 13 } }));
  expect(concurrentStatusDelta(8, replies, 14)).toBe(true);
});
it("rejects missing charges and partial failure without requiring unique snapshot values", () => {
  const replies = Array.from({ length: 5 }, () => ({ status: 200, body: { used: 13 } }));
  expect(concurrentStatusDelta(8, replies, 13)).toBe(false);
  expect(concurrentStatusDelta(8, replies, 15)).toBe(true);
  expect(concurrentStatusDelta(8, [{ status: 429, body: { used: 13 } }], 10)).toBe(false);
});
