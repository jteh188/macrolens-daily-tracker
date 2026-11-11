import { DatabaseSync } from "node:sqlite";
import { mkdirSync, rmdirSync, readdirSync, existsSync, lstatSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { digest } from "../runner";
import { object, identity, hash, list, number, oneOf } from "../validation";
import { utc } from "../pilot";
import { parseScanProposal } from "../../domain/scan";
import {
  deny,
  inspectDirectory,
  privateFile,
  readPrivate,
  writeExclusive,
  publishFile,
  removeOwned,
  takeLock,
  syncDirectory,
} from "./filesystem";
import { sanitizeLocalFile, type LocalCodec } from "./sanitize";
const DAY = 86400000,
  CAP = 2 * 1024 * 1024;
const id = (v: unknown) => {
  const s = identity(v);
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(s)) return deny();
  return s;
};
const nullableHash = (v: unknown) => (v === null ? null : hash(v));
const nullableDate = (v: unknown) => (v === null ? null : utc(v));
const boolean = (v: unknown) => (typeof v === "boolean" ? v : deny());
interface Consent {
  id: string;
  version: string;
  ownerPrepared: true;
  scope: "local-only";
  grantedAt: string;
  expiresAt: string;
  withdrawnAt: string | null;
}
interface Asset {
  id: string;
  consentId: string;
  sourceSha: string | null;
  sourceManaged: boolean;
  sourceErased: boolean;
  sha: string | null;
  width: number;
  height: number;
  bytes: number;
  status: "reserved" | "pending-review" | "accepted" | "erase-pending" | "erased";
  createdAt: string;
  expiresAt: string;
  viewedSha: string | null;
  reviewedAt: string | null;
}
interface Artifact {
  id: string;
  kind: "candidate" | "raw-output";
  sha: string | null;
  datasetSha: string;
  expiresAt: string;
  status: "active" | "erase-pending" | "erased";
}
interface State {
  version: 1;
  nonce: string;
  syntheticOnly: true;
  cohortExpiresAt: string;
  highWaterAt: string;
  closed: boolean;
  consents: Consent[];
  assets: Asset[];
  artifacts: Artifact[];
  runs: { id: string; datasetSha: string; invalidated: boolean }[];
}
function parseState(value: unknown): State {
  const s = object(value, [
    "version",
    "nonce",
    "syntheticOnly",
    "cohortExpiresAt",
    "highWaterAt",
    "closed",
    "consents",
    "assets",
    "artifacts",
    "runs",
  ]);
  if (s["version"] !== 1 || s["syntheticOnly"] !== true) return deny();
  const state: State = {
    version: 1,
    nonce: hash(s["nonce"]),
    syntheticOnly: true,
    cohortExpiresAt: utc(s["cohortExpiresAt"]),
    highWaterAt: utc(s["highWaterAt"]),
    closed: boolean(s["closed"]),
    consents: list(s["consents"], 8).map((v) => {
      const r = object(v, [
        "id",
        "version",
        "ownerPrepared",
        "scope",
        "grantedAt",
        "expiresAt",
        "withdrawnAt",
      ]);
      if (r["ownerPrepared"] !== true || r["scope"] !== "local-only") return deny();
      return {
        id: id(r["id"]),
        version: identity(r["version"]),
        ownerPrepared: true,
        scope: "local-only",
        grantedAt: utc(r["grantedAt"]),
        expiresAt: utc(r["expiresAt"]),
        withdrawnAt: nullableDate(r["withdrawnAt"]),
      };
    }),
    assets: list(s["assets"], 8).map((v) => {
      const r = object(v, [
        "id",
        "consentId",
        "sourceSha",
        "sourceManaged",
        "sourceErased",
        "sha",
        "width",
        "height",
        "bytes",
        "status",
        "createdAt",
        "expiresAt",
        "viewedSha",
        "reviewedAt",
      ]);
      return {
        id: id(r["id"]),
        consentId: id(r["consentId"]),
        sourceSha: nullableHash(r["sourceSha"]),
        sourceManaged: boolean(r["sourceManaged"]),
        sourceErased: boolean(r["sourceErased"]),
        sha: nullableHash(r["sha"]),
        width: number(r["width"], 512),
        height: number(r["height"], 512),
        bytes: number(r["bytes"], 1048576),
        status: oneOf(r["status"], [
          "reserved",
          "pending-review",
          "accepted",
          "erase-pending",
          "erased",
        ]),
        createdAt: utc(r["createdAt"]),
        expiresAt: utc(r["expiresAt"]),
        viewedSha: nullableHash(r["viewedSha"]),
        reviewedAt: nullableDate(r["reviewedAt"]),
      };
    }),
    artifacts: list(s["artifacts"], 32).map((v) => {
      const r = object(v, ["id", "kind", "sha", "datasetSha", "expiresAt", "status"]);
      return {
        id: id(r["id"]),
        kind: oneOf(r["kind"], ["candidate", "raw-output"]),
        sha: nullableHash(r["sha"]),
        datasetSha: hash(r["datasetSha"]),
        expiresAt: utc(r["expiresAt"]),
        status: oneOf(r["status"], ["active", "erase-pending", "erased"]),
      };
    }),
    runs: list(s["runs"], 32).map((v) => {
      const r = object(v, ["id", "datasetSha", "invalidated"]);
      return {
        id: id(r["id"]),
        datasetSha: hash(r["datasetSha"]),
        invalidated: boolean(r["invalidated"]),
      };
    }),
  };
  for (const rows of [state.consents, state.assets, state.artifacts, state.runs])
    if (new Set(rows.map((r) => r.id)).size !== rows.length) return deny();
  for (const a of state.assets) {
    if (!state.consents.some((c) => c.id === a.consentId)) return deny();
    if (
      ["accepted", "pending-review"].includes(a.status) &&
      (!a.sha || !a.sourceSha || !a.width || !a.height || !a.bytes)
    )
      return deny();
  }
  if (
    state.closed &&
    (state.assets.some((a) => !["erase-pending", "erased"].includes(a.status)) ||
      state.artifacts.some((a) => a.status === "active") ||
      state.runs.some((r) => !r.invalidated))
  )
    return deny();
  return state;
}
export class LocalEvaluationRegistry {
  readonly #db: DatabaseSync;
  readonly #nonce: string;
  readonly #databaseIdentity: { ino: number; dev: number };
  private constructor(readonly root: string) {
    inspectDirectory(root);
    for (const d of ["assets", "artifacts", "inbox"]) inspectDirectory(path.join(root, d));
    const databaseFile = privateFile(path.join(root, "registry.sqlite"));
    this.#databaseIdentity = { ino: databaseFile.ino, dev: databaseFile.dev };
    const header = readPrivate(path.join(root, "workspace.json"), 1024);
    try {
      const h = object(JSON.parse(header.toString()), ["version", "mode", "nonce"]);
      if (h["version"] !== 1 || h["mode"] !== "synthetic-rehearsal") deny();
      this.#nonce = hash(h["nonce"]);
    } finally {
      header.fill(0);
    }
    this.#db = new DatabaseSync(path.join(root, "registry.sqlite"), { allowExtension: false });
    this.#db.exec(
      "PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA busy_timeout=0;",
    );
    try {
      this.#load();
    } catch {
      this.#db.close();
      deny();
    }
  }
  static initializeSynthetic(root: string, at: string) {
    utc(at);
    inspectDirectory(path.dirname(root));
    mkdirSync(root, { mode: 0o700 });
    for (const d of ["assets", "artifacts", "inbox"])
      mkdirSync(path.join(root, d), { mode: 0o700 });
    const nonce = randomBytes(32).toString("hex");
    writeExclusive(
      path.join(root, "workspace.json"),
      Buffer.from(JSON.stringify({ version: 1, mode: "synthetic-rehearsal", nonce })),
    );
    writeExclusive(path.join(root, "registry.sqlite"), new Uint8Array());
    const db = new DatabaseSync(path.join(root, "registry.sqlite"), { allowExtension: false });
    try {
      db.exec(
        "PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; BEGIN IMMEDIATE; CREATE TABLE registry (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL, checksum TEXT NOT NULL);",
      );
      const state: State = {
        version: 1,
        nonce,
        syntheticOnly: true,
        cohortExpiresAt: new Date(Date.parse(at) + 90 * DAY).toISOString(),
        highWaterAt: at,
        closed: false,
        consents: [],
        assets: [],
        artifacts: [],
        runs: [],
      };
      db.prepare("INSERT INTO registry VALUES (1,?,?)").run(JSON.stringify(state), digest(state));
      db.exec("COMMIT");
    } finally {
      db.close();
    }
    syncDirectory(root);
    return LocalEvaluationRegistry.open(root);
  }
  static open(root: string) {
    try {
      return new LocalEvaluationRegistry(root);
    } catch {
      return deny();
    }
  }
  close() {
    this.#db.close();
  }
  #load(): State {
    const dbFile = privateFile(path.join(this.root, "registry.sqlite"));
    if (dbFile.ino !== this.#databaseIdentity.ino || dbFile.dev !== this.#databaseIdentity.dev)
      deny();
    const header = readPrivate(path.join(this.root, "workspace.json"), 1024);
    try {
      const h = object(JSON.parse(header.toString()), ["version", "mode", "nonce"]);
      if (h["version"] !== 1 || h["mode"] !== "synthetic-rehearsal" || h["nonce"] !== this.#nonce)
        deny();
    } finally {
      header.fill(0);
    }
    for (const suffix of ["-journal", "-wal", "-shm"])
      if (existsSync(path.join(this.root, `registry.sqlite${suffix}`)))
        privateFile(path.join(this.root, `registry.sqlite${suffix}`));
    for (const d of ["assets", "artifacts", "inbox"]) inspectDirectory(path.join(this.root, d));
    const row = this.#db.prepare("SELECT payload,checksum FROM registry WHERE id=1").get();
    if (
      !row ||
      typeof row["payload"] !== "string" ||
      row["payload"].length > CAP ||
      typeof row["checksum"] !== "string"
    )
      return deny();
    const state = parseState(JSON.parse(row["payload"]));
    if (state.nonce !== this.#nonce || digest(state) !== row["checksum"]) return deny();
    return state;
  }
  #save(state: State) {
    const checked = parseState(state),
      payload = JSON.stringify(checked);
    if (Buffer.byteLength(payload) > CAP) return deny();
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const result = this.#db
        .prepare("UPDATE registry SET payload=?,checksum=? WHERE id=1")
        .run(payload, digest(checked));
      if (result.changes !== 1) return deny();
      this.#db.exec("COMMIT");
    } catch {
      this.#db.exec("ROLLBACK");
      return deny();
    }
  }
  async #locked<T>(at: string, fn: (s: State) => Promise<T> | T): Promise<T> {
    let lock: string | undefined;
    try {
      lock = takeLock(this.root);
      const s = this.#load();
      if (Date.parse(utc(at)) < Date.parse(s.highWaterAt)) return deny();
      s.highWaterAt = at;
      this.#sweep(s, at);
      return await fn(s);
    } catch {
      return deny();
    } finally {
      if (lock) {
        try {
          rmdirSync(lock);
        } catch {
          deny();
        }
      }
    }
  }
  #closeState(s: State) {
    s.closed = true;
    for (const a of s.assets) if (a.status !== "erased") a.status = "erase-pending";
    for (const a of s.artifacts) if (a.status !== "erased") a.status = "erase-pending";
    for (const r of s.runs) r.invalidated = true;
  }
  #eraseManagedSource(a: Asset) {
    if (!a.sourceManaged || a.sourceErased) return;
    const folder = path.join(this.root, "inbox"),
      file = path.join(folder, `${a.id}.jpg`);
    try {
      lstatSync(file);
    } catch (e) {
      if (e instanceof Error && "code" in e && e.code === "ENOENT") {
        a.sourceErased = true;
        return;
      }
      throw e;
    }
    const raw = readPrivate(file, 12 * 1024 * 1024);
    try {
      if (digestBytes(raw) !== a.sourceSha) deny();
    } finally {
      raw.fill(0);
    }
    removeOwned(folder, `${a.id}.jpg`);
    a.sourceErased = true;
  }
  #sweep(s: State, at: string) {
    if (
      Date.parse(at) >= Date.parse(s.cohortExpiresAt) ||
      s.consents.some((c) => c.withdrawnAt !== null || Date.parse(at) >= Date.parse(c.expiresAt))
    )
      this.#closeState(s);
    for (const a of s.assets)
      if (a.status !== "erased" && Date.parse(at) >= Date.parse(a.expiresAt))
        a.status = "erase-pending";
    for (const a of s.artifacts)
      if (a.status === "active" && Date.parse(at) >= Date.parse(a.expiresAt))
        a.status = "erase-pending";
    this.#save(s); // Revocation/expiry is durable BEFORE any unlink, and remains denied on failure.
    for (const a of s.assets.filter(
      (a) => a.status === "accepted" && a.sourceManaged && !a.sourceErased,
    )) {
      try {
        this.#eraseManagedSource(a);
      } catch {
        /* remains tracked; freeze is denied */
      }
    }
    for (const a of s.assets.filter((a) => a.status === "erase-pending")) {
      try {
        for (const suffix of [".jpg", ".jpg.part"])
          removeOwned(path.join(this.root, "assets"), `${a.id}${suffix}`);
        this.#eraseManagedSource(a);
        a.status = "erased";
        a.sha = null;
        a.sourceSha = null;
        a.viewedSha = null;
        a.width = a.height = a.bytes = 0;
      } catch {
        /* pending; no refund, reset or content-bearing error */
      }
    }
    for (const a of s.artifacts.filter((a) => a.status === "erase-pending")) {
      try {
        for (const suffix of [".json", ".json.part"])
          removeOwned(path.join(this.root, "artifacts"), `${a.id}${suffix}`);
        a.status = "erased";
        a.sha = null;
      } catch {
        /* explicit pending erasure */
      }
    }
    this.#save(s);
  }
  async status(at: string) {
    return this.#locked(at, (s) => ({
      syntheticOnly: true,
      collectionEnabled: false,
      inferenceAuthorized: false,
      closed: s.closed,
      consents: s.consents.length,
      assets: s.assets.map((a) => ({ id: a.id, status: a.status })),
      artifacts: s.artifacts.map((a) => ({ id: a.id, status: a.status })),
      invalidatedRuns: s.runs.filter((r) => r.invalidated).length,
      inboxFiles: readdirSync(path.join(this.root, "inbox")).length,
      pendingOriginalRemoval: s.assets.filter(
        (a) => a.status === "accepted" && a.sourceManaged && !a.sourceErased,
      ).length,
      pendingErasure:
        s.assets.filter((a) => a.status === "erase-pending").length +
        s.artifacts.filter((a) => a.status === "erase-pending").length,
    }));
  }
  async grantOwnerConsent(consentId: string, version: string, expiresAt: string, at: string) {
    return this.#locked(at, (s) => {
      id(consentId);
      identity(version);
      utc(expiresAt);
      if (
        s.closed ||
        s.consents.length >= 8 ||
        s.consents.some((c) => c.id === consentId) ||
        Date.parse(expiresAt) <= Date.parse(at) ||
        Date.parse(expiresAt) > Date.parse(s.cohortExpiresAt)
      )
        return deny();
      s.consents.push({
        id: consentId,
        version,
        ownerPrepared: true,
        scope: "local-only",
        grantedAt: at,
        expiresAt,
        withdrawnAt: null,
      });
      this.#save(s);
    });
  }
  async importSyntheticFile(
    assetId: string,
    consentId: string,
    file: string,
    allowedSha256: string,
    codec: LocalCodec,
    at: string,
  ) {
    return this.#locked(at, async (s) => {
      id(assetId);
      id(consentId);
      hash(allowedSha256);
      const c = s.consents.find((c) => c.id === consentId);
      if (
        s.closed ||
        !c ||
        c.withdrawnAt ||
        Date.parse(c.expiresAt) <= Date.parse(at) ||
        s.assets.length >= 8 ||
        s.assets.some((a) => a.id === assetId)
      )
        return deny();
      const source = readPrivate(file, 12 * 1024 * 1024);
      try {
        if (digestBytes(source) !== allowedSha256) return deny();
      } finally {
        source.fill(0);
      }
      const a: Asset = {
        id: assetId,
        consentId,
        sourceSha: allowedSha256,
        sourceManaged: path.resolve(file) === path.join(this.root, "inbox", `${assetId}.jpg`),
        sourceErased: false,
        sha: null,
        width: 0,
        height: 0,
        bytes: 0,
        status: "reserved",
        createdAt: at,
        expiresAt: new Date(
          Math.min(Date.parse(at) + 600000, Date.parse(c.expiresAt), Date.parse(s.cohortExpiresAt)),
        ).toISOString(),
        viewedSha: null,
        reviewedAt: null,
      };
      s.assets.push(a);
      this.#save(s);
      try {
        const result = await sanitizeLocalFile(file, codec);
        try {
          if (result.sourceSha256 !== allowedSha256) return deny();
          publishFile(path.join(this.root, "assets"), `${assetId}.jpg`, result.jpeg);
          a.sha = digestBytes(result.jpeg);
          a.width = result.width;
          a.height = result.height;
          a.bytes = result.jpeg.length;
          a.status = "pending-review";
          this.#save(s);
          return { assetId, sha256: a.sha, width: a.width, height: a.height, bytes: a.bytes };
        } finally {
          result.jpeg.fill(0);
        }
      } catch {
        a.status = "erase-pending";
        this.#save(s);
        this.#sweep(s, at);
        return deny();
      }
    });
  }
  async preview(assetId: string, at: string) {
    return this.#locked(at, (s) => {
      const a = s.assets.find((a) => a.id === id(assetId));
      if (s.closed || !a || !["pending-review", "accepted"].includes(a.status) || !a.sha)
        return deny();
      const bytes = readPrivate(path.join(this.root, "assets", `${a.id}.jpg`), 1048576);
      if (digestBytes(bytes) !== a.sha) {
        bytes.fill(0);
        return deny();
      }
      a.viewedSha = a.sha;
      this.#save(s);
      return { jpeg: bytes, sha256: a.sha, width: a.width, height: a.height };
    });
  }
  async reviewPixels(assetId: string, sha256: string, checklist: unknown, at: string) {
    return this.#locked(at, (s) => {
      const checks = object(checklist, [
        "ownerPrepared",
        "noPeople",
        "noIdentifiers",
        "noSensitiveBackground",
        "orientationCorrect",
      ]);
      const a = s.assets.find((a) => a.id === id(assetId));
      if (
        s.closed ||
        !a ||
        a.status !== "pending-review" ||
        a.sha !== hash(sha256) ||
        a.viewedSha !== a.sha
      )
        return deny();
      if (Object.values(checks).some((v) => v !== true)) {
        a.status = "erase-pending";
        this.#save(s);
        this.#sweep(s, at);
        return { accepted: false };
      }
      const current = readPrivate(path.join(this.root, "assets", `${a.id}.jpg`), 1048576);
      try {
        if (digestBytes(current) !== a.sha) deny();
      } finally {
        current.fill(0);
      }
      const c = s.consents.find((c) => c.id === a.consentId);
      if (!c) return deny();
      a.status = "accepted";
      a.reviewedAt = at;
      a.expiresAt = new Date(
        Math.min(Date.parse(c.expiresAt), Date.parse(s.cohortExpiresAt)),
      ).toISOString();
      this.#save(s);
      this.#sweep(s, at);
      return { accepted: true };
    });
  }
  async withdraw(consentId: string, at: string) {
    return this.#locked(at, (s) => {
      const c = s.consents.find((c) => c.id === id(consentId));
      if (!c) return deny();
      c.withdrawnAt = at;
      this.#closeState(s);
      this.#save(s);
      this.#sweep(s, at);
      return {
        closed: true,
        pendingErasure:
          s.assets.filter((a) => a.status === "erase-pending").length +
          s.artifacts.filter((a) => a.status === "erase-pending").length,
      };
    });
  }
  async storeCandidate(candidate: unknown, at: string) {
    return this.#locked(at, (s) => {
      if (s.closed) return deny();
      for (const a of s.assets.filter((a) => a.status === "accepted")) {
        const bytes = readPrivate(path.join(this.root, "assets", `${a.id}.jpg`), 1048576);
        try {
          if (digestBytes(bytes) !== a.sha) deny();
        } finally {
          bytes.fill(0);
        }
      }
      if (
        s.assets.some((a) => a.status === "accepted" && (!a.sourceManaged || !a.sourceErased)) ||
        readdirSync(path.join(this.root, "inbox")).length
      )
        return deny();
      const bundle = bindCandidate(candidate, s.assets, s.consents, at);
      const artifactId = `candidate-${s.artifacts.length + 1}`;
      if (s.artifacts.length >= 32) return deny();
      const bytes = Buffer.from(JSON.stringify(bundle));
      try {
        if (bytes.length > CAP) return deny();
        s.artifacts.push({
          id: artifactId,
          kind: "candidate",
          sha: digestBytes(bytes),
          datasetSha: bundle.datasetSha256,
          expiresAt: s.cohortExpiresAt,
          status: "erase-pending",
        });
        this.#save(s);
        publishFile(path.join(this.root, "artifacts"), `${artifactId}.json`, bytes);
        const a = s.artifacts.find((a) => a.id === artifactId);
        if (!a) return deny();
        a.status = "active";
        this.#save(s);
        return { artifactId, datasetSha256: bundle.datasetSha256, syntheticRehearsal: true };
      } finally {
        bytes.fill(0);
      }
    });
  }
  async registerRawOutput(runId: string, datasetSha256: string, proposal: unknown, at: string) {
    return this.#locked(at, (s) => {
      id(runId);
      hash(datasetSha256);
      const validatedProposal = parseScanProposal(proposal);
      if (
        s.closed ||
        s.runs.length >= 32 ||
        s.artifacts.length >= 32 ||
        s.runs.some((r) => r.id === runId) ||
        !s.artifacts.some(
          (a) => a.kind === "candidate" && a.status === "active" && a.datasetSha === datasetSha256,
        ) ||
        !validatedProposal
      )
        return deny();
      const bytes = Buffer.from(
        JSON.stringify({
          evidence: "synthetic-rehearsal",
          proposal: validatedProposal,
        }),
      );
      if (bytes.length > CAP) {
        bytes.fill(0);
        return deny();
      }
      const artifactId = `output-${runId}`;
      s.runs.push({ id: runId, datasetSha: datasetSha256, invalidated: false });
      s.artifacts.push({
        id: artifactId,
        kind: "raw-output",
        sha: digestBytes(bytes),
        datasetSha: datasetSha256,
        expiresAt: new Date(
          Math.min(Date.parse(at) + 7 * DAY, Date.parse(s.cohortExpiresAt)),
        ).toISOString(),
        status: "erase-pending",
      });
      this.#save(s);
      try {
        publishFile(path.join(this.root, "artifacts"), `${artifactId}.json`, bytes);
        const a = s.artifacts.find((a) => a.id === artifactId);
        if (!a) return deny();
        a.status = "active";
        this.#save(s);
      } finally {
        bytes.fill(0);
      }
    });
  }
  async readCandidate(artifactId: string, at: string) {
    return this.#locked(at, (s) => {
      const a = s.artifacts.find((a) => a.id === id(artifactId) && a.kind === "candidate");
      if (s.closed || !a || a.status !== "active" || !a.sha) return deny();
      const bytes = readPrivate(path.join(this.root, "artifacts", `${a.id}.json`), CAP);
      try {
        if (digestBytes(bytes) !== a.sha) return deny();
        const stored = object(JSON.parse(bytes.toString()), [
          "version",
          "evidence",
          "collectionAuthorized",
          "inferenceAuthorized",
          "datasetSha256",
          "packetSha256",
          "candidate",
        ]);
        if (
          stored["version"] !== 1 ||
          stored["evidence"] !== "synthetic-rehearsal" ||
          stored["collectionAuthorized"] !== false ||
          stored["inferenceAuthorized"] !== false
        )
          return deny();
        const checked = bindCandidate(stored["candidate"], s.assets, s.consents, at);
        if (
          checked.datasetSha256 !== a.datasetSha ||
          checked.datasetSha256 !== stored["datasetSha256"] ||
          checked.packetSha256 !== stored["packetSha256"]
        )
          return deny();
        return checked;
      } finally {
        bytes.fill(0);
      }
    });
  }
}
import { createHash } from "node:crypto";
import { bindCandidate } from "./review-binding";
export const digestBytes = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
