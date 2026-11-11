/** Private Gemini trial launcher. The existing key is read through stdin and never exported. */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { localCameraFixture } from "./local-image-fixtures.mjs";
import { postGeminiVisionOnce } from "./hosted-vision-https.mjs";
import { repository, tooling } from "./resolve.mjs";

const model = "gemini-3.1-flash-lite";
const project = "gen-lang-client-0979456528";
const modelUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}`;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const isDigest = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

async function readKey() {
  if (process.stdin.isTTY) throw Error();
  const keyBytes = Buffer.alloc(512);
  let length = 0;
  try {
    for await (const chunk of process.stdin) {
      if (length + chunk.length > keyBytes.length) throw Error();
      length += chunk.copy(keyBytes, length);
      chunk.fill(0);
    }
    const key = keyBytes.subarray(0, length).toString("utf8").trim();
    if (!/^[A-Za-z0-9_.-]{20,400}$/.test(key)) throw Error();
    return key;
  } finally {
    keyBytes.fill(0);
  }
}

async function inspectModel(key) {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") throw Error();
  const response = await fetch(modelUrl, {
    headers: { "x-goog-api-key": key },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return { status: response.status, verified: false };
  }
  const metadata = await response.json();
  return {
    status: response.status,
    verified:
      metadata?.name === `models/${model}` &&
      Array.isArray(metadata?.supportedGenerationMethods) &&
      metadata.supportedGenerationMethods.includes("generateContent"),
  };
}

async function loadApi() {
  const built = await tooling("esbuild").build({
    stdin: {
      contents: `
        export { GEMINI_REQUEST_DIGEST, pinnedGeminiBody, runHostedVisionOnce,
          runGeminiFlatContractOnce, runGeminiFlatImageContractOnce, smokeAuthorizationMac }
          from "./src/evaluation/local/hosted-vision-once";
        export { GEMINI_FLAT_CONTRACT_DIGEST, GEMINI_FLAT_IMAGE_CONTRACT_DIGEST,
          pinnedGeminiFlatContractBody, pinnedGeminiFlatImageContractBody }
          from "./src/evaluation/local/gemini-flat-contract";
        export { inspectDirectory, readPrivate, syncDirectory, writeExclusive }
          from "./src/evaluation/local/filesystem";
        export { sanitizeLocalFile } from "./src/evaluation/local/sanitize";
      `,
      resolveDir: repository,
    },
    platform: "node",
    format: "esm",
    bundle: true,
    write: false,
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`
  );
}

async function fixture(api, imageProbe) {
  const prefix = imageProbe ? "macrolens-m314e-live-" : "macrolens-m314b-live-";
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  let jpeg;
  try {
    const source = path.join(scratch, "synthetic.jpg");
    writeFileSync(source, await localCameraFixture(6), { mode: 0o600 });
    ({ jpeg } = await api.sanitizeLocalFile(source, {
      node: process.execPath,
      script: path.join(repository, "gateway/tools/local-image-codec.mjs"),
      toolsRoot: process.env.MACROLENS_CLOUDFLARE_TOOLS,
    }));
    const pin = imageProbe ? api.pinnedGeminiFlatImageContractBody : api.pinnedGeminiBody;
    if (!(await pin(jpeg))) throw Error();
    return jpeg;
  } catch (error) {
    jpeg?.fill(0);
    throw error;
  } finally {
    rmSync(scratch, { recursive: true });
  }
}

async function run() {
  const args = process.argv.slice(2);
  const textProbe = args[0] === "--m314d";
  const imageProbe = args[0] === "--m314e";
  const [mode, arg, credentialDigest, ...extra] = textProbe || imageProbe ? args.slice(1) : args;
  const root = path.join(
    homedir(),
    "Library/Application Support",
    imageProbe ? "MacroLensM314E" : textProbe ? "MacroLensM314D" : "MacroLensM314B",
  );
  const grantFile = path.join(root, "grant.json");
  if (extra.length) throw Error();
  if (mode === "--verify-key" && /^[A-Za-z0-9_.-]{4,8}$/.test(arg ?? "") && !credentialDigest) {
    const key = await readKey();
    if (!key.endsWith(arg)) throw Error();
    const observation = await inspectModel(key);
    console.log(
      JSON.stringify({ ...observation, keySha256: observation.verified ? hash(key) : null }),
    );
    if (!observation.verified) process.exitCode = 1;
    return;
  }
  const api = await loadApi();
  const digest = imageProbe
    ? api.GEMINI_FLAT_IMAGE_CONTRACT_DIGEST
    : textProbe
      ? api.GEMINI_FLAT_CONTRACT_DIGEST
      : api.GEMINI_REQUEST_DIGEST;
  const scope = imageProbe ? "m314e" : textProbe ? "m314d" : "gemini-generate-content";
  if (
    mode === (textProbe || imageProbe ? "--inspect-request" : "--inspect-fixture") &&
    !arg &&
    !credentialDigest
  ) {
    const observation = { bodySha256: digest };
    if (textProbe) {
      if (!api.pinnedGeminiFlatContractBody()) throw Error();
    } else {
      const jpeg = await fixture(api, imageProbe);
      if (imageProbe) observation.jpegSha256 = hash(jpeg);
      jpeg.fill(0);
    }
    console.log(JSON.stringify(observation));
    return;
  }
  if (mode === "--retire-grant" && !arg && !credentialDigest) {
    api.inspectDirectory(root);
    unlinkSync(grantFile);
    api.syncDirectory(root);
    console.log(JSON.stringify({ grantRemoved: true }));
    return;
  }
  if (mode === "--write-approved-grant" && arg === project && isDigest(credentialDigest)) {
    if (textProbe) {
      if (!api.pinnedGeminiFlatContractBody()) throw Error();
    } else (await fixture(api, imageProbe)).fill(0);
    mkdirSync(root, { mode: 0o700 });
    api.inspectDirectory(root);
    const signing = randomBytes(32);
    try {
      const issuedAt = Date.now();
      const expiresAt = issuedAt + 300_000;
      const mac = api.smokeAuthorizationMac(signing, project, digest, issuedAt, expiresAt, scope);
      const grant = {
        project,
        credentialDigest,
        signing: signing.toString("hex"),
        auth: { issuedAt, expiresAt, mac },
      };
      api.writeExclusive(grantFile, Buffer.from(JSON.stringify(grant)));
      api.syncDirectory(root);
      api.syncDirectory(path.dirname(root));
      console.log(
        JSON.stringify({
          issuedAt: new Date(issuedAt).toISOString(),
          expiresAt: new Date(expiresAt).toISOString(),
        }),
      );
    } finally {
      signing.fill(0);
    }
    return;
  }
  if (mode !== "--single-approved-dispatch" || arg || credentialDigest) throw Error();

  const bytes = api.readPrivate(grantFile, 4096);
  let grant;
  try {
    grant = JSON.parse(bytes.toString("utf8"));
  } finally {
    bytes.fill(0);
  }
  if (
    !grant?.auth ||
    grant.project !== project ||
    Date.now() >= grant.auth.expiresAt ||
    !isDigest(grant.credentialDigest) ||
    !isDigest(grant.signing)
  )
    throw Error();
  const key = await readKey();
  if (!timingSafeEqual(Buffer.from(hash(key), "hex"), Buffer.from(grant.credentialDigest, "hex")))
    throw Error();

  const jpeg = textProbe ? null : await fixture(api, imageProbe);
  const signing = Buffer.from(grant.signing, "hex");
  try {
    const send = (body, signal) => postGeminiVisionOnce(key, body, signal);
    const observation = !jpeg
      ? await api.runGeminiFlatContractOnce(root, project, grant.auth, signing, send)
      : imageProbe
        ? await api.runGeminiFlatImageContractOnce(root, project, jpeg, grant.auth, signing, send)
        : await api.runHostedVisionOnce(root, project, jpeg, grant.auth, signing, send, scope);
    console.log(JSON.stringify(observation));
    if (!observation.recorded) process.exitCode = 1;
  } finally {
    jpeg?.fill(0);
    signing.fill(0);
  }
}

try {
  await run();
} catch {
  console.error("Gemini trial operator unavailable");
  process.exitCode = 1;
}
