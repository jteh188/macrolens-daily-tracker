/** Private M3.12 launcher. A fresh externally prepared grant is mandatory. */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { localCameraFixture } from "./local-image-fixtures.mjs";
import { repository, tooling } from "./resolve.mjs";
import { postHostedVisionOnce } from "./hosted-vision-https.mjs";

async function run() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || args[0] !== "--single-approved-dispatch") throw Error();
  const token = process.env.CLOUDFLARE_AUTH_TOKEN;
  if (!token) throw Error();
  // Child codec processes never inherit the token.
  delete process.env.CLOUDFLARE_AUTH_TOKEN;
  const built = await tooling("esbuild").build({
    stdin: {
      contents: `
        export { runHostedVisionOnce } from "./src/evaluation/local/hosted-vision-once";
        export { readPrivate } from "./src/evaluation/local/filesystem";
        export { sanitizeLocalFile } from "./src/evaluation/local/sanitize";
        export { WORKERS_AI_SMOKE_MODEL } from "./src/lib/hosted-vision-smoke.server";
      `,
      resolveDir: repository,
    },
    platform: "node",
    format: "esm",
    bundle: true,
    write: false,
  });
  const api = await import(
    `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`
  );
  const root = path.join(homedir(), "Library/Application Support/MacroLensM312");
  const grantBytes = api.readPrivate(path.join(root, "grant.json"), 4096);
  let grant;
  try {
    grant = JSON.parse(grantBytes.toString("utf8"));
  } finally {
    grantBytes.fill(0);
  }
  if (
    !grant ||
    !/^[a-f0-9]{32}$/.test(grant.account) ||
    !/^[a-f0-9]{32}$/.test(grant.tokenId) ||
    !/^[a-f0-9]{64}$/.test(grant.key) ||
    !grant.auth ||
    !Number.isSafeInteger(grant.auth.expiresAt) ||
    Date.now() >= grant.auth.expiresAt
  )
    throw Error();
  const base = `https://api.cloudflare.com/client/v4/accounts/${grant.account}`;
  const checked = await fetch(`${base}/tokens/verify`, {
    redirect: "error",
    cache: "no-store",
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!checked.ok) throw Error();
  const credential = await checked.json();
  if (
    credential?.success !== true ||
    credential?.result?.status !== "active" ||
    credential?.result?.id !== grant.tokenId
  )
    throw Error();

  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "macrolens-m312-live-")));
  let jpeg;
  try {
    const source = path.join(scratch, "synthetic.jpg");
    writeFileSync(source, await localCameraFixture(6), { mode: 0o600 });
    ({ jpeg } = await api.sanitizeLocalFile(source, {
      node: process.execPath,
      script: path.join(repository, "gateway/tools/local-image-codec.mjs"),
      toolsRoot: process.env.MACROLENS_CLOUDFLARE_TOOLS,
    }));
  } finally {
    rmSync(scratch, { recursive: true });
  }

  const key = Buffer.from(grant.key, "hex");
  const target = `${base}/ai/run/${api.WORKERS_AI_SMOKE_MODEL}`;
  try {
    const result = await api.runHostedVisionOnce(
      root,
      grant.account,
      jpeg,
      grant.auth,
      key,
      (body, signal) =>
        postHostedVisionOnce(target, { authorization: `Bearer ${token}` }, body, signal),
    );
    console.log(JSON.stringify(result));
    if (!result.recorded) process.exitCode = 1;
  } finally {
    jpeg.fill(0);
    key.fill(0);
  }
}

try {
  await run();
} catch {
  console.error("M3.12 operator unavailable");
  process.exitCode = 1;
}
