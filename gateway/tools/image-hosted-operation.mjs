/** Authorized synthetic trial lifecycle. No retries of managed transformation requests. */
export async function imageTrialLifecycle(io, trial) {
  const cleanup = {};
  let touched = false,
    secretAttempted = false;
  let outcome, failure;
  try {
    touched = true;
    await io.provisionClosed();
    secretAttempted = true;
    await io.putSecrets();
    await io.activate();
    outcome = await trial();
  } catch {
    failure = true;
  } finally {
    if (touched) {
      try {
        await io.retire();
        cleanup.retired = true;
      } catch {
        cleanup.retired = false;
      }
    }
    if (secretAttempted) {
      try {
        await io.deleteSecrets();
        cleanup.secretsDeleted = true;
      } catch {
        cleanup.secretsDeleted = false;
      }
    }
    if (touched) {
      try {
        cleanup.verified = await io.verifyClosed();
      } catch {
        cleanup.verified = false;
      }
    }
  }
  return { outcome: outcome ?? null, failure: Boolean(failure), cleanup };
}

/** Status reads are snapshots, not per-request slot receipts. Concurrent reads may repeat
 * the same latest value. Compare settled before/after counts, including the final probe. */
export function concurrentStatusDelta(before, replies, after) {
  return (
    Number.isInteger(before) &&
    Number.isInteger(after) &&
    before >= 0 &&
    after <= 100 &&
    after >= before + replies.length + 1 &&
    replies.every(
      (r) =>
        r.status === 200 &&
        Number.isInteger(r.body.used) &&
        r.body.used > before &&
        r.body.used < after,
    )
  );
}
