import { validateDataset, object, identity } from "../validation";
import { inspectPilot } from "../pilot";
import { digest } from "../runner";
import { deny } from "./filesystem";
interface AssetBinding {
  id: string;
  consentId: string;
  sha: string | null;
  width: number;
  height: number;
  bytes: number;
  status: string;
  reviewedAt: string | null;
}
interface ConsentBinding {
  id: string;
  version: string;
  grantedAt: string;
  expiresAt: string;
  withdrawnAt: string | null;
}
/** Reuses existing review contracts through an explicit metadata-only normalization. Original
 * genuine-shaped dataset is validated first and returned unchanged; no image validator bypass. */
export function bindCandidate(
  value: unknown,
  assets: AssetBinding[],
  consents: ConsentBinding[],
  at: string,
) {
  const p = object(value, [
    "version",
    "mode",
    "collectionEnabled",
    "handling",
    "dataset",
    "consents",
    "measurements",
    "snapshotReviews",
    "annotations",
    "adjudications",
  ]);
  const h = object(p["handling"], [
    "ownerRef",
    "workspacePlanRef",
    "retentionDays",
    "policyApprovalRef",
  ]);
  if (
    p["version"] !== 1 ||
    p["mode"] !== "genuine-local-candidate" ||
    p["collectionEnabled"] !== false ||
    h["policyApprovalRef"] !== "synthetic-policy-not-approval" ||
    h["retentionDays"] !== 90
  )
    return deny();
  identity(h["ownerRef"]);
  identity(h["workspacePlanRef"]);
  const dataset = validateDataset(p["dataset"]);
  if (dataset.evidence !== "labeled-photo" || dataset.meals.length < 6 || dataset.meals.length > 8)
    return deny();
  for (const m of dataset.meals) {
    const a = assets.find((a) => a.id === m.asset.id),
      c = consents.find((c) => c.id === m.consent.recordRef);
    if (
      m.split !== "development" ||
      m.provenance.source !== "owned" ||
      !a ||
      a.status !== "accepted" ||
      !a.reviewedAt ||
      !c ||
      c.withdrawnAt ||
      a.consentId !== c.id ||
      c.version !== m.consent.version ||
      c.expiresAt !== m.consent.expiresAt ||
      m.consent.providerIds.join() !== "local-offline-evaluation" ||
      a.sha !== m.asset.sha256 ||
      a.width !== m.asset.width ||
      a.height !== m.asset.height ||
      a.bytes !== m.asset.bytes ||
      m.truth.some((t) => !t.food?.source)
    )
      return deny();
  }
  const shadow = structuredClone(dataset);
  shadow.evidence = "synthetic";
  for (const m of shadow.meals) {
    m.asset = {
      kind: "synthetic-no-image",
      id: m.asset.id,
      sha256: null,
      width: null,
      height: null,
      bytes: null,
    };
    m.provenance.source = "synthetic";
  }
  const checked = inspectPilot(
    {
      ...p,
      mode: "synthetic-preparation",
      handling: { ...h, policyApprovalRef: null },
      dataset: shadow,
    },
    at,
  );
  if (!checked.ready) return deny();
  for (const c of checked.packet.consents) {
    const stored = consents.find((x) => x.id === c.ref);
    if (
      !stored ||
      stored.grantedAt !== c.grantedAt ||
      stored.version !== c.version ||
      stored.expiresAt !== c.expiresAt ||
      stored.withdrawnAt !== c.withdrawnAt
    )
      deny();
  }
  const candidate = {
    ...checked.packet,
    mode: "genuine-local-candidate",
    handling: { ...checked.packet.handling, policyApprovalRef: "synthetic-policy-not-approval" },
    dataset,
  };
  return {
    version: 1,
    evidence: "synthetic-rehearsal",
    collectionAuthorized: false,
    inferenceAuthorized: false,
    datasetSha256: digest(dataset),
    packetSha256: digest(candidate),
    candidate,
  };
}
