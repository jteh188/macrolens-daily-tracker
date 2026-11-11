import { imageTrialOutputResponse } from "../src/gateway/image-delivery-response.server";
import { isImageDiagnostic, type ImageDiagnostic } from "../src/gateway/image-diagnostics.server";
/** Prepared only. No checked-in configuration supplies a live Images binding or secrets. */
import { DurableObject } from "cloudflare:workers";
import { ImageTrialStore, trialContext } from "../src/gateway/image-trial-store.server";
import {
  imageFixture,
  IMAGE_FIXTURE_DIGESTS,
  isImageFixture,
  type ImageFixtureId,
} from "../src/gateway/image-fixtures.server";
import { preparedJpegIsClean } from "../src/lib/image-preparation.server";
import { inspectServerPng } from "../src/lib/image-ingress.server";
import { createScanSigner, digest } from "../src/gateway/permits.server";
import { runImageTrial } from "../src/gateway/image-trial-runner.server";
import type { ManagedImagesBinding } from "../src/gateway/managed-images.server";
import {
  IMAGE_TRIAL_OBJECT,
  SYNTHETIC_IMAGE_CONSENT,
  hexDigest,
  imageTrialAuthenticated,
  imageTrialConfiguration,
  imageTrialResponse,
  type ImageTrialEnv,
} from "./image-trial-config";
type Outcome = "validated" | "input" | "output" | "timeout" | "unavailable" | "invalid";
interface ResultRecord {
  operationId: string;
  fixture: ImageFixtureId;
  outcome: Outcome;
  outputBytes: number;
  width: number;
  height: number;
  outputDigest: string | null;
  diagnostic?: ImageDiagnostic;
}
function validResult(value: unknown): value is ResultRecord {
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value)
      .filter((k) => k !== "diagnostic")
      .sort()
      .join() !== "fixture,height,operationId,outcome,outputBytes,outputDigest,width"
  )
    return false;
  const r = value as ResultRecord;
  return (
    (r.diagnostic === undefined ||
      (r.outcome !== "validated" && isImageDiagnostic(r.diagnostic))) &&
    digest(r.operationId) &&
    isImageFixture(r.fixture) &&
    ["validated", "input", "output", "timeout", "unavailable", "invalid"].includes(r.outcome) &&
    Number.isInteger(r.outputBytes) &&
    r.outputBytes >= 0 &&
    r.outputBytes <= 1048576 &&
    Number.isInteger(r.width) &&
    r.width >= 0 &&
    r.width <= 512 &&
    Number.isInteger(r.height) &&
    r.height >= 0 &&
    r.height <= 512 &&
    (r.outcome === "validated"
      ? digest(r.outputDigest) && r.width > 0 && r.height > 0 && r.outputBytes > 0
      : r.outputDigest === null && r.width === 0 && r.height === 0 && r.outputBytes === 0)
  );
}
export interface ImageTrialRequest {
  post: boolean;
  route: string;
  auth: string;
  consent: string;
  permit: string;
  bodyPresent: boolean;
  queryPresent: boolean;
}
export class ImageTrialLedger extends DurableObject<ImageTrialEnv> {
  #clock: () => number;
  #images: () => ManagedImagesBinding | null;
  #durableBarrier: () => Promise<void>;
  constructor(
    ctx: DurableObjectState,
    env: ImageTrialEnv,
    local?: {
      clock: () => number;
      images: () => ManagedImagesBinding | null;
      barrier: () => Promise<void>;
    },
  ) {
    super(ctx, env);
    this.#clock = local?.clock ?? Date.now;
    this.#images = local?.images ?? (() => this.env.IMAGES ?? null);
    this.#durableBarrier = local?.barrier ?? (() => this.ctx.storage.sync());
  }
  #store() {
    return new ImageTrialStore(this.ctx.storage, 5);
  }
  #initialize(window: NonNullable<Awaited<ReturnType<typeof imageTrialConfiguration>>>) {
    this.ctx.storage.transactionSync(() => {
      const exists = this.ctx.storage.sql
        .exec("SELECT name FROM sqlite_master WHERE type='table' AND name='image_trial'")
        .toArray().length;
      // Initialize only a genuinely fresh namespace. Missing rows/corruption never reset.
      if (!exists) {
        if (
          this.ctx.storage.sql
            .exec("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'image_trial%'")
            .toArray().length
        )
          throw new Error("unavailable");
        this.#store().bootstrap(window, this.#clock());
        this.ctx.storage.sql.exec(
          "CREATE TABLE image_trial_results (operation TEXT PRIMARY KEY, value TEXT NOT NULL)",
        );
      }
    });
  }
  #record(record: ResultRecord) {
    if (!validResult(record)) throw new Error("unavailable");
    const previous = this.ctx.storage.sql
      .exec<{ value: string }>(
        "SELECT value FROM image_trial_results WHERE operation=?",
        record.operationId,
      )
      .toArray();
    if (
      previous.length ||
      this.ctx.storage.sql.exec("SELECT operation FROM image_trial_results LIMIT 11").toArray()
        .length >= 10
    )
      throw new Error("unavailable");
    this.ctx.storage.sql.exec(
      "INSERT INTO image_trial_results VALUES (?,?)",
      record.operationId,
      JSON.stringify(record),
    );
  }
  #results(state: ReturnType<ImageTrialStore["snapshot"]>) {
    const rows = this.ctx.storage.sql
      .exec<{ operation: string; value: string }>(
        "SELECT operation,value FROM image_trial_results ORDER BY operation LIMIT 11",
      )
      .toArray();
    if (rows.length > 10 || rows.some((r) => r.value.length > 1024)) throw new Error("unavailable");
    const results: ResultRecord[] = [];
    for (const row of rows) {
      const r: unknown = JSON.parse(row.value);
      if (
        !validResult(r) ||
        row.operation !== r.operationId ||
        !state.dispatches.some(
          (d) =>
            d.nonce === r.operationId &&
            d.fixture === r.fixture &&
            (r.outcome === "validated" ? d.status === "complete" : d.status === "uncertain"),
        )
      )
        throw new Error("unavailable");
      results.push(r);
    }
    if (
      state.dispatches.some(
        (d) =>
          d.status === "complete" &&
          !results.some((r) => r.operationId === d.nonce && r.outcome === "validated"),
      )
    )
      throw new Error("unavailable");
    return results;
  }
  async execute(request: ImageTrialRequest) {
    try {
      const images = this.#images();
      const window = await imageTrialConfiguration(this.env, images);
      if (
        !window ||
        this.ctx.id.toString() !==
          this.env.IMAGE_TRIAL_LEDGER!.idFromName(IMAGE_TRIAL_OBJECT).toString()
      )
        return { status: 503, body: { ok: false, code: "disabled" } };
      this.#initialize(window);
      const slot = this.#store().slot(window, this.#clock());
      await this.#durableBarrier();
      if (!slot.ok)
        return {
          status: slot.code === "limit" ? 429 : slot.code === "unavailable" ? 503 : 403,
          body: { ok: false, code: slot.code },
        };
      this.#results(this.#store().snapshot()); // Storage integrity fails closed before any managed call.
      if (!(await imageTrialAuthenticated(request.auth, this.env.IMAGE_TRIAL_AUTH_KEY!)))
        return { status: 401, body: { ok: false, code: "denied" } };
      if (
        !request.post ||
        request.bodyPresent ||
        request.queryPresent ||
        !this.#store().open(window, this.#clock())
      )
        return { status: 400, body: { ok: false, code: "invalid" } };
      if (request.route === "/trial/close") {
        this.#store().close();
        await this.#durableBarrier();
        return { status: 200, body: { ok: true, closed: true } };
      }
      if (request.route === "/trial/status") {
        const state = this.#store().snapshot();
        const results = this.#results(state);
        await this.#durableBarrier();
        return {
          status: 200,
          body: {
            ok: true,
            used: state.guard.used,
            windowStart: window.start,
            windowEnd: window.end,
            usageEvidence: {
              source: "application-ledger-only",
              reservedDispatches: state.dispatches.length,
              actualProviderTransformations: null,
              actualProviderCost: null,
            },
            dispatches: state.dispatches.length,
            uncertain: state.dispatches.filter((d) => d.status === "uncertain").length,
            operations: state.dispatches.map((d) => ({
              operationId: d.nonce,
              fixture: d.fixture,
              status: d.status,
            })),
            results,
          },
        };
      }
      const parts = request.route.split("/");
      const fixture = parts[3];
      if (
        parts.length !== 4 ||
        parts[1] !== "trial" ||
        !["permits", "images", "output-permits", "outputs"].includes(parts[2] ?? "") ||
        !isImageFixture(fixture)
      )
        return { status: 400, body: { ok: false, code: "invalid" } };
      const delivery = parts[2] === "output-permits" || parts[2] === "outputs";
      const signer = createScanSigner(
        Uint8Array.from(this.env.IMAGE_TRIAL_SIGNING_KEY!.match(/../g)!, (pair) =>
          parseInt(pair, 16),
        ),
      );
      if (parts[2] === "permits" || parts[2] === "output-permits") {
        if (request.consent !== SYNTHETIC_IMAGE_CONSENT)
          return { status: 403, body: { ok: false, code: "consent" } };
        const now = this.#clock(),
          nonce = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
            n.toString(16).padStart(2, "0"),
          ).join("");
        if (!this.#store().open(window, now) || window.end - now < 4000)
          return { status: 403, body: { ok: false, code: "expired" } };
        const permit = await signer.sign({
          ...trialContext(fixture, delivery),
          version: 1,
          kind: "permit",
          nonce,
          issuedAt: now,
          expiresAt: Math.min(now + 60000, window.end),
        });
        if (!this.#store().open(window, this.#clock()))
          return { status: 403, body: { ok: false, code: "expired" } };
        await this.#durableBarrier();
        return {
          status: 200,
          body: {
            ok: true,
            permit,
            operationId: nonce,
            fixture,
            expiresAt: Math.min(now + 60000, window.end),
          },
        };
      }
      if (
        (await hexDigest(imageFixture(fixture))) !== IMAGE_FIXTURE_DIGESTS[fixture] ||
        !inspectServerPng(imageFixture(fixture), "image/png").ok
      )
        return { status: 400, body: { ok: false, code: "input" } };
      let operationId: string | undefined;
      let admissionCode = "";
      let permitExpiresAt = 0;
      const binding: ManagedImagesBinding = {
        input: (stream) => {
          // Recheck after the durable barrier, including concurrent closure or expiry.
          if (
            !this.#store().open(window, this.#clock()) ||
            window.end - this.#clock() < 3000 ||
            this.#clock() >= permitExpiresAt
          )
            throw new Error("unavailable");
          return images!.input(stream);
        },
      };
      let diagnostic: ImageDiagnostic | undefined;
      let deliveredDigest: string | undefined;
      const result = await runImageTrial(
        fixture,
        request.permit,
        {
          admit: async (id, token) => {
            const admitted = await this.#store().dispatch(
              window,
              () => this.#clock(),
              slot.used,
              id,
              token,
              signer,
              delivery,
            );
            await this.#durableBarrier();
            if (admitted.ok) {
              operationId = admitted.nonce;
              permitExpiresAt = admitted.expiresAt;
            } else admissionCode = admitted.code;
            return admitted;
          },
          complete: async (nonce, output, stillCurrent) => {
            const copy = new Uint8Array(output.jpeg);
            let outputDigest: string;
            try {
              outputDigest = await hexDigest(copy);
            } finally {
              copy.fill(0);
            }
            const successful: ResultRecord = {
              operationId: nonce,
              fixture,
              outcome: "validated",
              outputBytes: output.jpeg.length,
              width: output.width,
              height: output.height,
              outputDigest,
            };
            this.ctx.storage.transactionSync(() => {
              if (!stillCurrent() || !this.#store().complete(window, this.#clock(), nonce).ok)
                throw new Error("unavailable");
              this.#record(successful);
            });
            await this.#durableBarrier();
            deliveredDigest = outputDigest;
          },
        },
        binding,
        (category) => {
          diagnostic = category;
        },
      );
      if (result.ok) {
        try {
          if (
            delivery &&
            (this.#clock() >= permitExpiresAt ||
              !this.#store().open(window, this.#clock()) ||
              !digest(deliveredDigest) ||
              !digest(operationId) ||
              !preparedJpegIsClean(result.jpeg, result.width, result.height))
          )
            throw new Error("unavailable");
          return {
            status: 200,
            body: {
              ok: true,
              operationId,
              outputBytes: result.jpeg.length,
              width: result.width,
              height: result.height,
              ...(delivery
                ? {
                    outputDigest: deliveredDigest,
                    deliveryExpiresAt: Math.min(permitExpiresAt, window.end),
                  }
                : {}),
            },
            // Transient RPC transfer only. No module state, SQL image, cache or retrieval API.
            ...(delivery ? { output: new Uint8Array(result.jpeg) } : {}),
          };
        } finally {
          result.jpeg.fill(0);
        }
      }
      if (operationId && digest(operationId)) {
        this.ctx.storage.transactionSync(() =>
          this.#record({
            operationId: operationId!,
            fixture,
            outcome: result.code,
            ...(diagnostic ? { diagnostic } : {}),
            outputBytes: 0,
            width: 0,
            height: 0,
            outputDigest: null,
          }),
        );
        await this.#durableBarrier();
      }
      return {
        status: admissionCode === "denied" ? 403 : result.code === "input" ? 400 : 503,
        body: {
          ok: false,
          code: result.code,
          ...(operationId ? { operationId } : {}),
          ...(diagnostic ? { diagnostic } : {}),
        },
      };
    } catch {
      return { status: 503, body: { ok: false, code: "unavailable" } };
    }
  }
  override async fetch() {
    return imageTrialResponse(410, { ok: false, code: "closed" });
  }
}
export default {
  async fetch(request: Request, env: ImageTrialEnv) {
    try {
      if (!env.IMAGE_TRIAL_LEDGER || typeof env.IMAGE_TRIAL_LEDGER.getByName !== "function")
        return imageTrialResponse(503, { ok: false, code: "disabled" });
      const url = new URL(request.url);
      const bounded = (name: string, max: number) => {
        const s = request.headers.get(name) ?? "";
        return s.length <= max ? s : "";
      };
      const result = await env.IMAGE_TRIAL_LEDGER.getByName(IMAGE_TRIAL_OBJECT, {
        retry: { maxRetries: 0 },
      }).execute({
        post: request.method === "POST",
        route: url.pathname.length <= 128 ? url.pathname : "",
        queryPresent: url.search !== "",
        auth: bounded("authorization", 256),
        consent: bounded("x-macrolens-synthetic-consent", 80),
        permit: bounded("x-macrolens-scan-permit", 2048),
        bodyPresent:
          request.body !== null &&
          !(
            request.headers.get("content-length") === "0" &&
            !request.headers.has("transfer-encoding")
          ),
      });
      if ("output" in result && result.output instanceof Uint8Array)
        return imageTrialOutputResponse(result.status, result.body, result.output);
      return imageTrialResponse(result.status, result.body);
    } catch {
      return imageTrialResponse(503, { ok: false, code: "unavailable" });
    }
  },
} satisfies ExportedHandler<ImageTrialEnv>;
