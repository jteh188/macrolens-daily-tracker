import { syntheticPilotPacket } from "../pilot-sample";
import { annotationDigest, labelDigest } from "../pilot";
import { digest } from "../runner";
import { LocalEvaluationRegistry, digestBytes } from "./registry";
import type { LocalCodec } from "./sanitize";
import { mkdtempSync, realpathSync, writeFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
const at = "2030-01-02T00:00:00.000Z",
  expiry = "2030-04-01T00:00:00.000Z";
export function syntheticBoundCandidate(
  results: { assetId: string; sha256: string; width: number; height: number; bytes: number }[],
) {
  const p = syntheticPilotPacket();
  p.dataset.evidence = "labeled-photo";
  const first = p.consents[0];
  if (!first) throw Error("fixture");
  p.consents = [
    {
      ...first,
      ref: "owner",
      grantedAt: at,
      expiresAt: expiry,
      providerIds: ["local-offline-evaluation"],
    },
  ];
  for (const [i, m] of p.dataset.meals.entries()) {
    const a = results[i];
    if (!a) throw Error("fixture");
    m.asset = {
      kind: "sanitized-photo",
      id: a.assetId,
      sha256: a.sha256,
      width: a.width,
      height: a.height,
      bytes: a.bytes,
    };
    m.provenance.source = "owned";
    m.consent = {
      ...m.consent,
      recordRef: "owner",
      expiresAt: expiry,
      providerIds: ["local-offline-evaluation"],
    };
    for (const [j, t] of m.truth.entries()) {
      if (!t.food) throw Error("fixture");
      const fdcId = 999990000 + i * 10 + j;
      t.food = {
        ...t.food,
        id: `usda:${fdcId}`,
        source: { provider: "usda", fdcId, dataType: "Foundation", retrievedAt: Date.parse(at) },
      };
      t.weighing.method = t.weightEligible ? "direct" : "excluded";
    }
    for (const a of p.annotations.filter((a) => a.mealId === m.id)) a.labelsSha256 = labelDigest(m);
    const adjudication = p.adjudications.find((a) => a.mealId === m.id);
    if (!adjudication) throw Error("fixture");
    adjudication.finalLabelsSha256 = labelDigest(m);
    adjudication.annotationSha256s = p.annotations
      .filter((a) => a.mealId === m.id)
      .map(annotationDigest);
    for (const review of p.snapshotReviews.filter((r) => r.mealId === m.id)) {
      const t = m.truth.find((t) => t.id === review.ingredientId);
      if (!t) throw Error("fixture");
      review.source = "usda-reviewed";
      review.snapshotSha256 = digest(t.food);
    }
  }
  return {
    ...p,
    mode: "genuine-local-candidate",
    handling: { ...p.handling, policyApprovalRef: "synthetic-policy-not-approval" },
  };
}
/** Synthetic fixtures only. The exact filesystem path is never printed and is erased finally. */
export async function rehearseLocalWorkspace(
  codec: LocalCodec,
  fixture: () => Promise<Uint8Array>,
) {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), "macrolens-m310-rehearsal-")));
  let result: Awaited<ReturnType<typeof performRehearsal>>;
  try {
    result = await performRehearsal(base, codec, fixture);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
  if (existsSync(base)) throw Error("synthetic-cleanup-incomplete");
  return { ...result, temporaryDirectoryRemovedOnReturn: true };
}
async function performRehearsal(
  base: string,
  codec: LocalCodec,
  fixture: () => Promise<Uint8Array>,
) {
  const root = path.join(base, "workspace");
  let r: LocalEvaluationRegistry | undefined;
  try {
    r = LocalEvaluationRegistry.initializeSynthetic(root, at);
    await r.grantOwnerConsent("owner", "v1", expiry, at);
    const results = [];
    const bytes = await fixture();
    try {
      for (let i = 0; i < 6; i++) {
        const source = path.join(root, "inbox", `asset${i}.jpg`);
        writeFileSync(source, bytes, { mode: 0o600 });
        const result = await r.importSyntheticFile(
          `asset${i}`,
          "owner",
          source,
          digestBytes(bytes),
          codec,
          at,
        );
        const preview = await r.preview(result.assetId, at);
        preview.jpeg.fill(0);
        await r.reviewPixels(
          result.assetId,
          result.sha256,
          {
            ownerPrepared: true,
            noPeople: true,
            noIdentifiers: true,
            noSensitiveBackground: true,
            orientationCorrect: true,
          },
          at,
        );
        results.push(result);
      }
    } finally {
      bytes.fill(0);
    }
    const frozen = await r.storeCandidate(syntheticBoundCandidate(results), at);
    await r.registerRawOutput(
      "run1",
      frozen.datasetSha256,
      { version: 1, mainIngredientId: null, ingredients: [] },
      at,
    );
    r.close();
    r = LocalEvaluationRegistry.open(root);
    const persisted = await r.status(at);
    const rawExpiry = await r.status("2030-01-09T00:00:00.000Z");
    await r.withdraw("owner", "2030-01-09T00:00:00.000Z");
    r.close();
    r = LocalEvaluationRegistry.open(root);
    const withdrawn = await r.status("2030-01-09T00:00:00.000Z");
    const noImageFiles =
      readdirSync(path.join(root, "assets")).length === 0 &&
      readdirSync(path.join(root, "artifacts")).length === 0;
    return {
      evidence: "SYNTHETIC FILESYSTEM REHEARSAL ONLY — NO GENUINE DATA",
      collectionEnabled: false,
      simulatedPixelReview: true,
      acceptedAssets: persisted.assets.filter((a) => a.status === "accepted").length,
      persistedAcrossRestart: true,
      datasetSha256: frozen.datasetSha256,
      rawOutputExpired:
        rawExpiry.artifacts.find((a) => a.id === "output-run1")?.status === "erased",
      withdrawnAcrossRestart: withdrawn.closed,
      invalidatedRuns: withdrawn.invalidatedRuns,
      pendingErasure: withdrawn.pendingErasure,
      noRetainedImageOrArtifactFiles: noImageFiles,
      noManagedOriginalFiles: readdirSync(path.join(root, "inbox")).length === 0,
    };
  } finally {
    r?.close();
  }
}
