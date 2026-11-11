// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  chmodSync,
  symlinkSync,
  linkSync,
  readdirSync,
  lstatSync,
  readFileSync,
  rmdirSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { LocalEvaluationRegistry, digestBytes } from "./registry";
import { sanitizeLocalFile } from "./sanitize";
import { cleanLocalInput } from "./image-input";
import { preparedJpegIsClean } from "../../lib/image-preparation.server";
import { imageFixture } from "../../gateway/image-fixtures.server";
import {
  localCameraFixture,
  localJpegMetadata,
} from "../../../gateway/tools/local-image-fixtures.mjs";
import { syntheticPilotPacket } from "../pilot-sample";
import { annotationDigest, labelDigest } from "../pilot";
import { digest } from "../runner";
import { syntheticBoundCandidate, rehearseLocalWorkspace } from "./rehearsal";
import { decodePixels } from "../../../gateway/tools/image-pixels.mjs";
const at = "2030-01-02T00:00:00.000Z",
  expiry = "2030-04-01T00:00:00.000Z";
const codec = {
  node: process.execPath,
  script: path.resolve("gateway/tools/local-image-codec.mjs"),
  toolsRoot: process.env["MACROLENS_CLOUDFLARE_TOOLS"] ?? "/private/tmp/macrolens-build-tools",
};
const checks = {
  ownerPrepared: true,
  noPeople: true,
  noIdentifiers: true,
  noSensitiveBackground: true,
  orientationCorrect: true,
};
function setup() {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), "macrolens-m310-test-"))),
    root = path.join(base, "workspace"),
    registry = LocalEvaluationRegistry.initializeSynthetic(root, at);
  return {
    base,
    root,
    registry,
    close() {
      try {
        registry.close();
      } catch {
        /* may be closed for restart tests */
      }
      rmSync(base, { recursive: true, force: true });
    },
  };
}
function source(base: string, bytes: Uint8Array) {
  const file = path.join(base, "source.jpg");
  writeFileSync(file, bytes, { mode: 0o600 });
  return file;
}
async function accepted(r: LocalEvaluationRegistry, base: string, name = "asset1") {
  const bytes = await localCameraFixture(6),
    file = path.join(r.root, "inbox", `${name}.jpg`);
  writeFileSync(file, bytes, { mode: 0o600 });
  const result = await r.importSyntheticFile(name, "owner", file, digestBytes(bytes), codec, at);
  const preview = await r.preview(name, at);
  expect(preview.sha256).toBe(result.sha256);
  preview.jpeg.fill(0);
  await r.reviewPixels(name, result.sha256, checks, at);
  expect(readdirSync(path.join(r.root, "inbox"))).toEqual([]);
  return result;
}
describe("local bounded image preparation", () => {
  it("strips EXIF/ICC/XMP, applies orientation, independently decodes a baseline bounded output", async () => {
    const x = setup();
    try {
      const bytes = await localCameraFixture(6);
      expect(Buffer.from(bytes).includes(Buffer.from("SYNTHETIC PRIVATE METADATA"))).toBe(true);
      const result = await sanitizeLocalFile(source(x.base, bytes), codec);
      expect(result.sourceSha256).toBe(digestBytes(bytes));
      expect(result.width).toBe(341);
      expect(result.height).toBe(512);
      expect(preparedJpegIsClean(result.jpeg, result.width, result.height)).toBe(true);
      expect(await decodePixels(result.jpeg)).toEqual({
        width: 341,
        height: 512,
        channels: 3,
        bytes: 341 * 512 * 3,
      });
      expect(await localJpegMetadata(result.jpeg)).toEqual({
        width: 341,
        height: 512,
        exif: false,
        icc: false,
        xmp: false,
        orientation: null,
      });
      expect(Buffer.from(result.jpeg).includes(Buffer.from("SYNTHETIC"))).toBe(false);
      result.jpeg.fill(0);
    } finally {
      x.close();
    }
  });
  it("reuses strict PNG validation and rejects malformed/unsupported/oversized input before decoding", async () => {
    const bytes = imageFixture("clean");
    if (!bytes) throw Error("fixture");
    const clean = cleanLocalInput(bytes);
    expect(clean.format).toBe("png");
    expect(() => cleanLocalInput(new Uint8Array([0, 1, 2]))).toThrow(
      "local-evaluation-unavailable",
    );
    expect(() => cleanLocalInput(new Uint8Array(12 * 1024 * 1024 + 1))).toThrow();
    const jpeg = await localCameraFixture();
    const damaged = jpeg.slice();
    damaged[damaged.length - 1] = 0;
    expect(() => cleanLocalInput(damaged)).toThrow();
  });
  it("bounds declared JPEG dimensions and rejects bad orientation metadata", async () => {
    const jpeg = await localCameraFixture();
    let marker = -1;
    for (let i = 2; i < jpeg.length - 10; i++)
      if (jpeg[i] === 255 && jpeg[i + 1] === 194) {
        marker = i;
        break;
      }
    if (marker < 0) throw Error("fixture");
    const bomb = jpeg.slice();
    bomb[marker + 5] = 0x20;
    bomb[marker + 6] = 0;
    bomb[marker + 7] = 0x20;
    bomb[marker + 8] = 0;
    expect(() => cleanLocalInput(bomb)).toThrow();
    const oriented = await localCameraFixture(6);
    const offset = Buffer.from(oriented).indexOf(Buffer.from("Exif\0\0"));
    if (offset < 0) throw Error("fixture");
    oriented[offset + 6] = 0;
    expect(() => cleanLocalInput(oriented)).toThrow();
  });
});
describe("persistent local consent and retention registry", () => {
  it("persists restart state with private permissions and never auto-initializes or overwrites", async () => {
    const x = setup();
    try {
      await x.registry.grantOwnerConsent("owner", "v1", expiry, at);
      await accepted(x.registry, x.base);
      x.registry.close();
      const reopened = LocalEvaluationRegistry.open(x.root);
      try {
        expect((await reopened.status(at)).assets).toEqual([{ id: "asset1", status: "accepted" }]);
        expect(() => LocalEvaluationRegistry.initializeSynthetic(x.root, at)).toThrow();
        for (const f of ["registry.sqlite", "workspace.json"])
          expect(lstatSync(path.join(x.root, f)).mode & 0o777).toBe(0o600);
        expect(lstatSync(x.root).mode & 0o777).toBe(0o700);
      } finally {
        reopened.close();
      }
    } finally {
      x.close();
    }
  });
  it("requires consent, source binding and explicit viewed-digest pixel review", async () => {
    const x = setup();
    try {
      const bytes = await localCameraFixture(),
        file = source(x.base, bytes);
      await expect(
        x.registry.importSyntheticFile("a", "owner", file, digestBytes(bytes), codec, at),
      ).rejects.toThrow();
      await x.registry.grantOwnerConsent("owner", "v1", expiry, at);
      await expect(
        x.registry.importSyntheticFile("a", "owner", file, "a".repeat(64), codec, at),
      ).rejects.toThrow();
      const a = await x.registry.importSyntheticFile(
        "a",
        "owner",
        file,
        digestBytes(bytes),
        codec,
        at,
      );
      await expect(x.registry.reviewPixels("a", a.sha256, checks, at)).rejects.toThrow();
      const preview = await x.registry.preview("a", at);
      preview.jpeg.fill(0);
      expect(
        await x.registry.reviewPixels("a", a.sha256, { ...checks, noPeople: false }, at),
      ).toEqual({ accepted: false });
      expect(readdirSync(path.join(x.root, "assets"))).toEqual([]);
      await expect(
        x.registry.importSyntheticFile("a", "owner", file, digestBytes(bytes), codec, at),
      ).rejects.toThrow();
    } finally {
      x.close();
    }
  });
  it("denies concurrent operations and duplicates rather than retrying or allocating another asset", async () => {
    const x = setup();
    let other: LocalEvaluationRegistry | undefined;
    try {
      await x.registry.grantOwnerConsent("owner", "v1", expiry, at);
      other = LocalEvaluationRegistry.open(x.root);
      const bytes = await localCameraFixture(),
        file = source(x.base, bytes);
      const first = x.registry.importSyntheticFile(
        "a",
        "owner",
        file,
        digestBytes(bytes),
        codec,
        at,
      );
      await expect(
        other.importSyntheticFile("b", "owner", file, digestBytes(bytes), codec, at),
      ).rejects.toThrow();
      await first;
      expect((await x.registry.status(at)).assets).toHaveLength(1);
      await expect(
        x.registry.importSyntheticFile("a", "owner", file, digestBytes(bytes), codec, at),
      ).rejects.toThrow();
    } finally {
      other?.close();
      x.close();
    }
  });
  it("durably revokes before filesystem erasure, invalidates runs and denies replay after restart", async () => {
    const x = setup();
    try {
      await x.registry.grantOwnerConsent("owner", "v1", expiry, at);
      await accepted(x.registry, x.base);
      expect((await x.registry.withdraw("owner", at)).closed).toBe(true);
      expect(readdirSync(path.join(x.root, "assets"))).toEqual([]);
      x.registry.close();
      const reopened = LocalEvaluationRegistry.open(x.root);
      try {
        expect((await reopened.status(at)).closed).toBe(true);
        await expect(reopened.preview("asset1", at)).rejects.toThrow();
        await expect(reopened.grantOwnerConsent("owner2", "v1", expiry, at)).rejects.toThrow();
      } finally {
        reopened.close();
      }
    } finally {
      x.close();
    }
  });
  it("expires pending review after ten minutes, closes at consent expiry and rejects rollback", async () => {
    const x = setup();
    try {
      await x.registry.grantOwnerConsent("owner", "v1", expiry, at);
      const bytes = await localCameraFixture();
      await x.registry.importSyntheticFile(
        "a",
        "owner",
        source(x.base, bytes),
        digestBytes(bytes),
        codec,
        at,
      );
      expect((await x.registry.status("2030-01-02T00:10:00.000Z")).assets).toEqual([
        { id: "a", status: "erased" },
      ]);
      await expect(x.registry.status(at)).rejects.toThrow();
      expect((await x.registry.status(expiry)).closed).toBe(true);
    } finally {
      x.close();
    }
  });
  it("rejects symlinks, hardlinks and changed permissions without following or deleting outside files", async () => {
    const x = setup();
    try {
      const bytes = await localCameraFixture(),
        file = source(x.base, bytes),
        link = path.join(x.base, "link.jpg");
      symlinkSync(file, link);
      await expect(sanitizeLocalFile(link, codec)).rejects.toThrow();
      rmSync(link);
      linkSync(file, link);
      await expect(sanitizeLocalFile(file, codec)).rejects.toThrow();
      rmSync(link);
      chmodSync(file, 0o644);
      await expect(sanitizeLocalFile(file, codec)).rejects.toThrow();
      chmodSync(file, 0o600);
      await x.registry.grantOwnerConsent("owner", "v1", expiry, at);
      await accepted(x.registry, x.base);
      const target = path.join(x.root, "assets/asset1.jpg");
      rmSync(target);
      symlinkSync(file, target);
      const withdrawn = await x.registry.withdraw("owner", at);
      expect(withdrawn.pendingErasure).toBe(1);
      expect(readFileSync(file)).toHaveLength(bytes.length);
      expect((await x.registry.status(at)).closed).toBe(true);
      rmSync(target);
      expect((await x.registry.status(at)).pendingErasure).toBe(0);
    } finally {
      x.close();
    }
  });
  it("fails closed on corruption, missing state, changed binding and stale process locks", async () => {
    const x = setup();
    try {
      const lock = path.join(x.root, "operation.lock");
      mkdirSync(lock, { mode: 0o700 });
      await expect(x.registry.status(at)).rejects.toThrow();
      rmdirSync(lock);
      const db = new DatabaseSync(path.join(x.root, "registry.sqlite"));
      db.exec("UPDATE registry SET checksum='corrupt'");
      db.close();
      await expect(x.registry.status(at)).rejects.toThrow();
      expect(() => LocalEvaluationRegistry.open(x.root)).toThrow();
    } finally {
      x.close();
    }
  });
  it("kills a timed-out decoder before returning, records the failed asset and leaves no retained output", async () => {
    const x = setup();
    try {
      await x.registry.grantOwnerConsent("owner", "v1", expiry, at);
      const script = path.join(x.base, "slow.mjs");
      writeFileSync(script, "process.stdin.resume(); setTimeout(()=>{},60000);", { mode: 0o600 });
      const bytes = imageFixture("clean");
      if (!bytes) throw Error("fixture");
      await expect(
        x.registry.importSyntheticFile(
          "slow",
          "owner",
          source(x.base, bytes),
          digestBytes(bytes),
          { ...codec, script },
          at,
        ),
      ).rejects.toThrow("local-evaluation-unavailable");
      expect((await x.registry.status(at)).assets).toEqual([{ id: "slow", status: "erased" }]);
      expect(readdirSync(path.join(x.root, "assets"))).toEqual([]);
    } finally {
      x.close();
    }
  }, 10000);
});

it("binds six reviewed synthetic images to genuine-shaped weighing/USDA/review contracts and expires raw output", async () => {
  const x = setup();
  try {
    await x.registry.grantOwnerConsent("owner", "v1", expiry, at);
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await accepted(x.registry, x.base, `asset${i}`));
    const candidate = syntheticBoundCandidate(results);
    const frozen = await x.registry.storeCandidate(candidate, at);
    expect(frozen.syntheticRehearsal).toBe(true);
    expect((await x.registry.readCandidate(frozen.artifactId, at)).collectionAuthorized).toBe(
      false,
    );
    const proposal = { version: 1, mainIngredientId: null, ingredients: [] };
    Object.setPrototypeOf(proposal, { toJSON: () => "PRIVATE_SERIALIZATION_BYPASS" });
    await x.registry.registerRawOutput("run1", frozen.datasetSha256, proposal, at);
    expect(
      JSON.parse(readFileSync(path.join(x.root, "artifacts/output-run1.json"), "utf8")),
    ).toEqual({
      evidence: "synthetic-rehearsal",
      proposal: {
        version: 1,
        mainIngredientId: null,
        ingredients: [],
      },
    });
    await expect(
      x.registry.registerRawOutput(
        "run1",
        frozen.datasetSha256,
        { version: 1, mainIngredientId: null, ingredients: [] },
        at,
      ),
    ).rejects.toThrow();
    const expired = await x.registry.status("2030-01-09T00:00:00.000Z");
    expect(expired.artifacts.find((a) => a.id === "output-run1")?.status).toBe("erased");
    expect(expired.artifacts.find((a) => a.id === frozen.artifactId)?.status).toBe("active");
    await x.registry.withdraw("owner", "2030-01-09T00:00:00.000Z");
    expect(readdirSync(path.join(x.root, "artifacts"))).toEqual([]);
    expect((await x.registry.status("2030-01-09T00:00:00.000Z")).invalidatedRuns).toBe(1);
  } finally {
    x.close();
  }
});
it("rolls back failed SQLite writes and denies altered reviewed images and workspace binding", async () => {
  const x = setup();
  try {
    const db = new DatabaseSync(path.join(x.root, "registry.sqlite"));
    db.exec(
      "CREATE TRIGGER fail_write BEFORE UPDATE ON registry BEGIN SELECT RAISE(ABORT,'synthetic-fault'); END;",
    );
    await expect(x.registry.grantOwnerConsent("owner", "v1", expiry, at)).rejects.toThrow(
      "local-evaluation-unavailable",
    );
    db.exec("DROP TRIGGER fail_write");
    db.close();
    expect((await x.registry.status(at)).consents).toBe(0);
    await x.registry.grantOwnerConsent("owner", "v1", expiry, at);
    const bytes = await localCameraFixture(),
      a = await x.registry.importSyntheticFile(
        "a",
        "owner",
        source(x.base, bytes),
        digestBytes(bytes),
        codec,
        at,
      );
    const preview = await x.registry.preview("a", at);
    preview.jpeg.fill(0);
    writeFileSync(path.join(x.root, "assets/a.jpg"), Buffer.from("corrupt"));
    await expect(x.registry.reviewPixels("a", a.sha256, checks, at)).rejects.toThrow();
    const header = JSON.parse(readFileSync(path.join(x.root, "workspace.json"), "utf8"));
    writeFileSync(
      path.join(x.root, "workspace.json"),
      JSON.stringify({ ...header, nonce: "a".repeat(64) }),
    );
    await expect(x.registry.status(at)).rejects.toThrow();
  } finally {
    x.close();
  }
});
it("rejects corrupt or oversized codec responses without retaining output bytes", async () => {
  const x = setup();
  try {
    const script = path.join(x.base, "invalid.mjs");
    writeFileSync(
      script,
      'process.stdin.resume();process.stdin.on("end",()=>{process.stdout.write(Buffer.alloc(1048576+13));});',
      { mode: 0o600 },
    );
    const bytes = imageFixture("clean");
    if (!bytes) throw Error("fixture");
    await expect(sanitizeLocalFile(source(x.base, bytes), { ...codec, script })).rejects.toThrow(
      "local-evaluation-unavailable",
    );
  } finally {
    x.close();
  }
});
it("executes the exact synthetic filesystem command lifecycle and independently confirms cleanup", async () => {
  const result = await rehearseLocalWorkspace(codec, () => localCameraFixture(6));
  expect(result.acceptedAssets).toBe(6);
  expect(result.persistedAcrossRestart).toBe(true);
  expect(result.rawOutputExpired).toBe(true);
  expect(result.withdrawnAcrossRestart).toBe(true);
  expect(result.invalidatedRuns).toBe(1);
  expect(result.noRetainedImageOrArtifactFiles).toBe(true);
  expect(result.pendingErasure).toBe(0);
  expect(result.collectionEnabled).toBe(false);
  expect(result.temporaryDirectoryRemovedOnReturn).toBe(true);
});

it("reads persisted state in a fresh Node process and respects an existing cross-process lock", async () => {
  const x = setup();
  try {
    await x.registry.grantOwnerConsent("owner", "v1", expiry, at);
    await accepted(x.registry, x.base);
    const script = `import {pathToFileURL} from 'node:url';const {tooling,repository}=await import(pathToFileURL(${JSON.stringify(path.resolve("gateway/tools/resolve.mjs"))}).href);const {build}=tooling('esbuild');const built=await build({absWorkingDir:repository,stdin:{contents:'export {LocalEvaluationRegistry} from "./src/evaluation/local/registry";',resolveDir:repository},bundle:true,write:false,format:'esm',platform:'node',target:'node22',external:['node:*']});const {LocalEvaluationRegistry}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));let r;try{r=LocalEvaluationRegistry.open(${JSON.stringify(x.root)});const s=await r.status(${JSON.stringify(at)});console.log(JSON.stringify({consents:s.consents,assets:s.assets.length}));}catch{console.log(JSON.stringify({denied:true}));}finally{r?.close();}`;
    const child = () =>
      JSON.parse(
        execFileSync(process.execPath, ["--input-type=module", "-e", script], {
          encoding: "utf8",
          timeout: 10000,
          env: { PATH: "/usr/bin:/bin", MACROLENS_CLOUDFLARE_TOOLS: codec.toolsRoot },
          stdio: ["ignore", "pipe", "ignore"],
        }),
      );
    expect(child()).toEqual({ consents: 1, assets: 1 });
    mkdirSync(path.join(x.root, "operation.lock"), { mode: 0o700 });
    expect(child()).toEqual({ denied: true });
    rmdirSync(path.join(x.root, "operation.lock"));
  } finally {
    x.close();
  }
});
it("refuses even a synthetic workspace inside a Git checkout", () => {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), "macrolens-m310-repo-test-")));
  try {
    mkdirSync(path.join(base, ".git"));
    expect(() =>
      LocalEvaluationRegistry.initializeSynthetic(path.join(base, "private-data"), at),
    ).toThrow("local-evaluation-unavailable");
    expect(readdirSync(base)).toEqual([".git"]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
