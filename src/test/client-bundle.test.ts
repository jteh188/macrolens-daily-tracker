// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CLIENT_DIRS = [".output/public", "dist/client"]
  .map((dir) => path.resolve(__dirname, "../..", dir))
  .filter((dir) => existsSync(dir));
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });

// Build first: Nitro emits .output/public locally; other environments emit dist/client.
describe("client build assets", () => {
  it("never contain the USDA key name, key header, upstream host or server env access", () => {
    const assets = CLIENT_DIRS.flatMap(files);
    expect(
      assets.some((file) => /\.[cm]?js$/.test(file)),
      "No production browser JavaScript found. Run the production build before testing.",
    ).toBe(true);
    const hits = assets.filter((f) => {
      const s = readFileSync(f, "utf8");
      return /USDA_API_KEY|X-Api-Key|api\.nal\.usda\.gov|process\.env\[/.test(s);
    });
    expect(hits).toEqual([]);
  });
  it("never ships inference configuration, server boundaries, test stores or private build canaries", () => {
    const assets = CLIENT_DIRS.flatMap(files).filter((f) => /\.(?:[cm]?js|map)$/.test(f));
    expect(assets.length).toBeGreaterThan(0);
    const forbidden =
      /ImageTrialLedger|IMAGE_TRIAL_SIGNING_KEY|m37b_private_auth_canary|m37b_private_signing_canary|m37b-isolated-image-trial-once-v1|m37-synthetic-consent-v1|ImageTrialStore|LocalImageTrialLedger|MACROLENS_M37A_LOCAL_IMAGE_TRIAL|IMAGE_TRIAL_AUTH_KEY|m37_private_image_canary|VERIFY_AUTH_KEY|m36b_private_verifier_canary|SyntheticVerificationLedger|MACROLENS_M36B_ISOLATED_PERMITS_V1|GATEWAY_SIGNING_KEY|m36a_private_signing_canary|macrolens-scan-project-v1|TestGatewayLedger|MACROLENS_GATEWAY_SERVER_BOUNDARY_V1|macrolens-m35:|m35_private_signing_canary|MACROLENS_GATEWAY_SIGNING_SECRET|signVerifiedConsent|PRIVATE SQL CREDENTIAL PHOTO|MACROLENS_INFERENCE_SERVER_BOUNDARY_V1|MACROLENS_IMAGE_SERVER_BOUNDARY_V1|MACROLENS_VISION_API_KEY|MACROLENS_INFERENCE_BUDGET_CONFIG|m33_private_build_canary|m33_private_budget_canary|class TestBudgetStore|SENSITIVE_ADAPTER_FAILURE/;
    expect(assets.filter((f) => forbidden.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
