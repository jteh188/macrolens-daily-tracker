// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import ts from "typescript";

describe("local gateway deployment configuration and dry-run artifact", () => {
  it("pins a separate SQLite namespace with public hosting and observability disabled", () => {
    const parsed = ts.parseConfigFileTextToJson(
      "gateway/wrangler.jsonc",
      readFileSync("gateway/wrangler.jsonc", "utf8"),
    );
    expect(parsed.error).toBeUndefined();
    const config = parsed.config;
    expect(config.main).toBe("worker.ts");
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    expect(config.observability.enabled).toBe(false);
    expect(config.vars).toEqual({ GATEWAY_MODE: "disabled" });
    expect(config.durable_objects.bindings).toEqual([
      { name: "GATEWAY_LEDGER", class_name: "GatewayLedger" },
    ]);
    expect(config.migrations).toEqual([
      { tag: "m36a-local-v1", new_sqlite_classes: ["GatewayLedger"] },
    ]);
    for (const key of ["routes", "images", "ai", "r2_buckets", "account_id"])
      expect(config[key]).toBeUndefined();
  });
  it("keeps the hosted verifier default-closed and in a separately named SQLite namespace", () => {
    const parsed = ts.parseConfigFileTextToJson(
      "gateway/wrangler.verification.jsonc",
      readFileSync("gateway/wrangler.verification.jsonc", "utf8"),
    );
    expect(parsed.error).toBeUndefined();
    const config = parsed.config;
    expect(config.main).toBe("verification-closed.ts");
    expect(config.vars).toEqual({ VERIFY_MODE: "disabled", VERIFY_START: "0", VERIFY_END: "0" });
    expect(config.durable_objects.bindings).toEqual([
      { name: "VERIFICATION_LEDGER", class_name: "SyntheticVerificationLedger" },
    ]);
    expect(config.name).not.toBe("macrolens-scan-gateway-dev");
    expect(config.observability.enabled).toBe(false);
    for (const key of ["images", "ai", "r2_buckets", "services"])
      expect(config[key]).toBeUndefined();
  });
  it("keeps the image trial local-only, closed and without a service or cloud resource binding", () => {
    const config = ts.parseConfigFileTextToJson(
      "gateway/wrangler.image-trial.jsonc",
      readFileSync("gateway/wrangler.image-trial.jsonc", "utf8"),
    ).config;
    expect(config.main).toBe("image-trial-closed.ts");
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    expect(config.observability.enabled).toBe(false);
    for (const key of [
      "images",
      "ai",
      "services",
      "r2_buckets",
      "durable_objects",
      "migrations",
      "account_id",
      "routes",
      "vars",
    ])
      expect(config[key]).toBeUndefined();
    const closed = readFileSync(".wrangler/m37a-dry-run/image-trial-closed.js", "utf8");
    expect(closed).toContain("closed");
    expect(closed).not.toMatch(
      /ImageTrialStore|LocalImageTrialLedger|IMAGE_TRIAL_AUTH_KEY|m37_private_image_canary|processImageFixture|MACROLENS_M37A_LOCAL_IMAGE_TRIAL/,
    );
    expect(readFileSync("gateway/image-trial-closed.ts", "utf8")).not.toMatch(
      /ImageTrialStore|imageFixture|processImageFixture/,
    );
  });
  it("packages the hosted image adapter disabled and without test or credential code", () => {
    const config = ts.parseConfigFileTextToJson(
      "gateway/wrangler.image-hosted.jsonc",
      readFileSync("gateway/wrangler.image-hosted.jsonc", "utf8"),
    ).config;
    expect(config.main).toBe("image-trial-hosted.ts");
    expect(config.name).toBe("macrolens-image-trial-dev");
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    expect(config.observability.enabled).toBe(false);
    expect(config.vars).toEqual({
      IMAGE_TRIAL_MODE: "disabled",
      IMAGE_TRIAL_START: "0",
      IMAGE_TRIAL_END: "0",
    });
    expect(config.durable_objects.bindings).toEqual([
      { name: "IMAGE_TRIAL_LEDGER", class_name: "ImageTrialLedger" },
    ]);
    expect(config.migrations).toEqual([
      { tag: "m37-hosted-v1", new_sqlite_classes: ["ImageTrialLedger"] },
    ]);
    for (const key of ["images", "ai", "r2_buckets", "services", "routes", "account_id"])
      expect(config[key]).toBeUndefined();
    const hosted = readFileSync(".wrangler/m37b-dry-run/image-trial-hosted.js", "utf8");
    expect(hosted).toContain("ImageTrialLedger");
    expect(hosted).not.toMatch(
      /M37B_PRIVATE_|IMAGE_TRIAL_DOUBLE_JPEGS|__local|m37b_private_auth_canary|m37b_private_signing_canary|image-trial-hosted-test-driver|testBarrier|testImages/,
    );
    expect(hosted).not.toContain("console.");
  });
  it("excludes bootstrap/fault drivers, credentials and synthetic authority from the real Worker bundle", () => {
    // A missing dry-run artifact fails rather than skipping this security check.
    const bundle = readFileSync(".wrangler/m36a-dry-run/worker.js", "utf8");
    expect(bundle).toContain("GatewayLedger");
    expect(bundle).not.toMatch(
      /ImageTrialLedger|IMAGE_TRIAL_SIGNING_KEY|m37b_private_auth_canary|m37b_private_signing_canary|m37b-isolated-image-trial-once-v1|m37-synthetic-consent-v1|ImageTrialStore|LocalImageTrialLedger|MACROLENS_M37A_LOCAL_IMAGE_TRIAL|IMAGE_TRIAL_AUTH_KEY|m37_private_image_canary|SyntheticVerificationLedger|VERIFY_AUTH_KEY|TestGatewayLedger|M36A_PRIVATE_FAILURE_PHOTO_SECRET|signVerifiedConsent|m36a_private_signing_canary|gateway\/test-driver/,
    );
    expect(bundle).not.toContain("test-only");
    expect(bundle).not.toContain("/images/v1");
  });
});

describe("M3.7F targeted manifest remains local-only", () => {
  it("packages a separately named disabled trial with no account or live processing binding", () => {
    const config = ts.parseConfigFileTextToJson(
      "gateway/wrangler.image-targeted.jsonc",
      readFileSync("gateway/wrangler.image-targeted.jsonc", "utf8"),
    ).config;
    expect(config.name).toBe("macrolens-image-targeted-local");
    expect(config.main).toBe("image-trial-hosted.ts");
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    expect(config.vars).toEqual({
      IMAGE_TRIAL_MODE: "disabled",
      IMAGE_TRIAL_START: "0",
      IMAGE_TRIAL_END: "0",
    });
    for (const key of ["account_id", "images", "ai", "services", "r2_buckets", "routes"])
      expect(config[key]).toBeUndefined();
    expect(config.migrations).toEqual([
      { tag: "m37f-targeted-v1", new_sqlite_classes: ["ImageTrialLedger"] },
    ]);
    const bundle = readFileSync(".wrangler/m37f-dry-run/image-trial-hosted.js", "utf8");
    expect(bundle).toContain("response-mime");
    expect(bundle).not.toMatch(
      /__local|IMAGE_TRIAL_DOUBLE_JPEGS|PRIVATE_|transparencySamples|console\./,
    );
  });
});
